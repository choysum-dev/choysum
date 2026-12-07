// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestServiceUninstallTrimsNameAndRejectsEmpty(t *testing.T) {
	t.Parallel()
	runtimeScope := newLifecycleCommitTestScope(t)
	svc := NewService(runtimeScope, nil)

	if err := svc.Uninstall(context.Background(), UninstallRequest{Name: "   "}); err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("blank uninstall = %v", err)
	}
	if err := svc.Uninstall(context.Background(), UninstallRequest{Name: "  missing-module  "}); err == nil || !strings.Contains(err.Error(), "not found") {
		t.Fatalf("padded missing uninstall = %v", err)
	}
}

func TestModuleUninstallerValidateRejectsWrongStatus(t *testing.T) {
	t.Parallel()
	m := &moduleUninstaller{module: &meta.Module{Name: "demo", Status: meta.Uninstalled}}
	if err := m.validate(); err == nil || !strings.Contains(err.Error(), "not installed") {
		t.Fatalf("uninstalled validate = %v", err)
	}
	m.module.Status = meta.ToInstall
	if err := m.validate(); err == nil || !strings.Contains(err.Error(), "not installed") {
		t.Fatalf("to-install validate = %v", err)
	}
	m.module.Status = meta.Installed
	if err := m.validate(); err != nil {
		t.Fatalf("installed validate = %v", err)
	}
	m.module.Status = meta.ToUpgrade
	if err := m.validate(); err != nil {
		t.Fatalf("to-upgrade validate = %v", err)
	}
}

func TestLogUpgradeStepNilReceiver(t *testing.T) {
	t.Parallel()
	defer func() {
		if r := recover(); r != nil {
			t.Fatalf("nil receiver must be a no-op, panicked: %v", r)
		}
	}()
	(*moduleUpgrader)(nil).logUpgradeStep("demo", "prepare", time.Now())
}

func TestCheckModuleInstalledWithoutTable(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	installer := &moduleInstaller{
		runtimeScope: runtimeScope,
		module:       &meta.Module{Name: "ghost"},
	}
	if installer.checkModuleInstalled() {
		t.Fatal("missing module table must report not installed")
	}
}

func TestModuleOpLoggerNilFallback(t *testing.T) {
	t.Parallel()
	logger := moduleOpLogger(nil, "opid", plan.OpInstall, "demo")
	if logger == nil {
		t.Fatal("expected default logger")
	}
	user := moduleUserLogger(nil, "  ")
	if user == nil {
		t.Fatal("expected blank-module user logger")
	}
}
