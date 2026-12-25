// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"testing"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/rs/xid"
	"google.golang.org/grpc/metadata"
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
	cfg.Auth.InternalKey = "secret"
	runtimeScope := &taskWorkerTestScope{ctx: context.Background(), cfg: cfg, db: db}
	svc := &ApplicationService{name: "task", runtimeScope: runtimeScope}
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))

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
}
