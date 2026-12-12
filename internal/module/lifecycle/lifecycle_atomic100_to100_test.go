// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/i18n/store"
	logutil "github.com/choysum-dev/choysum/internal/logger"
	"github.com/choysum-dev/choysum/internal/module/artifact/pipeline"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/module/evolution/hooks"
	"github.com/choysum-dev/choysum/internal/module/evolution/schema"
	"github.com/choysum-dev/choysum/internal/module/evolution/scripts"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	moduleorigin "github.com/choysum-dev/choysum/internal/module/origin"
	"github.com/choysum-dev/choysum/internal/module/origin/contract"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	statepkg "github.com/choysum-dev/choysum/pkg/state"
	"github.com/rs/xid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type stubUpgradeMigrator struct {
	migrateErr error
}

func (s *stubUpgradeMigrator) Migrate() error { return s.migrateErr }

func (s *stubUpgradeMigrator) PlanOnly() (schema.SchemaPlan, error) { return schema.SchemaPlan{}, nil }

func TestLifecycleAtomic100ResidualBranches(t *testing.T) {
	t.Run("scriptsRunPhase_nil_runner", func(t *testing.T) {
		if err := scriptsRunPhaseFn(nil, context.Background(), scripts.RunOptions{}); err != nil {
			t.Fatalf("nil runner: %v", err)
		}
	})

	t.Run("withModuleIndexWriteRetry_zero_attempts", func(t *testing.T) {
		db := newModuleSourceSnapshotSyncDB(t)
		runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
		prev := withModuleIndexWriteRetryMaxAttemptsFn
		withModuleIndexWriteRetryMaxAttemptsFn = func() int { return 0 }
		t.Cleanup(func() { withModuleIndexWriteRetryMaxAttemptsFn = prev })
		if err := withModuleIndexWriteRetry(context.Background(), runtimeScope, runtimeScope.Session(), func(*scope.Session) error {
			return errors.New("never called")
		}); err != nil {
			t.Fatalf("zero attempts: %v", err)
		}
	})

	t.Run("readPackageJSON_parse_outcomes", func(t *testing.T) {
		dir := filepath.Join(t.TempDir(), "pkg")
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		pkg := filepath.Join(dir, "package.json")
		if err := os.WriteFile(pkg, []byte(`{"name":"@a/x","version":"","choysum":{"moduleName":"x"}}`), 0o644); err != nil {
			t.Fatal(err)
		}
		prev := parsePackageJSONToModuleFn
		parsePackageJSONToModuleFn = func([]byte, string, map[string]string) (*contract.PackageToModuleResult, error) {
			return nil, nil
		}
		t.Cleanup(func() { parsePackageJSONToModuleFn = prev })
		if _, _, err := readPackageJSON(pkg); err == nil || !strings.Contains(err.Error(), "empty module") {
			t.Fatalf("nil module: %v", err)
		}
		parsePackageJSONToModuleFn = func([]byte, string, map[string]string) (*contract.PackageToModuleResult, error) {
			return &contract.PackageToModuleResult{Module: &meta.Module{Name: "x", Version: ""}}, nil
		}
		if _, _, err := readPackageJSON(pkg); err == nil || (!strings.Contains(err.Error(), "missing version") && !strings.Contains(err.Error(), "empty package version")) {
			t.Fatalf("empty version: %v", err)
		}
	})

	t.Run("sync_local_missing_package_json", func(t *testing.T) {
		modulesPath := t.TempDir()
		if err := os.MkdirAll(filepath.Join(modulesPath, "nodpkg"), 0o755); err != nil {
			t.Fatal(err)
		}
		db := newModuleSourceSnapshotSyncDB(t)
		if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
			t.Fatal(err)
		}
		runtimeScope := newModuleSourceSnapshotSyncScope(modulesPath, db)
		stats, err := SyncLocalModuleSourceSnapshot(context.Background(), runtimeScope, func(scope.Scope) statepkg.Locker {
			return &moduleIndexSyncTestLocker{}
		})
		if err != nil || stats.Total != 0 {
			t.Fatalf("stats=%+v err=%v", stats, err)
		}
	})

	t.Run("registry_sync_ctx_canceled_in_loop", func(t *testing.T) {
		db := newModuleSourceSnapshotSyncDB(t)
		runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
		prevFetch := fetchCatalogIndexFn
		fetchCatalogIndexFn = func(context.Context, string) (*catalogIndexDocument, error) {
			return &catalogIndexDocument{Modules: map[string]catalogIndexModule{"a": {Name: "a", Package: "@x/a"}}}, nil
		}
		t.Cleanup(func() { fetchCatalogIndexFn = prevFetch })
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		_, err := SyncRegistryModuleSourceSnapshot(ctx, runtimeScope, func(scope.Scope) statepkg.Locker {
			return &moduleIndexSyncTestLocker{}
		})
		if err == nil || !errors.Is(err, context.Canceled) {
			t.Fatalf("canceled registry sync: %v", err)
		}
	})

	t.Run("bundles_skip_empty_mods_by_app", func(t *testing.T) {
		modulesPath := t.TempDir()
		db := newModuleSourceSnapshotSyncDB(t)
		if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&meta.Module{
			Name: "crm_m", ApplicationStr: "crm", Status: meta.Installed,
			ServiceEntryPoint: "service/main.ts", Path: filepath.Join(modulesPath, "crm_m"),
		}).Error; err != nil {
			t.Fatal(err)
		}
		prevTopo := stableTopoSortApplicationsForBundlesFn
		stableTopoSortApplicationsForBundlesFn = func(installed []meta.Module, targets []string) ([]string, bool) {
			order, cyclic := plan.StableTopoSortApplicationsForTargets(installed, targets)
			return append(order, "phantom_app"), cyclic
		}
		t.Cleanup(func() { stableTopoSortApplicationsForBundlesFn = prevTopo })
		prevBundle := writeBackendBundleToDirFn
		writeBackendBundleToDirFn = func(context.Context, any, string) error { return nil }
		t.Cleanup(func() { writeBackendBundleToDirFn = prevBundle })
		manager := NewModuleManager(newModuleSourceSnapshotSyncScope(modulesPath, db), nil)
		manager.bootstrapOnce.Do(func() {})
		if err := manager.buildBackendBundlesToDir(context.Background(), t.TempDir(), nil); err != nil {
			t.Fatalf("bundles build: %v", err)
		}
	})
}

func TestModuleManagerAtomic100InstallUninstallUpgradeMisses(t *testing.T) {
	prevTh, prevIn := setModuleOpStageHeartbeatConfig(time.Millisecond, time.Millisecond)
	t.Cleanup(func() { setModuleOpStageHeartbeatConfig(prevTh, prevIn) })

	t.Run("install_nil_logger_and_zero_total_install_progress", func(t *testing.T) {
		manager, root := atomic100OpsManager(t, config.BundleModeApplication)
		if sc, ok := manager.runtimeScope.(*moduleSourceSnapshotSyncTestScope); ok {
			sc.logger = nil
		}
		prevPlan := buildModuleOperationPlan
		buildModuleOperationPlan = func(ctx context.Context, op plan.OpType, rootMod *meta.Module, r plan.Resolver, opts ...plan.BuildOption) (plan.Plan, error) {
			time.Sleep(8 * time.Millisecond)
			if rep := plan.BuildPlanProgressReporterFromContext(ctx); rep != nil {
				rep(plan.BuildPlanProgress{})
			}
			return plan.Plan{Op: plan.OpInstall, ModuleOrder: nil, AffectedApps: []string{"crm"}}, nil
		}
		t.Cleanup(func() { buildModuleOperationPlan = prevPlan })
		prevExec := executeModulePipeline
		executeModulePipeline = func(stageCtx context.Context, opPlan plan.Plan, rootMod *meta.Module, cbs pipeline.Callbacks) error {
			if cbs.OnInstallProgress != nil {
				cbs.OnInstallProgress(pipeline.ModuleInstallProgress{Stage: pipeline.ModuleInstallProgressStageStarted, Module: "  ", Current: 1, Total: 1})
			}
			if cbs.OnProgress != nil {
				cbs.OnProgress(pipeline.ProgressEvent{Stage: pipeline.ProgressStageAppStageStarted, Total: 0})
			}
			return nil
		}
		t.Cleanup(func() { executeModulePipeline = prevExec })
		prevPhase := phaseEndModuleCandidates
		phaseEndModuleCandidates = func(plan.OpType, []string, []string, *opContext) []string { return nil }
		t.Cleanup(func() { phaseEndModuleCandidates = prevPhase })
		syncHook := syncModuleSourceSnapshotAfterInstallHook
		syncModuleSourceSnapshotAfterInstallHook = nil
		t.Cleanup(func() { syncModuleSourceSnapshotAfterInstallHook = syncHook })

		origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
		manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
		if err := manager.runtimeScope.Session().Model(root).Updates(map[string]any{"status": meta.ToInstall, "depends_str": []byte(`[]`)}).Error; err != nil {
			t.Fatal(err)
		}
		ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
		if err := manager.Install(ctx, root.Name); err != nil {
			t.Fatalf("install: %v", err)
		}
	})

	t.Run("install_dependency_load_error", func(t *testing.T) {
		manager, root := atomic100OpsManager(t, config.BundleModeApplication)
		root.Status = meta.Installed
		root.DependsStr = []byte(`["core"]`)
		if err := manager.runtimeScope.Session().Save(root).Error; err != nil {
			t.Fatal(err)
		}
		sqlDB, err := manager.runtimeScope.Session().DB.DB()
		if err != nil {
			t.Fatal(err)
		}
		if err := sqlDB.Close(); err != nil {
			t.Fatal(err)
		}
		origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
		manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
		ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
		if err := manager.Install(ctx, root.Name); err == nil || !strings.Contains(err.Error(), "loading module") {
			t.Fatalf("dep load: %v", err)
		}
	})

	t.Run("resolve_install_ensure_meta_fails", func(t *testing.T) {
		db := newModuleSourceSnapshotSyncDB(t)
		if err := db.AutoMigrate(&meta.Model{}); err != nil {
			t.Fatal(err)
		}
		seedDuplicateLiveModelsForTest(t, db)
		manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
		manager.bootstrapOnce.Do(func() {})
		if _, err := manager.resolveInstallModuleFromOrigin(context.Background(), "solo"); err == nil {
			t.Fatal("ensure meta")
		}
	})

	t.Run("uninstall_cleanup_and_whitespace_module_name", func(t *testing.T) {
		manager, mod := atomic100OpsManager(t, config.BundleModeApplication)
		prevCleanup := stagingCleanupCrashArtifactsFn
		stagingCleanupCrashArtifactsFn = func(context.Context, []string, string) error { return errors.New("uninstall cleanup boom") }
		t.Cleanup(func() { stagingCleanupCrashArtifactsFn = prevCleanup })
		err := manager.Uninstall(context.Background(), mod.Name)
		if err == nil || !strings.Contains(err.Error(), "uninstall cleanup boom") {
			t.Fatalf("cleanup: %v", err)
		}

	})

	t.Run("upgrade_rollback_load_and_phase_end", func(t *testing.T) {
		manager, mod := atomic100OpsManager(t, config.BundleModeApplication)
		snap := moduleorigin.UpgradeSwitchSnapshotWithTestErrors(nil, nil)
		prevSwitch := prepareUpgradeOriginSwitchFn
		prepareUpgradeOriginSwitchFn = func(*ModuleManager, context.Context, moduleorigin.ParsedInput, string, string) (*moduleorigin.UpgradeSwitchSnapshot, error) {
			return snap, nil
		}
		t.Cleanup(func() { prepareUpgradeOriginSwitchFn = prevSwitch })

		prevPlan := buildModuleOperationPlan
		buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
			return plan.Plan{}, errors.New("upgrade body fail")
		}
		t.Cleanup(func() { buildModuleOperationPlan = prevPlan })
		if err := manager.Upgrade(context.Background(), mod.Name); err == nil || !strings.Contains(err.Error(), "upgrade body fail") {
			t.Fatalf("rollback path: %v", err)
		}

		manager2, mod2 := atomic100OpsManager(t, config.BundleModeApplication)
		sqlDB, err := manager2.runtimeScope.Session().DB.DB()
		if err != nil {
			t.Fatal(err)
		}
		if err := sqlDB.Close(); err != nil {
			t.Fatal(err)
		}
		prepareUpgradeOriginSwitchFn = func(*ModuleManager, context.Context, moduleorigin.ParsedInput, string, string) (*moduleorigin.UpgradeSwitchSnapshot, error) {
			return nil, nil
		}
		if err := manager2.Upgrade(context.Background(), mod2.Name); err == nil || !strings.Contains(err.Error(), "loading module") {
			t.Fatalf("load rollback: %v", err)
		}

		manager3, mod3 := atomic100OpsManager(t, config.BundleModeApplication)
		buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
			return plan.Plan{Op: plan.OpUpgrade, ModuleOrder: []string{mod3.Name}}, nil
		}
		prevExec := executeModulePipeline
		executeModulePipeline = func(context.Context, plan.Plan, *meta.Module, pipeline.Callbacks) error { return nil }
		t.Cleanup(func() { executeModulePipeline = prevExec })
		prevRunner := scriptsNewRunnerFn
		scriptsNewRunnerFn = func(runtimeScope scope.Scope, jsExec jsexecutor.ScriptExecutor, mod *meta.Module, _ ...scripts.RunnerOption) *scripts.Runner {
			return scripts.NewRunner(runtimeScope, jsExec, mod)
		}
		t.Cleanup(func() { scriptsNewRunnerFn = prevRunner })
		prevPhase := scriptsRunPhaseFn
		scriptsRunPhaseFn = func(*scripts.Runner, context.Context, scripts.RunOptions) error {
			return errors.New("upgrade phase end boom")
		}
		t.Cleanup(func() { scriptsRunPhaseFn = prevPhase })
		prevPhaseEnd := phaseEndModuleCandidates
		phaseEndModuleCandidates = func(plan.OpType, []string, []string, *opContext) []string { return []string{mod3.Name} }
		t.Cleanup(func() { phaseEndModuleCandidates = prevPhaseEnd })
		if err := manager3.Upgrade(context.Background(), mod3.Name); err == nil || !strings.Contains(err.Error(), "upgrade phase end boom") {
			t.Fatalf("phase end: %v", err)
		}
	})
}

func TestModuleUninstallerAtomic100Residual(t *testing.T) {
	t.Run("dependency_delete_error", func(t *testing.T) {
		runtimeScope := newLifecycleCommitTestScope(t)
		mod := &meta.Module{Name: "depfail", Version: "1.0.0", Status: meta.Installed, Path: t.TempDir()}
		mod.Id = sql.NullString{String: xid.New().String(), Valid: true}
		if err := runtimeScope.Session().Create(mod).Error; err != nil {
			t.Fatal(err)
		}
		peer := &meta.Module{Name: "peerdep", Version: "1.0.0", Status: meta.Installed}
		peer.Id = sql.NullString{String: xid.New().String(), Valid: true}
		if err := runtimeScope.Session().Create(peer).Error; err != nil {
			t.Fatal(err)
		}
		if err := runtimeScope.Session().Exec(
			"INSERT INTO meta_module_dependencies (module_id, depend_module_id) VALUES (?, ?)",
			mod.Id.String, peer.Id.String,
		).Error; err != nil {
			t.Fatal(err)
		}
		if err := runtimeScope.Session().Exec(`
CREATE TRIGGER block_dep_delete
BEFORE DELETE ON meta_module_dependencies
BEGIN SELECT RAISE(ABORT, 'blocked'); END`).Error; err != nil {
			t.Fatal(err)
		}
		u := &moduleUninstaller{
			runtimeScope:  runtimeScope,
			module:        mod,
			moduleManager: &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}},
			ctx:           newOpContext(),
		}
		prev := uninstallHooksNewRunner
		uninstallHooksNewRunner = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module) (*hooks.Runner, error) { return nil, nil }
		t.Cleanup(func() { uninstallHooksNewRunner = prev })
		if err := u.commitUninstall(); err == nil || !strings.Contains(err.Error(), "dependency relations") {
			t.Fatalf("dep delete: %v", err)
		}
	})

	t.Run("nil_context_and_tx_failure", func(t *testing.T) {
		runtimeScope := newLifecycleCommitTestScope(t)
		mod := &meta.Module{Name: "ctxnil", Version: "1.0.0", Status: meta.Installed, Path: t.TempDir()}
		mod.Id = sql.NullString{String: xid.New().String(), Valid: true}
		if err := runtimeScope.Session().Create(mod).Error; err != nil {
			t.Fatal(err)
		}
		prev := uninstallHooksNewRunner
		uninstallHooksNewRunner = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module) (*hooks.Runner, error) { return nil, nil }
		t.Cleanup(func() { uninstallHooksNewRunner = prev })
		u := &moduleUninstaller{
			runtimeScope:  nilContextLifecycleScope{Scope: runtimeScope},
			module:        mod,
			moduleManager: &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}},
			ctx:           newOpContext(),
		}
		if err := u.uninstall(); err != nil {
			t.Fatalf("nil ctx uninstall: %v", err)
		}

		u.runtimeScope = &failingTransactorScope{Scope: runtimeScope, failMsg: "tx boom"}
		if err := u.uninstall(); err == nil || !strings.Contains(err.Error(), "tx boom") {
			t.Fatalf("tx fail: %v", err)
		}
	})

	t.Run("terminology_delete_error", func(t *testing.T) {
		runtimeScope := newLifecycleCommitTestScope(t)
		mod := &meta.Module{Name: "cleanupfail", Version: "1.0.0", Status: meta.Installed, Path: t.TempDir(), ApplicationStr: "auth"}
		mod.Id = sql.NullString{String: xid.New().String(), Valid: true}
		if err := runtimeScope.Session().Create(mod).Error; err != nil {
			t.Fatal(err)
		}
		prevDeleteTerms := deleteModuleTerms
		deleteModuleTerms = func(scope.Scope, *store.Registry, string, string) error { return errors.New("terminology boom") }
		t.Cleanup(func() { deleteModuleTerms = prevDeleteTerms })
		prevHooks := uninstallHooksNewRunner
		uninstallHooksNewRunner = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module) (*hooks.Runner, error) { return nil, nil }
		t.Cleanup(func() { uninstallHooksNewRunner = prevHooks })
		u := &moduleUninstaller{
			runtimeScope:  runtimeScope,
			module:        mod,
			moduleManager: &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}},
			ctx:           newOpContext(),
		}
		if err := u.commitUninstall(); err == nil || !strings.Contains(err.Error(), "terminology") {
			t.Fatalf("terminology: %v", err)
		}
	})
}

func TestModuleUpgraderAtomic100CommitMigrate(t *testing.T) {
	runtimeScope := newLifecycleCommitTestScope(t)
	target := &meta.Module{Name: "upmig", Version: "2.0.0", Status: meta.Installed, Path: t.TempDir(), ApplicationStr: "auth"}
	target.Id = sql.NullString{String: xid.New().String(), Valid: true}
	if err := runtimeScope.Session().Create(target).Error; err != nil {
		t.Fatal(err)
	}
	mgr := &ModuleManager{runtimeScope: runtimeScope, compilerExecutor: &moduleManagerNoopScriptExecutor{}}
	opCtx := newOpContext()
	up := &moduleUpgrader{runtimeScope: runtimeScope, module: target, moduleManager: mgr, ctx: opCtx}
	inst := &moduleInstaller{module: target, runtimeScope: runtimeScope, moduleManager: mgr, ctx: opCtx, builder: &commitStubSplitBuilder{}}

	prev := newUpgradeSchemaMigratorFn
	newUpgradeSchemaMigratorFn = func(scope.Scope, *meta.Module, ...schema.MigratorOption) (schema.Migrator, error) {
		return &stubUpgradeMigrator{migrateErr: status.Error(codes.Internal, "migrate boom")}, nil
	}
	t.Cleanup(func() { newUpgradeSchemaMigratorFn = prev })
	if _, err := up.commitUpgrade(inst, "1.0.0", &module.BuildResult{Module: target}, true); err == nil || !strings.Contains(err.Error(), "migrate boom") {
		t.Fatalf("migrate: %v", err)
	}

	rsNilCtx := &nilContextLifecycleScope{Scope: runtimeScope}
	up.runtimeScope = rsNilCtx
	inst.runtimeScope = rsNilCtx
	newUpgradeSchemaMigratorFn = func(scope.Scope, *meta.Module, ...schema.MigratorOption) (schema.Migrator, error) {
		return &stubUpgradeMigrator{}, nil
	}
	if _, err := up.commitUpgrade(inst, "1.0.0", &module.BuildResult{Module: target}, true); err != nil {
		t.Fatalf("nil apply ctx: %v", err)
	}
}

type failingTransactorScope struct {
	scope.Scope
	failMsg string
}

func (f *failingTransactorScope) Transactor() scope.Transactor {
	return failingTransactor{msg: f.failMsg}
}

type failingTransactor struct {
	msg string
}

func (f failingTransactor) Required(ctx context.Context, fn scope.TxFunc) error {
	return errors.New(f.msg)
}

func (f failingTransactor) RequiresNew(ctx context.Context, fn scope.TxFunc) error {
	return errors.New(f.msg)
}

func (f failingTransactor) Nested(ctx context.Context, fn scope.TxFunc) error {
	return errors.New(f.msg)
}

func (f failingTransactor) Do(ctx context.Context, opts scope.TransactionOptions, fn scope.TxFunc) error {
	return errors.New(f.msg)
}

func TestModuleManagerAtomic100InstallTTYSkipsHeartbeatGoroutine(t *testing.T) {
	prevTh, prevIn := setModuleOpStageHeartbeatConfig(time.Millisecond, time.Millisecond)
	t.Cleanup(func() { setModuleOpStageHeartbeatConfig(prevTh, prevIn) })

	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	line := logutil.NewProgressLineForTests(&bytes.Buffer{}, true)
	ctx := logutil.WithProgressLine(context.Background(), line)

	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{Op: plan.OpInstall, ModuleOrder: []string{root.Name}}, nil
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })
	prevExec := executeModulePipeline
	executeModulePipeline = func(context.Context, plan.Plan, *meta.Module, pipeline.Callbacks) error { return nil }
	t.Cleanup(func() { executeModulePipeline = prevExec })
	syncHook := syncModuleSourceSnapshotAfterInstallHook
	syncModuleSourceSnapshotAfterInstallHook = nil
	t.Cleanup(func() { syncModuleSourceSnapshotAfterInstallHook = syncHook })

	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	if err := manager.runtimeScope.Session().Model(root).Updates(map[string]any{"status": meta.ToInstall, "depends_str": []byte(`[]`)}).Error; err != nil {
		t.Fatal(err)
	}
	ctx = WithPrefetchedInstallModules(ctx, map[string]*meta.Module{root.Name: root})
	if err := manager.Install(ctx, root.Name); err != nil {
		t.Fatalf("install tty: %v", err)
	}
}

func TestModuleManagerAtomic100PlanningHeartbeatAndSpinner(t *testing.T) {
	prevTh, prevIn := setModuleOpStageHeartbeatConfig(time.Millisecond, time.Millisecond)
	t.Cleanup(func() { setModuleOpStageHeartbeatConfig(prevTh, prevIn) })

	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	var logBuf bytes.Buffer
	if sc, ok := manager.runtimeScope.(*moduleSourceSnapshotSyncTestScope); ok {
		sc.logger = slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	}
	ctx := logutil.WithProgressLine(context.Background(), logutil.NewProgressLine(&bytes.Buffer{}))

	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(ctx context.Context, op plan.OpType, rootMod *meta.Module, r plan.Resolver, opts ...plan.BuildOption) (plan.Plan, error) {
		time.Sleep(50 * time.Millisecond)
		if rep := plan.BuildPlanProgressReporterFromContext(ctx); rep != nil {
			rep(plan.BuildPlanProgress{Step: "custom_unknown_step", CurrentModule: "dep_mod", ResolvedModules: 2, ResolvedDependencies: 1})
			rep(plan.BuildPlanProgress{})
		}
		return plan.Plan{Op: plan.OpInstall, ModuleOrder: []string{root.Name}, AffectedApps: []string{"crm"}}, nil
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })

	prevExec := executeModulePipeline
	executeModulePipeline = func(stageCtx context.Context, opPlan plan.Plan, rootMod *meta.Module, cbs pipeline.Callbacks) error {
		if cbs.OnInstallProgress != nil {
			cbs.OnInstallProgress(pipeline.ModuleInstallProgress{Stage: pipeline.ModuleInstallProgressStageStarted, Module: "", Current: 2, Total: 2})
		}
		return nil
	}
	t.Cleanup(func() { executeModulePipeline = prevExec })

	prevProbe := installPlanningSpinnerProbeFn
	installPlanningSpinnerProbeFn = func(setMessage func(string)) {
		setMessage("   ")
	}
	t.Cleanup(func() { installPlanningSpinnerProbeFn = prevProbe })
	prevAfter := installOnInstallProgressAfterFn
	installOnInstallProgressAfterFn = func() { time.Sleep(150 * time.Millisecond) }
	t.Cleanup(func() { installOnInstallProgressAfterFn = prevAfter })

	syncHook := syncModuleSourceSnapshotAfterInstallHook
	syncModuleSourceSnapshotAfterInstallHook = nil
	t.Cleanup(func() { syncModuleSourceSnapshotAfterInstallHook = syncHook })

	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	if err := manager.runtimeScope.Session().Model(root).Updates(map[string]any{"status": meta.ToInstall, "depends_str": []byte(`[]`)}).Error; err != nil {
		t.Fatal(err)
	}
	ctx = WithPrefetchedInstallModules(ctx, map[string]*meta.Module{root.Name: root})
	if err := manager.Install(ctx, root.Name); err != nil {
		t.Fatalf("install heartbeat: %v", err)
	}
}

func TestAppendInstallOperationHeartbeatAttrs(t *testing.T) {
	label := func(raw string) string { return "label:" + raw }
	attrs := appendInstallOperationHeartbeatAttrs(nil, installSpinnerStateData{
		heartbeatStage:  "planning",
		planningStep:    "resolve_modules",
		resolvedModules: 2,
		resolvedDeps:    1,
		currentModule:   "dep",
		currentIndex:    2,
		totalModules:    3,
	}, label)
	if len(attrs) < 12 {
		t.Fatalf("attrs = %v", attrs)
	}
}

func TestModuleManagerAtomic100InstallDependencyLoadError(t *testing.T) {
	manager, root := atomic100OpsManager(t, config.BundleModeApplication)
	prevDepLoad := installDeclaredDependencyLoadFn
	installDeclaredDependencyLoadFn = func(*ModuleManager, string) (*meta.Module, error) {
		return nil, errors.New("forced dependency load failure")
	}
	t.Cleanup(func() { installDeclaredDependencyLoadFn = prevDepLoad })
	origin := &countingPrefetchOriginCoordinator{modules: map[string]*meta.Module{root.Name: root}}
	manager.originCoordinatorFactory = func(scope.Scope) OriginCoordinator { return origin }
	root.Status = meta.Installed
	root.DependsStr = []byte(`["core"]`)
	if err := manager.runtimeScope.Session().Save(root).Error; err != nil {
		t.Fatal(err)
	}
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{root.Name: root})
	if err := manager.Install(ctx, root.Name); err == nil || !strings.Contains(err.Error(), "forced dependency load failure") {
		t.Fatalf("dependency load hook: %v", err)
	}
}

func TestModuleManagerAtomic100ResolveInstallEnsureMetaFails(t *testing.T) {
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	seedDuplicateLiveModelsForTest(t, db)
	manager := NewModuleManager(newModuleSourceSnapshotSyncScope(t.TempDir(), db), nil)
	if _, err := manager.resolveInstallModuleFromOrigin(context.Background(), "solo"); err == nil {
		t.Fatal("expected ensure meta error")
	}
}

func TestModuleManagerAtomic100UpgradeUninstallResidualPaths(t *testing.T) {
	manager, mod := atomic100OpsManager(t, config.BundleModeApplication)

	prevParse := parseModuleUpgradeInputFn
	parseModuleUpgradeInputFn = func(string) (moduleorigin.ParsedInput, error) {
		return moduleorigin.ParsedInput{Kind: moduleorigin.InputKindRegistry, ModuleName: "  "}, nil
	}
	t.Cleanup(func() { parseModuleUpgradeInputFn = prevParse })
	if err := manager.Upgrade(context.Background(), "ignored@v1.0.0"); err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("empty registry module name: %v", err)
	}
	parseModuleUpgradeInputFn = prevParse

	manager2, mod2 := atomic100OpsManager(t, config.BundleModeApplication)
	prevSwitch := prepareUpgradeOriginSwitchFn
	prepareUpgradeOriginSwitchFn = func(m *ModuleManager, ctx context.Context, parsed moduleorigin.ParsedInput, moduleName, opid string) (*moduleorigin.UpgradeSwitchSnapshot, error) {
		sqlDB, err := m.runtimeScope.Session().DB.DB()
		if err == nil {
			_ = sqlDB.Close()
		}
		return nil, nil
	}
	t.Cleanup(func() { prepareUpgradeOriginSwitchFn = prevSwitch })
	if err := manager2.Upgrade(context.Background(), mod2.Name); err == nil || !strings.Contains(err.Error(), "loading module") {
		t.Fatalf("inner load rollback: %v", err)
	}

	manager3, mod3 := atomic100OpsManager(t, config.BundleModeApplication)
	prepareUpgradeOriginSwitchFn = func(m *ModuleManager, ctx context.Context, parsed moduleorigin.ParsedInput, moduleName, opid string) (*moduleorigin.UpgradeSwitchSnapshot, error) {
		if err := m.runtimeScope.Session().Where("name = ?", mod3.Name).Delete(&meta.Module{}).Error; err != nil {
			return nil, err
		}
		return nil, nil
	}
	if err := manager3.Upgrade(context.Background(), mod3.Name); err == nil || !strings.Contains(err.Error(), "not found") {
		t.Fatalf("nil mod rollback: %v", err)
	}
	prepareUpgradeOriginSwitchFn = prevSwitch

	prepareUpgradeOriginSwitchFn = prevSwitch
	prevCleanup := stagingCleanupCrashArtifactsFn
	stagingCleanupCrashArtifactsFn = func(context.Context, []string, string) error { return errors.New("upgrade staging cleanup") }
	t.Cleanup(func() { stagingCleanupCrashArtifactsFn = prevCleanup })
	manager4, mod4 := atomic100OpsManager(t, config.BundleModeApplication)
	if err := manager4.Upgrade(context.Background(), mod4.Name); err == nil || !strings.Contains(err.Error(), "upgrade staging cleanup") {
		t.Fatalf("staging cleanup rollback: %v", err)
	}

	stagingCleanupCrashArtifactsFn = func(context.Context, []string, string) error { return nil }
	prevPlan := buildModuleOperationPlan
	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{Op: plan.OpUpgrade, ModuleOrder: []string{mod4.Name}}, nil
	}
	t.Cleanup(func() { buildModuleOperationPlan = prevPlan })
	prevExec := executeModulePipeline
	executeModulePipeline = func(stageCtx context.Context, opPlan plan.Plan, rootMod *meta.Module, cbs pipeline.Callbacks) error {
		return nil
	}
	t.Cleanup(func() { executeModulePipeline = prevExec })
	prevBinder := bindOpStepSpinnerFn
	bindOpStepSpinnerFn = func(opCtx *opContext, setSpinner func(string, string)) {
		setSpinner("upgrade", "   ")
	}
	t.Cleanup(func() { bindOpStepSpinnerFn = prevBinder })
	_ = manager4.Upgrade(context.Background(), mod4.Name)

	blank := *mod
	blank.Name = "   "
	prevUninstallLoad := moduleManagerLoadForUninstallFn
	moduleManagerLoadForUninstallFn = func(*ModuleManager, string) (*meta.Module, error) {
		return &blank, nil
	}
	t.Cleanup(func() { moduleManagerLoadForUninstallFn = prevUninstallLoad })
	buildModuleOperationPlan = func(context.Context, plan.OpType, *meta.Module, plan.Resolver, ...plan.BuildOption) (plan.Plan, error) {
		return plan.Plan{Op: plan.OpUninstall, ModuleOrder: []string{mod.Name}}, nil
	}
	stagingCleanupCrashArtifactsFn = func(context.Context, []string, string) error { return nil }
	bindOpStepSpinnerFn = func(opCtx *opContext, setSpinner func(string, string)) {
		setSpinner("uninstall", "   ")
	}
	if err := manager.Uninstall(context.Background(), mod.Name); err != nil {
		t.Fatalf("uninstall whitespace display name: %v", err)
	}
}
