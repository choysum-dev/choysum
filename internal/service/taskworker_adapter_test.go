// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/server/middleware/accesslog"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/rs/xid"
	"google.golang.org/grpc"
)

func TestTaskWorkerAdapterAppliesSystemPolicyForChoybotScheduler(t *testing.T) {
	db := newTaskExecutionStoreTestDB(t)
	if err := db.AutoMigrate(&modmeta.ModelData{}); err != nil {
		t.Fatalf("migrate model data: %v", err)
	}
	systemID := xid.New().String()
	if err := db.Create(&modmeta.ModelData{
		Module: "auth", Name: "user_choybot", Application: "auth",
		ModelName: "User", ModelId: xid.New().String(), ResID: systemID,
	}).Error; err != nil {
		t.Fatalf("seed mapping: %v", err)
	}

	cfg := &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()}
	cfg.Auth.Enabled = false
	cfg.Auth.InternalKey = "secret"
	runtimeScope := &taskWorkerTestScope{ctx: context.Background(), cfg: cfg, db: db}
	svc := &ApplicationService{name: "task", runtimeScope: runtimeScope}
	ctx := executeJobTokenContext("job-system-policy", "task.Job/GetJob", systemID, systemID, 1)

	resp, err := svc.taskWorkerAdapter().unaryHandler()(ctx, buildTaskWorkerReqMsg(t, "task", map[string]any{
		"job_id":               "job-system-policy",
		"attempt":              1,
		"full_method":          "task.Job/GetJob",
		"scheduler_user_id":    systemID,
		"triggered_by_user_id": systemID,
		"payload":              map[string]any{"job_id": "job-system-policy"},
	}))
	if err != nil {
		t.Fatalf("unary handler: %v", err)
	}
	respMap := taskWorkerRespMap(t, resp)
	if respMap["status"] == "" {
		t.Fatalf("expected a job status after system policy, got %#v", respMap)
	}

	var buf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	interceptor := accesslog.UnaryInterceptor(accesslog.Options{Access: true}, logger)
	_, err = interceptor(executeJobTokenContext("job-system-policy-log", "task.Job/GetJob", systemID, systemID, 1), buildTaskWorkerReqMsg(t, "task", map[string]any{
		"job_id":               "job-system-policy-log",
		"attempt":              1,
		"full_method":          "task.Job/GetJob",
		"scheduler_user_id":    systemID,
		"triggered_by_user_id": systemID,
		"payload":              map[string]any{"job_id": "job-system-policy-log"},
	}), &grpc.UnaryServerInfo{FullMethod: "/task.TaskWorker/ExecuteJob"}, svc.taskWorkerAdapter().unaryHandler())
	if err != nil {
		t.Fatalf("execute job access log: %v", err)
	}
	if !strings.Contains(buf.String(), `"user":"`+systemID+`"`) {
		t.Fatalf("expected access log scheduler %s, log=%s", systemID, buf.String())
	}
}
