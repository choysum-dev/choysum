// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/module/artifact/pipeline"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	moduleorigin "github.com/choysum-dev/choysum/internal/module/origin"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func atomic100OpsManager(t *testing.T, bundleMode config.BundleMode) (*ModuleManager, *meta.Module) {
	t.Helper()
	manager, mod := planFailTestManager(t, "solo_hooks")
	if bundleMode != "" {
		runtimeScope, ok := manager.runtimeScope.(*moduleSourceSnapshotSyncTestScope)
		if !ok {
			t.Fatalf("scope type %T", manager.runtimeScope)
		}
		if runtimeScope.cfg.Compile == nil {
			runtimeScope.cfg.Compile = &config.CompileConfig{}
		}
		runtimeScope.cfg.Compile.BundleMode = string(bundleMode)
		manager.runtimeOptions = runtimeOptionsFromScope(runtimeScope)
	}
	return manager, mod
}

func fireInstallPipelineCallbacks(t *testing.T, stageCtx context.Context, cbs pipeline.Callbacks, rootName string) {
	t.Helper()
	if cbs.OnProgress != nil {
		for _, ev := range []pipeline.ProgressEvent{
			{Stage: pipeline.ProgressStageAppStageStarted, Total: 2},
			{Stage: pipeline.ProgressStageAppBuildStarted, App: "crm", Current: 1, Total: 2},
			{Stage: pipeline.ProgressStageAppGenerateStarted, App: "crm", Current: 1, Total: 2},
			{Stage: pipeline.ProgressStageBundlesBuildStarted},
			{Stage: pipeline.ProgressStageWebBuildStarted},
		} {
			cbs.OnProgress(ev)
		}
	}
	if cbs.OnInstallProgress != nil {
		cbs.OnInstallProgress(pipeline.ModuleInstallProgress{Stage: pipeline.ModuleInstallProgressStageStarted, Module: rootName, Current: 1, Total: 2})
		cbs.OnInstallProgress(pipeline.ModuleInstallProgress{Stage: pipeline.ModuleInstallProgressStageFailed, Module: rootName, Current: 1, Total: 2})
		cbs.OnInstallProgress(pipeline.ModuleInstallProgress{Stage: pipeline.ModuleInstallProgressStageCompleted, Module: rootName, Current: 2, Total: 2})
	}
	tmp := t.TempDir()
	if cbs.AppTargets != nil {
		_, targets, err := cbs.AppTargets("crm")
		if err != nil {
			t.Fatalf("AppTargets: %v", err)
		}
		if cbs.BuildBackendApp != nil {
			_ = cbs.BuildBackendApp(stageCtx, "crm", filepath.Join(tmp, "app"))
		}
		if cbs.GenerateApp != nil {
			_ = cbs.GenerateApp(stageCtx, "crm", targets, filepath.Join(tmp, "gen"))
		}
	}
	if cbs.BundlesTarget != nil {
		if _, err := cbs.BundlesTarget(); err != nil {
			t.Fatalf("BundlesTarget: %v", err)
		}
	}
	if cbs.BuildBackendBundles != nil {
		_ = cbs.BuildBackendBundles(stageCtx, filepath.Join(tmp, "bundles"), nil)
	}
	if cbs.WebTarget != nil {
		if _, err := cbs.WebTarget(); err != nil {
			t.Fatalf("WebTarget: %v", err)
		}
	}
	if cbs.GlobalWebBuild != nil {
		_ = cbs.GlobalWebBuild(stageCtx, filepath.Join(tmp, "web"))
	}
	if cbs.DistManifestTarget != nil {
		if p, err := cbs.DistManifestTarget(); err != nil || p == "" {
			t.Fatalf("DistManifestTarget = %q err=%v", p, err)
		}
	}
}

func fireUpgradePipelineCallbacks(t *testing.T, stageCtx context.Context, cbs pipeline.Callbacks, rootName string) {
	t.Helper()
	if cbs.OnProgress != nil {
		for _, ev := range []pipeline.ProgressEvent{
			{Stage: pipeline.ProgressStageModuleInstallStarted, Module: "dep", Current: 1, Total: 1},
			{Stage: pipeline.ProgressStageModuleInstallFailed, Module: "dep", Current: 1, Total: 1},
			{Stage: pipeline.ProgressStageModuleUpgradeStarted, Module: rootName, Current: 1, Total: 1},
			{Stage: pipeline.ProgressStageModuleUpgradeFailed, Module: rootName, Current: 1, Total: 1},
			{Stage: pipeline.ProgressStageAppStageStarted, Total: 1},
			{Stage: pipeline.ProgressStageAppBuildStarted, App: "crm", Current: 1, Total: 1},
			{Stage: pipeline.ProgressStageAppGenerateStarted, App: "crm", Current: 1, Total: 1},
			{Stage: pipeline.ProgressStageBundlesBuildStarted},
			{Stage: pipeline.ProgressStageWebBuildStarted},
		} {
			cbs.OnProgress(ev)
		}
	}
	fireInstallPipelineCallbacks(t, stageCtx, cbs, rootName)
}

func fireUninstallPipelineCallbacks(t *testing.T, stageCtx context.Context, cbs pipeline.Callbacks, rootName string) {
	t.Helper()
	if cbs.OnProgress != nil {
		cbs.OnProgress(pipeline.ProgressEvent{Stage: pipeline.ProgressStageModuleUninstallStarted, Module: rootName, Current: 1, Total: 1})
		cbs.OnProgress(pipeline.ProgressEvent{Stage: pipeline.ProgressStageModuleUninstallFailed, Module: rootName, Current: 1, Total: 1})
		for _, ev := range []pipeline.ProgressEvent{
			{Stage: pipeline.ProgressStageAppStageStarted, Total: 1},
			{Stage: pipeline.ProgressStageAppBuildStarted, App: "crm", Current: 1, Total: 1},
			{Stage: pipeline.ProgressStageAppGenerateStarted, App: "crm", Current: 1, Total: 1},
			{Stage: pipeline.ProgressStageBundlesBuildStarted},
			{Stage: pipeline.ProgressStageWebBuildStarted},
		} {
			cbs.OnProgress(ev)
		}
	}
	fireInstallPipelineCallbacks(t, stageCtx, cbs, rootName)
}

func stubPlanAndPipelineForInstall(t *testing.T, manager *ModuleManager, root *meta.Module, invoke func(pipeline.Callbacks, context.Context)) {
	t.Helper()
	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(ctx context.Context, op plan.OpType, rootMod *meta.Module, r plan.Resolver, opts ...plan.BuildOption) (plan.Plan, error) {
		time.Sleep(3 * time.Millisecond)
		if rep := planBuildPlanProgressReporterFromContext(ctx); rep != nil {
			rep(plan.BuildPlanProgress{Step: "resolve_dependencies", CurrentModule: "dep_a"})
			rep(plan.BuildPlanProgress{Step: "custom_step", CurrentModule: "dep_b", ResolvedModules: 2, ResolvedDependencies: 1})
			rep(plan.BuildPlanProgress{Step: "resolve_modules"})
			rep(plan.BuildPlanProgress{CurrentModule: "solo_only"})
		}
		return plan.Plan{Op: plan.OpInstall, ModuleOrder: []string{root.Name}, AffectedApps: []string{"crm"}}, nil
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })

	prevExec := executeModulePipeline
	executeModulePipeline = func(stageCtx context.Context, opPlan plan.Plan, rootMod *meta.Module, cbs pipeline.Callbacks) error {
		time.Sleep(3 * time.Millisecond)
		invoke(cbs, stageCtx)
		return nil
	}
	t.Cleanup(func() { executeModulePipeline = prevExec })

	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	root.Status = meta.ToInstall
	root.DependsStr = []byte(`[]`)
	if err := manager.runtimeScope.Session().Save(root).Error; err != nil {
		t.Fatalf("save root: %v", err)
	}
	if err := manager.Install(ctx, root.Name); err != nil {
		t.Fatalf("Install: %v", err)
	}
}

func planBuildPlanProgressReporterFromContext(ctx context.Context) func(plan.BuildPlanProgress) {
	return plan.BuildPlanProgressReporterFromContext(ctx)
}

func TestModuleManagerInstall_HeavyHooksStubPipelineApplicationMode(t *testing.T) {
	prevHBTh, prevHBIn := setModuleOpStageHeartbeatConfig(time.Millisecond, time.Millisecond)
	t.Cleanup(func() { setModuleOpStageHeartbeatConfig(prevHBTh, prevHBIn) })

	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	var logBuf bytes.Buffer
	if sc, ok := manager.runtimeScope.(*moduleSourceSnapshotSyncTestScope); ok {
		sc.logger = slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	}

	stubPlanAndPipelineForInstall(t, manager, root, func(cbs pipeline.Callbacks, stageCtx context.Context) {
		fireInstallPipelineCallbacks(t, stageCtx, cbs, root.Name)
	})
	out := logBuf.String()
	if !strings.Contains(out, `"msg":"module operation stage heartbeat"`) {
		t.Logf("install heartbeat log (non-fatal if fast machine): %s", out)
	}
}

func TestModuleManagerInstall_HeavyHooksStubPipelineBundleMode(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeBundle)
	stubPlanAndPipelineForInstall(t, manager, root, func(cbs pipeline.Callbacks, stageCtx context.Context) {
		fireInstallPipelineCallbacks(t, stageCtx, cbs, root.Name)
	})
}

func TestModuleManagerInstall_AlreadyInstalledSkips(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	root.Status = meta.Installed
	root.DependsStr = []byte(`[]`)
	if err := manager.runtimeScope.Session().Save(root).Error; err != nil {
		t.Fatalf("save: %v", err)
	}
	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	if err := manager.Install(ctx, root.Name); err != nil {
		t.Fatalf("Install: %v", err)
	}
}

func TestModuleManagerInstall_PrefetchOriginErrorPaths(t *testing.T) {
	manager, _ := planFailTestManager(t, "solo_err")
	manager.bootstrapOnce.Do(func() {})

	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{"other": {Name: "other"}})
	_, err := manager.resolveInstallModuleFromOrigin(ctx, "missing")
	if err == nil || !strings.Contains(err.Error(), "not prefetched") {
		t.Fatalf("prefetch miss: %v", err)
	}

	coord := &fastFailOriginCoordinator{resolveInstallErr: errors.New("resolve boom")}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return coord }
	if _, err := manager.resolveInstallModuleFromOrigin(context.Background(), "solo_err"); err == nil {
		t.Fatal("expected resolve error")
	}
	if _, err := manager.resolveInstallModuleFromOrigin(nil, "  "); err == nil {
		t.Fatal("empty name")
	}
}

func TestModuleManagerUpgrade_Uninstall_HeavyHooksStubPipeline(t *testing.T) {
	for _, op := range []struct {
		name string
		run  func(*ModuleManager, *meta.Module) error
		fire func(*testing.T, context.Context, pipeline.Callbacks, string)
	}{
		{
			name: "upgrade",
			run: func(m *ModuleManager, mod *meta.Module) error {
				return m.Upgrade(context.Background(), mod.Name)
			},
			fire: fireUpgradePipelineCallbacks,
		},
		{
			name: "uninstall",
			run: func(m *ModuleManager, mod *meta.Module) error {
				return m.Uninstall(context.Background(), mod.Name)
			},
			fire: fireUninstallPipelineCallbacks,
		},
	} {
		t.Run(op.name, func(t *testing.T) {
			manager, mod := atomic100OpsManager(t, config.BundleModeBundle)
			prevPlan := buildModuleOperationPlan
			buildModuleOperationPlan = func(ctx context.Context, opt plan.OpType, rootMod *meta.Module, r plan.Resolver, opts ...plan.BuildOption) (plan.Plan, error) {
				return plan.Plan{Op: opt, ModuleOrder: []string{mod.Name}, AffectedApps: []string{"crm"}, EnsureOrder: []string{"ensure_shell"}}, nil
			}
			t.Cleanup(func() { buildModuleOperationPlan = prevPlan })

			prevExec := executeModulePipeline
			executeModulePipeline = func(stageCtx context.Context, opPlan plan.Plan, rootMod *meta.Module, cbs pipeline.Callbacks) error {
				op.fire(t, stageCtx, cbs, mod.Name)
				return nil
			}
			t.Cleanup(func() { executeModulePipeline = prevExec })

			prevPhase := phaseEndModuleCandidates
			phaseEndModuleCandidates = func(plan.OpType, []string, []string, *opContext) []string {
				return []string{mod.Name, "ghost"}
			}
			t.Cleanup(func() { phaseEndModuleCandidates = prevPhase })

			if err := op.run(manager, mod); err != nil {
				t.Fatalf("%s: %v", op.name, err)
			}
		})
	}
}

func TestModuleManagerUpgrade_OriginRollbackAndCommitFailures(t *testing.T) {
	manager, mod := atomic100OpsManager(t, config.BundleModeApplication)
	rollbackSnap := moduleorigin.UpgradeSwitchSnapshotWithTestErrors(errors.New("rollback boom"), nil)
	prevSwitch := prepareUpgradeOriginSwitchFn
	prepareUpgradeOriginSwitchFn = func(m *ModuleManager, ctx context.Context, parsed moduleorigin.ParsedInput, moduleName, opid string) (*moduleorigin.UpgradeSwitchSnapshot, error) {
		return rollbackSnap, nil
	}
	t.Cleanup(func() { prepareUpgradeOriginSwitchFn = prevSwitch })

	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{}, errors.New("forced upgrade body failure")
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })

	err := manager.Upgrade(context.Background(), mod.Name)
	if err == nil || !strings.Contains(err.Error(), "rollback boom") {
		t.Fatalf("rollback wrapped = %v", err)
	}

	commitSnap := moduleorigin.UpgradeSwitchSnapshotWithTestErrors(nil, errors.New("commit boom"))
	prepareUpgradeOriginSwitchFn = func(m *ModuleManager, ctx context.Context, parsed moduleorigin.ParsedInput, moduleName, opid string) (*moduleorigin.UpgradeSwitchSnapshot, error) {
		return commitSnap, nil
	}
	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{Op: plan.OpUpgrade, ModuleOrder: []string{mod.Name}}, nil
	}
	prevExec := executeModulePipeline
	executeModulePipeline = func(context.Context, plan.Plan, *meta.Module, pipeline.Callbacks) error { return nil }
	t.Cleanup(func() { executeModulePipeline = prevExec })

	err = manager.Upgrade(context.Background(), mod.Name)
	if err == nil || !strings.Contains(err.Error(), "commit boom") {
		t.Fatalf("commit error = %v", err)
	}
}

func TestModuleManagerCodegenAndBuilderSeams(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Module{Name: "crm", ApplicationStr: "crm", Status: meta.Installed}).Error; err != nil {
		t.Fatal(err)
	}
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	manager.bootstrapOnce.Do(func() {})

	prevGen := newGrpcGeneratorForAppFn
	t.Cleanup(func() { newGrpcGeneratorForAppFn = prevGen })
	newGrpcGeneratorForAppFn = func(scope.Scope, *meta.Module) any { return struct{}{} }
	if err := manager.generateAppToDirs(context.Background(), "crm", pipeline.ModulesAppTargets{}, t.TempDir()); err == nil || !strings.Contains(err.Error(), "GenerateToTargetsCtx") {
		t.Fatalf("generator seam: %v", err)
	}

	prevBack := newBackendModuleBuilderForAppFn
	t.Cleanup(func() { newBackendModuleBuilderForAppFn = prevBack })
	newBackendModuleBuilderForAppFn = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) any { return struct{}{} }
	if err := db.Create(&meta.Module{Name: "crm_m", ApplicationStr: "crm", Status: meta.Installed, ServiceEntryPoint: "s.ts", Path: t.TempDir()}).Error; err != nil {
		t.Fatal(err)
	}
	if err := manager.buildBackendAppToDir(context.Background(), "crm", t.TempDir()); err == nil || !strings.Contains(err.Error(), "BundleToDirCtx") {
		t.Fatalf("backend builder seam: %v", err)
	}

	prevWeb := newWebModuleBuilderFn
	t.Cleanup(func() { newWebModuleBuilderFn = prevWeb })
	newWebModuleBuilderFn = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) any { return struct{}{} }
	webPath := filepath.Join(t.TempDir(), "web")
	if err := os.MkdirAll(webPath, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Module{Name: "web", Status: meta.Installed, WebEntryPoint: "w.ts", Path: webPath}).Error; err != nil {
		t.Fatal(err)
	}
	if err := manager.buildGlobalWebToDir(context.Background(), t.TempDir()); err == nil || !strings.Contains(err.Error(), "BuildToDirCtx") {
		t.Fatalf("web builder seam: %v", err)
	}
}

func TestModuleManagerBuildGlobalWebToDir_NoWebModule(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	manager.bootstrapOnce.Do(func() {})
	if err := manager.buildGlobalWebToDir(context.Background(), t.TempDir()); err != nil {
		t.Fatalf("no web: %v", err)
	}
}

func TestModuleManagerBootstrapMetaTablesHeartbeat(t *testing.T) {
	prevTh, prevIn := setMetaBootstrapHeartbeatConfig(time.Millisecond, time.Millisecond)
	t.Cleanup(func() { setMetaBootstrapHeartbeatConfig(prevTh, prevIn) })

	db := newModuleSourceSnapshotSyncDB(t)
	var logBuf bytes.Buffer
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	runtimeScope.logger = slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	manager := NewModuleManager(runtimeScope, nil)

	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(ctx context.Context, op plan.OpType, rootMod *meta.Module, r plan.Resolver, opts ...plan.BuildOption) (plan.Plan, error) {
		time.Sleep(3 * time.Millisecond)
		return plan.Plan{}, errors.New("stop after heartbeat")
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })

	mod := &meta.Module{Name: "solo_hb2", Version: "1.0.0", Status: meta.ToInstall, Path: t.TempDir(), DependsStr: []byte(`[]`)}
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{"solo_hb2": mod})
	_ = manager.Install(ctx, "solo_hb2")
	if !strings.Contains(logBuf.String(), `"msg":"meta base table bootstrap heartbeat"`) {
		t.Fatalf("missing bootstrap heartbeat: %s", logBuf.String())
	}
}

func TestModuleManagerWithModuleManagerLeaseEnsureMetaError(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	seedDuplicateLiveModelsForTest(t, db)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	err := manager.withModuleManagerLease(context.Background(), func() error { return nil })
	if err == nil || !strings.Contains(err.Error(), "unique index") {
		t.Fatalf("lease ensure meta: %v", err)
	}
}

func TestModuleOpCtxBinderInstallCycle(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, &moduleManagerNoopScriptExecutor{})
	manager.bootstrapOnce.Do(func() {})
	binder := moduleOpCtxBinder{m: manager, opCtx: newOpContext()}

	modA := &meta.Module{Name: "a", Status: meta.ToInstall, Version: "1", Path: t.TempDir()}
	_ = binder.opCtx.pushInstall("a")
	if err := binder.install(modA); err == nil || !strings.Contains(err.Error(), "cycle") {
		t.Fatalf("install cycle: %v", err)
	}
}

func TestModuleManagerWithCtxEnsureMetaFails(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	seedDuplicateLiveModelsForTest(t, db)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, &moduleManagerNoopScriptExecutor{})
	mod := &meta.Module{Name: "c", Status: meta.Installed, Version: "1", Path: t.TempDir()}
	if err := manager.uninstallWithCtx(mod, newOpContext()); err == nil || !strings.Contains(err.Error(), "unique index") {
		t.Fatalf("uninstall ensure meta: %v", err)
	}
	if err := manager.upgradeWithCtx(mod, newOpContext()); err == nil || !strings.Contains(err.Error(), "unique index") {
		t.Fatalf("upgrade ensure meta: %v", err)
	}
	if err := manager.installWithCtx(mod, newOpContext()); err == nil || !strings.Contains(err.Error(), "unique index") {
		t.Fatalf("install ensure meta: %v", err)
	}
}

func datatypesDepends(t *testing.T, deps ...string) []byte {
	t.Helper()
	raw, err := json.Marshal(deps)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestModuleManagerInstallBadDependsJSON(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	root.Status = meta.Installed
	root.DependsStr = []byte(`not-json`)
	if err := manager.runtimeScope.Session().Save(root).Error; err != nil {
		t.Fatal(err)
	}
	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	err := manager.Install(ctx, root.Name)
	if err == nil || !strings.Contains(err.Error(), "unmarshal depends") {
		t.Fatalf("bad depends: %v", err)
	}
}

func TestModuleManagerInstallRootModuleEmptyName(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	root.Name = "   "
	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{"x": root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{"x": root})
	err := manager.Install(ctx, "x")
	if err == nil || !strings.Contains(err.Error(), "resolved module name is empty") {
		t.Fatalf("empty resolved name: %v", err)
	}
}

func TestModuleManagerInstallNilOriginModule(t *testing.T) {
	manager, _ := atomic100OpsManager(t, config.BundleModeApplication)
	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{"ghost": nil}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{"ghost": nil})
	err := manager.Install(ctx, "ghost")
	if err == nil || !strings.Contains(err.Error(), "not found in origin") {
		t.Fatalf("nil origin mod: %v", err)
	}
}

func TestModuleManagerInstallPhaseEndLoadError(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{Op: plan.OpInstall, ModuleOrder: []string{root.Name}}, nil
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })
	prevPhase := phaseEndModuleCandidates
	phaseEndModuleCandidates = func(plan.OpType, []string, []string, *opContext) []string { return []string{root.Name} }
	t.Cleanup(func() { phaseEndModuleCandidates = prevPhase })

	prevExec := executeModulePipeline
	executeModulePipeline = func(context.Context, plan.Plan, *meta.Module, pipeline.Callbacks) error {
		sqlDB, err := manager.runtimeScope.Session().DB.DB()
		if err != nil {
			t.Fatal(err)
		}
		if err := sqlDB.Close(); err != nil {
			t.Fatal(err)
		}
		return nil
	}
	t.Cleanup(func() { executeModulePipeline = prevExec })
	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	if err := manager.runtimeScope.Session().Model(root).Update("status", meta.ToInstall).Error; err != nil {
		t.Fatal(err)
	}
	root.Status = meta.ToInstall
	root.DependsStr = []byte(`[]`)
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	err := manager.Install(ctx, root.Name)
	if err == nil || !strings.Contains(err.Error(), "error loading module") {
		t.Fatalf("phase end load: %v", err)
	}
}

func TestModuleManagerGenerateAppToDirsDBErrors(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	manager.bootstrapOnce.Do(func() {})
	if err := manager.generateAppToDirs(context.Background(), "crm", pipeline.ModulesAppTargets{}, t.TempDir()); err != nil {
		// not found returns nil
	}
	if err := db.Migrator().DropTable(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	err := manager.generateAppToDirs(context.Background(), "crm", pipeline.ModulesAppTargets{}, t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "error loading module for app") {
		t.Fatalf("query error: %v", err)
	}
}

func TestNewModuleManagerDefaultLockerFactory(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	m := NewModuleManager(runtimeScope, nil)
	if m.lockerFactory == nil || m.lockerFactory(runtimeScope) == nil {
		t.Fatal("expected default lease locker factory")
	}
}

func TestModuleManagerInstallPipelineFailureClearsSpinner(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	ctx, ticker := withProgressTicker(t)
	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{Op: plan.OpInstall, ModuleOrder: []string{root.Name}}, nil
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })
	prevExec := executeModulePipeline
	executeModulePipeline = func(context.Context, plan.Plan, *meta.Module, pipeline.Callbacks) error {
		return errors.New("pipeline boom")
	}
	t.Cleanup(func() { executeModulePipeline = prevExec })
	if err := manager.runtimeScope.Session().Model(root).Update("status", meta.ToInstall).Error; err != nil {
		t.Fatal(err)
	}
	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	root.Status = meta.ToInstall
	root.DependsStr = []byte(`[]`)
	ctx = WithPrefetchedInstallModules(ctx, map[string]*meta.Module{root.Name: root})
	err := manager.Install(ctx, root.Name)
	if err == nil || !strings.Contains(err.Error(), "pipeline boom") {
		t.Fatalf("pipeline err: %v", err)
	}
	if ticker.Message() != "" {
		t.Fatalf("spinner not cleared: %q", ticker.Message())
	}
}
