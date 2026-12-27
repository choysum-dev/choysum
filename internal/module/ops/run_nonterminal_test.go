// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package ops

import (
	"context"
	"errors"
	"strings"
	"testing"

	"gorm.io/gorm"
)

func TestFailAndCancelIfNonTerminal(t *testing.T) {
	t.Parallel()

	var nilOps *Ops
	if err := nilOps.FailIfNonTerminal(nil, "x", "d", "c", "m"); err == nil || !strings.Contains(err.Error(), "nil host") {
		t.Fatalf("FailIfNonTerminal(nil) = %v", err)
	}

	db := newOpsTestDB(t)
	o := &Ops{Scope: newOpsTestScope(t, db), Events: &recordingBus{}, Resolver: &mapResolver{}}
	if err := o.FailIfNonTerminal(nil, " ", "d", "c", "m"); err == nil || !strings.Contains(err.Error(), "operation id") {
		t.Fatalf("empty id = %v", err)
	}
	if err := o.FailIfNonTerminal(context.Background(), "missing", "d", "c", "m"); err == nil {
		t.Fatal("missing operation should fail load")
	}

	queued, err := o.Plan(context.Background(), PlanRequest{ModuleName: "missing", Action: ActionInstall})
	if err != nil {
		t.Fatalf("Plan: %v", err)
	}
	if err := o.FailIfNonTerminal(nil, queued.Id, "task", "JOB_FAILED", "job failed"); err != nil {
		t.Fatalf("FailIfNonTerminal: %v", err)
	}
	row, err := o.loadOperation(context.Background(), queued.Id)
	if err != nil {
		t.Fatal(err)
	}
	if row.Status != StatusFailed || row.ErrorMessage != "job failed" {
		t.Fatalf("failed row = %#v", row)
	}
	if err := o.FailIfNonTerminal(context.Background(), queued.Id, "task", "JOB_FAILED", "again"); err != nil {
		t.Fatalf("terminal fail should no-op: %v", err)
	}

	running, err := o.Plan(context.Background(), PlanRequest{ModuleName: "core", Action: ActionInstall})
	if err != nil {
		t.Fatalf("Plan running: %v", err)
	}
	if err := db.Model(row).Where("id = ?", running.Id).Updates(map[string]any{"status": StatusSucceeded, "phase": PhaseDone}).Error; err != nil {
		// Plan for missing/core may fail uniqueness; create by updating the second plan row if present.
	}
	loaded, err := o.loadOperation(context.Background(), running.Id)
	if err != nil {
		t.Fatal(err)
	}
	loaded.Status = StatusSucceeded
	loaded.Phase = PhaseDone
	if err := db.Save(loaded).Error; err != nil {
		t.Fatal(err)
	}
	if err := o.FailIfNonTerminal(context.Background(), running.Id, "task", "JOB_FAILED", "late"); err != nil {
		t.Fatalf("succeeded should stay: %v", err)
	}
	kept, err := o.loadOperation(context.Background(), running.Id)
	if err != nil {
		t.Fatal(err)
	}
	if kept.Status != StatusSucceeded {
		t.Fatalf("succeeded overwritten: %#v", kept)
	}

	cancelPlan, err := o.Plan(context.Background(), PlanRequest{ModuleName: "web", Action: ActionInstall})
	if err != nil {
		t.Fatalf("Plan cancel: %v", err)
	}
	if err := o.CancelIfNonTerminal(context.Background(), cancelPlan.Id, "cancel requested"); err != nil {
		t.Fatalf("CancelIfNonTerminal: %v", err)
	}
	cancelled, err := o.loadOperation(context.Background(), cancelPlan.Id)
	if err != nil {
		t.Fatal(err)
	}
	if cancelled.Status != StatusCancelled {
		t.Fatalf("cancelled row = %#v", cancelled)
	}
	if !isTerminalOperationStatus("FAILED") || isTerminalOperationStatus("running") {
		t.Fatal("terminal status helper")
	}

	casPlan, err := o.Plan(context.Background(), PlanRequest{ModuleName: "task", Action: ActionInstall})
	if err != nil {
		t.Fatalf("Plan cas: %v", err)
	}
	const failCAS = "block-ops-nonterminal-cas"
	if err := db.Callback().Update().Before("gorm:update").Register(failCAS, func(tx *gorm.DB) {
		_ = tx.AddError(errors.New("cas blocked"))
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = db.Callback().Update().Remove(failCAS)
	})
	if err := o.FailIfNonTerminal(context.Background(), casPlan.Id, "task", "JOB_FAILED", "blocked"); err == nil || !strings.Contains(err.Error(), "cas blocked") {
		t.Fatalf("CAS err = %v", err)
	}
}
