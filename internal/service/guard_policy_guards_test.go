// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/config"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestInjectMethodMeta_RuleSwitchesAndSkipFlags(t *testing.T) {
	runtimeScope := newHelperScope(t.TempDir())
	runtimeScope.cfg.Auth.Enabled = true
	runtimeScope.cfg.Auth.GrpcCompanyFilter = true
	runtimeScope.cfg.Auth.GrpcRecordRule = false
	runtimeScope.cfg.Auth.GrpcFieldRule = false
	runtimeScope.cfg.Auth.GrpcEntryPolicy = nil
	svc := &ApplicationService{runtimeScope: runtimeScope}

	jsCtx := map[string]interface{}{"req": map[string]any{"depth": 0}}
	svc.injectMethodMetaAndEntryPolicy(jsCtx, "/auth.User/Login")
	reqMeta := jsCtx["req"].(map[string]any)
	if _, ok := reqMeta["companyMode"]; ok {
		t.Fatalf("enabled company filter should leave companyMode unset, got %#v", reqMeta)
	}
	if reqMeta["recordRuleMode"] != "skip" || reqMeta["fieldRuleMode"] != "skip" {
		t.Fatalf("disabled record/field rules = %#v", reqMeta)
	}

	runtimeScope.cfg.Auth.GrpcRecordRule = true
	runtimeScope.cfg.Auth.GrpcFieldRule = true
	runtimeScope.cfg.Auth.GrpcEntryPolicy = map[string]*config.EntryMethodConfig{
		"auth.User/Login": {
			SkipCompanyFilter: true,
			SkipRecordRule:    true,
		},
	}
	jsCtx = map[string]interface{}{"req": map[string]any{"depth": 0}}
	svc.injectMethodMetaAndEntryPolicy(jsCtx, "/auth.User/Login")
	reqMeta = jsCtx["req"].(map[string]any)
	if reqMeta["companyMode"] != "skip" || reqMeta["recordRuleMode"] != "skip" {
		t.Fatalf("method skip flags = %#v", reqMeta)
	}
	if _, ok := reqMeta["fieldRuleMode"]; ok {
		t.Fatalf("field rule should stay enabled, got %#v", reqMeta)
	}
}

func TestInjectMethodMeta_BlankRecordRuleOps(t *testing.T) {
	runtimeScope := newHelperScope(t.TempDir())
	runtimeScope.cfg.Auth.Enabled = true
	runtimeScope.cfg.Auth.GrpcCompanyFilter = true
	runtimeScope.cfg.Auth.GrpcRecordRule = true
	runtimeScope.cfg.Auth.GrpcFieldRule = true
	runtimeScope.cfg.Auth.GrpcEntryPolicy = map[string]*config.EntryMethodConfig{
		"auth.User/Login": {
			RecordRuleAllow: []config.EntryRecordRuleAllow{
				{Model: "auth.User", Ops: []string{"", " read ", "   "}},
				{Model: "base.Company", Ops: []string{"", "  "}},
			},
		},
	}
	svc := &ApplicationService{runtimeScope: runtimeScope}
	jsCtx := map[string]interface{}{"req": map[string]any{"depth": 0}}

	svc.injectMethodMetaAndEntryPolicy(jsCtx, "/auth.User/Login")
	reqMeta := jsCtx["req"].(map[string]any)
	if reqMeta["recordRuleMode"] != "allowlist" {
		t.Fatalf("recordRuleMode = %#v", reqMeta["recordRuleMode"])
	}
	allow, ok := reqMeta["recordRuleAllow"].([]string)
	if !ok || len(allow) != 1 || allow[0] != "auth.User:read" {
		t.Fatalf("recordRuleAllow = %#v", reqMeta["recordRuleAllow"])
	}
}

func TestGuardRuntimeOptionsFallbackWithoutScope(t *testing.T) {
	svc := &ApplicationService{}
	jsCtx := map[string]interface{}{"req": map[string]any{"depth": 0}}

	svc.injectMethodMetaAndEntryPolicy(jsCtx, "/auth.User/Login")
	reqMeta := jsCtx["req"].(map[string]any)
	if reqMeta["fullMethod"] != "/auth.User/Login" || reqMeta["method"] != "auth.User/Login" {
		t.Fatalf("method metadata = %#v", reqMeta)
	}
	if reqMeta["companyMode"] != "skip" || reqMeta["recordRuleMode"] != "skip" || reqMeta["fieldRuleMode"] != "skip" {
		t.Fatalf("fallback without scope = %#v", reqMeta)
	}
	if err := svc.enforceMethodAccess(context.Background(), nil, jsCtx, "/auth.User/Login"); err != nil {
		t.Fatalf("method access with default runtime options = %v", err)
	}
}

func TestValidateJobToken_IntegerAttemptTypes(t *testing.T) {
	req := &executeJobRequest{
		JobId:             "job-1",
		Attempt:           2,
		FullMethod:        "task.Job/GetJob",
		SchedulerUserId:   "scheduler-1",
		TriggeredByUserId: "user-2",
	}
	svc := &ApplicationService{name: "task"}
	baseMeta := map[string]any{
		"purpose":           "task_job",
		"jobId":             "job-1",
		"fullMethod":        "task.Job/GetJob",
		"targetApp":         "task",
		"schedulerUserId":   "scheduler-1",
		"triggeredByUserId": "user-2",
	}

	matching := cloneAnyMap(baseMeta, "attempt", int(2))
	if err := svc.validateJobToken(auth.ContextWithIdentity(context.Background(), &testIdentity{
		userID: "scheduler-1", tokenID: "tok", meta: matching,
	}), req); err != nil {
		t.Fatalf("int attempt match = %v", err)
	}

	mismatched := cloneAnyMap(baseMeta, "attempt", int64(9))
	err := svc.validateJobToken(auth.ContextWithIdentity(context.Background(), &testIdentity{
		userID: "scheduler-1", tokenID: "tok", meta: mismatched,
	}), req)
	if status.Code(err) != codes.Unauthenticated || status.Convert(err).Message() != "attempt mismatch" {
		t.Fatalf("int64 attempt mismatch = %v", err)
	}
}

func TestErrToTaskError_Nil(t *testing.T) {
	if got := errToTaskError(nil); got != nil {
		t.Fatalf("errToTaskError(nil) = %#v", got)
	}
}
