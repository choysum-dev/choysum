// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package grpcclient

import (
	"context"
	"fmt"
	"strings"

	"github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/dynamicpb"
)

const (
	authUserService          = "auth.User"
	checkMethodAccessInvoke  = "/auth.User/CheckMethodAccess"
	checkMethodAccessDescKey = "auth.User.CheckMethodAccess"
)

// MethodAccessDecision is the ACL outcome for a gRPC service method check.
// It mirrors auth.User.CheckMethodAccess / runtime MethodAccessDecision.
type MethodAccessDecision struct {
	Allowed    bool
	Reason     string
	HitRuleIds []string
}

func cloneMetadata(md metadata.MD) metadata.MD {
	if md == nil {
		return metadata.MD{}
	}
	out := metadata.MD{}
	for k, vv := range md {
		cp := make([]string, len(vv))
		copy(cp, vv)
		out[k] = cp
	}
	return out
}

func decisionFromMap(result any) MethodAccessDecision {
	typed, ok := result.(map[string]interface{})
	if !ok || typed == nil {
		return MethodAccessDecision{}
	}
	allowed, _ := typed["allowed"].(bool)
	reason, _ := typed["reason"].(string)
	return MethodAccessDecision{
		Allowed:    allowed,
		Reason:     strings.TrimSpace(reason),
		HitRuleIds: hitRuleIdsFromAny(typed["hitRuleIds"]),
	}
}

func hitRuleIdsFromAny(raw any) []string {
	switch typed := raw.(type) {
	case nil:
		return nil
	case []string:
		out := make([]string, 0, len(typed))
		for _, item := range typed {
			if id := strings.TrimSpace(item); id != "" {
				out = append(out, id)
			}
		}
		return out
	case []any:
		out := make([]string, 0, len(typed))
		for _, item := range typed {
			if id := strings.TrimSpace(fmt.Sprintf("%v", item)); id != "" {
				out = append(out, id)
			}
		}
		return out
	default:
		return nil
	}
}

// CheckMethodAccess calls auth.User.CheckMethodAccess over gRPC using the
// currently registered runtime proto descriptor.
//
// Fail-closed is enforced by the caller: errors are returned for the caller to treat as deny.
func CheckMethodAccess(ctx context.Context, companyId, serviceFullName string) (MethodAccessDecision, error) {
	md, err := loader.Global().GetMethodDescriptor(checkMethodAccessDescKey)
	if err != nil {
		return MethodAccessDecision{}, fmt.Errorf("load auth.User.CheckMethodAccess descriptor: %w", err)
	}

	reqMsg := dynamicpb.NewMessage(md.Input())
	if err := converter.MapToMessage(map[string]interface{}{
		"req": map[string]interface{}{
			"CompanyId":       companyId,
			"ServiceFullName": serviceFullName,
		},
	}, reqMsg); err != nil {
		return MethodAccessDecision{}, fmt.Errorf("convert CheckMethodAccess request: %w", err)
	}

	conn, err := client.Dial(ctx, authUserService)
	if err != nil {
		return MethodAccessDecision{}, err
	}

	outCtx := ctx
	if in, ok := metadata.FromIncomingContext(ctx); ok {
		outCtx = metadata.NewOutgoingContext(ctx, cloneMetadata(in))
	}

	respMsg := dynamicpb.NewMessage(md.Output())
	if err := conn.Invoke(outCtx, checkMethodAccessInvoke, reqMsg, respMsg); err != nil {
		return MethodAccessDecision{}, err
	}

	respMap, err := converter.MessageToMap(respMsg)
	if err != nil {
		return MethodAccessDecision{}, fmt.Errorf("convert CheckMethodAccess response: %w", err)
	}
	return decisionFromMap(respMap["result"]), nil
}
