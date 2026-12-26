// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"database/sql"
	"io"
	"log/slog"
	"path/filepath"
	"testing"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/module/ops"
	"github.com/choysum-dev/choysum/pkg/config"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestFailModuleOpIfJobFailed(t *testing.T) {
	d := &Dispatcher{}
	d.failModuleOpIfJobFailed(context.Background(), nil, map[string]any{"message": "x"})

	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "module-op-fail.sqlite")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&modmeta.ModuleOperation{}, &modmeta.ModuleCatalog{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	queued := &modmeta.ModuleOperation{
		Action:     ops.ActionInstall,
		ModuleName: "partner",
		Status:     ops.StatusQueued,
		Phase:      ops.PhaseQueued,
	}
	if err := db.Create(queued).Error; err != nil {
		t.Fatalf("create queued: %v", err)
	}
	opID := queued.Id.String
	if err := db.Create(&modmeta.ModuleCatalog{
		ModuleName:        "partner",
		ActiveOperationId: sql.NullString{String: opID, Valid: true},
	}).Error; err != nil {
		t.Fatalf("create catalog: %v", err)
	}

	runtimeScope := &testScope{
		ctx:    context.Background(),
		db:     db,
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg:    &config.Config{Server: config.NewDefaultServerConfig(), Auth: config.NewDefaultAuthConfig()},
	}
	job := &Job{
		Id:                "job-fail-op",
		FullMethod:        "meta.MetaModuleOperation/Execute",
		PayloadJson:       metaOpPayload(opID),
		TriggeredByUserId: "user-1",
	}
	d = &Dispatcher{runtimeScope: runtimeScope, queue: failMarkQueue{failMark: false}}
	d.failJob(nil, job, map[string]any{"message": "access denied"}, nil)

	var row modmeta.ModuleOperation
	if err := db.Where("id = ?", opID).Take(&row).Error; err != nil {
		t.Fatalf("load op: %v", err)
	}
	if row.Status != ops.StatusFailed || row.ErrorMessage != "access denied" {
		t.Fatalf("op = %#v", row)
	}
	var catalog modmeta.ModuleCatalog
	if err := db.Where("module_name = ?", "partner").Take(&catalog).Error; err != nil {
		t.Fatalf("load catalog: %v", err)
	}
	if catalog.ActiveOperationId.Valid {
		t.Fatalf("active operation not cleared: %#v", catalog.ActiveOperationId)
	}

	succeeded := &modmeta.ModuleOperation{
		Action:     ops.ActionInstall,
		ModuleName: "web",
		Status:     ops.StatusSucceeded,
		Phase:      ops.PhaseDone,
	}
	if err := db.Create(succeeded).Error; err != nil {
		t.Fatalf("create succeeded: %v", err)
	}
	d.failModuleOpIfJobFailed(context.Background(), &Job{
		Id:          "job-keep-success",
		FullMethod:  "meta.MetaModuleOperation/Execute",
		PayloadJson: metaOpPayload(succeeded.Id.String),
	}, "ignored")
	var kept modmeta.ModuleOperation
	if err := db.Where("id = ?", succeeded.Id.String).Take(&kept).Error; err != nil {
		t.Fatal(err)
	}
	if kept.Status != ops.StatusSucceeded {
		t.Fatalf("succeeded op overwritten: %#v", kept)
	}

	d.failModuleOpIfJobFailed(nil, &Job{FullMethod: "task.Job/GetJob"}, nil)
	d.failModuleOpIfJobFailed(context.Background(), &Job{
		FullMethod:  "meta.MetaModuleOperation/Execute",
		PayloadJson: metaOpPayload("missing-op"),
	}, map[string]any{"message": "gone"})
	d.failModuleOpIfJobFailed(context.Background(), &Job{
		FullMethod: "meta.MetaModuleOperation/Execute",
	}, nil)
}

func TestJobFailureMessageAndTerminalStatus(t *testing.T) {
	if jobFailureMessage(nil) != "" || jobFailureMessage("  boom  ") != "boom" {
		t.Fatal("string/nil message")
	}
	if jobFailureMessage(map[string]any{"message": "denied"}) != "denied" {
		t.Fatal("map message")
	}
	if jobFailureMessage(map[string]any{"error": "nope"}) != "nope" {
		t.Fatal("map error")
	}
	if jobFailureMessage(42) != "42" {
		t.Fatal("fallback message")
	}
	if !isTerminalModuleOpStatus("succeeded") || isTerminalModuleOpStatus("queued") {
		t.Fatal("terminal status")
	}
	if _, err := lookupModuleOpStatus(context.Background(), nil, "op"); err == nil {
		t.Fatal("expected missing session")
	}
}
