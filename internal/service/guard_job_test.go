// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"bytes"
	"context"
	"log/slog"
	"testing"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/rs/xid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestAuthorizeUnaryDeniesWorkerOnlyMethods(t *testing.T) {
	runtimeScope := newHelperScope(t.TempDir())
	runtimeScope.cfg.Auth.Enabled = true
	runtimeScope.cfg.Auth.GrpcMethodAccess = true
	svc := &ApplicationService{runtimeScope: runtimeScope, name: "document"}
	ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "admin", tokenID: "t1"})
	for _, fullMethod := range []string{
		"/document.Attachment/RunGarbageCollection",
		"/auth.Session/CleanExpiredSessions",
		"/base.Sequence/CleanExpiredIdempotency",
		"/task.DataTransferJob/ExecuteImport",
		"/task.DataTransferJob/ExecuteExport",
	} {
		_, err := svc.guard().authorizeUnary(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, fullMethod)
		if status.Code(err) != codes.PermissionDenied {
			t.Fatalf("interactive %s = %v", fullMethod, err)
		}
		if accessDeniedReason(err) != "worker_only_method" {
			t.Fatalf("reason for %s = %q", fullMethod, accessDeniedReason(err))
		}
	}
}

func TestAuthorizeExecuteJobMethodSystemWorkerAndUserDeny(t *testing.T) {
	db := newTaskExecutionStoreTestDB(t)
	if err := db.AutoMigrate(&modmeta.ModelData{}); err != nil {
		t.Fatal(err)
	}
	systemID := xid.New().String()
	if err := db.Create(&modmeta.ModelData{
		Module: "auth", Name: "user_choybot", Application: "auth",
		ModelName: "User", ModelId: xid.New().String(), ResID: systemID,
	}).Error; err != nil {
		t.Fatal(err)
	}

	cfg := &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()}
	cfg.Auth.Enabled = true
	cfg.Auth.GrpcMethodAccess = true
	runtimeScope := &taskWorkerTestScope{ctx: context.Background(), cfg: cfg, db: db}
	svc := &ApplicationService{
		name:         "document",
		runtimeScope: runtimeScope,
		jsExecutor: newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"allowed": false, "reason": "no_roles_for_company"}}, nil
		}),
		hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
	}

	sysReq := &executeJobRequest{JobId: "job-gc", FullMethod: "document.Attachment/RunGarbageCollection", SchedulerUserId: systemID, TriggeredByUserId: systemID}
	sysCtx := executeJobTokenContextForApp("document", sysReq)
	if _, err := svc.guard().authorizeExecuteJobMethod(sysCtx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}, "ctx": map[string]any{}}, sysReq); err != nil {
		t.Fatalf("system worker-only should skip interactive ACL: %v", err)
	}

	userReq := &executeJobRequest{JobId: "job-gc-user", FullMethod: "document.Attachment/RunGarbageCollection", SchedulerUserId: "admin", TriggeredByUserId: "admin"}
	userCtx := executeJobTokenContextForApp("document", userReq)
	if _, err := svc.guard().authorizeExecuteJobMethod(userCtx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, userReq); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("user worker-only = %v", err)
	}

	userImport := &executeJobRequest{JobId: "job-import", FullMethod: "task.DataTransferJob/ExecuteImport", SchedulerUserId: "admin", TriggeredByUserId: "admin"}
	userImportCtx := executeJobTokenContextForApp("task", userImport)
	taskSvc := &ApplicationService{name: "task", runtimeScope: runtimeScope, jsExecutor: svc.jsExecutor, hasGrpcMethod: svc.hasGrpcMethod}
	if _, err := taskSvc.guard().authorizeExecuteJobMethod(userImportCtx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, userImport); err != nil {
		t.Fatalf("user-enqueued data transfer execute should be allowed: %v", err)
	}

	bizReq := &executeJobRequest{JobId: "job-biz", FullMethod: "document.Attachment/Browse", SchedulerUserId: systemID, TriggeredByUserId: systemID}
	bizCtx := executeJobTokenContextForApp("document", bizReq)
	if _, err := svc.guard().authorizeExecuteJobMethod(bizCtx, runtimeScope, map[string]interface{}{
		"req": map[string]any{"depth": 0},
		"ctx": map[string]any{"activeCompanyId": "co-1"},
	}, bizReq); status.Code(err) != codes.PermissionDenied {
		t.Fatalf("system non-worker method = %v", err)
	}

	userBiz := &executeJobRequest{JobId: "job-install", FullMethod: "meta.MetaModuleOperation/Execute", SchedulerUserId: "admin", TriggeredByUserId: "admin"}
	userBizCtx := executeJobTokenContextForApp("meta", userBiz)
	_, err := svc.guard().authorizeExecuteJobMethod(userBizCtx, runtimeScope, map[string]interface{}{
		"req": map[string]any{"depth": 0},
		"ctx": map[string]any{},
	}, userBiz)
	if status.Code(err) != codes.PermissionDenied || status.Convert(err).Message() != "access denied" {
		t.Fatalf("user job missing company = %v", err)
	}
	if accessDeniedReason(err) != "no_roles_for_company" {
		t.Fatalf("user job deny reason = %q", accessDeniedReason(err))
	}
}

func TestStrictMethodAccessLogsDenyReason(t *testing.T) {
	var buf bytes.Buffer
	runtimeScope := newHelperScope(t.TempDir())
	runtimeScope.logger = slog.New(slog.NewTextHandler(&buf, nil))
	runtimeScope.cfg.Auth.Enabled = true
	runtimeScope.cfg.Auth.GrpcMethodAccess = true
	runtimeScope.cfg.Auth.AuthzDecisionLog = ""
	svc := &ApplicationService{
		runtimeScope: runtimeScope,
		jsExecutor: newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"allowed": false, "reason": "missing_company_id"}}, nil
		}),
		hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
	}
	ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u1", tokenID: "t1"})
	err := svc.enforceMethodAccessStrict(ctx, runtimeScope, map[string]interface{}{
		"req": map[string]any{"depth": 0},
		"ctx": map[string]any{"jobId": "job-1"},
	}, "/sales.Order/Delete")
	if status.Code(err) != codes.PermissionDenied || status.Convert(err).Message() != "access denied" {
		t.Fatalf("deny = %v", err)
	}
	if accessDeniedReason(err) != "missing_company_id" {
		t.Fatalf("reason = %q", accessDeniedReason(err))
	}
	if !bytes.Contains(buf.Bytes(), []byte("missing_company_id")) || !bytes.Contains(buf.Bytes(), []byte("job-1")) {
		t.Fatalf("strict deny log = %s", buf.String())
	}

	errMap := errToTaskError(err)
	details, _ := errMap["details"].(map[string]any)
	if details["reason"] != "missing_company_id" || errMap["message"] != "access denied" {
		t.Fatalf("task error = %#v", errMap)
	}
	if (accessDeniedError{reason: "missing_company_id"}).Error() != "access denied" {
		t.Fatal("accessDeniedError message")
	}
}

func executeJobTokenContextForApp(app string, req *executeJobRequest) context.Context {
	return auth.ContextWithIdentity(context.Background(), &testIdentity{
		userID:  req.SchedulerUserId,
		tokenID: "job-tok",
		meta: map[string]any{
			"purpose":           "task_job",
			"jobId":             req.JobId,
			"fullMethod":        req.FullMethod,
			"targetApp":         app,
			"schedulerUserId":   req.SchedulerUserId,
			"triggeredByUserId": req.TriggeredByUserId,
			"attempt":           float64(req.Attempt),
		},
	})
}
