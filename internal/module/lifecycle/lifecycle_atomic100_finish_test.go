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

	logutil "github.com/choysum-dev/choysum/internal/logger"
	"github.com/choysum-dev/choysum/internal/module/artifact/pipeline"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
)

type nilWithContextScope struct {
	scope.Scope
}

func (nilWithContextScope) WithContext(context.Context) scope.Scope { return nil }

func TestInstallModuleGuardsAndNilWithContextFallback(t *testing.T) {
	t.Parallel()
	if err := InstallModule(context.Background(), nil, nil, InstallModuleRequest{Input: "auth"}); err == nil || !strings.Contains(err.Error(), "scope is nil") {
		t.Fatalf("nil scope: %v", err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), nil)
	if err := InstallModule(nil, runtimeScope, nil, InstallModuleRequest{Input: "auth"}); err != nil {
		_ = err
	}
	if err := InstallModule(context.Background(), runtimeScope, nil, InstallModuleRequest{Input: "  "}); err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("empty input: %v", err)
	}

	prev := prepareInstallModules
	prepareInstallModules = func(context.Context, scope.Scope, string, ...Option) (*PrefetchedInstall, error) {
		return &PrefetchedInstall{RootName: "ok", Modules: map[string]*meta.Module{"ok": {Name: "ok"}}}, nil
	}
	t.Cleanup(func() { prepareInstallModules = prev })

	prevInstall := runInstallModuleService
	runInstallModuleService = func(scope.Scope, jsexecutor.ScriptExecutor, context.Context, InstallRequest, ...Option) error {
		return nil
	}
	t.Cleanup(func() { runInstallModuleService = prevInstall })

	err := InstallModule(context.Background(), nilWithContextScope{Scope: runtimeScope}, nil, InstallModuleRequest{Input: "ok"})
	if err != nil {
		t.Fatalf("nil WithContext fallback: %v", err)
	}
}

func TestPrepareInstallDelegatesToPrefetch(t *testing.T) {
	t.Parallel()
	modulesPath := t.TempDir()
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(modulesPath, db)
	coord := &countingPrefetchOriginCoordinator{
		modules: map[string]*meta.Module{"solo": {Name: "solo", Version: "1.0.0", Path: filepath.Join(modulesPath, "solo")}},
	}
	prevPlan := buildInstallPrefetchPlan
	buildInstallPrefetchPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{ModuleOrder: []string{"solo"}}, nil
	}
	t.Cleanup(func() { buildInstallPrefetchPlan = prevPlan })
	prefetched, err := PrepareInstall(context.Background(), runtimeScope, "solo", WithOriginCoordinatorFactory(func(scope.Scope) OriginCoordinator { return coord }))
	if err != nil || prefetched == nil || prefetched.RootName != "solo" {
		t.Fatalf("PrepareInstall: %#v err=%v", prefetched, err)
	}
}

func TestPrefetchInstallModules_ErrorBranches(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	manager.bootstrapOnce.Do(func() {})

	coord := &fastFailOriginCoordinator{resolveInstallErr: errors.New("fetch boom")}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return coord }
	if _, err := manager.PrefetchInstallModules(context.Background(), "solo"); err == nil {
		t.Fatal("expected fetch error")
	}

	coord.resolveInstallErr = nil
	coord.resolveInstallModule = &meta.Module{Name: "  "}
	if _, err := manager.PrefetchInstallModules(context.Background(), "solo"); err == nil || !strings.Contains(err.Error(), "resolved module name is empty") {
		t.Fatalf("empty resolved name: %v", err)
	}

	coord.resolveInstallModule = &meta.Module{Name: "solo", Version: "1.0.0"}
	prevPlan := buildInstallPrefetchPlan
	buildInstallPrefetchPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{}, errors.New("plan boom")
	}
	t.Cleanup(func() { buildInstallPrefetchPlan = prevPlan })
	if _, err := manager.PrefetchInstallModules(context.Background(), "solo"); err == nil || !strings.Contains(err.Error(), "build install plan") {
		t.Fatalf("plan error: %v", err)
	}

	buildInstallPrefetchPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{ModuleOrder: []string{"dep"}}, nil
	}
	coord.resolveInstallErr = errors.New("dep fetch boom")
	if _, err := manager.PrefetchInstallModules(context.Background(), "solo"); err == nil {
		t.Fatal("dep fetch error")
	}

	counting := &countingPrefetchOriginCoordinator{
		modules: map[string]*meta.Module{
			"solo": {Name: "solo", Version: "1.0.0", Path: t.TempDir()},
		},
	}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return counting }
	if _, err := manager.PrefetchInstallModules(context.Background(), "solo"); err == nil || !strings.Contains(err.Error(), "not found in origin") {
		t.Fatalf("missing dep mod: %v", err)
	}
}

func TestFetchInstallModuleFromOrigin_CoreMigrateAndEmptyName(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	manager.bootstrapOnce.Do(func() {})

	if _, err := manager.fetchInstallModuleFromOrigin(nil, "  "); err == nil {
		t.Fatal("empty name")
	}

	coord := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{
		"core": {Name: "core", Version: "1.0.0"},
	}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return coord }
	if _, err := manager.fetchInstallModuleFromOrigin(context.Background(), "core"); err != nil {
		t.Fatalf("core fetch: %v", err)
	}
}

func TestResolveUpgradeModuleFromOrigin_EnsureMetaFails(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	seedDuplicateLiveModelsForTest(t, db)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	if _, err := manager.resolveUpgradeModuleFromOrigin(context.Background(), "auth"); err == nil || !strings.Contains(err.Error(), "unique index") {
		t.Fatalf("ensure meta: %v", err)
	}
}

func TestBuildBackendBundlesToDir_CancelAndDBErrors(t *testing.T) {
	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	db := newModuleSourceSnapshotSyncDB(t)
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	if err := manager.buildBackendBundlesToDir(canceled, t.TempDir(), nil); err == nil {
		t.Fatal("canceled ctx")
	}

	db2 := newModuleSourceSnapshotSyncDB(t)
	if err := db2.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	manager2 := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db2), nil)
	manager2.bootstrapOnce.Do(func() {})
	if err := db2.Migrator().DropTable(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := manager2.buildBackendBundlesToDir(context.Background(), t.TempDir(), nil); err == nil || !strings.Contains(err.Error(), "loading installed modules") {
		t.Fatalf("installed query: %v", err)
	}

}

func TestBuildBackendBundlesToDir_WriteEntryError(t *testing.T) {
	prev := writeBackendBundleToDirFn
	writeBackendBundleToDirFn = func(context.Context, any, string) error { return nil }
	t.Cleanup(func() { writeBackendBundleToDirFn = prev })

	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	bundlesDir := filepath.Join(t.TempDir(), "ro", "bundles")
	if err := os.MkdirAll(filepath.Dir(bundlesDir), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bundlesDir, []byte("not-a-dir"), 0o644); err != nil {
		t.Fatal(err)
	}
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	manager.bootstrapOnce.Do(func() {})
	err := manager.buildBackendBundlesToDir(context.Background(), bundlesDir, nil)
	if err == nil || !strings.Contains(err.Error(), "create bundles entry dir") {
		t.Fatalf("mkdir entry dir: %v", err)
	}
}

func TestModuleUpgraderValidateAndResolveErrors(t *testing.T) {
	up := &moduleUpgrader{module: &meta.Module{Name: "x", Status: meta.Uninstalled}}
	if err := up.upgrade(); err == nil || !strings.Contains(err.Error(), "validating") {
		t.Fatalf("validate: %v", err)
	}

	runtimeScope := newLifecycleCommitTestScope(t)
	mod := &meta.Module{Name: "demo", Version: "1.0.0", Status: meta.Installed, Path: t.TempDir()}
	mod.Id.Valid = true
	up = &moduleUpgrader{
		runtimeScope: runtimeScope,
		module:       mod,
		moduleManager: &ModuleManager{
			runtimeScope:     runtimeScope,
			compilerExecutor: &moduleManagerNoopScriptExecutor{},
		},
		ctx: newOpContext(),
	}
	prev := resolveUpgradeModuleFromOriginFn
	resolveUpgradeModuleFromOriginFn = func(*ModuleManager, context.Context, string) (*meta.Module, error) {
		return nil, errors.New("resolve boom")
	}
	t.Cleanup(func() { resolveUpgradeModuleFromOriginFn = prev })
	if err := up.upgrade(); err == nil || !strings.Contains(err.Error(), "resolving module") {
		t.Fatalf("resolve: %v", err)
	}
}

func TestLogModuleOperationStepNilRuntimeScope(t *testing.T) {
	logModuleOperationStep(nil, newOpContext(), plan.OpInstall, "m", moduleStepSchema, time.Now())
}

func TestModuleManagerInstallStageHeartbeatAttrs(t *testing.T) {
	prevTh, prevIn := setModuleOpStageHeartbeatConfig(time.Millisecond, time.Millisecond)
	t.Cleanup(func() { setModuleOpStageHeartbeatConfig(prevTh, prevIn) })

	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	var logBuf bytes.Buffer
	if sc, ok := manager.runtimeScope.(*moduleSourceSnapshotSyncTestScope); ok {
		sc.logger = slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	}
	line := logutil.NewProgressLine(&bytes.Buffer{})
	ctx := logutil.WithProgressLine(context.Background(), line)

	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(ctx context.Context, op plan.OpType, rootMod *meta.Module, r plan.Resolver, opts ...plan.BuildOption) (plan.Plan, error) {
		time.Sleep(15 * time.Millisecond)
		if rep := plan.BuildPlanProgressReporterFromContext(ctx); rep != nil {
			rep(plan.BuildPlanProgress{
				Step:                 "resolve_web_build",
				CurrentModule:        "dep_mod",
				ResolvedModules:      3,
				ResolvedDependencies: 2,
			})
		}
		return plan.Plan{Op: plan.OpInstall, ModuleOrder: []string{root.Name}, AffectedApps: []string{"crm"}}, nil
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })

	prevExec := executeModulePipeline
	executeModulePipeline = func(context.Context, plan.Plan, *meta.Module, pipeline.Callbacks) error {
		time.Sleep(5 * time.Millisecond)
		return nil
	}
	t.Cleanup(func() { executeModulePipeline = prevExec })

	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	if err := manager.runtimeScope.Session().Model(root).Updates(map[string]any{"status": meta.ToInstall, "depends_str": []byte(`[]`)}).Error; err != nil {
		t.Fatal(err)
	}
	root.Status = meta.ToInstall
	root.DependsStr = []byte(`[]`)
	ctx = WithPrefetchedInstallModules(ctx, map[string]*meta.Module{root.Name: root})
	_ = manager.Install(ctx, root.Name)
	if !strings.Contains(logBuf.String(), `"msg":"module operation stage heartbeat"`) {
		t.Fatalf("missing heartbeat: %s", logBuf.String())
	}
}

func TestModuleManagerInstallIndexRefreshError(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{Op: plan.OpInstall, ModuleOrder: []string{root.Name}}, nil
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })
	prevExec := executeModulePipeline
	executeModulePipeline = func(context.Context, plan.Plan, *meta.Module, pipeline.Callbacks) error { return nil }
	t.Cleanup(func() { executeModulePipeline = prevExec })

	db := manager.runtimeScope.Session().DB
	if err := db.Callback().Create().Before("gorm:create").Register("deny_index_refresh", func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Schema != nil && tx.Statement.Schema.Table == (&modmeta.ModuleSourceSnapshot{}).TableName() {
			_ = tx.AddError(errors.New("forced index refresh failure"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Create().Remove("deny_index_refresh") })

	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	if err := manager.runtimeScope.Session().Model(root).Updates(map[string]any{"status": meta.ToInstall, "depends_str": []byte(`[]`)}).Error; err != nil {
		t.Fatal(err)
	}
	sc, ok := manager.runtimeScope.(*moduleSourceSnapshotSyncTestScope)
	if ok {
		_ = os.MkdirAll(filepath.Join(sc.cfg.ModulesPath, root.Name), 0o755)
	}
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	err := manager.Install(ctx, root.Name)
	if err == nil || !strings.Contains(err.Error(), "refresh module origin") {
		t.Fatalf("index refresh: %v", err)
	}
}

func TestInstallerRestoreSoftDeletedDBError(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	inst := &moduleInstaller{
		runtimeScope: runtimeScope,
		module:       &meta.Module{Name: "ghost"},
	}
	if err := db.Migrator().DropTable(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := inst.restoreModuleIfSoftDeleted(); err == nil || !strings.Contains(err.Error(), "checking existing module") {
		t.Fatalf("restore: %v", err)
	}
}

func TestInstallerCheckModuleInstalledWithDepsPreload(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	core := &meta.Module{Name: "core", Version: "1.0.0", Status: meta.Installed}
	depRaw, _ := json.Marshal([]string{"core"})
	auth := &meta.Module{Name: "auth", Version: "1.0.0", Status: meta.Installed, DependsStr: depRaw, Dependencies: []*meta.Module{core}}
	if err := db.Create(core).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(auth).Error; err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	inst := &moduleInstaller{runtimeScope: runtimeScope, module: auth}
	if !inst.checkModuleInstalled() {
		t.Fatal("expected installed")
	}
}
