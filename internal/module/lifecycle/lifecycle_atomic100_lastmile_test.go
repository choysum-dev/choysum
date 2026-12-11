// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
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
	"github.com/choysum-dev/choysum/internal/module/evolution/scripts"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	moduleorigin "github.com/choysum-dev/choysum/internal/module/origin"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	statepkg "github.com/choysum-dev/choysum/pkg/state"
	"github.com/rs/xid"
)

func stressCanceledBranch(t *testing.T, fn func(context.Context) error) {
	t.Helper()
	for range 256 {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		if errors.Is(fn(ctx), context.Canceled) {
			return
		}
	}
	t.Fatal("context.Canceled branch not hit")
}

func TestLifecycleCanceledSelectBranches(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	manager.bootstrapOnce.Do(func() {})

	stressCanceledBranch(t, func(ctx context.Context) error {
		return manager.generateAppToDirs(ctx, "crm", pipeline.ModulesAppTargets{}, t.TempDir())
	})
	stressCanceledBranch(t, func(ctx context.Context) error {
		return manager.buildBackendAppToDir(ctx, "crm", t.TempDir())
	})
	stressCanceledBranch(t, func(ctx context.Context) error {
		return manager.buildGlobalWebToDir(ctx, t.TempDir())
	})
	stressCanceledBranch(t, func(ctx context.Context) error {
		return manager.buildBackendBundlesToDir(ctx, t.TempDir(), nil)
	})

	modulesPath := t.TempDir()
	for i := range 8 {
		name := fmt.Sprintf("mod%d", i)
		writePackageJSON(t, modulesPath, name, `{"name":"@a/`+name+`","version":"1.0.0","choysum":{"moduleName":"`+name+`"}}`)
	}
	runtimeScope = newModuleSourceSnapshotSyncScope(modulesPath, db)
	stressCanceledBranch(t, func(ctx context.Context) error {
		_, err := SyncLocalModuleSourceSnapshot(ctx, runtimeScope, func(scope.Scope) statepkg.Locker {
			return &moduleIndexSyncTestLocker{}
		})
		return err
	})

	skipFn, rememberFn := manager.globalWebSkipCallbacks()
	stressCanceledBranch(t, func(ctx context.Context) error {
		_, _, err := skipFn(ctx, t.TempDir())
		return err
	})
	stressCanceledBranch(t, func(ctx context.Context) error {
		return rememberFn(ctx, t.TempDir(), "digest")
	})
}

func TestSyncLocalModuleSourceSnapshot_AcquireNonBusyError(t *testing.T) {
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), newModuleSourceSnapshotSyncDB(t))
	boom := errors.New("acquire down")
	_, err := SyncLocalModuleSourceSnapshot(context.Background(), runtimeScope, func(scope.Scope) statepkg.Locker {
		return &moduleIndexSyncTestLocker{acquireErr: boom}
	})
	if !errors.Is(err, boom) {
		t.Fatalf("acquire err = %v", err)
	}
}

func TestWithModuleIndexWriteRetry_CancelMidSleep(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	session := runtimeScope.Session()
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(5 * time.Millisecond)
		cancel()
	}()
	err := withModuleIndexWriteRetry(ctx, runtimeScope, session, func(*scope.Session) error {
		return &sqliteBusyError{}
	})
	if err == nil {
		t.Fatal("want error")
	}
}

func TestUpsertModuleIndexSuccessEmptyManifest(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	session := runtimeScope.Session()
	if err := upsertModuleIndexSuccess(context.Background(), runtimeScope, session, "bare", "rev", "1.0.0", nil, time.Now()); err != nil {
		t.Fatalf("upsert empty raw: %v", err)
	}
}

func TestSyncRegistryModuleSourceSnapshot_BatchLockErrorReturn(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"modules":{"a":{"name":"a","package":"@x/a","latestVersion":"1.0.0"},"b":{"name":"b","package":"@x/b","latestVersion":"1.0.0"}}}`)
	}))
	t.Cleanup(server.Close)
	runtimeScope.cfg.ModuleCatalogIndexURL = server.URL

	if err := db.Exec(`
CREATE TRIGGER block_registry_batch_insert
BEFORE INSERT ON meta_module_source_snapshot
WHEN NEW.source_type = 'registry'
BEGIN SELECT RAISE(ABORT, 'database is locked'); END`).Error; err != nil {
		t.Fatal(err)
	}
	stats, err := SyncRegistryModuleSourceSnapshot(context.Background(), runtimeScope, func(scope.Scope) statepkg.Locker {
		return &moduleIndexSyncTestLocker{}
	})
	if err == nil || !isSQLiteLockError(err) {
		t.Fatalf("stats=%+v err=%v", stats, err)
	}
	if stats.Failed < 2 {
		t.Fatalf("stats=%+v", stats)
	}

	for range 32 {
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		_, _ = SyncRegistryModuleSourceSnapshot(ctx, runtimeScope, func(scope.Scope) statepkg.Locker {
			return &moduleIndexSyncTestLocker{}
		})
	}
}

func TestInstallerCheckModuleInstalledDependentsPreload(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	core := &meta.Module{Name: "core", Version: "1.0.0", Status: meta.Installed}
	core.Id = sql.NullString{String: xid.New().String(), Valid: true}
	auth := &meta.Module{Name: "auth", Version: "1.0.0", Status: meta.Installed, ApplicationStr: "auth"}
	auth.Id = sql.NullString{String: xid.New().String(), Valid: true}
	depRaw, _ := json.Marshal([]string{"core"})
	auth.DependsStr = depRaw
	if err := db.Create(core).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(auth).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(
		"INSERT INTO meta_module_dependencies (module_id, depend_module_id) VALUES (?, ?)",
		auth.Id.String, core.Id.String,
	).Error; err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	inst := &moduleInstaller{runtimeScope: runtimeScope, module: core}
	if !inst.checkModuleInstalled() {
		t.Fatal("core should be installed")
	}
}

func TestBuildBackendBundlesToDir_EmptyModsByAppAndEntryError(t *testing.T) {
	modulesPath := t.TempDir()
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Module{
		Name: "web", ApplicationStr: "web", Status: meta.Installed, Path: filepath.Join(modulesPath, "web"),
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Module{
		Name: "crm_m", ApplicationStr: "crm", Status: meta.Installed,
		ServiceEntryPoint: "service/main.ts", Path: filepath.Join(modulesPath, "crm_m"),
	}).Error; err != nil {
		t.Fatal(err)
	}
	prevBundle := writeBackendBundleToDirFn
	writeBackendBundleToDirFn = func(context.Context, any, string) error { return nil }
	t.Cleanup(func() { writeBackendBundleToDirFn = prevBundle })

	bundlesDir := filepath.Join(t.TempDir(), "bundles")
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(modulesPath, db), nil)
	manager.bootstrapOnce.Do(func() {})
	if err := manager.buildBackendBundlesToDir(context.Background(), bundlesDir, nil); err != nil {
		t.Fatalf("first bundles build: %v", err)
	}
	bundlesDir2 := filepath.Join(t.TempDir(), "bundles2")
	entryDir := filepath.Join(bundlesDir2, "_choysum_entry")
	if err := os.MkdirAll(entryDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(entryDir, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(entryDir, 0o755) })
	if err := manager.buildBackendBundlesToDir(context.Background(), bundlesDir2, nil); err == nil || !strings.Contains(err.Error(), "write bundles entry") {
		t.Fatalf("write entry: %v", err)
	}
}

func TestBootstrapMetaTablesColdAutoMigrateMetaEntitiesError(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.Exec(`CREATE VIEW meta_model AS SELECT 1 AS id`).Error; err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	err := manager.bootstrapMetaTables(runtimeScope)
	if err == nil || !strings.Contains(err.Error(), "auto migrate meta entities") {
		t.Fatalf("migrate err: %v", err)
	}
}

func TestModuleManagerInstallMiscEarlyReturns(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	coord := &fastFailOriginCoordinator{resolveInstallErr: errors.New("origin boom")}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return coord }
	err := manager.Install(context.Background(), root.Name)
	if err == nil || !strings.Contains(err.Error(), "origin boom") {
		t.Fatalf("resolve origin: %v", err)
	}

	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	seedDuplicateLiveModelsForTest(t, db)
	badScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	badMgr := NewModuleManager(badScope, nil)
	badMgr.bootstrapOnce.Do(func() {})
	if _, err := badMgr.resolveInstallModuleFromOrigin(context.Background(), "solo"); err == nil {
		t.Fatal("ensure meta expected")
	}

	root.Status = meta.Installed
	root.DependsStr = []byte(`["missing_dep"]`)
	_ = manager.runtimeScope.Session().Save(root)
	coord.resolveInstallErr = nil
	coord.resolveInstallModule = root
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	if err := manager.Install(ctx, root.Name); err == nil {
		t.Fatal("dep load err expected")
	}
}

func TestModuleManagerBackendAndWebDBErrors(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	manager.bootstrapOnce.Do(func() {})
	if err := db.Migrator().DropTable(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := manager.buildBackendAppToDir(context.Background(), "crm", t.TempDir()); err == nil {
		t.Fatal("find modules error")
	}
	if err := manager.buildGlobalWebToDir(context.Background(), t.TempDir()); err == nil {
		t.Fatal("load web error")
	}
}

func TestModuleUpgraderResidualUpgradeAndCommitPaths(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	modPath := t.TempDir()
	mod := &meta.Module{
		Name: "upmod", Version: "1.0.0", Status: meta.Installed, Path: modPath,
		ApplicationStr: "auth", ServiceEntryPoint: "missing-service.ts",
	}
	mod.Id = sql.NullString{String: xid.New().String(), Valid: true}
	if err := runtimeScope.Session().Create(mod).Error; err != nil {
		t.Fatal(err)
	}
	mgr := &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}}
	opCtx := newOpContext()
	up := &moduleUpgrader{runtimeScope: runtimeScope, module: mod, moduleManager: mgr, ctx: opCtx}
	prevResolve := resolveUpgradeModuleFromOriginFn
	target := &meta.Module{
		Name: "upmod", Version: "2.0.0", Status: meta.ToInstall, Path: modPath,
		ApplicationStr: "auth", ServiceEntryPoint: "missing-service.ts",
	}
	resolveUpgradeModuleFromOriginFn = func(*ModuleManager, context.Context, string) (*meta.Module, error) {
		return target, nil
	}
	t.Cleanup(func() { resolveUpgradeModuleFromOriginFn = prevResolve })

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

	if err := up.upgrade(); err == nil || !strings.Contains(err.Error(), "building module") {
		t.Fatalf("build without persist: %v", err)
	}

	if _, err := up.commitUpgrade(nil, "1.0.0", nil, false); err == nil {
		t.Fatal("nil installer")
	}

	inst := &moduleInstaller{
		module: target, runtimeScope: runtimeScope, moduleManager: mgr, ctx: opCtx,
		builder: &commitStubSplitBuilder{persistErr: errors.New("persist boom")},
	}
	if _, err := up.commitUpgrade(inst, "1.0.0", &module.BuildResult{Module: target}, true); err == nil || !strings.Contains(err.Error(), "persist boom") {
		t.Fatalf("persist: %v", err)
	}

	inst.builder = &nonSplitBuilder{buildErr: errors.New("plain build boom")}
	if _, err := up.commitUpgrade(inst, "1.0.0", nil, false); err == nil || !strings.Contains(err.Error(), "plain build boom") {
		t.Fatalf("build: %v", err)
	}

	inst.builder = &nonSplitBuilder{}
	if _, err := up.commitUpgrade(inst, "1.0.0", &module.BuildResult{Module: target}, true); err == nil || !strings.Contains(err.Error(), "does not support Persist") {
		t.Fatalf("no persist: %v", err)
	}

	if err := up.finalizeUpgrade(nil, "1.0.0", nil); err == nil {
		t.Fatal("nil finalize target")
	}
}

type nonSplitBuilder struct {
	buildErr error
}

func (b *nonSplitBuilder) Build() (*module.BuildResult, error) {
	if b.buildErr != nil {
		return nil, b.buildErr
	}
	return &module.BuildResult{}, nil
}

func TestModuleUninstallerFullCommitWithDependencyPurge(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	mod := &meta.Module{Name: "drop", Version: "1.0.0", Status: meta.Installed, Path: t.TempDir(), ApplicationStr: "auth"}
	mod.Id = sql.NullString{String: xid.New().String(), Valid: true}
	peer := &meta.Module{Name: "peer", Version: "1.0.0", Status: meta.Installed, ApplicationStr: "auth"}
	peer.Id = sql.NullString{String: xid.New().String(), Valid: true}
	if err := runtimeScope.Session().Create(mod).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.Session().Create(peer).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.Session().Exec(
		"INSERT INTO meta_module_dependencies (module_id, depend_module_id) VALUES (?, ?)",
		mod.Id.String, peer.Id.String,
	).Error; err != nil {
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

	nilScope := &moduleUninstaller{module: mod, moduleManager: &ModuleManager{}, ctx: newOpContext()}
	if err := nilScope.uninstall(); err == nil || !strings.Contains(err.Error(), "scope is nil") {
		t.Fatalf("nil scope: %v", err)
	}
}

func TestModuleManagerUninstallUpgradeRollbackBranches(t *testing.T) {
	manager, mod := atomic100OpsManager(t, config.BundleModeApplication)
	snap := moduleorigin.UpgradeSwitchSnapshotWithTestErrors(errors.New("load fail"), nil)
	prevSwitch := prepareUpgradeOriginSwitchFn
	prepareUpgradeOriginSwitchFn = func(*ModuleManager, context.Context, moduleorigin.ParsedInput, string, string) (*moduleorigin.UpgradeSwitchSnapshot, error) {
		return snap, nil
	}
	t.Cleanup(func() { prepareUpgradeOriginSwitchFn = prevSwitch })
	_ = manager.Upgrade(context.Background(), mod.Name)

	if err := manager.Uninstall(context.Background(), "   "); err == nil {
		t.Fatal("empty uninstall name")
	}
	if err := manager.Upgrade(context.Background(), "   "); err == nil {
		t.Fatal("empty upgrade name")
	}

	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{Op: plan.OpUpgrade, ModuleOrder: []string{mod.Name}}, nil
	}
	prevExec := executeModulePipeline
	executeModulePipeline = func(context.Context, plan.Plan, *meta.Module, pipeline.Callbacks) error { return nil }
	t.Cleanup(func() {
		buildModuleOperationPlan = prevPlan
		executeModulePipeline = prevExec
	})
	prepareUpgradeOriginSwitchFn = func(*ModuleManager, context.Context, moduleorigin.ParsedInput, string, string) (*moduleorigin.UpgradeSwitchSnapshot, error) {
		return nil, nil
	}
	_ = manager.Upgrade(context.Background(), mod.Name)
}

func TestModuleManagerInstallFinalizeBranches(t *testing.T) {
	prevTh, prevIn := setModuleOpStageHeartbeatConfig(time.Millisecond, 2*time.Millisecond)
	t.Cleanup(func() { setModuleOpStageHeartbeatConfig(prevTh, prevIn) })

	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	if sc, ok := manager.runtimeScope.(*moduleSourceSnapshotSyncTestScope); ok {
		sc.logger = slog.New(slog.NewJSONHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelInfo}))
	}

	origPlan := buildModuleOperationPlan
	t.Cleanup(func() { buildModuleOperationPlan = origPlan })
	buildModuleOperationPlan = func(ctx context.Context, op plan.OpType, rootMod *meta.Module, r plan.Resolver, opts ...plan.BuildOption) (plan.Plan, error) {
		time.Sleep(40 * time.Millisecond)
		if rep := plan.BuildPlanProgressReporterFromContext(ctx); rep != nil {
			rep(plan.BuildPlanProgress{Step: " ", CurrentModule: " "})
			rep(plan.BuildPlanProgress{})
		}
		return plan.Plan{Op: plan.OpInstall, ModuleOrder: []string{}, AffectedApps: []string{"crm"}}, nil
	}

	prevExec := executeModulePipeline
	executeModulePipeline = func(stageCtx context.Context, opPlan plan.Plan, rootMod *meta.Module, cbs pipeline.Callbacks) error {
		if cbs.OnInstallProgress != nil {
			cbs.OnInstallProgress(pipeline.ModuleInstallProgress{Stage: pipeline.ModuleInstallProgressStageStarted, Module: root.Name, Current: 1, Total: 2})
		}
		if cbs.OnProgress != nil {
			cbs.OnProgress(pipeline.ProgressEvent{Stage: pipeline.ProgressStageAppBuildStarted, App: "crm", Current: 1, Total: 1})
		}
		return nil
	}
	t.Cleanup(func() { executeModulePipeline = prevExec })

	prevPhase := phaseEndModuleCandidates
	phaseEndModuleCandidates = func(plan.OpType, []string, []string, *opContext) []string { return nil }
	t.Cleanup(func() { phaseEndModuleCandidates = prevPhase })

	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	if err := manager.runtimeScope.Session().Model(root).Updates(map[string]any{"status": meta.ToInstall, "depends_str": []byte(`[]`)}).Error; err != nil {
		t.Fatal(err)
	}
	empty := *root
	empty.Name = "   "
	origin.modules["blank"] = &empty
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{"blank": &empty, root.Name: root})
	_ = manager.Install(ctx, "blank")

	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{}, errors.New("plan fail late")
	}
	ctx = WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	if err := manager.Install(ctx, root.Name); err == nil || !strings.Contains(err.Error(), "plan fail") {
		t.Fatalf("plan fail: %v", err)
	}
}

func TestModuleManagerInstallAlreadyInstalledSkip(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	root.DependsStr = []byte(`[]`)
	_ = manager.runtimeScope.Session().Save(root)
	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	if err := manager.Install(ctx, root.Name); err != nil {
		t.Fatalf("idempotent: %v", err)
	}
}

func TestReadPackageJSONEmptyVersion(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "v")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	pkg := filepath.Join(dir, "package.json")
	if err := os.WriteFile(pkg, []byte(`{"name":"@a/x","version":"","choysum":{"moduleName":"x"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, _, err := readPackageJSON(pkg); err == nil {
		t.Fatal("want empty version error")
	}
}

func TestModuleUninstallerValidateAndCommitPaths(t *testing.T) {
	u := &moduleUninstaller{module: &meta.Module{Name: "x", Status: meta.Uninstalled}}
	if err := u.uninstall(); err == nil || !strings.Contains(err.Error(), "validating") {
		t.Fatalf("validate: %v", err)
	}

	runtimeScope := newLifecycleCommitTestScope(t)
	mod := &meta.Module{Name: "gone2", Version: "1.0.0", Status: meta.Installed, Path: t.TempDir()}
	mod.Id = sql.NullString{String: xid.New().String(), Valid: true}
	if err := runtimeScope.Session().Create(mod).Error; err != nil {
		t.Fatal(err)
	}
	prev := uninstallHooksNewRunner
	uninstallHooksNewRunner = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module) (*hooks.Runner, error) {
		return nil, nil
	}
	t.Cleanup(func() { uninstallHooksNewRunner = prev })
	u2 := &moduleUninstaller{
		runtimeScope:  runtimeScope,
		module:        mod,
		moduleManager: &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}},
		ctx:           newOpContext(),
	}
	if err := u2.commitUninstall(); err != nil {
		t.Fatalf("commit: %v", err)
	}
}

func TestModuleManagerInstallCrashCleanupError(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	orig := stagingCleanupCrashArtifactsFn
	stagingCleanupCrashArtifactsFn = func(context.Context, []string, string) error {
		return errors.New("cleanup boom")
	}
	t.Cleanup(func() { stagingCleanupCrashArtifactsFn = orig })
	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	root.Status = meta.ToInstall
	root.DependsStr = []byte(`[]`)
	if err := manager.runtimeScope.Session().Model(root).Updates(map[string]any{"status": meta.ToInstall, "depends_str": []byte(`[]`)}).Error; err != nil {
		t.Fatal(err)
	}
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	if err := manager.Install(ctx, root.Name); err == nil || !strings.Contains(err.Error(), "cleanup boom") {
		t.Fatalf("cleanup: %v", err)
	}
}

func TestModuleManagerInstallPhaseEndError(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	origRunner := scriptsNewRunnerFn
	scriptsNewRunnerFn = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, ...scripts.RunnerOption) *scripts.Runner {
		return &scripts.Runner{}
	}
	t.Cleanup(func() { scriptsNewRunnerFn = origRunner })
	origPhase := scriptsRunPhaseFn
	scriptsRunPhaseFn = func(*scripts.Runner, context.Context, scripts.RunOptions) error {
		return errors.New("phase end boom")
	}
	t.Cleanup(func() { scriptsRunPhaseFn = origPhase })
	origPlan := buildModuleOperationPlan
	t.Cleanup(func() { buildModuleOperationPlan = origPlan })
	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{Op: plan.OpInstall, ModuleOrder: []string{root.Name}}, nil
	}
	origExec := executeModulePipeline
	t.Cleanup(func() { executeModulePipeline = origExec })
	executeModulePipeline = func(context.Context, plan.Plan, *meta.Module, pipeline.Callbacks) error { return nil }
	origPhaseEnd := phaseEndModuleCandidates
	t.Cleanup(func() { phaseEndModuleCandidates = origPhaseEnd })
	phaseEndModuleCandidates = func(plan.OpType, []string, []string, *opContext) []string { return []string{root.Name} }
	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	if err := manager.runtimeScope.Session().Model(root).Updates(map[string]any{"status": meta.ToInstall, "depends_str": []byte(`[]`)}).Error; err != nil {
		t.Fatal(err)
	}
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	if err := manager.Install(ctx, root.Name); err == nil || !strings.Contains(err.Error(), "phase end boom") {
		t.Fatalf("phase end: %v", err)
	}
}

func TestModuleUpgraderCommitUpgradeTerminologyError(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	target := &meta.Module{Name: "up", Version: "2.0.0", Status: meta.Installed, Path: t.TempDir(), ApplicationStr: "auth"}
	target.Id = sql.NullString{String: xid.New().String(), Valid: true}
	if err := runtimeScope.Session().Create(target).Error; err != nil {
		t.Fatal(err)
	}
	orig := importModuleTerminologyFn
	importModuleTerminologyFn = func(scope.Scope, *meta.Module, string, jsexecutor.ScriptExecutor) error {
		return errors.New("terminology boom")
	}
	t.Cleanup(func() { importModuleTerminologyFn = orig })
	mgr := &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}}
	up := &moduleUpgrader{runtimeScope: runtimeScope, module: target, moduleManager: mgr, ctx: newOpContext()}
	inst := &moduleInstaller{module: target, runtimeScope: runtimeScope, moduleManager: mgr, ctx: up.ctx, builder: &commitStubSplitBuilder{}}
	_, err := up.commitUpgrade(inst, "1.0.0", &module.BuildResult{Module: target}, true)
	if err == nil || !strings.Contains(err.Error(), "terminology boom") {
		t.Fatalf("terminology: %v", err)
	}
}

func TestModuleManagerWithCtxWrappedErrors(t *testing.T) {
	manager, mod := atomic100OpsManager(t, config.BundleModeApplication)
	prev := uninstallHooksNewRunner
	uninstallHooksNewRunner = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module) (*hooks.Runner, error) {
		return nil, errors.New("prep hook")
	}
	t.Cleanup(func() { uninstallHooksNewRunner = prev })
	if err := manager.uninstallWithCtx(mod, newOpContext()); err == nil || !strings.Contains(err.Error(), "uninstalling") {
		t.Fatalf("uninstall wrap: %v", err)
	}

	bad := *mod
	bad.Status = meta.Uninstalled
	if err := manager.upgradeWithCtx(&bad, newOpContext()); err == nil || !strings.Contains(err.Error(), "upgrading") {
		t.Fatalf("upgrade wrap: %v", err)
	}
}
