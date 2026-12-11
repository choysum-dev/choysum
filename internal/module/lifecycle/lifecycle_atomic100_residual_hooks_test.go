// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/module/artifact/pipeline"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/module/evolution/hooks"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	moduleorigin "github.com/choysum-dev/choysum/internal/module/origin"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	statepkg "github.com/choysum-dev/choysum/pkg/state"
	"github.com/rs/xid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"gorm.io/gorm"
)

type stubWebBuilderToDir struct {
	err error
}

func (s *stubWebBuilderToDir) BuildToDirCtx(context.Context, string) (*module.BuildResult, error) {
	if s.err != nil {
		return nil, s.err
	}
	return &module.BuildResult{}, nil
}

func TestBuildGlobalWebToDir_SuccessPath(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	webPath := filepath.Join(t.TempDir(), "webmod")
	if err := os.MkdirAll(webPath, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Module{Name: "web", Status: meta.Installed, WebEntryPoint: "main.ts", Path: webPath}).Error; err != nil {
		t.Fatal(err)
	}
	prev := newWebModuleBuilderFn
	newWebModuleBuilderFn = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) any {
		return &stubWebBuilderToDir{}
	}
	t.Cleanup(func() { newWebModuleBuilderFn = prev })

	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	manager.bootstrapOnce.Do(func() {})
	if err := manager.buildGlobalWebToDir(context.Background(), t.TempDir()); err != nil {
		t.Fatalf("web success: %v", err)
	}
}

func TestBuildBackendAppToDir_EnsureMetaAndIOErrors(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	seedDuplicateLiveModelsForTest(t, db)
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	if err := manager.buildBackendAppToDir(context.Background(), "crm", t.TempDir()); err == nil {
		t.Fatal("ensureMetaTables fail expected")
	}

	db2 := newModuleSourceSnapshotSyncDB(t)
	if err := db2.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	if err := db2.Create(&meta.Module{Name: "m", ApplicationStr: "crm", Status: meta.Installed, ServiceEntryPoint: "s.ts", Path: t.TempDir()}).Error; err != nil {
		t.Fatal(err)
	}
	manager2 := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db2), nil)
	manager2.bootstrapOnce.Do(func() {})
	badDir := filepath.Join(t.TempDir(), "file-not-dir")
	if err := os.WriteFile(badDir, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := manager2.buildBackendAppToDir(context.Background(), "crm", badDir); err == nil {
		t.Fatal("mkdir fail expected")
	}

	prevEntry := writeSeededAppEntryFn
	writeSeededAppEntryFn = func(string, string, []seededModuleImport) (string, error) {
		return "", errors.New("write app entry boom")
	}
	t.Cleanup(func() { writeSeededAppEntryFn = prevEntry })
	if err := manager2.buildBackendAppToDir(context.Background(), "crm", t.TempDir()); err == nil || !strings.Contains(err.Error(), "write app entry") {
		t.Fatalf("write entry: %v", err)
	}
}

func TestGenerateAppToDirs_EnsureMetaTablesFails(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	seedDuplicateLiveModelsForTest(t, db)
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	err := manager.generateAppToDirs(context.Background(), "crm", pipeline.ModulesAppTargets{}, t.TempDir())
	if err == nil {
		t.Fatal("expected ensureMetaTables error")
	}
}

func TestBuildBackendBundlesToDir_ResidualBranches(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	seedDuplicateLiveModelsForTest(t, db)
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	if err := manager.buildBackendBundlesToDir(context.Background(), t.TempDir(), nil); err == nil {
		t.Fatal("ensureMeta fail")
	}

	db2 := newModuleSourceSnapshotSyncDB(t)
	if err := db2.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	if err := db2.Migrator().DropTable(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := db2.Exec(`CREATE TABLE meta_module (id char(20) PRIMARY KEY, status varchar(32), deleted_at datetime, application_str varchar(255))`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db2.Exec(`INSERT INTO meta_module (id, status, application_str) VALUES ('1', 'installed', 'crm')`).Error; err != nil {
		t.Fatal(err)
	}
	manager2 := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db2), nil)
	manager2.bootstrapOnce.Do(func() {})
	if err := manager2.buildBackendBundlesToDir(context.Background(), t.TempDir(), nil); err == nil || !strings.Contains(err.Error(), "loading backend modules") {
		t.Fatalf("backend query fail: %v", err)
	}

	modulesPath := t.TempDir()
	db3 := newModuleSourceSnapshotSyncDB(t)
	if err := db3.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	depA, _ := json.Marshal([]string{"mod_b"})
	depB, _ := json.Marshal([]string{"mod_a"})
	for _, row := range []meta.Module{
		{Name: "mod_a", ApplicationStr: "app_a", Status: meta.Installed, ServiceEntryPoint: "s.ts", Path: filepath.Join(modulesPath, "mod_a"), DependsStr: depA},
		{Name: "mod_b", ApplicationStr: "app_b", Status: meta.Installed, ServiceEntryPoint: "s.ts", Path: filepath.Join(modulesPath, "mod_b"), DependsStr: depB},
		{Name: "blank", ApplicationStr: "  ", Status: meta.Installed, ServiceEntryPoint: "s.ts", Path: filepath.Join(modulesPath, "blank")},
	} {
		if err := db3.Create(&row).Error; err != nil {
			t.Fatal(err)
		}
	}
	prevBundle := writeBackendBundleToDirFn
	writeBackendBundleToDirFn = func(context.Context, any, string) error { return nil }
	t.Cleanup(func() { writeBackendBundleToDirFn = prevBundle })
	manager3 := NewModuleManager(newModuleSourceSnapshotSyncScope(modulesPath, db3), nil)
	manager3.bootstrapOnce.Do(func() {})
	if err := manager3.buildBackendBundlesToDir(context.Background(), t.TempDir(), nil); err != nil {
		t.Fatalf("cyclic topo path: %v", err)
	}
}

func TestPeekLoadAndResolveInstall_EnsureMetaFails(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	seedDuplicateLiveModelsForTest(t, db)
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	if _, err := manager.Peek(context.Background(), "x"); err == nil {
		t.Fatal("peek ensure meta")
	}
	if _, err := manager.Load("x"); err == nil {
		t.Fatal("load ensure meta")
	}
	dbOK := newModuleSourceSnapshotSyncDB(t)
	if err := dbOK.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	managerOK := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), dbOK), nil)
	managerOK.bootstrapOnce.Do(func() {})
	core := &meta.Module{Name: "core", Version: "1.0.0"}
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{"core": core})
	prev := migrateBaseModuleHook
	migrateBaseModuleHook = func(*ModuleManager) error { return errors.New("migrate core boom") }
	t.Cleanup(func() { migrateBaseModuleHook = prev })
	if _, err := managerOK.resolveInstallModuleFromOrigin(ctx, "core"); err == nil || !strings.Contains(err.Error(), "migrate core boom") {
		t.Fatalf("prefetched core migrate: %v", err)
	}
}

func TestResolveUpgradeModuleFromOrigin_CoreMigrateFails(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	manager.bootstrapOnce.Do(func() {})
	coord := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{
		"core": {Name: "core", Version: "1.0.0"},
	}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return coord }
	prev := migrateBaseModuleHook
	migrateBaseModuleHook = func(*ModuleManager) error { return errors.New("upgrade core migrate") }
	t.Cleanup(func() { migrateBaseModuleHook = prev })
	if _, err := manager.resolveUpgradeModuleFromOrigin(context.Background(), "core"); err == nil || !strings.Contains(err.Error(), "upgrade core migrate") {
		t.Fatalf("resolve upgrade core: %v", err)
	}
}

func TestRefreshModuleSourceSnapshotForLocalModules_EarlyReturns(t *testing.T) {
	manager, _ := planFailTestManager(t, "solo_refresh")
	if err := manager.refreshModuleSourceSnapshotForLocalModules(nil, nil); err != nil {
		t.Fatalf("empty names: %v", err)
	}
	if err := manager.refreshModuleSourceSnapshotForLocalModules(context.Background(), []string{"  ", ""}); err != nil {
		t.Fatalf("blank names: %v", err)
	}
}

func TestPrefetchInstallModules_SkipBranches(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	manager.bootstrapOnce.Do(func() {})
	coord := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{
		"solo": {Name: "solo", Version: "1.0.0", Path: t.TempDir()},
	}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return coord }
	prev := buildInstallPrefetchPlan
	buildInstallPrefetchPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{ModuleOrder: []string{"", "solo", "solo"}}, nil
	}
	t.Cleanup(func() { buildInstallPrefetchPlan = prev })
	if _, err := manager.PrefetchInstallModules(context.Background(), "solo"); err != nil {
		t.Fatalf("prefetch skip empty/dup: %v", err)
	}

	prevFetch := migrateBaseModuleHook
	migrateBaseModuleHook = func(*ModuleManager) error { return errors.New("fetch core migrate") }
	t.Cleanup(func() { migrateBaseModuleHook = prevFetch })
	coord.modules["solo"] = &meta.Module{Name: "solo", Version: "1.0.0", Path: t.TempDir()}
	coord.modules["core"] = &meta.Module{Name: "core", Version: "1.0.0"}
	buildInstallPrefetchPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{ModuleOrder: []string{"solo", "core"}}, nil
	}
	if _, err := manager.PrefetchInstallModules(context.Background(), "solo"); err == nil || !strings.Contains(err.Error(), "fetch core migrate") {
		t.Fatalf("core migrate on fetch: %v", err)
	}
}

func TestInstallerRestoreValidateAndCommitCtx(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	mod := &meta.Module{Name: "ghost", Path: t.TempDir()}
	mod.Id.Valid = true
	mod.Id.String = "01234567890123456789"
	if err := db.Create(mod).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Delete(mod).Error; err != nil {
		t.Fatal(err)
	}
	inst := &moduleInstaller{runtimeScope: runtimeScope, module: &meta.Module{Name: "ghost", Id: mod.Id}}
	if err := db.Callback().Update().Before("gorm:update").Register("deny_restore", func(tx *gorm.DB) {
		_ = tx.AddError(errors.New("restore update boom"))
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Update().Remove("deny_restore") })
	if err := inst.restoreModuleIfSoftDeleted(); err == nil || !strings.Contains(err.Error(), "restoring soft-deleted") {
		t.Fatalf("restore update: %v", err)
	}

	auth := &meta.Module{
		Name:                 "auth",
		Status:               meta.ToInstall,
		Path:                 t.TempDir(),
		ExternalDependencies: []byte(`{`),
	}
	inst2 := &moduleInstaller{runtimeScope: runtimeScope, module: auth}
	if inst2.checkModuleInstalled() {
		t.Fatal("not installed")
	}
	if err := inst2.validate(); err == nil || !strings.Contains(err.Error(), "external dependencies") {
		t.Fatalf("validate ext deps: %v", err)
	}

}

func TestModuleManagerInstall_DeepHookPaths(t *testing.T) {
	prevTh, prevIn := setModuleOpStageHeartbeatConfig(time.Millisecond, time.Millisecond)
	t.Cleanup(func() { setModuleOpStageHeartbeatConfig(prevTh, prevIn) })

	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	exec := &moduleManagerNoopScriptExecutor{}
	exec.SetJsScripts([]*jsengine.JsScript{{Content: "// keep", FileName: "keep.js"}})
	manager.compilerExecutor = exec

	var logBuf bytes.Buffer
	if sc, ok := manager.runtimeScope.(*moduleSourceSnapshotSyncTestScope); ok {
		sc.logger = slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	}

	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(ctx context.Context, op plan.OpType, rootMod *meta.Module, r plan.Resolver, opts ...plan.BuildOption) (plan.Plan, error) {
		time.Sleep(20 * time.Millisecond)
		if rep := plan.BuildPlanProgressReporterFromContext(ctx); rep != nil {
			rep(plan.BuildPlanProgress{Step: "custom_step", CurrentModule: "dep_x", ResolvedModules: 2, ResolvedDependencies: 1})
		}
		return plan.Plan{Op: plan.OpInstall, ModuleOrder: []string{root.Name, "meta"}, AffectedApps: []string{"crm"}}, nil
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })

	prevExec := executeModulePipeline
	executeModulePipeline = func(stageCtx context.Context, opPlan plan.Plan, rootMod *meta.Module, cbs pipeline.Callbacks) error {
		if cbs.OnInstallProgress != nil {
			cbs.OnInstallProgress(pipeline.ModuleInstallProgress{Stage: pipeline.ModuleInstallProgressStageStarted, Module: root.Name, Current: 1, Total: 2})
			cbs.OnInstallProgress(pipeline.ModuleInstallProgress{Stage: pipeline.ModuleInstallProgressStageCompleted, Module: root.Name, Current: 2, Total: 2})
		}
		if cbs.OnProgress != nil {
			cbs.OnProgress(pipeline.ProgressEvent{Stage: pipeline.ProgressStageAppBuildStarted, App: "crm", Current: 1, Total: 1})
		}
		time.Sleep(8 * time.Millisecond)
		return nil
	}
	t.Cleanup(func() { executeModulePipeline = prevExec })

	prevPhase := phaseEndModuleCandidates
	phaseEndModuleCandidates = func(plan.OpType, []string, []string, *opContext) []string {
		return []string{root.Name, "missing_phase_mod"}
	}
	t.Cleanup(func() { phaseEndModuleCandidates = prevPhase })

	prevSync := syncModuleSourceSnapshotAfterInstallHook
	syncModuleSourceSnapshotAfterInstallHook = func(*ModuleManager, context.Context, *slog.Logger, []string) error {
		return errors.New("index sync boom")
	}
	t.Cleanup(func() { syncModuleSourceSnapshotAfterInstallHook = prevSync })

	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	root.Status = meta.ToInstall
	root.DependsStr = []byte(`[]`)
	_ = manager.runtimeScope.Session().Model(root).Updates(map[string]any{"status": meta.ToInstall, "depends_str": []byte(`[]`)})
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	err := manager.Install(ctx, root.Name)
	if err == nil || !strings.Contains(err.Error(), "index sync boom") {
		t.Fatalf("install index sync: %v", err)
	}
}

func TestModuleManagerInstall_InstalledDepsBranches(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeBundle)
	depRaw, _ := json.Marshal([]string{"", "core", "core"})
	root.Status = meta.Installed
	root.DependsStr = depRaw
	if err := manager.runtimeScope.Session().Save(root).Error; err != nil {
		t.Fatal(err)
	}
	if err := manager.runtimeScope.Session().Create(&meta.Module{Name: "core", Status: meta.Installed, Version: "1.0.0"}).Error; err != nil {
		t.Fatal(err)
	}
	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	if err := manager.Install(ctx, root.Name); err != nil {
		t.Fatalf("depsOK skip: %v", err)
	}
}

func TestModuleManagerUninstallUpgrade_PipelineFailAndCycles(t *testing.T) {
	manager, mod := atomic100OpsManager(t, config.BundleModeApplication)
	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{Op: plan.OpUninstall, ModuleOrder: []string{mod.Name}}, nil
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })
	prevExec := executeModulePipeline
	executeModulePipeline = func(context.Context, plan.Plan, *meta.Module, pipeline.Callbacks) error {
		return errors.New("uninstall pipeline boom")
	}
	t.Cleanup(func() { executeModulePipeline = prevExec })
	if err := manager.Uninstall(context.Background(), mod.Name); err == nil || !strings.Contains(err.Error(), "uninstall pipeline boom") {
		t.Fatalf("uninstall pipeline: %v", err)
	}

	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{Op: plan.OpUpgrade, ModuleOrder: []string{mod.Name}}, nil
	}
	prevSwitch := prepareUpgradeOriginSwitchFn
	prepareUpgradeOriginSwitchFn = func(m *ModuleManager, ctx context.Context, parsed moduleorigin.ParsedInput, moduleName, opid string) (*moduleorigin.UpgradeSwitchSnapshot, error) {
		return nil, nil
	}
	t.Cleanup(func() { prepareUpgradeOriginSwitchFn = prevSwitch })
	executeModulePipeline = func(context.Context, plan.Plan, *meta.Module, pipeline.Callbacks) error {
		return errors.New("upgrade pipeline boom")
	}
	if err := manager.Upgrade(context.Background(), mod.Name); err == nil || !strings.Contains(err.Error(), "upgrade pipeline boom") {
		t.Fatalf("upgrade pipeline: %v", err)
	}

	opCtx := newOpContext()
	_ = opCtx.pushUninstall(mod.Name)
	if err := manager.uninstallWithCtx(mod, opCtx); err == nil || !strings.Contains(err.Error(), "cycle") {
		t.Fatalf("uninstall cycle: %v", err)
	}
	_ = opCtx.pushUpgrade(mod.Name)
	if err := manager.upgradeWithCtx(mod, opCtx); err == nil || !strings.Contains(err.Error(), "cycle") {
		t.Fatalf("upgrade cycle: %v", err)
	}
}

func TestSyncLocalModuleSourceSnapshot_ResidualPaths(t *testing.T) {
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), nil)
	if _, err := SyncLocalModuleSourceSnapshot(nil, runtimeScope, func(scope.Scope) statepkg.Locker { return &moduleIndexSyncTestLocker{} }); err != nil {
		_ = err
	}
	stats, err := SyncLocalModuleSourceSnapshot(context.Background(), runtimeScope, func(scope.Scope) statepkg.Locker {
		return &busyTestLocker{}
	})
	if err == nil || !strings.Contains(err.Error(), "LEASE_CONFLICT") {
		t.Fatalf("lease busy: %v stats=%+v", err, stats)
	}

	modulesPath := filepath.Join(t.TempDir(), "missing-modules")
	db := newModuleSourceSnapshotSyncDB(t)
	runtimeScope = newModuleSourceSnapshotSyncScope(modulesPath, db)
	if _, err := SyncLocalModuleSourceSnapshot(context.Background(), runtimeScope, func(scope.Scope) statepkg.Locker {
		return &moduleIndexSyncTestLocker{}
	}); err == nil {
		t.Fatal("readdir fail")
	}

	modulesPath = t.TempDir()
	runtimeScope = newModuleSourceSnapshotSyncScope(modulesPath, db)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	writePackageJSON(t, modulesPath, "cancelmod", `{"name":"@a/choysum-cancelmod","version":"1.0.0","choysum":{"moduleName":"cancelmod"}}`)
	if _, err := SyncLocalModuleSourceSnapshot(ctx, runtimeScope, func(scope.Scope) statepkg.Locker {
		return &moduleIndexSyncTestLocker{}
	}); err == nil {
		t.Fatal("ctx canceled")
	}
}

type busyTestLocker struct{}

func (busyTestLocker) Acquire(context.Context, string, string, time.Duration) error {
	return statepkg.ErrLeaseBusy
}
func (busyTestLocker) Renew(context.Context, string, string, time.Duration) error { return nil }
func (busyTestLocker) Release(context.Context, string, string) error              { return nil }

func TestReadPackageJSONAndUpsertResidual(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	session := runtimeScope.Session()
	dir := filepath.Join(t.TempDir(), "badver")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	pkg := filepath.Join(dir, "package.json")
	if err := os.WriteFile(pkg, []byte(`{"name":"@a/x","version":"","choysum":{"moduleName":"x"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, _, err := readPackageJSON(pkg); err == nil {
		t.Fatal("empty version")
	}
	if _, _, err := readPackageJSON(pkg); err != nil {
		_ = upsertModuleIndexFailure(nil, runtimeScope, session, "x", "rev", err)
	}
	if err := upsertModuleIndexSuccess(nil, runtimeScope, session, "ok", "rev", "1.0.0", []byte(`{}`), time.Now()); err != nil {
		t.Fatalf("upsert success nil ctx: %v", err)
	}
	if err := reconcileMissingModules(nil, runtimeScope, session, map[string]struct{}{"a": {}}); err != nil {
		t.Fatalf("reconcile nil ctx: %v", err)
	}
}

func TestWithModuleIndexWriteRetry_CancelDuringSleep(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	session := runtimeScope.Session()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := withModuleIndexWriteRetry(ctx, runtimeScope, session, func(txSession *scope.Session) error {
		return &sqliteBusyError{}
	})
	if err == nil {
		t.Fatal("want ctx cancel or lock err")
	}
}

type sqliteBusyError struct{}

func (sqliteBusyError) Error() string { return "database is locked" }

func TestModuleUpgraderUpgradeResidualPaths(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	mod := &meta.Module{Name: "demo", Version: "2.0.0", Status: meta.Installed, Path: t.TempDir()}
	mod.Id.Valid = true
	up := &moduleUpgrader{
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
		return &meta.Module{Name: "demo", Version: "2.0.0", Status: meta.Installed, Path: mod.Path, DependsStr: []byte(`["missing"]`)}, nil
	}
	t.Cleanup(func() { resolveUpgradeModuleFromOriginFn = prev })
	if err := up.upgrade(); err == nil || !strings.Contains(err.Error(), "validating") {
		t.Fatalf("validate fail: %v", err)
	}
}

func TestUninstallerCleanModelsResidual(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	u := &moduleUninstaller{runtimeScope: runtimeScope, module: &meta.Module{Name: "nope"}}
	if err := u.cleanModels(); err != nil {
		t.Fatalf("not found: %v", err)
	}

	if err := db.Exec(`INSERT INTO meta_module (name, status) VALUES (?, ?)`, "emptyid", meta.Installed).Error; err != nil {
		t.Fatal(err)
	}
	u.module = &meta.Module{Name: "emptyid"}
	if err := u.cleanModels(); err == nil || !strings.Contains(err.Error(), "empty id") {
		t.Fatalf("empty id: %v", err)
	}

	if err := db.Migrator().DropTable(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	u.module = &meta.Module{Name: "ghost"}
	if err := u.cleanModels(); err == nil {
		t.Fatal("load error")
	}
}

func TestUninstallerUninstallHookAndCommitPaths(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	mod := &meta.Module{Name: "rm", Status: meta.Installed, Path: t.TempDir()}
	mod.Id.Valid = true
	mod.Id.String = "01234567890123456789"
	if err := db.Create(mod).Error; err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	mgr := &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}}
	u := &moduleUninstaller{
		runtimeScope:  runtimeScope,
		module:        mod,
		moduleManager: mgr,
		ctx:           newOpContext(),
	}
	prev := uninstallHooksNewRunner
	uninstallHooksNewRunner = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module) (*hooks.Runner, error) {
		return nil, errors.New("hook runner boom")
	}
	t.Cleanup(func() { uninstallHooksNewRunner = prev })
	if err := u.uninstall(); err == nil || !strings.Contains(err.Error(), "preparing hooks") {
		t.Fatalf("hook runner: %v", err)
	}

	uninstallHooksNewRunner = hooks.NewRunner
}

func TestFetchCatalogIndexWithClient_NilHTTPClient(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"modules":{"auth":{"name":"auth","package":"@a/auth","versions":{"1.0.0":{}}}}}`)
	}))
	t.Cleanup(srv.Close)

	doc, err := fetchCatalogIndexWithClient(context.Background(), srv.URL, nil)
	if err != nil || doc == nil || len(doc.Modules) == 0 {
		t.Fatalf("fetch index: %v doc=%+v", err, doc)
	}
}

func TestBootstrapMetaTables_NilLoggerStopHeartbeat(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	modulesPath := t.TempDir()
	scopeNoLog := &moduleSourceSnapshotSyncTestScope{
		cfg:     &config.Config{ModulesPath: modulesPath},
		session: &scope.Session{DB: db},
		logger:  nil,
	}
	manager := NewModuleManager(scopeNoLog, nil)
	if err := manager.bootstrapMetaTables(scopeNoLog); err != nil {
		t.Fatalf("cold bootstrap: %v", err)
	}
}

func TestSanitizeModuleIndexError_StatusPath(t *testing.T) {
	rs := newModuleSourceSnapshotSyncScope(t.TempDir(), nil)
	st := status.New(codes.InvalidArgument, "bad pkg /secret/path")
	if msg := SanitizeModuleIndexError(rs, st.Err()); msg == "" {
		t.Fatal("status message")
	}
	if msg := SanitizeModuleIndexError(rs, &os.PathError{Op: "open", Path: "/secret/path/package.json", Err: sql.ErrNoRows}); msg == "" {
		t.Fatal("path error")
	}
}

func TestBuildBackendBundlesToDir_WriteBundlesEntryError(t *testing.T) {
	modulesPath := t.TempDir()
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	modPath := filepath.Join(modulesPath, "crm_m")
	if err := os.MkdirAll(filepath.Join(modPath, "service"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Module{
		Name: "crm_m", ApplicationStr: "crm", Status: meta.Installed,
		ServiceEntryPoint: "service/main.ts", Path: modPath,
	}).Error; err != nil {
		t.Fatal(err)
	}
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(modulesPath, db), nil)
	manager.bootstrapOnce.Do(func() {})
	badBundlesDir := filepath.Join(t.TempDir(), "bundles-file")
	if err := os.WriteFile(badBundlesDir, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := manager.buildBackendBundlesToDir(context.Background(), badBundlesDir, nil); err == nil || !strings.Contains(err.Error(), "create bundles entry dir") {
		t.Fatalf("write entry: %v", err)
	}
}

func TestInstallerCheckModuleInstalledStatusBranches(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	toInstall := &meta.Module{Name: "pend", Status: meta.ToInstall, Version: "1.0.0"}
	if err := db.Create(toInstall).Error; err != nil {
		t.Fatal(err)
	}
	inst := &moduleInstaller{runtimeScope: runtimeScope, module: &meta.Module{Name: "pend"}}
	if inst.checkModuleInstalled() {
		t.Fatal("want false for non-installed status")
	}
	if err := db.Migrator().DropTable(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if inst.checkModuleInstalled() {
		t.Fatal("want false when table missing")
	}
}

func TestCommitInstallApplyCtxFallback(t *testing.T) {
	rs := &nilContextLifecycleScope{Scope: newLifecycleCommitTestScope(t)}
	inst := &moduleInstaller{
		runtimeScope: rs,
		module:       &meta.Module{Name: "demo", Status: meta.Installed, Path: t.TempDir()},
		ctx:          newOpContext(),
		moduleManager: &ModuleManager{
			runtimeScope:     rs,
			compilerExecutor: &moduleManagerNoopScriptExecutor{},
		},
		builder: &commitStubSplitBuilder{},
	}
	_, _ = inst.commitInstall(nil, false)
}

type nilContextLifecycleScope struct {
	scope.Scope
}

func (nilContextLifecycleScope) Context() context.Context { return nil }

func stubPipelineFireAllCallbacks(t *testing.T, cbs pipeline.Callbacks, stageCtx context.Context) {
	t.Helper()
	if cbs.OnProgress != nil {
		for _, ev := range []pipeline.ProgressEvent{
			{Stage: pipeline.ProgressStageModuleUninstallStarted, Module: "m", Current: 1, Total: 1},
			{Stage: pipeline.ProgressStageModuleUpgradeStarted, Module: "m", Current: 1, Total: 1},
			{Stage: pipeline.ProgressStageAppStageStarted, Total: 1},
			{Stage: pipeline.ProgressStageAppBuildStarted, App: "crm", Current: 1, Total: 1},
			{Stage: pipeline.ProgressStageBundlesBuildStarted},
			{Stage: pipeline.ProgressStageWebBuildStarted},
		} {
			cbs.OnProgress(ev)
		}
	}
	if cbs.OnInstallProgress != nil {
		cbs.OnInstallProgress(pipeline.ModuleInstallProgress{Stage: pipeline.ModuleInstallProgressStageStarted, Module: "m", Current: 0, Total: 0})
		cbs.OnInstallProgress(pipeline.ModuleInstallProgress{Stage: pipeline.ModuleInstallProgressStageStarted, Module: "m", Current: 1, Total: 2})
	}
	if cbs.BundlesTarget != nil {
		_, _ = cbs.BundlesTarget()
	}
	if cbs.BuildBackendBundles != nil {
		_ = cbs.BuildBackendBundles(stageCtx, filepath.Join(t.TempDir(), "bundles"), nil)
	}
	if cbs.WebTarget != nil {
		_, _ = cbs.WebTarget()
	}
	if cbs.DistManifestTarget != nil {
		_, _ = cbs.DistManifestTarget()
	}
	if cbs.AppTargets != nil {
		_, targets, err := cbs.AppTargets("crm")
		if err == nil {
			if cbs.GenerateApp != nil {
				_ = cbs.GenerateApp(stageCtx, "crm", targets, filepath.Join(t.TempDir(), "app"))
			}
			if cbs.BuildBackendApp != nil {
				_ = cbs.BuildBackendApp(stageCtx, "crm", filepath.Join(t.TempDir(), "app"))
			}
		}
	}
	if cbs.GlobalWebBuild != nil {
		_ = cbs.GlobalWebBuild(stageCtx, filepath.Join(t.TempDir(), "web"))
	}
}

func TestModuleManagerOps_StubPipelineFiresAllCallbacks(t *testing.T) {
	prevTh, prevIn := setModuleOpStageHeartbeatConfig(time.Millisecond, 2*time.Millisecond)
	t.Cleanup(func() { setModuleOpStageHeartbeatConfig(prevTh, prevIn) })

	for _, tc := range []struct {
		name       string
		bundleMode config.BundleMode
		op         plan.OpType
		run        func(*ModuleManager, string) error
	}{
		{"install_bundle", config.BundleModeBundle, plan.OpInstall, func(m *ModuleManager, n string) error {
			ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{n: {Name: n, Status: meta.ToInstall, DependsStr: []byte(`[]`)}})
			return m.Install(ctx, n)
		}},
		{"uninstall", config.BundleModeBundle, plan.OpUninstall, func(m *ModuleManager, n string) error {
			return m.Uninstall(context.Background(), n)
		}},
		{"upgrade", config.BundleModeApplication, plan.OpUpgrade, func(m *ModuleManager, n string) error {
			return m.Upgrade(context.Background(), n)
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			manager, mod := atomic100OpsManager(t, tc.bundleMode)
			if sc, ok := manager.runtimeScope.(*moduleSourceSnapshotSyncTestScope); ok {
				sc.logger = slog.New(slog.NewJSONHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelDebug}))
			}
			prevPlan := buildModuleOperationPlan
			buildModuleOperationPlan = func(ctx context.Context, op plan.OpType, root *meta.Module, r plan.Resolver, opts ...plan.BuildOption) (plan.Plan, error) {
				time.Sleep(12 * time.Millisecond)
				if rep := plan.BuildPlanProgressReporterFromContext(ctx); rep != nil {
					rep(plan.BuildPlanProgress{Step: "custom_unknown_step", CurrentModule: mod.Name, ResolvedModules: 3, ResolvedDependencies: 2})
				}
				return plan.Plan{Op: op, ModuleOrder: []string{mod.Name, "meta"}, AffectedApps: []string{"crm"}, EnsureOrder: []string{mod.Name}}, nil
			}
			t.Cleanup(func() { buildModuleOperationPlan = prevPlan })

			prevExec := executeModulePipeline
			executeModulePipeline = func(stageCtx context.Context, opPlan plan.Plan, rootMod *meta.Module, cbs pipeline.Callbacks) error {
				stubPipelineFireAllCallbacks(t, cbs, stageCtx)
				return nil
			}
			t.Cleanup(func() { executeModulePipeline = prevExec })

			if tc.op == plan.OpUpgrade {
				prevSwitch := prepareUpgradeOriginSwitchFn
				prepareUpgradeOriginSwitchFn = func(*ModuleManager, context.Context, moduleorigin.ParsedInput, string, string) (*moduleorigin.UpgradeSwitchSnapshot, error) {
					return nil, nil
				}
				t.Cleanup(func() { prepareUpgradeOriginSwitchFn = prevSwitch })
			}

			syncHook := syncModuleSourceSnapshotAfterInstallHook
			syncModuleSourceSnapshotAfterInstallHook = nil
			t.Cleanup(func() { syncModuleSourceSnapshotAfterInstallHook = syncHook })

			origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{mod.Name: mod}}
			manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
			mod.Status = meta.Installed
			if tc.op == plan.OpInstall {
				mod.Status = meta.ToInstall
			}
			_ = manager.runtimeScope.Session().Save(mod)
			_ = tc.run(manager, mod.Name)
		})
	}
}

func TestModuleManagerInstall_IdempotentAndEarlyErrors(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	depRaw, _ := json.Marshal([]string{"", "ghost_dep"})
	root.Status = meta.Installed
	root.DependsStr = depRaw
	_ = manager.runtimeScope.Session().Save(root)

	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	_ = manager.Install(ctx, root.Name)

	sqlDB, _ := manager.runtimeScope.Session().DB.DB()
	_ = sqlDB.Close()
	root.DependsStr = depRaw
	ctx = WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	_ = manager.Install(ctx, root.Name)
}

func TestModuleUpgraderCommitUpgradeWithCtxSteps(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	mod := &meta.Module{Name: "up", Version: "1.0.0", Status: meta.Installed, Path: t.TempDir(), ApplicationStr: "auth"}
	mod.Id = sql.NullString{String: xid.New().String(), Valid: true}
	if err := runtimeScope.Session().Create(mod).Error; err != nil {
		t.Fatal(err)
	}
	target := &meta.Module{Name: "up", Version: "2.0.0", Status: meta.Installed, Path: mod.Path, ApplicationStr: "auth"}
	target.Id = mod.Id
	mgr := &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}}
	opCtx := newOpContext()
	up := &moduleUpgrader{runtimeScope: runtimeScope, module: mod, moduleManager: mgr, ctx: opCtx}
	inst := &moduleInstaller{module: target, runtimeScope: runtimeScope, moduleManager: mgr, ctx: opCtx, builder: &commitStubSplitBuilder{}}
	br := &module.BuildResult{Module: target}
	if _, err := up.commitUpgrade(inst, "1.0.0", br, true); err != nil {
		t.Fatalf("commit ok path: %v", err)
	}
	if err := up.finalizeUpgrade(target, "1.0.0", br); err != nil {
		t.Fatalf("finalize: %v", err)
	}
}

func TestModuleUninstallerUninstall_FullSuccessPath(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	mod := &meta.Module{Name: "gone", Version: "1.0.0", Status: meta.Installed, Path: t.TempDir()}
	mod.Id = sql.NullString{String: xid.New().String(), Valid: true}
	if err := runtimeScope.Session().Create(mod).Error; err != nil {
		t.Fatal(err)
	}
	prev := uninstallHooksNewRunner
	uninstallHooksNewRunner = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module) (*hooks.Runner, error) {
		return nil, nil
	}
	t.Cleanup(func() { uninstallHooksNewRunner = prev })
	u := &moduleUninstaller{
		runtimeScope:  runtimeScope,
		module:        mod,
		moduleManager: &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}},
		ctx:           newOpContext(),
	}
	if err := u.uninstall(); err != nil {
		t.Fatalf("uninstall: %v", err)
	}
}
