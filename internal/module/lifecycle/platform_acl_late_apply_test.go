// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/evolution/hooks"
	"github.com/choysum-dev/choysum/internal/module/evolution/scripts"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestApplyPlatformAclLateApply_skipsUntilAuthInstalled(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	if err := applyPlatformAclLateApply(runtimeScope, &moduleManagerNoopScriptExecutor{}, "base"); err != nil {
		t.Fatalf("skip before auth: %v", err)
	}
}

func TestApplyPlatformAclLateApply_requiresExecutorWhenAuthInstalled(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	if err := runtimeScope.Session().DB.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatalf("migrate module: %v", err)
	}
	if err := runtimeScope.Session().DB.Create(&meta.Module{Name: "auth", Status: meta.Installed}).Error; err != nil {
		t.Fatalf("seed auth: %v", err)
	}
	err := applyPlatformAclLateApply(runtimeScope, nil, "partner")
	if err == nil || !strings.Contains(err.Error(), "JS executor") {
		t.Fatalf("expected executor error, got %v", err)
	}
}

func TestApplyPlatformAclLateApply_noopEmptyModule(t *testing.T) {
	if err := applyPlatformAclLateApply(nil, nil, ""); err != nil {
		t.Fatalf("empty: %v", err)
	}
}

func TestFinalizeInstall_lateApplyError(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	prev := applyPlatformAclLateApplyFn
	applyPlatformAclLateApplyFn = func(scope.Scope, jsexecutor.ScriptExecutor, string) error {
		return errLateApplyForTest
	}
	t.Cleanup(func() { applyPlatformAclLateApplyFn = prev })

	installer := &moduleInstaller{
		module:        &meta.Module{Name: "demo", Path: t.TempDir()},
		runtimeScope:  runtimeScope,
		moduleManager: &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}},
		ctx:           newOpContext(),
	}
	err := installer.finalizeInstall(nil)
	if err == nil || !strings.Contains(err.Error(), "late-apply boom") {
		t.Fatalf("finalizeInstall late-apply: %v", err)
	}
}

var errLateApplyForTest = errString("late-apply boom")

type errString string

func (e errString) Error() string { return string(e) }

func TestModuleIsInstalled_missingTable(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	ok, err := moduleIsInstalled(runtimeScope, "auth")
	if err != nil {
		t.Fatalf("missing table: %v", err)
	}
	if ok {
		t.Fatal("expected auth not installed")
	}
}

func TestFinalizeUpgrade_lateApplyError(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	prevLate := applyPlatformAclLateApplyFn
	applyPlatformAclLateApplyFn = func(scope.Scope, jsexecutor.ScriptExecutor, string) error {
		return errLateApplyForTest
	}
	t.Cleanup(func() { applyPlatformAclLateApplyFn = prevLate })

	prevMig := newMigrationScriptRunner
	newMigrationScriptRunner = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, ...scripts.RunnerOption) migrationScriptRunner {
		return &stubMigrationRunner{}
	}
	t.Cleanup(func() { newMigrationScriptRunner = prevMig })
	prevHook := upgradeHooksNewRunner
	upgradeHooksNewRunner = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module) (*hooks.Runner, error) {
		return nil, nil
	}
	t.Cleanup(func() { upgradeHooksNewRunner = prevHook })

	upgrader := &moduleUpgrader{
		runtimeScope:  runtimeScope,
		module:        &meta.Module{Name: "demo", Path: t.TempDir(), Version: "1.1.0"},
		moduleManager: &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}},
	}
	err := upgrader.finalizeUpgrade(&meta.Module{Name: "demo", Version: "1.1.0"}, "1.0.0", nil)
	if err == nil || !strings.Contains(err.Error(), "late-apply boom") {
		t.Fatalf("finalizeUpgrade late-apply: %v", err)
	}
}

func TestApplyPlatformAclLateApplyFnHook(t *testing.T) {
	called := false
	prev := applyPlatformAclLateApplyFn
	applyPlatformAclLateApplyFn = func(_ scope.Scope, _ jsexecutor.ScriptExecutor, name string) error {
		called = name == "auth"
		return nil
	}
	t.Cleanup(func() { applyPlatformAclLateApplyFn = prev })
	if err := applyPlatformAclLateApplyFn(nil, nil, "auth"); err != nil {
		t.Fatal(err)
	}
	if !called {
		t.Fatal("expected hook")
	}
	_ = context.Background()
}
