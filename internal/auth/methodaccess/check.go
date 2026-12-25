// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

// Package methodaccess checks auth.User.CheckMethodAccess in-process when the
// local method is registered, and falls back to a dynamic gRPC call otherwise.
package methodaccess

import (
	"context"
	"fmt"
	"sort"
	"strings"

	authgrpcclient "github.com/choysum-dev/choysum/pkg/auth/grpcclient"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/scope"
	"go.opentelemetry.io/otel/trace"
)

const (
	// LocalService is the QuickJS service name for the ACL check.
	LocalService = "auth.User.CheckMethodAccess"
	// FullMethod is the gRPC method name used to detect a local registration.
	FullMethod = "/auth.User/CheckMethodAccess"
)

// Executor is the JS execution surface used by the local ACL path.
type Executor interface {
	Execute(ctx context.Context, request *jsengine.JsRequest) (*jsengine.JsResponse, error)
}

// Decision is the ACL outcome returned by CheckMethodAccess.
type Decision struct {
	Allowed    bool
	Reason     string
	HitRuleIds []string
}

// Result is a CheckMethodAccess outcome plus optional JS routing hints.
type Result struct {
	Decision
	Routing *jsengine.JsExecutionRouting
	Local   bool
}

// Options selects the local JS path or the dynamic gRPC fallback.
type Options struct {
	RuntimeScope    scope.Scope
	JSExecutor      Executor
	HasLocalMethod  func() bool
	JSCtx           map[string]interface{}
	CompanyID       string
	ServiceFullName string
}

// Check evaluates method access. Fail-closed callers must treat any error as deny.
func Check(ctx context.Context, opt Options) (Result, error) {
	if opt.HasLocalMethod != nil && opt.HasLocalMethod() && opt.JSExecutor != nil {
		return checkLocal(ctx, opt)
	}
	decision, err := authgrpcclient.CheckMethodAccess(ctx, opt.CompanyID, opt.ServiceFullName)
	if err != nil {
		return Result{}, err
	}
	return Result{
		Decision: Decision{
			Allowed:    decision.Allowed,
			Reason:     decision.Reason,
			HitRuleIds: append([]string(nil), decision.HitRuleIds...),
		},
	}, nil
}

func checkLocal(ctx context.Context, opt Options) (Result, error) {
	execCtx := ctx
	if opt.RuntimeScope != nil {
		execCtx = scope.ContextWithScope(ctx, opt.RuntimeScope)
	}
	aclReq := &jsengine.JsRequest{
		Id:      fmt.Sprintf("%s:acl", trace.SpanFromContext(ctx).SpanContext().SpanID().String()),
		Service: LocalService,
		Context: opt.JSCtx,
		Args: []any{map[string]any{
			"CompanyId":       opt.CompanyID,
			"ServiceFullName": opt.ServiceFullName,
		}},
	}
	aclResp, err := opt.JSExecutor.Execute(execCtx, aclReq)
	if err != nil {
		return Result{}, err
	}
	if aclResp == nil {
		return Result{}, fmt.Errorf("invalid CheckMethodAccess result: empty JS response")
	}
	decision, err := parseJSDecision(aclResp.Result)
	if err != nil {
		return Result{}, err
	}
	out := Result{Decision: decision, Local: true}
	if aclResp.Routing != nil {
		routing := *aclResp.Routing
		out.Routing = &routing
	}
	return out, nil
}

func parseJSDecision(result any) (Decision, error) {
	typed, ok := result.(map[string]any)
	if !ok {
		return Decision{}, fmt.Errorf("invalid CheckMethodAccess result type: %T", result)
	}
	allowedVal, ok := typed["allowed"].(bool)
	if !ok {
		return Decision{}, fmt.Errorf("invalid or missing 'allowed' field in CheckMethodAccess result map")
	}
	reason, _ := typed["reason"].(string)
	return Decision{
		Allowed:    allowedVal,
		Reason:     strings.TrimSpace(reason),
		HitRuleIds: normalizeHitRuleIds(typed["hitRuleIds"]),
	}, nil
}

func normalizeHitRuleIds(raw any) []string {
	seen := map[string]struct{}{}
	out := make([]string, 0)
	appendID := func(value string) {
		id := strings.TrimSpace(value)
		if id == "" {
			return
		}
		if _, ok := seen[id]; ok {
			return
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}

	switch typed := raw.(type) {
	case nil:
		return nil
	case []string:
		for _, item := range typed {
			appendID(item)
		}
	case []any:
		for _, item := range typed {
			appendID(fmt.Sprintf("%v", item))
		}
	case string:
		for _, part := range strings.Split(typed, ",") {
			appendID(part)
		}
	default:
		return nil
	}
	sort.Strings(out)
	return out
}
