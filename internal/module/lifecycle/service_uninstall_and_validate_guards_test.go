// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"bytes"
	"context"
	"log/slog"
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
	if moduleOpLogger(nil, "opid", plan.OpInstall, "demo") == nil {
		t.Fatal("nil logger must fall back to slog.Default")
	}
	if moduleUserLogger(nil, "  ") == nil {
		t.Fatal("nil user logger must fall back to slog.Default")
	}

	var buf bytes.Buffer
	base := slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	logger := moduleOpLogger(base, "opid-1", plan.OpInstall, "demo")
	logger.Info("probe")
	got := buf.String()
	for _, want := range []string{"opid=opid-1", "op=install", "module=demo"} {
		if !strings.Contains(got, want) {
			t.Fatalf("op logger missing %q in %q", want, got)
		}
	}

	buf.Reset()
	user := moduleUserLogger(base, "  ")
	user.Info("user-probe")
	userOut := buf.String()
	if !strings.Contains(userOut, "user-probe") {
		t.Fatalf("blank-module user logger missing message: %q", userOut)
	}
	if strings.Contains(userOut, "module=") {
		t.Fatalf("blank module must not attach module attr: %q", userOut)
	}
}
