// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"database/sql"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
)

func TestPrepareSystemUserForInstallWave_nilManager(t *testing.T) {
	if err := (*ModuleManager)(nil).prepareSystemUserForInstallWave(context.Background(), plan.Plan{}, nil); err != nil {
		t.Fatalf("nil manager: %v", err)
	}
}

func TestPrepareSystemUserForInstallWave_loadAuthError(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	manager := NewModuleManager(runtimeScope, &moduleManagerNoopScriptExecutor{})
	sqlDB, err := runtimeScope.Session().DB.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	err = manager.prepareSystemUserForInstallWave(context.Background(), plan.Plan{ModuleOrder: []string{"base"}}, nil)
	if err == nil {
		t.Fatal("expected Load auth error")
	}
}

func TestPrepareSystemUserForInstallWave_withoutAuthStillEnsuresUser(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	manager := NewModuleManager(runtimeScope, &moduleManagerNoopScriptExecutor{})
	if err := manager.prepareSystemUserForInstallWave(context.Background(), plan.Plan{ModuleOrder: []string{"base"}}, nil); err != nil {
		t.Fatalf("wave without auth: %v", err)
	}
}

func TestPrepareSystemUserForInstallWave_schemaFirstGuards(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	manager := NewModuleManager(runtimeScope, &moduleManagerNoopScriptExecutor{})

	auth := &meta.Module{
		Name: "auth", Version: "1.0.0", Status: meta.ToInstall,
		Path: t.TempDir(), ApplicationStr: "auth", DependsStr: []byte(`not-json`),
	}
	auth.Id = sql.NullString{String: xid.New().String(), Valid: true}

	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{"auth": auth})
	err := manager.prepareSystemUserForInstallWave(ctx, plan.Plan{ModuleOrder: []string{"", "ghost", "auth"}}, nil)
	if err == nil || !strings.Contains(err.Error(), "schema-first resolve ghost") {
		t.Fatalf("resolve error: %v", err)
	}

	err = manager.prepareSystemUserForInstallWave(ctx, plan.Plan{ModuleOrder: []string{"auth"}}, nil)
	if err == nil || !strings.Contains(err.Error(), "schema-first install auth") {
		t.Fatalf("install error: %v", err)
	}
}

func TestPrepareSystemUserForInstallWave_originNilModuleContinues(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	manager := NewModuleManager(runtimeScope, &moduleManagerNoopScriptExecutor{})
	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	err := manager.prepareSystemUserForInstallWave(context.Background(), plan.Plan{ModuleOrder: []string{"auth", "missing"}}, nil)
	if err != nil {
		t.Fatalf("nil origin module: %v", err)
	}
}

func TestModuleManagerInstall_prepareSystemUserError(t *testing.T) {
	manager, root := planFailTestManager(t, "solo_sysuser")
	root.Status = meta.ToInstall
	root.DependsStr = []byte(`[]`)
	if err := manager.runtimeScope.Session().Save(root).Error; err != nil {
		t.Fatal(err)
	}
	seedFailingSystemUserEnsure(t, manager.runtimeScope.Session())

	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{Op: plan.OpInstall, ModuleOrder: []string{root.Name}}, nil
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })

	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	err := manager.Install(ctx, root.Name)
	if err == nil {
		t.Fatal("expected prepareSystemUserForInstallWave error")
	}
}
