// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"database/sql"
	"errors"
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

	emptyMsg := &modmeta.ModuleOperation{
		Action:     ops.ActionInstall,
		ModuleName: "auth",
		Status:     ops.StatusQueued,
		Phase:      ops.PhaseQueued,
	}
	if err := db.Create(emptyMsg).Error; err != nil {
		t.Fatal(err)
	}
	d.failModuleOpIfJobFailed(nil, &Job{
		Id:          "job-empty-msg",
		FullMethod:  "meta.MetaModuleOperation/Execute",
		PayloadJson: metaOpPayload(emptyMsg.Id.String),
	}, nil)
	var failedEmpty modmeta.ModuleOperation
	if err := db.Where("id = ?", emptyMsg.Id.String).Take(&failedEmpty).Error; err != nil {
		t.Fatal(err)
	}
	if failedEmpty.Status != ops.StatusFailed || failedEmpty.ErrorMessage != "module operation job failed" {
		t.Fatalf("empty message fallback = %#v", failedEmpty)
	}

	cancelledOp := &modmeta.ModuleOperation{
		Action:     ops.ActionInstall,
		ModuleName: "base",
		Status:     ops.StatusRunning,
		Phase:      ops.PhaseQueued,
	}
	if err := db.Create(cancelledOp).Error; err != nil {
		t.Fatal(err)
	}
	d.cancelModuleOpIfJobCancelled(nil, &Job{
		Id:          "job-cancel-op",
		FullMethod:  "meta.MetaModuleOperation/Execute",
		PayloadJson: metaOpPayload(cancelledOp.Id.String),
	}, "")
	var cancelledRow modmeta.ModuleOperation
	if err := db.Where("id = ?", cancelledOp.Id.String).Take(&cancelledRow).Error; err != nil {
		t.Fatal(err)
	}
	if cancelledRow.Status != ops.StatusCancelled || cancelledRow.ErrorMessage != "module operation job cancelled" {
		t.Fatalf("cancelled op = %#v", cancelledRow)
	}

	keptSuccess := &modmeta.ModuleOperation{
		Action:     ops.ActionInstall,
		ModuleName: "meta",
		Status:     ops.StatusSucceeded,
		Phase:      ops.PhaseDone,
	}
	if err := db.Create(keptSuccess).Error; err != nil {
		t.Fatal(err)
	}
	d.failModuleOpIfJobFailed(context.Background(), &Job{
		Id:          "job-keep-race",
		FullMethod:  "meta.MetaModuleOperation/Execute",
		PayloadJson: metaOpPayload(keptSuccess.Id.String),
	}, map[string]any{"message": "late fail"})
	var stillSucceeded modmeta.ModuleOperation
	if err := db.Where("id = ?", keptSuccess.Id.String).Take(&stillSucceeded).Error; err != nil {
		t.Fatal(err)
	}
	if stillSucceeded.Status != ops.StatusSucceeded {
		t.Fatalf("succeeded overwritten: %#v", stillSucceeded)
	}

	cancelledOpLive := &modmeta.ModuleOperation{
		Action:     ops.ActionInstall,
		ModuleName: "audit",
		Status:     ops.StatusQueued,
		Phase:      ops.PhaseQueued,
	}
	if err := db.Create(cancelledOpLive).Error; err != nil {
		t.Fatal(err)
	}
	cancelledCtx, cancel := context.WithCancel(context.Background())
	cancel()
	d.failModuleOpIfJobFailed(cancelledCtx, &Job{
		Id:          "job-cancelled-ctx",
		FullMethod:  "meta.MetaModuleOperation/Execute",
		PayloadJson: metaOpPayload(cancelledOpLive.Id.String),
	}, "gone")
	var afterCancel modmeta.ModuleOperation
	if err := db.Where("id = ?", cancelledOpLive.Id.String).Take(&afterCancel).Error; err != nil {
		t.Fatal(err)
	}
	if afterCancel.Status != ops.StatusFailed {
		t.Fatalf("cancelled context cleanup = %#v", afterCancel)
	}

	writeFail := &modmeta.ModuleOperation{
		Action:     ops.ActionInstall,
		ModuleName: "task",
		Status:     ops.StatusQueued,
		Phase:      ops.PhaseQueued,
	}
	if err := db.Create(writeFail).Error; err != nil {
		t.Fatal(err)
	}
	const failWrite = "block-module-op-write"
	if err := db.Callback().Update().Before("gorm:update").Register(failWrite, func(tx *gorm.DB) {
		_ = tx.AddError(errors.New("write blocked"))
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = db.Callback().Update().Remove(failWrite)
	})
	d.failModuleOpIfJobFailed(context.Background(), &Job{
		Id:          "job-write-fail",
		FullMethod:  "meta.MetaModuleOperation/Execute",
		PayloadJson: metaOpPayload(writeFail.Id.String),
	}, map[string]any{"message": "blocked"})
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
