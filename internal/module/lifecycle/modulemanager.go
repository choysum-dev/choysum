// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"

	"github.com/choysum-dev/choysum/internal/distmanifest"
	logutil "github.com/choysum-dev/choysum/internal/logger"
	internalbackendbuilder "github.com/choysum-dev/choysum/internal/module/artifact/build/backend"
	internalwebmodulebuilder "github.com/choysum-dev/choysum/internal/module/artifact/build/web"
	modulegenerator "github.com/choysum-dev/choysum/internal/module/artifact/generate"
	modulemanifest "github.com/choysum-dev/choysum/internal/module/artifact/manifest"
	"github.com/choysum-dev/choysum/internal/module/artifact/pipeline"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	"github.com/choysum-dev/choysum/internal/module/evolution/hooks"
	"github.com/choysum-dev/choysum/internal/module/evolution/schema"
	"github.com/choysum-dev/choysum/internal/module/evolution/scripts"
	moduleorigin "github.com/choysum-dev/choysum/internal/module/origin"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/internal/state/lease"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/oerrors"
	"github.com/choysum-dev/choysum/pkg/scope"
	statepkg "github.com/choysum-dev/choysum/pkg/state"
	"github.com/rs/xid"
	xfmt "golang.org/x/exp/errors/fmt"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

func (m *ModuleManager) generateAppToDirs(ctx context.Context, appName string, modulesTargets pipeline.ModulesAppTargets, distAppDir string) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	default:
	}

	if err := m.ensureMetaTables(); err != nil {
		return err
	}

	var mod meta.Module
	result := m.runtimeScope.Session().
		Where("application_str = ? AND status = ?", appName, meta.Installed).
		Order("name ASC").
		Take(&mod)
	if result.Error != nil {
		if errors.Is(result.Error, gorm.ErrRecordNotFound) {
			return nil
		}
		return xfmt.Errorf("error loading module for app %s: %w", appName, result.Error)
	}

	// Ensure EnsureServiceEntry Specs (TranslationTerm) are in IR before codegen.
	// BundleInject alone puts models into JS without Persist; skipping this leaves
	// getApplication empty for Ensure-only apps (web) and can drop stale protos.
	if err := m.ensureInjectedAppModelsForCodegen(ctx, &mod); err != nil {
		return err
	}

	gen := newGrpcGeneratorForAppFn(m.runtimeScope, &mod)
	genToTargets, ok := gen.(module.GeneratorToTargets)
	if !ok {
		return xfmt.Errorf("generator does not support GenerateToTargetsCtx")
	}
	if _, err := genToTargets.GenerateToTargetsCtx(ctx, modulesTargets.ProtoDir, modulesTargets.WebDir, modulesTargets.ServiceDir, distAppDir); err != nil {
		return xfmt.Errorf("error generating app %s: %w", appName, err)
	}
	return nil
}

// ensureInjectedAppModelsForCodegen rebuilds the app's representative module when
// TranslationTerm is missing from effective IR so GenerateApp can emit protos.
// BundleInject alone does not Persist; Ensure-only apps (web) otherwise stay empty.
func (m *ModuleManager) ensureInjectedAppModelsForCodegen(ctx context.Context, mod *meta.Module) error {
	if m == nil || mod == nil {
		return nil
	}
	app := strings.TrimSpace(mod.ApplicationStr)
	if app == "" {
		return nil
	}
	select {
	case <-ctx.Done():
		return ctx.Err()
	default:
	}

	var count int64
	if err := m.runtimeScope.Session().Model(&meta.Model{}).
		Where("application = ? AND name = ? AND abstract = ?", app, "TranslationTerm", false).
		Where("(module_id IS NULL OR module_id = '')").
		Count(&count).Error; err != nil {
		return xfmt.Errorf("count TranslationTerm for application %s: %w", app, err)
	}
	if count > 0 {
		return nil
	}

	runtimeOpts := m.resolvedRuntimeOptions()
	entry := strings.TrimSpace(mod.ServiceEntryPoint)
	if entry != "" && !filepath.IsAbs(entry) {
		entry = filepath.Join(runtimeOpts.modulesPath, mod.Name, entry)
	}
	builder := newCodegenModuleBuilderFn(m.runtimeScope, m.compilerExecutor, mod, entry)
	split, ok := builder.(module.SplitBuilder)
	if !ok {
		return xfmt.Errorf("builder does not support BuildWithoutPersist for module %s", mod.Name)
	}
	buildResult, err := split.BuildWithoutPersist()
	if err != nil {
		return xfmt.Errorf("rebuild module %s for TranslationTerm inject: %w", mod.Name, err)
	}
	if err := split.Persist(buildResult); err != nil {
		return xfmt.Errorf("persist TranslationTerm inject for application %s: %w", app, err)
	}
	return nil
}

// newCodegenModuleBuilderFn builds the module builder used to Persist EnsureServiceEntry
// Specs before app codegen. Tests may override it to force SplitBuilder failures.
var newCodegenModuleBuilderFn = func(runtimeScope scope.Scope, compilerExecutor jsexecutor.ScriptExecutor, mod *meta.Module, entry string) any {
	return internalbackendbuilder.NewModuleBuilder(
		runtimeScope,
		compilerExecutor,
		mod,
		entry,
		internalbackendbuilder.WithPublishDist(false),
	)
}

// newGrpcGeneratorForAppFn builds the app codegen generator; tests may return non-GeneratorToTargets values.
var newGrpcGeneratorForAppFn = func(runtimeScope scope.Scope, mod *meta.Module) any {
	return modulegenerator.NewGrpcGenerator(runtimeScope, mod)
}

// newBackendModuleBuilderForAppFn builds the per-app backend bundler; tests may omit BundleToDirCtx.
var newBackendModuleBuilderForAppFn = func(runtimeScope scope.Scope, compilerExecutor jsexecutor.ScriptExecutor, mod *meta.Module, entry string) any {
	return internalbackendbuilder.NewModuleBuilder(runtimeScope, compilerExecutor, mod, entry, internalbackendbuilder.WithPublishDist(true))
}

// newWebModuleBuilderFn builds the global web bundler; tests may omit BuildToDirCtx.
var newWebModuleBuilderFn = func(runtimeScope scope.Scope, compilerExecutor jsexecutor.ScriptExecutor, mod *meta.Module, entry string) any {
	return internalwebmodulebuilder.NewWebBuilder(runtimeScope, compilerExecutor, mod, entry)
}

// prepareUpgradeOriginSwitchFn wraps registry/local origin switch prep; tests may inject failures.
var prepareUpgradeOriginSwitchFn = func(m *ModuleManager, ctx context.Context, parsed moduleorigin.ParsedInput, moduleName, opid string) (*moduleorigin.UpgradeSwitchSnapshot, error) {
	return m.prepareUpgradeOriginSwitch(ctx, parsed, moduleName, opid)
}

// writeSeededAppEntryFn writes per-app backend staging entries; tests may inject failures.
var writeSeededAppEntryFn = writeSeededBundlesEntry

// stagingCleanupCrashArtifactsFn wraps crash-artifact cleanup; tests may inject failures.
var stagingCleanupCrashArtifactsFn = staging.CleanupCrashArtifacts

// scriptsNewRunnerFn builds evolution script runners for module finalizing; tests may inject failures.
var scriptsNewRunnerFn = scripts.NewRunner

// scriptsRunPhaseFn runs a finalizing script phase; tests may inject failures.
var scriptsRunPhaseFn = func(runner *scripts.Runner, ctx context.Context, opts scripts.RunOptions) error {
	if runner == nil {
		return nil
	}
	return runner.RunPhase(ctx, opts)
}

// migrateBaseModuleHook overrides core catalog migration; tests may inject failures.
var migrateBaseModuleHook func(*ModuleManager) error

// syncModuleSourceSnapshotAfterInstallHook overrides post-meta-install index sync; tests may inject failures.
var syncModuleSourceSnapshotAfterInstallHook func(*ModuleManager, context.Context, *slog.Logger, []string) error

// installDeclaredDependencyLoadFn overrides dependency Load during install idempotency checks (tests only).
var installDeclaredDependencyLoadFn func(*ModuleManager, string) (*meta.Module, error)

// parseModuleUpgradeInputFn parses upgrade CLI input; tests may inject outcomes.
var parseModuleUpgradeInputFn = moduleorigin.ParseInput

// moduleManagerLoadForUninstallFn loads the target module for Uninstall; tests may inject rows.
var moduleManagerLoadForUninstallFn = func(m *ModuleManager, name string) (*meta.Module, error) {
	return m.Load(name)
}

// bindOpStepSpinnerFn wires op step callbacks to spinner stages; tests may inject no-op wiring.
var bindOpStepSpinnerFn = bindOpStepSpinner

// installPlanningSpinnerProbeFn runs during install planning progress (tests only).
var installPlanningSpinnerProbeFn func(setMessage func(string))

// installOnInstallProgressAfterFn runs at the end of install pipeline progress callbacks (tests only).
var installOnInstallProgressAfterFn func()

func (m *ModuleManager) buildBackendAppToDir(ctx context.Context, appName string, distAppDir string) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	default:
	}

	if err := m.ensureMetaTables(); err != nil {
		return err
	}

	var mods []meta.Module
	if err := m.runtimeScope.Session().
		Where("application_str = ? AND status = ?", appName, meta.Installed).
		Order("id ASC").
		Find(&mods).Error; err != nil {
		return xfmt.Errorf("error loading backend modules for app %s: %w", appName, err)
	}
	if len(mods) == 0 {
		return nil
	}
	runtimeOpts := m.resolvedRuntimeOptions()

	if err := os.MkdirAll(distAppDir, 0o755); err != nil {
		return xfmt.Errorf("create staging app dir %s: %w", distAppDir, err)
	}
	ptrsForSeed := make([]*meta.Module, 0, len(mods))
	for i := range mods {
		ptrsForSeed = append(ptrsForSeed, &mods[i])
	}
	seeded := buildSeededModuleImports(ptrsForSeed, runtimeOpts.modulesPath)
	// Ensure-only apps (web) have no persisted ServiceEntryPoint; still emit
	// dispatcher + stub so BundleInjectAppModels can attach TranslationTerm.
	entryFilePath, err := writeSeededAppEntryFn(distAppDir, "__choysum_app_entry.ts", seeded)
	if err != nil {
		return xfmt.Errorf("write app entry: %w", err)
	}

	// Use the last installed module as representative for build metadata.
	rep := &mods[len(mods)-1]
	builder := newBackendModuleBuilderForAppFn(m.runtimeScope, m.compilerExecutor, rep, entryFilePath)
	ptrs := make([]*meta.Module, 0, len(mods))
	for i := range mods {
		ptrs = append(ptrs, &mods[i])
	}
	// Match multi-app bundles: pass last-eligible owners per Spec (not the full
	// module list). BundleInjectAppModels also last-wins, but explicit owners keep
	// FieldDefault / AppSetting / PropertyDefinition / TranslationTerm aligned
	// with pick*OwnerModule.
	var fieldDefaultOwners, appSettingOwners, propertyDefinitionOwners, translationTermOwners []*meta.Module
	if owner := pickFieldDefaultOwnerModule(appName, ptrs); owner != nil {
		fieldDefaultOwners = append(fieldDefaultOwners, owner)
	}
	if owner := pickAppSettingOwnerModule(appName, ptrs); owner != nil {
		appSettingOwners = append(appSettingOwners, owner)
	}
	if owner := pickPropertyDefinitionOwnerModule(appName, ptrs); owner != nil {
		propertyDefinitionOwners = append(propertyDefinitionOwners, owner)
	}
	if owner := pickTranslationTermOwnerModule(appName, ptrs); owner != nil {
		translationTermOwners = append(translationTermOwners, owner)
	}
	if err := ensureBundleC2VirtualImports(builder, fieldDefaultOwners, appSettingOwners, propertyDefinitionOwners, translationTermOwners); err != nil {
		return err
	}
	bundlerToDir, ok := builder.(module.BundlerToDir)
	if !ok {
		return xfmt.Errorf("backend builder does not support BundleToDirCtx")
	}
	if _, err := bundlerToDir.BundleToDirCtx(ctx, distAppDir); err != nil {
		return xfmt.Errorf("backend bundle failed for app %s: %w", appName, err)
	}
	return nil
}

func (m *ModuleManager) buildGlobalWebToDir(ctx context.Context, distWebDir string) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	default:
	}

	webMod, err := m.Load("web")
	if err != nil {
		return err
	}

	if webMod == nil || webMod.Status != meta.Installed || webMod.WebEntryPoint == "" {
		// No web module: leave staging empty; pipeline commit will replace dist/web.
		return nil
	}

	entry := webMod.WebEntryPoint
	runtimeOpts := m.resolvedRuntimeOptions()
	if !filepath.IsAbs(entry) {
		entry = filepath.Join(runtimeOpts.modulesPath, webMod.Name, entry)
	}
	webMod.WebEntryPoint = entry

	b := newWebModuleBuilderFn(m.runtimeScope, m.compilerExecutor, webMod, entry)
	bToDir, ok := b.(module.BuilderToDir)
	if !ok {
		return xfmt.Errorf("web builder does not support BuildToDirCtx")
	}
	if _, err := bToDir.BuildToDirCtx(ctx, distWebDir); err != nil {
		return xfmt.Errorf("global web build failed: %w", err)
	}
	return nil
}

func forceWebBuildFromEnv() bool {
	v := strings.TrimSpace(strings.ToLower(os.Getenv(internalwebmodulebuilder.ForceWebBuildEnv)))
	switch v {
	case "1", "true", "yes", "on":
		return true
	default:
		return false
	}
}

func (m *ModuleManager) globalWebSkipCallbacks() (
	shouldSkip func(context.Context, string) (bool, string, error),
	remember func(context.Context, string, string) error,
) {
	shouldSkip = func(ctx context.Context, distWebDir string) (bool, string, error) {
		select {
		case <-ctx.Done():
			return false, "", ctx.Err()
		default:
		}
		runtimeOpts := m.resolvedRuntimeOptions()
		compileOpts, hasCompileOpts := scope.CompileRuntimeOptionsFromScope(m.runtimeScope)
		defaults := config.NewDefaultCompileConfig()
		sourceMap, minify, treeShaking := defaults.SourceMap, defaults.Minify, defaults.TreeShaking
		if hasCompileOpts {
			sourceMap, minify, treeShaking = compileOpts.SourceMap, compileOpts.Minify, compileOpts.TreeShaking
		}
		force := forceWebBuildFromEnv()
		inputs, err := internalwebmodulebuilder.LoadWebInputDigestInputs(
			m.runtimeScope,
			runtimeOpts.modulesPath,
			sourceMap,
			minify,
			treeShaking,
			false, // always hash inputs; force only affects the skip decision
		)
		if err != nil {
			if m.runtimeScope != nil && m.runtimeScope.Logger() != nil {
				m.runtimeScope.Logger().Warn("web input digest load failed; rebuilding web", "error", err)
			}
			return false, "", nil
		}
		digest, err := internalwebmodulebuilder.ComputeWebInputDigest(inputs)
		if err != nil {
			if m.runtimeScope != nil && m.runtimeScope.Logger() != nil {
				m.runtimeScope.Logger().Warn("web input digest failed; rebuilding web", "error", err)
			}
			return false, "", nil
		}
		if force {
			return false, digest, nil
		}
		skip, err := internalwebmodulebuilder.ShouldSkipGlobalWebBuild(distWebDir, digest)
		if err != nil {
			if m.runtimeScope != nil && m.runtimeScope.Logger() != nil {
				m.runtimeScope.Logger().Warn("web digest compare failed; rebuilding web", "error", err)
			}
			return false, digest, nil
		}
		return skip, digest, nil
	}
	remember = func(ctx context.Context, distWebDir string, digest string) error {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
		}
		return internalwebmodulebuilder.WriteStoredWebInputDigest(distWebDir, digest)
	}
	return shouldSkip, remember
}

type ModuleManager struct {
	runtimeScope                  scope.Scope
	runtimeOptions                runtimeOptions
	compilerExecutor              jsexecutor.ScriptExecutor
	entities                      []any
	bootstrapOnce                 sync.Once
	bootstrapErr                  error
	lockerFactory                 statepkg.LockerFactory
	moduleSourceSnapshotSyncLocal func(ctx context.Context, runtimeScope scope.Scope, lockerFactory statepkg.LockerFactory) (ModuleSourceSnapshotSyncStats, error)
	originCoordinatorFactory      func(runtimeScope scope.Scope) OriginCoordinator
	// pauseLeaseRenewDepth skips heartbeat Renew while >0 (nested commit TX safe).
	pauseLeaseRenewDepth atomic.Int32
	// leaseRenewMu serializes renew against paused commits: pause Lock()s it for the
	// whole commit so an in-flight Renew cannot race past the depth check and grab a
	// second SQLite connection under MaxOpenConns=2.
	leaseRenewMu sync.Mutex
}

// Overridable in tests to exercise lease renew ticks without waiting a full minute.
var (
	moduleManagerLeaseTTL        = 60 * time.Second
	moduleManagerLeaseRenewEvery = func(ttl time.Duration) time.Duration { return ttl / 2 }
)

// moduleManagerLeaseRenewInterval clamps the renew tick to a positive duration.
func moduleManagerLeaseRenewInterval(ttl time.Duration) time.Duration {
	interval := moduleManagerLeaseRenewEvery(ttl)
	if interval <= 0 {
		return time.Second
	}
	return interval
}

func (m *ModuleManager) ensureMetaTables() error {
	m.bootstrapOnce.Do(func() {
		// Bootstrap meta tables in an isolated transaction that is committed
		// independently from any caller transaction.
		// This avoids visibility issues when the caller is already inside an open
		// transaction and another operation uses its own lease/meta transaction.
		txRoot := m.runtimeScope.WithContext(m.runtimeScope.Context())
		m.bootstrapErr = txRoot.Transactor().RequiresNew(txRoot.Context(), func(txScope scope.Scope, _ scope.Transaction) error {
			return m.bootstrapMetaTables(txScope)
		})
		if errors.Is(m.bootstrapErr, scope.ErrRequiresNewUnsupported) {
			// Test scopes / adapters without RequiresNew still need meta bootstrap.
			m.bootstrapErr = txRoot.Transactor().Required(txRoot.Context(), func(txScope scope.Scope, _ scope.Transaction) error {
				return m.bootstrapMetaTables(txScope)
			})
		}
	})
	return m.bootstrapErr
}

func (m *ModuleManager) bootstrapMetaTables(txScope scope.Scope) error {
	if txScope == nil {
		return xfmt.Errorf("bootstrap meta tables: session is unavailable")
	}
	session := txScope.Session()
	if session == nil || session.DB == nil {
		return xfmt.Errorf("bootstrap meta tables: session is unavailable")
	}
	db := session.DB
	if err := modmeta.EnsureOpsSchemaCutover(db); err != nil {
		return xfmt.Errorf("ops schema cutover: %w", err)
	}

	migrator := session.Migrator()
	baseReady := migrator.HasTable(&meta.Module{}) && migrator.HasTable(&modmeta.LockLease{})
	if baseReady {
		// Existing installs: keep ops satellites and dual-store / effective
		// catalog columns aligned (e.g. additive Model.OrderBy). Memoized per
		// sql.DB so bridge Plan's per-request ModuleManager does not remigrate.
		if err := ensureCatalogSchemaMigrated(db); err != nil {
			return err
		}
		return nil
	}

	logger := txScope.Logger()
	startedAt := time.Now()
	if logger != nil {
		logger.Debug("meta base table bootstrap started", "entity_count", len(m.entities))
	}

	heartbeatThreshold, heartbeatInterval := metaBootstrapHeartbeatConfig()
	stopHeartbeat := func() {}
	if logger != nil {
		stopCh := make(chan struct{})
		doneCh := make(chan struct{})
		go func() {
			defer close(doneCh)
			ticker := time.NewTicker(heartbeatInterval)
			defer ticker.Stop()
			lastHeartbeatAt := startedAt
			for {
				select {
				case <-stopCh:
					return
				case now := <-ticker.C:
					elapsed := now.Sub(startedAt)
					if elapsed >= heartbeatThreshold && now.Sub(lastHeartbeatAt) >= heartbeatInterval {
						logger.Info("meta base table bootstrap heartbeat", "elapsed_ms", elapsed.Milliseconds())
						lastHeartbeatAt = now
					}
				}
			}
		}()
		stopHeartbeat = func() {
			close(stopCh)
			<-doneCh
		}
	}
	defer stopHeartbeat()

	if err := txScope.Session().AutoMigrate(m.entities...); err != nil {
		return xfmt.Errorf("auto migrate meta entities: %w", err)
	}
	if err := ensureEffectiveAppNameIndexIfModelExists(db); err != nil {
		return err
	}
	// Cold bootstrap already applied CatalogEntities; mark success only so a
	// later ensureMetaTables / migrateBaseModule on this pool is a no-op.
	rememberCatalogSchemaMigrated(db, nil)
	if logger != nil {
		logger.Debug("meta base table bootstrap completed", "duration_ms", time.Since(startedAt).Milliseconds())
	}
	return nil
}

func (m *ModuleManager) withModuleManagerLease(ctx context.Context, fn func() error) error {
	if err := m.ensureMetaTables(); err != nil {
		return err
	}
	if ctx == nil {
		ctx = context.Background()
	}

	locker := m.lockerFactory(m.runtimeScope)
	resource := "module_management"
	ownerId := xid.New().String()
	ttl := moduleManagerLeaseTTL

	if err := locker.Acquire(ctx, resource, ownerId, ttl); err != nil {
		if errors.Is(err, lease.ErrLeaseBusy) {
			retryAfterMs := int64(ttl / time.Millisecond)
			return oerrors.New("meta.lock", "LEASE_CONFLICT", "lease is busy").WithMetadata("retry_after_ms", fmt.Sprintf("%d", retryAfterMs))
		}
		return err
	}

	heartbeatCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	done := make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(moduleManagerLeaseRenewInterval(ttl))
		defer ticker.Stop()
		for {
			select {
			case <-heartbeatCtx.Done():
				return
			case <-ticker.C:
				m.renewLeaseOnTick(locker, heartbeatCtx, resource, ownerId, ttl)
			}
		}
	}()

	defer func() {
		cancel()
		<-done
		releaseLeaseWithContextFallback(m.runtimeScope, locker, ctx, resource, ownerId, "module manager")
	}()

	return fn()
}

// withLeaseRenewPaused skips module-manager lease Renew while fn runs.
// Use around module commit transactions so SQLite is not contested by a second
// connection (MaxOpenConns=2) while the commit TX holds a write lock.
// Non-SQLite dialects keep renewing so long commits cannot lose the lease.
func (m *ModuleManager) withLeaseRenewPaused(fn func() error) error {
	if m == nil {
		if fn == nil {
			return nil
		}
		return fn()
	}
	if fn == nil {
		return nil
	}
	if !shouldPauseLeaseRenew(moduleManagerDialectNameFn(m)) {
		return fn()
	}
	depth := m.pauseLeaseRenewDepth.Add(1)
	defer m.pauseLeaseRenewDepth.Add(-1)
	if depth == 1 {
		// Wait for any in-flight Renew to finish, then hold the mutex so ticks
		// that TryLock fail fast for the duration of the commit TX.
		m.leaseRenewMu.Lock()
		defer m.leaseRenewMu.Unlock()
	}
	started := time.Now()
	err := fn()
	renewInterval := moduleManagerLeaseRenewInterval(moduleManagerLeaseTTL)
	// Lease may already be up to one renew tick old when the pause starts, so the
	// remaining guaranteed window is TTL-tick; warn once elapsed consumes that.
	if depth == 1 && time.Since(started)+renewInterval >= moduleManagerLeaseTTL && m.runtimeScope != nil {
		m.runtimeScope.Logger().Warn("module manager lease renew paused longer than safe window",
			"elapsed", time.Since(started), "renew_interval", renewInterval, "ttl", moduleManagerLeaseTTL)
	}
	return err
}

// moduleManagerDialectName returns the runtime DB dialector name (lowercased).
func moduleManagerDialectName(m *ModuleManager) string {
	if m == nil {
		return ""
	}
	if m.runtimeScope == nil {
		return ""
	}
	session := m.runtimeScope.Session()
	if session == nil {
		return ""
	}
	if session.DB == nil {
		return ""
	}
	// Dialector lives on *Config; a zero gorm.DB has nil Config and would panic on Name().
	if session.Config == nil || session.Dialector == nil {
		return ""
	}
	return strings.ToLower(strings.TrimSpace(session.Dialector.Name()))
}

// moduleManagerDialectNameFn is overridable in tests.
var moduleManagerDialectNameFn = moduleManagerDialectName

// shouldPauseLeaseRenew is true for SQLite (and unknown dialect, which defaults to
// SQLite-safe pause). Postgres/MySQL keep lease renew active during commit.
func shouldPauseLeaseRenew(dialect string) bool {
	switch strings.ToLower(strings.TrimSpace(dialect)) {
	case "postgres", "postgresql", "mysql", "mariadb", "sqlserver":
		return false
	default:
		return true
	}
}

// runWithLeaseRenewPaused pauses lease renew when manager is non-nil, otherwise runs fn directly.
func runWithLeaseRenewPaused(manager *ModuleManager, fn func() error) error {
	if manager != nil {
		return manager.withLeaseRenewPaused(fn)
	}
	if fn == nil {
		return nil
	}
	return fn()
}

// renewLeaseOnTick renews the module-manager lease unless commit TX paused renewals.
func (m *ModuleManager) renewLeaseOnTick(locker statepkg.Locker, ctx context.Context, resource, ownerId string, ttl time.Duration) {
	if m == nil || locker == nil {
		return
	}
	// TryLock: if a commit holds leaseRenewMu, skip this tick entirely.
	if !m.leaseRenewMu.TryLock() {
		return
	}
	defer m.leaseRenewMu.Unlock()
	if m.pauseLeaseRenewDepth.Load() > 0 {
		return
	}
	if err := locker.Renew(ctx, resource, ownerId, ttl); err != nil && m.runtimeScope != nil {
		m.runtimeScope.Logger().Warn("module manager lease renew failed", "resource", resource, "error", err)
	}
}

// releaseLeaseWithContextFallback tries to release a lease using the current
// operation context first (which can reuse an active sqlite transaction/session),
// then falls back to a fresh background context when needed.
func releaseLeaseWithContextFallback(runtimeScope scope.Scope, locker statepkg.Locker, operationCtx context.Context, resource, ownerID, label string) {
	if locker == nil {
		return
	}

	if operationCtx != nil && operationCtx.Err() == nil {
		primaryErr := func() error {
			primaryCtx, primaryCancel := context.WithTimeout(operationCtx, 2*time.Second)
			defer primaryCancel()
			return locker.Release(primaryCtx, resource, ownerID)
		}()

		if primaryErr == nil {
			return
		} else if errors.Is(primaryErr, statepkg.ErrLeaseNotOwner) || errors.Is(primaryErr, statepkg.ErrLeaseNotHeld) {
			if runtimeScope != nil {
				runtimeScope.Logger().Warn(label+" lease release failed", "resource", resource, "error", primaryErr)
			}
			return
		} else if runtimeScope != nil {
			runtimeScope.Logger().Debug(label+" lease release retry with background context", "resource", resource, "error", primaryErr)
		}
	}

	releaseCtx, releaseCancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer releaseCancel()
	if err := locker.Release(releaseCtx, resource, ownerID); err != nil && !errors.Is(err, statepkg.ErrLeaseNotOwner) && !errors.Is(err, statepkg.ErrLeaseNotHeld) {
		if runtimeScope != nil {
			runtimeScope.Logger().Warn(label+" lease release failed", "resource", resource, "error", err)
		}
	}
}

// migrateBaseModule applies CatalogEntities DDL. Call from install/upgrade of
// core (and ensureMetaTables cold/bootstrap paths), not from Plan Load/Peek.
func (m *ModuleManager) migrateBaseModule() error {
	if migrateBaseModuleHook != nil {
		return migrateBaseModuleHook(m)
	}
	started := time.Now()
	m.runtimeScope.Logger().Debug("base module entity migration started")
	if m.runtimeScope == nil || m.runtimeScope.Session() == nil || m.runtimeScope.Session().DB == nil {
		return xfmt.Errorf("error migrating base module: session is unavailable")
	}
	// Shares process memo with ensureMetaTables so repeated write-path calls
	// do not remigrate the same sql.DB pool.
	if err := ensureCatalogSchemaMigrated(m.runtimeScope.Session().DB); err != nil {
		return xfmt.Errorf("error migrating base module: %w", err)
	}
	m.runtimeScope.Logger().Debug("base module entity migration completed", "step", moduleStepBaseEntityMigrate, "duration_ms", time.Since(started).Milliseconds())
	return nil
}

func (m *ModuleManager) resolveInstallModuleFromOrigin(ctx context.Context, name string) (*meta.Module, error) {
	if err := m.ensureMetaTables(); err != nil {
		return nil, err
	}
	if ctx == nil {
		ctx = context.Background()
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, xfmt.Errorf("module name is empty")
	}

	if cache := PrefetchedInstallModulesFromContext(ctx); cache != nil {
		if mod := lookupPrefetchedModule(cache, name); mod != nil {
			if meta.IsCoreModule(mod.Name) {
				if err := m.migrateBaseModule(); err != nil {
					return nil, err
				}
			}
			return mod, nil
		}
		return nil, xfmt.Errorf("module %s was not prefetched for install", name)
	}

	return m.fetchInstallModuleFromOrigin(ctx, name)
}

// Peek returns a module from origin without persisting it. It may AutoMigrate
// catalog tables via ensureMetaTables (write/bootstrap path). Plan uses
// ReadOnlyResolver / peekModuleRecord instead so preview never remigrates.
func (m *ModuleManager) Peek(ctx context.Context, name string) (*meta.Module, error) {
	if err := m.ensureMetaTables(); err != nil {
		return nil, err
	}
	return m.peekModuleRecord(ctx, name)
}

// Load returns a module row from the DB (any status). Catalog AutoMigrate is
// only via ensureMetaTables when tables are bootstrapped; it does not call
// migrateBaseModule — install/upgrade of core must migrate explicitly.
func (m *ModuleManager) Load(name string) (*meta.Module, error) {
	if err := m.ensureMetaTables(); err != nil {
		return nil, err
	}
	return m.loadModuleRecord(name)
}

// SchemaPlan computes the schema plan for an installed module without applying DDL.
// It uses a read-only module lookup (same idea as ReadOnlyResolver) so dry-run
// never AutoMigrates meta/base tables.
func (m *ModuleManager) SchemaPlan(ctx context.Context, name string) (schema.SchemaPlan, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return schema.SchemaPlan{}, xfmt.Errorf("module name is empty")
	}
	mod, err := m.loadInstalledModuleRecord(name)
	if err != nil {
		return schema.SchemaPlan{}, err
	}
	if mod == nil {
		return schema.SchemaPlan{}, xfmt.Errorf("module %s is not installed", name)
	}
	scopeForPlan := m.runtimeScope
	if ctx != nil {
		scopeForPlan = m.runtimeScope.WithContext(ctx)
	}
	migrator, err := schema.NewMigrator(scopeForPlan, mod)
	if err != nil {
		return schema.SchemaPlan{}, xfmt.Errorf("error preparing schema migrator for module %s: %w", name, err)
	}
	return migrator.PlanOnly()
}

// peekModuleRecord peeks origin without ensureMetaTables / migrateBaseModule.
func (m *ModuleManager) peekModuleRecord(ctx context.Context, name string) (*meta.Module, error) {
	if m == nil {
		return nil, xfmt.Errorf("module manager is nil")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	coordinator := m.newOriginCoordinator()
	module, err := coordinator.Peek(ctx, name)
	if err != nil {
		return nil, xfmt.Errorf("error peeking module %s: %w", name, err)
	}
	return module, nil
}

// loadModuleRecord loads a module row by name (any status) without
// ensureMetaTables / migrateBaseModule.
func (m *ModuleManager) loadModuleRecord(name string) (*meta.Module, error) {
	if m == nil || m.runtimeScope == nil || m.runtimeScope.Session() == nil {
		return nil, xfmt.Errorf("runtime scope is nil")
	}
	var module meta.Module
	if result := m.runtimeScope.Session().
		Preload("Dependencies", func(db *gorm.DB) *gorm.DB { return db.Where("status = ?", meta.Installed).Order("id ASC") }).
		Preload("Dependents", func(db *gorm.DB) *gorm.DB { return db.Where("status = ?", meta.Installed).Order("id ASC") }).
		Where("name = ?", name).Take(&module); result.Error != nil {
		if !errors.Is(result.Error, gorm.ErrRecordNotFound) {
			return nil, xfmt.Errorf("error loading module %s: %w", name, result.Error)
		}
		return nil, nil
	}
	return &module, nil
}

// loadInstalledModuleRecord loads an installed module row without ensureMetaTables / migrateBaseModule.
func (m *ModuleManager) loadInstalledModuleRecord(name string) (*meta.Module, error) {
	if m == nil || m.runtimeScope == nil || m.runtimeScope.Session() == nil {
		return nil, xfmt.Errorf("runtime scope is nil")
	}
	var module meta.Module
	if result := m.runtimeScope.Session().
		Preload("Dependencies", func(db *gorm.DB) *gorm.DB { return db.Where("status = ?", meta.Installed).Order("id ASC") }).
		Preload("Dependents", func(db *gorm.DB) *gorm.DB { return db.Where("status = ?", meta.Installed).Order("id ASC") }).
		Where("name = ? AND status = ?", name, meta.Installed).Take(&module); result.Error != nil {
		if !errors.Is(result.Error, gorm.ErrRecordNotFound) {
			return nil, xfmt.Errorf("error loading module %s: %w", name, result.Error)
		}
		return nil, nil
	}
	return &module, nil
}

func ensureOpIDInContext(ctx context.Context) (context.Context, string) {
	if ctx == nil {
		ctx = context.Background()
	}
	if opid, ok := staging.OpIDFromContext(ctx); ok {
		return ctx, opid
	}
	opid := staging.NewOpID()
	return staging.WithOpID(ctx, opid), opid
}

func moduleOpLogger(logger *slog.Logger, opid string, op plan.OpType, moduleName string) *slog.Logger {
	if logger == nil {
		logger = slog.Default()
	}
	attrs := []any{"opid", opid, "op", string(op), "module", moduleName}
	return logger.With(attrs...)
}

// moduleUserLogger is the console-facing boundary logger: module name only
// (no opid/op). Use for upgrading/upgraded style messages.
func moduleUserLogger(logger *slog.Logger, moduleName string) *slog.Logger {
	if logger == nil {
		logger = slog.Default()
	}
	moduleName = strings.TrimSpace(moduleName)
	if moduleName == "" {
		return logger
	}
	return logger.With("module", moduleName)
}

// Heartbeat timing for non-TTY install progress (overridable in tests).
var (
	moduleOpStageHeartbeatMu        sync.RWMutex
	moduleOpStageHeartbeatThreshold = 5 * time.Second
	moduleOpStageHeartbeatInterval  = 5 * time.Second
)

func moduleOpStageHeartbeatConfig() (threshold, interval time.Duration) {
	moduleOpStageHeartbeatMu.RLock()
	defer moduleOpStageHeartbeatMu.RUnlock()
	return moduleOpStageHeartbeatThreshold, moduleOpStageHeartbeatInterval
}

func setModuleOpStageHeartbeatConfig(threshold, interval time.Duration) (prevThreshold, prevInterval time.Duration) {
	moduleOpStageHeartbeatMu.Lock()
	defer moduleOpStageHeartbeatMu.Unlock()
	prevThreshold, prevInterval = moduleOpStageHeartbeatThreshold, moduleOpStageHeartbeatInterval
	moduleOpStageHeartbeatThreshold = threshold
	moduleOpStageHeartbeatInterval = interval
	return prevThreshold, prevInterval
}

var (
	metaBootstrapHeartbeatMu        sync.RWMutex
	metaBootstrapHeartbeatThreshold = 5 * time.Second
	metaBootstrapHeartbeatInterval  = 5 * time.Second
)

func metaBootstrapHeartbeatConfig() (threshold, interval time.Duration) {
	metaBootstrapHeartbeatMu.RLock()
	defer metaBootstrapHeartbeatMu.RUnlock()
	return metaBootstrapHeartbeatThreshold, metaBootstrapHeartbeatInterval
}

func setMetaBootstrapHeartbeatConfig(threshold, interval time.Duration) (prevThreshold, prevInterval time.Duration) {
	metaBootstrapHeartbeatMu.Lock()
	defer metaBootstrapHeartbeatMu.Unlock()
	prevThreshold, prevInterval = metaBootstrapHeartbeatThreshold, metaBootstrapHeartbeatInterval
	metaBootstrapHeartbeatThreshold = threshold
	metaBootstrapHeartbeatInterval = interval
	return prevThreshold, prevInterval
}

// buildModuleOperationPlan is plan.BuildPlan; tests may stub failures.
var buildModuleOperationPlan = plan.BuildPlan

// loadModuleForLifecycle is ModuleManager.Load; tests may stub finalize failures.
var loadModuleForLifecycle = func(m *ModuleManager, name string) (*meta.Module, error) {
	return m.Load(name)
}

// executeModulePipeline is pipeline.Execute; tests may stub a successful pipeline.
var executeModulePipeline = pipeline.Execute

// phaseEndModuleCandidates selects modules for PhaseEnd; tests may stub the list.
var phaseEndModuleCandidates = phaseEndCandidates

// listInstalledApplicationNames lists installed apps for core upgrades; tests may stub failures.
var listInstalledApplicationNames = func(m *ModuleManager, ctx context.Context) ([]string, error) {
	return m.listInstalledApps(ctx)
}

type installSpinnerStateData struct {
	heartbeatStage  string
	stageStartedAt  time.Time
	lastHeartbeatAt time.Time
	active          bool
	planningStep    string
	resolvedModules int
	resolvedDeps    int
	currentModule   string
	currentIndex    int
	totalModules    int
}

type installSpinnerStateHolder struct {
	mu   sync.Mutex
	data installSpinnerStateData
}

func appendInstallOperationHeartbeatAttrs(attrs []any, state installSpinnerStateData, planningStepLabel func(string) string) []any {
	if stageLabel := installHeartbeatStageLabel(state.heartbeatStage); stageLabel != "" {
		attrs = append(attrs, "stage_label", stageLabel)
	}
	if state.planningStep != "" {
		attrs = append(attrs, "planning_step", planningStepLabel(state.planningStep))
	}
	if state.resolvedModules > 0 {
		attrs = append(attrs, "resolved_modules", state.resolvedModules)
	}
	if state.resolvedDeps > 0 {
		attrs = append(attrs, "resolved_dependencies", state.resolvedDeps)
	}
	if state.currentModule != "" {
		attrs = append(attrs, "current_module", state.currentModule)
	}
	if state.currentIndex > 0 {
		attrs = append(attrs, "current_index", state.currentIndex)
	}
	if state.totalModules > 0 {
		attrs = append(attrs, "total_modules", state.totalModules)
	}
	return attrs
}

// mergeUniqueModuleNames concatenates name lists in order, skipping blanks/duplicates.
func mergeUniqueModuleNames(parts ...[]string) []string {
	seen := map[string]struct{}{}
	out := make([]string, 0)
	for _, names := range parts {
		for _, raw := range names {
			name := strings.TrimSpace(raw)
			if name == "" {
				continue
			}
			if _, ok := seen[name]; ok {
				continue
			}
			seen[name] = struct{}{}
			out = append(out, name)
		}
	}
	return out
}

func moduleOperationPlanMessage(op plan.OpType) string {
	switch op {
	case plan.OpInstall:
		return "installing"
	case plan.OpUninstall:
		return "uninstalling"
	default:
		return "upgrading"
	}
}

func moduleOperationCompletedMessage(op plan.OpType) string {
	switch op {
	case plan.OpInstall:
		return "module install finished"
	case plan.OpUninstall:
		return "module uninstall finished"
	default:
		return "module upgrade finished"
	}
}

func moduleOperationPlanDebugAttrs(opPlan plan.Plan) []any {
	return []any{
		"modules", opPlan.ModuleOrder,
		"modules_count", len(opPlan.ModuleOrder),
		"ensure", opPlan.EnsureOrder,
		"apps", opPlan.AffectedApps,
		"ensure_count", len(opPlan.EnsureOrder),
		"apps_count", len(opPlan.AffectedApps),
		"needs_global_web_build", opPlan.NeedsGlobalWebBuild,
	}
}

func moduleOperationCompletedInfoAttrs(duration time.Duration) []any {
	return []any{
		"duration_ms", duration.Milliseconds(),
	}
}

// moduleStepSpinnerMessage maps long lifecycle steps to short spinner copy.
// Unknown steps return empty so micro-steps do not thrash the line.
func moduleStepSpinnerMessage(moduleName, step string) string {
	moduleName = strings.TrimSpace(moduleName)
	if moduleName == "" {
		moduleName = "unknown"
	}
	switch strings.TrimSpace(step) {
	case moduleStepSchema:
		return fmt.Sprintf("%s: updating database schema", moduleName)
	case moduleStepBuild:
		return fmt.Sprintf("%s: building module artifacts", moduleName)
	case moduleStepPersist:
		return fmt.Sprintf("%s: persisting module catalog", moduleName)
	case moduleStepInitdataRuntime:
		return fmt.Sprintf("%s: preparing initdata runtime", moduleName)
	case moduleStepData:
		return fmt.Sprintf("%s: loading module data", moduleName)
	case moduleStepTerminology:
		return fmt.Sprintf("%s: importing terminology", moduleName)
	case moduleStepOriginResolve:
		return fmt.Sprintf("%s: resolving module source", moduleName)
	case moduleStepHook(hooks.PhasePreUpgrade):
		return fmt.Sprintf("%s: running pre-upgrade hooks", moduleName)
	case moduleStepHook(hooks.PhasePostUpgrade):
		return fmt.Sprintf("%s: running post-upgrade hooks", moduleName)
	case moduleStepHook(hooks.PhasePreInit):
		return fmt.Sprintf("%s: running pre-init hooks", moduleName)
	case moduleStepHook(hooks.PhasePostInit):
		return fmt.Sprintf("%s: running post-init hooks", moduleName)
	case moduleStepHook(hooks.PhasePreUninstall):
		return fmt.Sprintf("%s: running pre-uninstall hooks", moduleName)
	case moduleStepHook(hooks.PhasePostUninstall):
		return fmt.Sprintf("%s: running post-uninstall hooks", moduleName)
	case moduleStepCleanup:
		return fmt.Sprintf("%s: cleaning module data", moduleName)
	default:
		return ""
	}
}

func bindOpStepSpinner(opCtx *opContext, setSpinnerStage func(stage, message string)) {
	if opCtx == nil || setSpinnerStage == nil {
		return
	}
	opCtx.onStepStart = func(moduleName, step string) {
		if msg := moduleStepSpinnerMessage(moduleName, step); msg != "" {
			setSpinnerStage("module.step", msg)
		}
	}
}

// handleUpgradeEnsureProgress maps ensure/upgrade module progress events to spinner stages.
// Returns true when the event was handled (caller should skip shared pipeline progress).
func moduleInstallProgressSpinnerMessage(progress pipeline.ModuleInstallProgress, totalInstallModules int) string {
	moduleName := strings.TrimSpace(progress.Module)
	if moduleName == "" {
		moduleName = "unknown"
	}
	message := fmt.Sprintf("%s: installing module (%d/%d)", moduleName, progress.Current, totalInstallModules)
	if progress.Stage == pipeline.ModuleInstallProgressStageFailed {
		message = fmt.Sprintf("%s: module install failed (%d/%d)", moduleName, progress.Current, totalInstallModules)
	}
	return message
}

// installHeartbeatStageLabel maps install spinner stage keys to heartbeat copy.
func installHeartbeatStageLabel(rawStage string) string {
	switch strings.TrimSpace(rawStage) {
	case "planning":
		return "Planning module operation"
	case "pipeline.app_stage":
		return "Preparing app builds"
	case "pipeline.app_build":
		return "Building app backend"
	case "pipeline.app_generate":
		return "Generating app APIs"
	case "pipeline.bundles_build":
		return "Building shared backend bundles"
	case "pipeline.web_build":
		return "Building shared web assets"
	case "finalizing.phase_end":
		return "Finalizing"
	case "finalizing.index_refresh":
		return "Refreshing module origin"
	case "finalizing.index_sync":
		return "Syncing module origin"
	case "module.step":
		return "Module step"
	default:
		stage := strings.ReplaceAll(strings.TrimSpace(rawStage), ".", " ")
		stage = strings.ReplaceAll(stage, "_", " ")
		if stage == "" {
			return ""
		}
		return strings.ToUpper(stage[:1]) + stage[1:]
	}
}

func restoreJSExecutorScripts(logger *slog.Logger, exec jsexecutor.ScriptExecutor, scripts []*jsengine.JsScript) {
	if exec == nil {
		return
	}
	exec.SetJsScripts(scripts)
	if err := exec.Reload(scripts...); err != nil && logger != nil {
		logger.Warn("failed to restore js executor scripts", "error", err)
	}
}

// handleUninstallModuleProgress maps uninstall module progress events to spinner stages.
func handleUninstallModuleProgress(
	event pipeline.ProgressEvent,
	setSpinnerStage func(stage, message string),
) bool {
	moduleName := strings.TrimSpace(event.Module)
	if moduleName == "" {
		moduleName = "unknown"
	}
	switch event.Stage {
	case pipeline.ProgressStageModuleUninstallStarted:
		if event.Total > 0 && event.Current > 0 {
			setSpinnerStage("uninstalling.modules", fmt.Sprintf("%s: uninstalling module (%d/%d)", moduleName, event.Current, event.Total))
			return true
		}
		setSpinnerStage("uninstalling.modules", fmt.Sprintf("%s: uninstalling module", moduleName))
		return true
	case pipeline.ProgressStageModuleUninstallFailed:
		if event.Total > 0 && event.Current > 0 {
			setSpinnerStage("uninstalling.modules", fmt.Sprintf("%s: module uninstall failed (%d/%d)", moduleName, event.Current, event.Total))
			return true
		}
		setSpinnerStage("uninstalling.modules", fmt.Sprintf("%s: module uninstall failed", moduleName))
		return true
	default:
		return false
	}
}

func handleUpgradeEnsureProgress(
	event pipeline.ProgressEvent,
	setSpinnerStage func(stage, message string),
) bool {
	moduleName := strings.TrimSpace(event.Module)
	if moduleName == "" {
		moduleName = "unknown"
	}
	switch event.Stage {
	case pipeline.ProgressStageModuleInstallStarted:
		if event.Total > 0 && event.Current > 0 {
			setSpinnerStage("upgrading.ensure", fmt.Sprintf("%s: installing required module (%d/%d)", moduleName, event.Current, event.Total))
			return true
		}
		setSpinnerStage("upgrading.ensure", fmt.Sprintf("%s: installing required module", moduleName))
		return true
	case pipeline.ProgressStageModuleInstallFailed:
		if event.Total > 0 && event.Current > 0 {
			setSpinnerStage("upgrading.ensure", fmt.Sprintf("%s: failed installing required module (%d/%d)", moduleName, event.Current, event.Total))
			return true
		}
		setSpinnerStage("upgrading.ensure", fmt.Sprintf("%s: failed installing required module", moduleName))
		return true
	case pipeline.ProgressStageModuleUpgradeStarted:
		if event.Total > 0 && event.Current > 0 {
			setSpinnerStage("upgrading.modules", fmt.Sprintf("%s: upgrading module (%d/%d)", moduleName, event.Current, event.Total))
			return true
		}
		setSpinnerStage("upgrading.modules", fmt.Sprintf("%s: upgrading module", moduleName))
		return true
	case pipeline.ProgressStageModuleUpgradeFailed:
		if event.Total > 0 && event.Current > 0 {
			setSpinnerStage("upgrading.modules", fmt.Sprintf("%s: module upgrade failed (%d/%d)", moduleName, event.Current, event.Total))
			return true
		}
		setSpinnerStage("upgrading.modules", fmt.Sprintf("%s: module upgrade failed", moduleName))
		return true
	default:
		return false
	}
}

func handlePipelineSharedProgress(
	event pipeline.ProgressEvent,
	op plan.OpType,
	rootModuleName string,
	affectedAppsCount int,
	setSpinnerStage func(stage, message string),
) bool {
	appName := strings.TrimSpace(event.App)
	if appName == "" {
		appName = "unknown"
	}
	uninstall := op == plan.OpUninstall

	switch event.Stage {
	case pipeline.ProgressStageAppStageStarted:
		totalApps := event.Total
		if totalApps < 1 {
			totalApps = affectedAppsCount
		}
		if uninstall {
			setSpinnerStage("pipeline.app_stage", fmt.Sprintf("%s: updating %d app(s)", rootModuleName, totalApps))
		} else {
			setSpinnerStage("pipeline.app_stage", fmt.Sprintf("%s: preparing %d app build(s)", rootModuleName, totalApps))
		}
		return true
	case pipeline.ProgressStageAppBuildStarted:
		if uninstall {
			if event.Total > 0 && event.Current > 0 {
				setSpinnerStage("pipeline.app_build", fmt.Sprintf("%s: rebuilding app backend (%d/%d)", appName, event.Current, event.Total))
				return true
			}
			setSpinnerStage("pipeline.app_build", fmt.Sprintf("%s: rebuilding app backend", appName))
			return true
		}
		if event.Total > 0 && event.Current > 0 {
			setSpinnerStage("pipeline.app_build", fmt.Sprintf("%s: building app backend (%d/%d)", appName, event.Current, event.Total))
			return true
		}
		setSpinnerStage("pipeline.app_build", fmt.Sprintf("%s: building app backend", appName))
		return true
	case pipeline.ProgressStageAppGenerateStarted:
		if uninstall {
			if event.Total > 0 && event.Current > 0 {
				setSpinnerStage("pipeline.app_generate", fmt.Sprintf("%s: regenerating app APIs (%d/%d)", appName, event.Current, event.Total))
				return true
			}
			setSpinnerStage("pipeline.app_generate", fmt.Sprintf("%s: regenerating app APIs", appName))
			return true
		}
		if event.Total > 0 && event.Current > 0 {
			setSpinnerStage("pipeline.app_generate", fmt.Sprintf("%s: generating app APIs (%d/%d)", appName, event.Current, event.Total))
			return true
		}
		setSpinnerStage("pipeline.app_generate", fmt.Sprintf("%s: generating app APIs", appName))
		return true
	case pipeline.ProgressStageBundlesBuildStarted:
		if uninstall {
			setSpinnerStage("pipeline.bundles_build", fmt.Sprintf("%s: rebuilding shared backend bundles", rootModuleName))
		} else {
			setSpinnerStage("pipeline.bundles_build", fmt.Sprintf("%s: building shared backend bundles", rootModuleName))
		}
		return true
	case pipeline.ProgressStageWebBuildStarted:
		if uninstall {
			setSpinnerStage("pipeline.web_build", fmt.Sprintf("%s: rebuilding shared web assets", rootModuleName))
		} else {
			setSpinnerStage("pipeline.web_build", fmt.Sprintf("%s: building shared web assets", rootModuleName))
		}
		return true
	default:
		return false
	}
}

func nullString(value string) sql.NullString {
	value = strings.TrimSpace(value)
	if value == "" {
		return sql.NullString{}
	}
	return sql.NullString{String: value, Valid: true}
}

func (m *ModuleManager) resolveGeneratedAPIRoot() (string, error) {
	runtimeOpts := m.resolvedRuntimeOptions()
	generatedAPIRoot, err := modulegenerator.WorkspaceGeneratedAPIRoot(runtimeOpts.modulesPath, runtimeOpts.defaultChoysumPath)
	if err != nil {
		return "", xfmt.Errorf("resolve workspace generated api root: %w", err)
	}
	return generatedAPIRoot, nil
}

func (m *ModuleManager) refreshModuleSourceSnapshotForLocalModules(ctx context.Context, moduleNames []string) error {
	if ctx == nil {
		ctx = context.Background()
	}
	if len(moduleNames) == 0 {
		return nil
	}

	runtimeOpts := m.resolvedRuntimeOptions()
	modulesPath := strings.TrimSpace(runtimeOpts.modulesPath)
	now := time.Now()
	seen := make(map[string]struct{}, len(moduleNames))

	for _, raw := range moduleNames {
		name := strings.TrimSpace(raw)
		if name == "" {
			continue
		}
		if _, ok := seen[name]; ok {
			continue
		}
		seen[name] = struct{}{}

		packageJSONPath := filepath.Join(modulesPath, name, "package.json")
		packageJSONData, readErr := os.ReadFile(packageJSONPath)

		entry := modmeta.ModuleSourceSnapshot{
			ModuleName:       name,
			SourceType:       "local",
			SourceRef:        "local",
			Available:        readErr == nil,
			ManifestJson:     packageJSONData,
			LocalPath:        nullString(filepath.Join(modulesPath, name)),
			LastSyncAt:       &now,
			LastErrorMessage: nullString(""),
		}
		if readErr != nil {
			entry.ManifestJson = nil
			entry.LastErrorMessage = nullString("package.json not found")
		}

		mod, loadErr := m.Load(name)
		if loadErr != nil {
			m.runtimeScope.Logger().Warn("module load during index refresh failed", "module", name, "error", loadErr)
		} else if mod != nil {
			entry.Version = nullString(mod.Version)
		}

		if err := m.runtimeScope.Session().WithContext(ctx).
			Clauses(clause.OnConflict{
				Columns:   []clause.Column{{Name: "module_name"}, {Name: "source_type"}, {Name: "source_ref"}},
				DoUpdates: clause.AssignmentColumns([]string{"available", "version", "manifest_json", "local_path", "last_sync_at", "last_error_message"}),
			}).
			Create(&entry).Error; err != nil {
			return xfmt.Errorf("refresh module origin for %s: %w", name, err)
		}
	}

	return nil
}

func containsModuleName(moduleNames []string, target string) bool {
	target = strings.TrimSpace(target)
	if target == "" {
		return false
	}
	for _, moduleName := range moduleNames {
		if strings.EqualFold(strings.TrimSpace(moduleName), target) {
			return true
		}
	}
	return false
}

func (m *ModuleManager) syncModuleSourceSnapshotAfterInstall(ctx context.Context, logger *slog.Logger, moduleNames []string) error {
	if syncModuleSourceSnapshotAfterInstallHook != nil {
		return syncModuleSourceSnapshotAfterInstallHook(m, ctx, logger, moduleNames)
	}
	if !containsModuleName(moduleNames, "meta") {
		return nil
	}
	syncFn := m.moduleSourceSnapshotSyncLocal
	if syncFn == nil {
		syncFn = SyncLocalModuleSourceSnapshot
	}
	if _, err := syncFn(ctx, m.runtimeScope, m.lockerFactory); err != nil {
		if logger != nil {
			logger.Warn("module origin sync after meta install failed", "error", err)
		}
	}
	return nil
}

func (m *ModuleManager) Install(ctx context.Context, name string) error {
	return m.withModuleManagerLease(ctx, func() error {
		ctx, opid := ensureOpIDInContext(ctx)
		resetSemanticMetricsForOp()
		defer logSemanticMetricsSummary(m.runtimeScope.Logger(), opid)
		name = strings.TrimSpace(name)
		if name == "" {
			return xfmt.Errorf("module name is empty")
		}

		rootModule, err := m.resolveInstallModuleFromOrigin(ctx, name)
		if err != nil {
			return err
		}
		if rootModule == nil {
			return xfmt.Errorf("module %s not found in origin", name)
		}

		moduleName := strings.TrimSpace(rootModule.Name)
		if moduleName == "" {
			return xfmt.Errorf("resolved module name is empty")
		}

		// Idempotent fast-path: if the module is already installed AND all declared
		// dependencies are installed, treat `install` as a no-op (no rebuild).
		existing, err := m.Load(moduleName)
		if err != nil {
			return err
		}
		if existing != nil && existing.Status == meta.Installed {
			depsOK := true
			if len(existing.DependsStr) > 0 {
				var deps []string
				if err := json.Unmarshal(existing.DependsStr, &deps); err != nil {
					return xfmt.Errorf("unmarshal depends for %s: %w", moduleName, err)
				}
				seen := map[string]bool{}
				for _, dep := range deps {
					dep = strings.TrimSpace(dep)
					if dep == "" || seen[dep] {
						continue
					}
					seen[dep] = true
					loadDep := installDeclaredDependencyLoadFn
					var depMod *meta.Module
					var err error
					if loadDep != nil {
						depMod, err = loadDep(m, dep)
					} else {
						depMod, err = m.Load(dep)
					}
					if err != nil {
						return err
					}
					if depMod == nil || depMod.Status != meta.Installed {
						depsOK = false
						break
					}
				}
			}
			if depsOK {
				logger := moduleOpLogger(m.runtimeScope.Logger(), opid, plan.OpInstall, moduleName)
				logger.Info("module operation skipped", "reason", "already_installed")
				return nil
			}
		}

		runtimeOpts := m.resolvedRuntimeOptions()
		opCtx := newOpContext()
		installOp := OperationOptionsFromContext(ctx)
		opCtx.withDemo = installOp.WithDemo
		if len(installOp.UnitTestServiceEntryOverrides) > 0 {
			opCtx.unitTestServiceEntryOverrides = installOp.UnitTestServiceEntryOverrides
		}
		opCtx.opid = opid
		stageCtx := staging.WithTmpRoot(ctx, runtimeOpts.tmpPath)
		generatedAPIRoot, err := m.resolveGeneratedAPIRoot()
		if err != nil {
			return err
		}
		if err := stagingCleanupCrashArtifactsFn(stageCtx, []string{
			runtimeOpts.distPath,
			generatedAPIRoot,
		}, opid); err != nil {
			return err
		}
		logger := moduleOpLogger(m.runtimeScope.Logger(), opid, plan.OpInstall, rootModule.Name)
		rootModuleName := moduleName
		userLogger := moduleUserLogger(m.runtimeScope.Logger(), rootModuleName)
		moduleInstallProgressLine := logutil.ProgressLineFromContext(stageCtx)
		isInteractiveTTY := moduleInstallProgressLine != nil && moduleInstallProgressLine.IsTTY()
		totalInstallModules := 0
		heartbeatThreshold, heartbeatInterval := moduleOpStageHeartbeatConfig()
		var installSpinnerState installSpinnerStateHolder
		spinnerTicker := logutil.ProgressTickerFromContext(stageCtx)
		ownsSpinnerTicker := false
		if spinnerTicker == nil {
			spinnerTicker = logutil.NewProgressTicker(moduleInstallProgressLine, logutil.ProgressTickerOptions{Interval: 120 * time.Millisecond})
			ownsSpinnerTicker = true
		}
		if ownsSpinnerTicker {
			defer spinnerTicker.Stop()
		}

		planningStepLabel := func(rawStep string) string {
			switch strings.TrimSpace(rawStep) {
			case "resolve_dependencies":
				return "Resolving dependencies"
			case "resolve_modules":
				return "Resolving modules"
			case "resolve_web_build":
				return "Evaluating web build requirements"
			case "waiting_plan_result":
				return "Preparing plan"
			default:
				step := strings.ReplaceAll(strings.TrimSpace(rawStep), "_", " ")
				if step == "" {
					return ""
				}
				return strings.ToUpper(step[:1]) + step[1:]
			}
		}
		stopHeartbeat := func() {}
		if logger != nil && !isInteractiveTTY {
			stopCh := make(chan struct{})
			doneCh := make(chan struct{})
			go func() {
				defer close(doneCh)
				ticker := time.NewTicker(heartbeatInterval)
				defer ticker.Stop()
				for {
					select {
					case <-stopCh:
						return
					case now := <-ticker.C:
						installSpinnerState.mu.Lock()
						heartbeatDue := false
						if installSpinnerState.data.active && installSpinnerState.data.heartbeatStage != "" && !installSpinnerState.data.stageStartedAt.IsZero() {
							elapsed := now.Sub(installSpinnerState.data.stageStartedAt)
							if elapsed >= heartbeatThreshold && now.Sub(installSpinnerState.data.lastHeartbeatAt) >= heartbeatInterval {
								heartbeatDue = true
								installSpinnerState.data.lastHeartbeatAt = now
							}
						}
						state := installSpinnerState.data
						installSpinnerState.mu.Unlock()

						if heartbeatDue {
							attrs := []any{
								"stage", state.heartbeatStage,
								"elapsed_ms", now.Sub(state.stageStartedAt).Milliseconds(),
							}
							attrs = appendInstallOperationHeartbeatAttrs(attrs, state, planningStepLabel)
							logger.Info("module operation stage heartbeat", attrs...)
						}
					}
				}
			}()
			stopHeartbeat = func() {
				close(stopCh)
				<-doneCh
			}
		}
		defer stopHeartbeat()

		setSpinnerMessage := func(message string) {
			message = strings.TrimSpace(message)
			if message == "" {
				return
			}
			installSpinnerState.mu.Lock()
			installSpinnerState.data.active = true
			installSpinnerState.mu.Unlock()
			spinnerTicker.SetMessage(message)
		}
		setSpinnerStage := func(stage, message string) {
			stage = strings.TrimSpace(stage)
			now := time.Now()
			installSpinnerState.mu.Lock()
			installSpinnerState.data.heartbeatStage = stage
			installSpinnerState.data.stageStartedAt = now
			installSpinnerState.data.lastHeartbeatAt = now
			installSpinnerState.data.active = true
			if !strings.EqualFold(stage, "planning") {
				installSpinnerState.data.planningStep = ""
				installSpinnerState.data.resolvedModules = 0
				installSpinnerState.data.resolvedDeps = 0
			}
			installSpinnerState.mu.Unlock()
			spinnerTicker.SetMessage(message)
		}
		bindOpStepSpinnerFn(opCtx, setSpinnerStage)
		clearSpinnerState := func() {
			installSpinnerState.mu.Lock()
			installSpinnerState.data = installSpinnerStateData{}
			installSpinnerState.mu.Unlock()
			spinnerTicker.Clear()
		}
		planningSpinnerMessage := func(progress plan.BuildPlanProgress) string {
			base := fmt.Sprintf("%s: planning module operation", rootModuleName)
			step := planningStepLabel(progress.Step)
			currentModule := strings.TrimSpace(progress.CurrentModule)
			switch {
			case step != "" && currentModule != "":
				return fmt.Sprintf("%s (%s for %s)", base, step, currentModule)
			case step != "":
				return fmt.Sprintf("%s (%s)", base, step)
			case currentModule != "":
				return fmt.Sprintf("%s (%s)", base, currentModule)
			default:
				return base
			}
		}
		started := time.Now()
		planningStarted := time.Now()
		// Start/progress boundaries demote under TTY ProgressLine; completion stays Info.
		userLogger.Log(stageCtx, logutil.ProgressDetailLogLevel(stageCtx), "planning")
		setSpinnerStage("planning", planningSpinnerMessage(plan.BuildPlanProgress{Step: "waiting_plan_result"}))
		installSpinnerState.mu.Lock()
		installSpinnerState.data.planningStep = "waiting_plan_result"
		installSpinnerState.mu.Unlock()
		planningCtx := plan.WithBuildPlanProgressReporter(ctx, func(progress plan.BuildPlanProgress) {
			currentModule := strings.TrimSpace(progress.CurrentModule)
			installSpinnerState.mu.Lock()
			installSpinnerState.data.planningStep = strings.TrimSpace(progress.Step)
			installSpinnerState.data.resolvedModules = progress.ResolvedModules
			installSpinnerState.data.resolvedDeps = progress.ResolvedDependencies
			if currentModule != "" {
				installSpinnerState.data.currentModule = currentModule
			}
			installSpinnerState.mu.Unlock()
			setSpinnerMessage(planningSpinnerMessage(progress))
			if installPlanningSpinnerProbeFn != nil {
				installPlanningSpinnerProbeFn(setSpinnerMessage)
			}
		})
		opPlan, err := buildModuleOperationPlan(planningCtx, plan.OpInstall, rootModule, m, planBuildOptionsFromContext(ctx)...)
		clearSpinnerState()
		if err != nil {
			return err
		}
		planningDuration := time.Since(planningStarted)
		userLogger.Log(stageCtx, logutil.ProgressDetailLogLevel(stageCtx), moduleOperationPlanMessage(plan.OpInstall))
		logger.Debug("module operation plan details", append(moduleOperationPlanDebugAttrs(opPlan), "duration_ms", planningDuration.Milliseconds())...)
		totalInstallModules = len(opPlan.ModuleOrder)
		isBundleMode := strings.EqualFold(strings.TrimSpace(runtimeOpts.compileBundleMode), "bundle")
		var bundlesTargetFn func() (string, error)
		var buildBundlesFn func(stageCtx context.Context, distBundlesStagingDir string, affectedProtoStaging map[string]string) error
		if m.compilerExecutor != nil {
			previousExecutorScripts := m.compilerExecutor.GetJsScripts()
			defer func() {
				restoreJSExecutorScripts(logger, m.compilerExecutor, previousExecutorScripts)
			}()
		}
		if isBundleMode {
			bundlesTargetFn = func() (string, error) { return config.BundlesDir(runtimeOpts.distPath), nil }
			buildBundlesFn = func(stageCtx context.Context, distBundlesStagingDir string, affectedProtoStaging map[string]string) error {
				return m.buildBackendBundlesToDir(stageCtx, distBundlesStagingDir, affectedProtoStaging)
			}
		}
		moduleOps := moduleOpCtxBinder{m: m, opCtx: opCtx}
		skipWeb, rememberWeb := m.globalWebSkipCallbacks()
		err = executeModulePipeline(stageCtx, opPlan, rootModule, pipeline.Callbacks{
			Logger: logger,
			OnProgress: func(event pipeline.ProgressEvent) {
				_ = handlePipelineSharedProgress(event, plan.OpInstall, rootModuleName, len(opPlan.AffectedApps), setSpinnerStage)
			},
			OnInstallProgress: func(progress pipeline.ModuleInstallProgress) {
				if totalInstallModules == 0 {
					return
				}
				moduleName := strings.TrimSpace(progress.Module)
				if moduleName == "" {
					moduleName = "unknown"
				}
				installSpinnerState.mu.Lock()
				installSpinnerState.data.currentModule = moduleName
				installSpinnerState.data.currentIndex = progress.Current
				installSpinnerState.data.totalModules = totalInstallModules
				installSpinnerState.mu.Unlock()

				message := moduleInstallProgressSpinnerMessage(progress, totalInstallModules)
				switch progress.Stage {
				case pipeline.ModuleInstallProgressStageStarted, pipeline.ModuleInstallProgressStageFailed:
					setSpinnerStage("installing.modules", message)
					if installOnInstallProgressAfterFn != nil {
						installOnInstallProgressAfterFn()
					}
					return
				case pipeline.ModuleInstallProgressStageCompleted:
					clearSpinnerState()
				}
				if moduleInstallProgressLine == nil {
					return
				}
			},
			ResolveInstallModuleFromOrigin: m.resolveInstallModuleFromOrigin,
			ResolveInstalledModule:         m.Load,
			Install:                        moduleOps.install,
			Uninstall:                      moduleOps.uninstall,
			Upgrade:                        moduleOps.upgrade,
			AppTargets: func(appName string) (string, pipeline.ModulesAppTargets, error) {
				distAppDir := ""
				if !isBundleMode {
					distAppDir = config.AppDir(runtimeOpts.distPath, appName)
				}
				protoDir := filepath.Join(generatedAPIRoot, "proto", appName)
				webDir := filepath.Join(generatedAPIRoot, "web", appName)
				serviceDir := filepath.Join(generatedAPIRoot, "service", appName)
				modulesTargets := pipeline.ModulesAppTargets{
					ProtoDir:        protoDir,
					WebDir:          webDir,
					ServiceDir:      serviceDir,
					RuntimeProtoDir: config.APIAppProtoDir(runtimeOpts.distPath, appName),
				}
				return distAppDir, modulesTargets, nil
			},
			BundlesTarget: bundlesTargetFn,
			WebTarget: func() (string, error) {
				return config.WebDir(runtimeOpts.distPath), nil
			},
			DistManifestTarget: func() (string, error) {
				return filepath.Join(runtimeOpts.distPath, distmanifest.DistManifestFileName), nil
			},
			WriteDistManifest: func(stageCtx context.Context, distManifestStagingPath string) error {
				return modulemanifest.WriteDistManifest(stageCtx, m.runtimeScope, runtimeOpts.compileBundleMode, distManifestStagingPath)
			},
			BuildBackendApp: func(stageCtx context.Context, appName string, distAppStagingDir string) error {
				return m.buildBackendAppToDir(stageCtx, appName, distAppStagingDir)
			},
			GenerateApp: func(stageCtx context.Context, appName string, modulesStaging pipeline.ModulesAppTargets, distAppStagingDir string) error {
				return m.generateAppToDirs(stageCtx, appName, modulesStaging, distAppStagingDir)
			},
			BuildBackendBundles: buildBundlesFn,
			GlobalWebBuild: func(stageCtx context.Context, distWebStagingDir string) error {
				return m.buildGlobalWebToDir(stageCtx, distWebStagingDir)
			},
			ShouldSkipGlobalWebBuild: skipWeb,
			RememberGlobalWebDigest:  rememberWeb,
		})
		if err != nil {
			clearSpinnerState()
			return err
		}

		userLogger.Log(stageCtx, logutil.ProgressDetailLogLevel(stageCtx), "finalizing")
		finalizingStarted := time.Now()

		phaseEndModules := phaseEndModuleCandidates(plan.OpInstall, opPlan.ModuleOrder, nil, opCtx)
		totalFinalizingModules := len(phaseEndModules)
		setSpinnerStage(
			"finalizing.phase_end",
			fmt.Sprintf("%s: finalizing (%d modules)", rootModuleName, totalFinalizingModules),
		)
		phaseEndStarted := time.Now()
		for i, name := range phaseEndModules {
			moduleName := strings.TrimSpace(name)
			installSpinnerState.mu.Lock()
			installSpinnerState.data.currentModule = moduleName
			installSpinnerState.data.currentIndex = i + 1
			installSpinnerState.data.totalModules = totalFinalizingModules
			installSpinnerState.mu.Unlock()
			setSpinnerMessage(fmt.Sprintf("%s: finalizing (%d/%d)", moduleName, i+1, totalFinalizingModules))
			mod, err := m.Load(name)
			if err != nil {
				clearSpinnerState()
				return err
			}
			if mod == nil {
				continue
			}
			fromVersion := ""
			if opCtx != nil {
				fromVersion = opCtx.getFromVersion(name)
			}
			if runner := scriptsNewRunnerFn(m.runtimeScope, m.compilerExecutor, mod); runner != nil {
				modulePhaseEndStarted := time.Now()
				if err := scriptsRunPhaseFn(runner, m.runtimeScope.Context(), scripts.RunOptions{Phase: scripts.PhaseEnd, FromVersion: fromVersion, ToVersion: mod.Version, ReuseExecutorScripts: m.compilerExecutor != nil}); err != nil {
					clearSpinnerState()
					return err
				}
				logFinalizingPhaseEndModule(stageCtx, logger, moduleName, time.Since(modulePhaseEndStarted))
			}
		}
		phaseEndDuration := time.Since(phaseEndStarted)
		logFinalizingPhaseEnd(stageCtx, logger, phaseEndDuration)

		setSpinnerStage("finalizing.index_refresh", fmt.Sprintf("%s: refreshing module origin", rootModuleName))
		indexRefreshStarted := time.Now()
		if err := m.refreshModuleSourceSnapshotForLocalModules(ctx, opPlan.ModuleOrder); err != nil {
			clearSpinnerState()
			return err
		}
		indexRefreshDuration := time.Since(indexRefreshStarted)
		logger.Debug("module operation finalizing index refresh completed", "step", "index_refresh", "duration_ms", indexRefreshDuration.Milliseconds())

		setSpinnerStage("finalizing.index_sync", fmt.Sprintf("%s: syncing module origin", rootModuleName))
		indexSyncStarted := time.Now()
		if err := m.syncModuleSourceSnapshotAfterInstall(ctx, logger, opPlan.ModuleOrder); err != nil {
			clearSpinnerState()
			return err
		}
		indexSyncDuration := time.Since(indexSyncStarted)
		logger.Debug("module operation finalizing index sync completed", "step", "index_sync", "duration_ms", indexSyncDuration.Milliseconds())
		clearSpinnerState()

		finalizingDuration := time.Since(finalizingStarted)
		logger.Debug("module operation finalizing timings",
			"finalizing_duration_ms", finalizingDuration.Milliseconds(),
			"phase_end_duration_ms", phaseEndDuration.Milliseconds(),
			"index_refresh_duration_ms", indexRefreshDuration.Milliseconds(),
			"index_sync_duration_ms", indexSyncDuration.Milliseconds(),
		)
		userLogger.Log(stageCtx, logutil.ProgressBoundaryLogLevel(stageCtx), moduleOperationCompletedMessage(plan.OpInstall), moduleOperationCompletedInfoAttrs(time.Since(started))...)
		return nil
	})
}

func (m *ModuleManager) Uninstall(ctx context.Context, name string) error {
	name = strings.TrimSpace(name)
	if name == "" {
		return xfmt.Errorf("module name is empty")
	}
	mod, err := moduleManagerLoadForUninstallFn(m, name)
	if err != nil {
		return err
	}
	if mod == nil {
		return xfmt.Errorf("module %s not found", name)
	}

	return m.withModuleManagerLease(ctx, func() error {
		ctx, opid := ensureOpIDInContext(ctx)
		resetSemanticMetricsForOp()
		defer logSemanticMetricsSummary(m.runtimeScope.Logger(), opid)

		runtimeOpts := m.resolvedRuntimeOptions()
		opCtx := newOpContext()
		opCtx.withDemo = OperationOptionsFromContext(ctx).WithDemo
		opCtx.opid = opid
		stageCtx := staging.WithTmpRoot(ctx, runtimeOpts.tmpPath)
		generatedAPIRoot, err := m.resolveGeneratedAPIRoot()
		if err != nil {
			return err
		}
		if err := stagingCleanupCrashArtifactsFn(stageCtx, []string{
			runtimeOpts.distPath,
			generatedAPIRoot,
		}, opid); err != nil {
			return err
		}
		rootModuleName := strings.TrimSpace(mod.Name)
		if rootModuleName == "" {
			rootModuleName = name
		}
		moduleProgressLine := logutil.ProgressLineFromContext(stageCtx)
		spinnerTicker := logutil.ProgressTickerFromContext(stageCtx)
		ownsSpinnerTicker := false
		if spinnerTicker == nil {
			spinnerTicker = logutil.NewProgressTicker(moduleProgressLine, logutil.ProgressTickerOptions{Interval: 120 * time.Millisecond})
			ownsSpinnerTicker = true
		}
		if ownsSpinnerTicker {
			defer spinnerTicker.Stop()
		}
		setSpinnerStage := func(stage, message string) {
			_ = stage
			message = strings.TrimSpace(message)
			if message == "" {
				return
			}
			spinnerTicker.SetMessage(message)
		}
		bindOpStepSpinnerFn(opCtx, setSpinnerStage)
		clearSpinnerState := func() {
			spinnerTicker.Clear()
		}
		logger := moduleOpLogger(m.runtimeScope.Logger(), opid, plan.OpUninstall, mod.Name)
		userLogger := moduleUserLogger(m.runtimeScope.Logger(), rootModuleName)
		// Restore scripts even when BuildPlan fails after executor mutation.
		if m.compilerExecutor != nil {
			previousExecutorScripts := m.compilerExecutor.GetJsScripts()
			defer func() {
				restoreJSExecutorScripts(logger, m.compilerExecutor, previousExecutorScripts)
			}()
		}
		planningStarted := time.Now()
		setSpinnerStage("planning", fmt.Sprintf("%s: planning", rootModuleName))
		opPlan, err := buildModuleOperationPlan(ctx, plan.OpUninstall, mod, m, planBuildOptionsFromContext(ctx)...)
		clearSpinnerState()
		if err != nil {
			return err
		}
		planningDuration := time.Since(planningStarted)
		userLogger.Log(stageCtx, logutil.ProgressDetailLogLevel(stageCtx), moduleOperationPlanMessage(opPlan.Op))
		logger.Debug("module operation plan details", append(moduleOperationPlanDebugAttrs(opPlan), "duration_ms", planningDuration.Milliseconds())...)
		isBundleMode := strings.EqualFold(strings.TrimSpace(runtimeOpts.compileBundleMode), "bundle")
		var bundlesTargetFn func() (string, error)
		var buildBundlesFn func(stageCtx context.Context, distBundlesStagingDir string, affectedProtoStaging map[string]string) error
		if isBundleMode {
			bundlesTargetFn = func() (string, error) { return config.BundlesDir(runtimeOpts.distPath), nil }
			buildBundlesFn = func(stageCtx context.Context, distBundlesStagingDir string, affectedProtoStaging map[string]string) error {
				return m.buildBackendBundlesToDir(stageCtx, distBundlesStagingDir, affectedProtoStaging)
			}
		}
		moduleOps := moduleOpCtxBinder{m: m, opCtx: opCtx}
		started := time.Now()
		skipWeb, rememberWeb := m.globalWebSkipCallbacks()
		err = executeModulePipeline(stageCtx, opPlan, mod, pipeline.Callbacks{
			Logger: logger,
			OnProgress: func(event pipeline.ProgressEvent) {
				if handleUninstallModuleProgress(event, setSpinnerStage) {
					return
				}
				_ = handlePipelineSharedProgress(event, opPlan.Op, rootModuleName, len(opPlan.AffectedApps), setSpinnerStage)
			},
			ResolveInstalledModule: m.Load,
			Install:                moduleOps.install,
			Uninstall:              moduleOps.uninstall,
			Upgrade:                moduleOps.upgrade,
			AppTargets: func(appName string) (string, pipeline.ModulesAppTargets, error) {
				distAppDir := ""
				if !isBundleMode {
					distAppDir = config.AppDir(runtimeOpts.distPath, appName)
				}
				protoDir := filepath.Join(generatedAPIRoot, "proto", appName)
				webDir := filepath.Join(generatedAPIRoot, "web", appName)
				serviceDir := filepath.Join(generatedAPIRoot, "service", appName)
				modulesTargets := pipeline.ModulesAppTargets{
					ProtoDir:        protoDir,
					WebDir:          webDir,
					ServiceDir:      serviceDir,
					RuntimeProtoDir: config.APIAppProtoDir(runtimeOpts.distPath, appName),
				}
				return distAppDir, modulesTargets, nil
			},
			BundlesTarget: bundlesTargetFn,
			WebTarget: func() (string, error) {
				return config.WebDir(runtimeOpts.distPath), nil
			},
			DistManifestTarget: func() (string, error) {
				return filepath.Join(runtimeOpts.distPath, distmanifest.DistManifestFileName), nil
			},
			WriteDistManifest: func(stageCtx context.Context, distManifestStagingPath string) error {
				return modulemanifest.WriteDistManifest(stageCtx, m.runtimeScope, runtimeOpts.compileBundleMode, distManifestStagingPath)
			},
			BuildBackendApp: func(stageCtx context.Context, appName string, distAppStagingDir string) error {
				return m.buildBackendAppToDir(stageCtx, appName, distAppStagingDir)
			},
			GenerateApp: func(stageCtx context.Context, appName string, modulesStaging pipeline.ModulesAppTargets, distAppStagingDir string) error {
				return m.generateAppToDirs(stageCtx, appName, modulesStaging, distAppStagingDir)
			},
			BuildBackendBundles: buildBundlesFn,
			GlobalWebBuild: func(stageCtx context.Context, distWebStagingDir string) error {
				return m.buildGlobalWebToDir(stageCtx, distWebStagingDir)
			},
			ShouldSkipGlobalWebBuild: skipWeb,
			RememberGlobalWebDigest:  rememberWeb,
		})
		if err != nil {
			clearSpinnerState()
			return err
		}
		clearSpinnerState()
		userLogger.Log(stageCtx, logutil.ProgressBoundaryLogLevel(stageCtx), moduleOperationCompletedMessage(opPlan.Op), moduleOperationCompletedInfoAttrs(time.Since(started))...)
		return nil
	})
}

func (m *ModuleManager) Upgrade(ctx context.Context, name string) error {
	input := strings.TrimSpace(name)
	if input == "" {
		return xfmt.Errorf("module name is empty")
	}

	parsed, err := parseModuleUpgradeInputFn(input)
	if err != nil {
		return xfmt.Errorf("error parsing module input %s: %w", input, err)
	}
	moduleName := strings.TrimSpace(parsed.LocalName)
	if parsed.Kind == moduleorigin.InputKindRegistry {
		moduleName = strings.TrimSpace(parsed.ModuleName)
	}
	if moduleName == "" {
		return xfmt.Errorf("module name is empty")
	}
	if parsed.Kind == moduleorigin.InputKindLocal {
		mod, loadErr := m.Load(moduleName)
		if loadErr != nil {
			return loadErr
		}
		if mod == nil {
			return xfmt.Errorf("module %s not found (maybe uninstalled); use `install %s`", moduleName, moduleName)
		}
	}
	if parsed.Kind == moduleorigin.InputKindRegistry {
		coordinator := m.newOriginCoordinator()
		if _, peekErr := coordinator.Peek(ctx, input); peekErr != nil {
			return peekErr
		}
	}

	return m.withModuleManagerLease(ctx, func() error {
		ctx, opid := ensureOpIDInContext(ctx)
		resetSemanticMetricsForOp()
		defer logSemanticMetricsSummary(m.runtimeScope.Logger(), opid)

		originSwitch, err := prepareUpgradeOriginSwitchFn(m, ctx, parsed, moduleName, opid)
		if err != nil {
			return err
		}
		rollbackUpgradeOrigin := func(mainErr error) error {
			if mainErr == nil || originSwitch == nil {
				return mainErr
			}
			if rollbackErr := originSwitch.Rollback(); rollbackErr != nil {
				return xfmt.Errorf("upgrade failed: %w; origin rollback failed: %v", mainErr, rollbackErr)
			}
			return mainErr
		}

		mod, err := m.Load(moduleName)
		if err != nil {
			return rollbackUpgradeOrigin(err)
		}
		if mod == nil {
			return rollbackUpgradeOrigin(xfmt.Errorf("module %s not found (maybe uninstalled); use `install %s`", moduleName, moduleName))
		}

		runtimeOpts := m.resolvedRuntimeOptions()
		opCtx := newOpContext()
		opCtx.withDemo = OperationOptionsFromContext(ctx).WithDemo
		opCtx.opid = opid
		stageCtx := staging.WithTmpRoot(ctx, runtimeOpts.tmpPath)
		generatedAPIRoot, err := m.resolveGeneratedAPIRoot()
		if err != nil {
			return rollbackUpgradeOrigin(err)
		}
		if err := stagingCleanupCrashArtifactsFn(stageCtx, []string{
			runtimeOpts.distPath,
			generatedAPIRoot,
		}, opid); err != nil {
			return rollbackUpgradeOrigin(err)
		}
		rootModuleName := moduleName
		moduleProgressLine := logutil.ProgressLineFromContext(stageCtx)
		spinnerTicker := logutil.ProgressTickerFromContext(stageCtx)
		ownsSpinnerTicker := false
		if spinnerTicker == nil {
			spinnerTicker = logutil.NewProgressTicker(moduleProgressLine, logutil.ProgressTickerOptions{Interval: 120 * time.Millisecond})
			ownsSpinnerTicker = true
		}
		if ownsSpinnerTicker {
			defer spinnerTicker.Stop()
		}
		setSpinnerStage := func(stage, message string) {
			_ = stage
			message = strings.TrimSpace(message)
			if message == "" {
				return
			}
			spinnerTicker.SetMessage(message)
		}
		bindOpStepSpinnerFn(opCtx, setSpinnerStage)
		clearSpinnerState := func() {
			spinnerTicker.Clear()
		}
		logger := moduleOpLogger(m.runtimeScope.Logger(), opid, plan.OpUpgrade, mod.Name)
		userLogger := moduleUserLogger(m.runtimeScope.Logger(), rootModuleName)
		if m.compilerExecutor != nil {
			previousExecutorScripts := m.compilerExecutor.GetJsScripts()
			defer func() {
				restoreJSExecutorScripts(logger, m.compilerExecutor, previousExecutorScripts)
			}()
		}
		planningStarted := time.Now()
		setSpinnerStage("planning", fmt.Sprintf("%s: planning", rootModuleName))
		opPlan, err := buildModuleOperationPlan(ctx, plan.OpUpgrade, mod, m, planBuildOptionsFromContext(ctx)...)
		if err != nil {
			clearSpinnerState()
			return rollbackUpgradeOrigin(err)
		}
		if meta.IsCoreModule(mod.Name) {
			apps, err := listInstalledApplicationNames(m, ctx)
			if err != nil {
				clearSpinnerState()
				return rollbackUpgradeOrigin(err)
			}
			if len(apps) > 0 {
				opPlan.AffectedApps = apps
			}
		}
		clearSpinnerState()
		planningDuration := time.Since(planningStarted)
		userLogger.Log(stageCtx, logutil.ProgressDetailLogLevel(stageCtx), moduleOperationPlanMessage(opPlan.Op))
		logger.Debug("module operation plan details", append(moduleOperationPlanDebugAttrs(opPlan), "duration_ms", planningDuration.Milliseconds())...)
		isBundleMode := strings.EqualFold(strings.TrimSpace(runtimeOpts.compileBundleMode), "bundle")
		var bundlesTargetFn func() (string, error)
		var buildBundlesFn func(stageCtx context.Context, distBundlesStagingDir string, affectedProtoStaging map[string]string) error
		if isBundleMode {
			bundlesTargetFn = func() (string, error) { return config.BundlesDir(runtimeOpts.distPath), nil }
			buildBundlesFn = func(stageCtx context.Context, distBundlesStagingDir string, affectedProtoStaging map[string]string) error {
				return m.buildBackendBundlesToDir(stageCtx, distBundlesStagingDir, affectedProtoStaging)
			}
		}
		started := time.Now()
		moduleOps := moduleOpCtxBinder{m: m, opCtx: opCtx}
		skipWeb, rememberWeb := m.globalWebSkipCallbacks()
		err = executeModulePipeline(stageCtx, opPlan, mod, pipeline.Callbacks{
			Logger: logger,
			OnProgress: func(event pipeline.ProgressEvent) {
				if handleUpgradeEnsureProgress(event, setSpinnerStage) {
					return
				}
				_ = handlePipelineSharedProgress(event, opPlan.Op, rootModuleName, len(opPlan.AffectedApps), setSpinnerStage)
			},
			ResolveInstallModuleFromOrigin: m.resolveInstallModuleFromOrigin,
			ResolveInstalledModule:         m.Load,
			Install:                        moduleOps.install,
			Upgrade:                        moduleOps.upgrade,
			AppTargets: func(appName string) (string, pipeline.ModulesAppTargets, error) {
				distAppDir := ""
				if !isBundleMode {
					distAppDir = config.AppDir(runtimeOpts.distPath, appName)
				}
				protoDir := filepath.Join(generatedAPIRoot, "proto", appName)
				webDir := filepath.Join(generatedAPIRoot, "web", appName)
				serviceDir := filepath.Join(generatedAPIRoot, "service", appName)
				modulesTargets := pipeline.ModulesAppTargets{
					ProtoDir:        protoDir,
					WebDir:          webDir,
					ServiceDir:      serviceDir,
					RuntimeProtoDir: config.APIAppProtoDir(runtimeOpts.distPath, appName),
				}
				return distAppDir, modulesTargets, nil
			},
			BundlesTarget: bundlesTargetFn,
			WebTarget: func() (string, error) {
				return config.WebDir(runtimeOpts.distPath), nil
			},
			DistManifestTarget: func() (string, error) {
				return filepath.Join(runtimeOpts.distPath, distmanifest.DistManifestFileName), nil
			},
			WriteDistManifest: func(stageCtx context.Context, distManifestStagingPath string) error {
				return modulemanifest.WriteDistManifest(stageCtx, m.runtimeScope, runtimeOpts.compileBundleMode, distManifestStagingPath)
			},
			BuildBackendApp: func(stageCtx context.Context, appName string, distAppStagingDir string) error {
				return m.buildBackendAppToDir(stageCtx, appName, distAppStagingDir)
			},
			GenerateApp: func(stageCtx context.Context, appName string, modulesStaging pipeline.ModulesAppTargets, distAppStagingDir string) error {
				return m.generateAppToDirs(stageCtx, appName, modulesStaging, distAppStagingDir)
			},
			BuildBackendBundles: buildBundlesFn,
			GlobalWebBuild: func(stageCtx context.Context, distWebStagingDir string) error {
				return m.buildGlobalWebToDir(stageCtx, distWebStagingDir)
			},
			ShouldSkipGlobalWebBuild: skipWeb,
			RememberGlobalWebDigest:  rememberWeb,
		})
		if err != nil {
			clearSpinnerState()
			return rollbackUpgradeOrigin(err)
		}
		clearSpinnerState()
		// PhaseEnd only for upgraded targets plus EnsureOrder modules newly installed
		// in this op (already-installed shell deps are skipped).
		finalizeModules := phaseEndModuleCandidates(opPlan.Op, opPlan.ModuleOrder, opPlan.EnsureOrder, opCtx)
		totalFinalizingModules := len(finalizeModules)
		setSpinnerStage(
			"finalizing.phase_end",
			fmt.Sprintf("%s: finalizing (%d modules)", rootModuleName, totalFinalizingModules),
		)
		phaseEndStarted := time.Now()
		for i, moduleName := range finalizeModules {
			setSpinnerStage(
				"finalizing.phase_end",
				fmt.Sprintf("%s: finalizing (%d/%d)", strings.TrimSpace(moduleName), i+1, totalFinalizingModules),
			)
			mod, err := loadModuleForLifecycle(m, moduleName)
			if err != nil {
				clearSpinnerState()
				return rollbackUpgradeOrigin(err)
			}
			if mod == nil {
				continue
			}
			fromVersion := ""
			if opCtx != nil {
				fromVersion = opCtx.getFromVersion(moduleName)
			}
			if runner := scriptsNewRunnerFn(m.runtimeScope, m.compilerExecutor, mod); runner != nil {
				modulePhaseEndStarted := time.Now()
				if err := scriptsRunPhaseFn(runner, m.runtimeScope.Context(), scripts.RunOptions{Phase: scripts.PhaseEnd, FromVersion: fromVersion, ToVersion: mod.Version, ReuseExecutorScripts: m.compilerExecutor != nil}); err != nil {
					clearSpinnerState()
					return rollbackUpgradeOrigin(err)
				}
				logFinalizingPhaseEndModule(stageCtx, logger, strings.TrimSpace(moduleName), time.Since(modulePhaseEndStarted))
			}
		}
		phaseEndDuration := time.Since(phaseEndStarted)
		logFinalizingPhaseEnd(stageCtx, logger, phaseEndDuration)
		setSpinnerStage("finalizing.index_refresh", fmt.Sprintf("%s: refreshing module origin", rootModuleName))
		// Index refresh still covers EnsureOrder ∪ ModuleOrder so newly ensured shells stay indexed.
		indexModules := mergeUniqueModuleNames(opPlan.EnsureOrder, opPlan.ModuleOrder)
		if err := m.refreshModuleSourceSnapshotForLocalModules(ctx, indexModules); err != nil {
			clearSpinnerState()
			return rollbackUpgradeOrigin(err)
		}
		clearSpinnerState()
		if originSwitch != nil {
			if err := originSwitch.Commit(); err != nil {
				return xfmt.Errorf("upgrade succeeded but origin cleanup failed: %w", err)
			}
		}
		logger.Debug("module operation finalizing timings",
			"phase_end_duration_ms", phaseEndDuration.Milliseconds(),
		)
		userLogger.Log(stageCtx, logutil.ProgressBoundaryLogLevel(stageCtx), moduleOperationCompletedMessage(opPlan.Op), moduleOperationCompletedInfoAttrs(time.Since(started))...)
		return nil
	})
}

type moduleOpCtxBinder struct {
	m     *ModuleManager
	opCtx *opContext
}

func (b moduleOpCtxBinder) install(mod *meta.Module) error {
	return b.m.installWithCtx(mod, b.opCtx)
}

func (b moduleOpCtxBinder) uninstall(mod *meta.Module) error {
	return b.m.uninstallWithCtx(mod, b.opCtx)
}

func (b moduleOpCtxBinder) upgrade(mod *meta.Module) error {
	return b.m.upgradeWithCtx(mod, b.opCtx)
}

// listInstalledApps returns distinct non-empty application_str values for
// installed modules (including application "web" for TranslationTerm codegen).
func (m *ModuleManager) listInstalledApps(ctx context.Context) ([]string, error) {
	if ctx == nil {
		ctx = context.Background()
	}

	var names []string
	if err := m.runtimeScope.Session().WithContext(ctx).
		Model(&meta.Module{}).
		Where("status = ?", meta.Installed).
		Where("application_str <> ''").
		Distinct("application_str").
		Pluck("application_str", &names).Error; err != nil {
		return nil, xfmt.Errorf("list installed apps: %w", err)
	}

	apps := make([]string, 0, len(names))
	for _, name := range names {
		name = strings.TrimSpace(name)
		if name == "" {
			continue
		}
		// Include application "web" so core upgrades regenerate api/web/proto
		// (TranslationTerm EnsureServiceEntry). Global SPA remains dist/web.
		apps = append(apps, name)
	}

	sort.Strings(apps)
	return apps, nil
}

func (m *ModuleManager) installWithCtx(module *meta.Module, ctx *opContext) error {
	if err := m.ensureMetaTables(); err != nil {
		return err
	}
	if ctx.isInstallDone(module.Name) {
		return nil
	}
	if cycle := ctx.pushInstall(module.Name); cycle != nil {
		return xfmt.Errorf("dependency cycle detected: %s", strings.Join(cycle, " -> "))
	}
	defer ctx.popInstall(module.Name)

	installer := newModuleInstaller(m.runtimeScope, m.compilerExecutor, module, m, ctx)
	didInstall, err := installer.install()
	if err != nil {
		return xfmt.Errorf("error installing module %s: %w", module.Name, err)
	}
	// already_installed short-circuit returns didInstall=false without install work.
	if didInstall {
		ctx.markInstallTouched(module.Name)
	}
	ctx.markInstallDone(module.Name)
	return nil
}

func (m *ModuleManager) uninstallWithCtx(module *meta.Module, ctx *opContext) error {
	if err := m.ensureMetaTables(); err != nil {
		return err
	}
	if ctx.isUninstallDone(module.Name) {
		return nil
	}
	if cycle := ctx.pushUninstall(module.Name); cycle != nil {
		return xfmt.Errorf("dependency cycle detected while uninstalling: %s", strings.Join(cycle, " -> "))
	}
	defer ctx.popUninstall(module.Name)

	uninstaller := newModuleUninstaller(m.runtimeScope, module, m, ctx)
	if err := uninstaller.uninstall(); err != nil {
		return xfmt.Errorf("error uninstalling module %s: %w", module.Name, err)
	}
	ctx.markUninstallDone(module.Name)
	return nil
}

func (m *ModuleManager) upgradeWithCtx(module *meta.Module, ctx *opContext) error {
	if err := m.ensureMetaTables(); err != nil {
		return err
	}
	if ctx.isUpgradeDone(module.Name) {
		return nil
	}
	if cycle := ctx.pushUpgrade(module.Name); cycle != nil {
		return xfmt.Errorf("dependency cycle detected while upgrading: %s", strings.Join(cycle, " -> "))
	}
	defer ctx.popUpgrade(module.Name)

	upgrader := newModuleUpgrader(m.runtimeScope, module, m, ctx)
	if err := upgrader.upgrade(); err != nil {
		return xfmt.Errorf("error upgrading module %s: %w", module.Name, err)
	}
	ctx.markUpgradeTouched(module.Name)
	ctx.markUpgradeDone(module.Name)
	return nil
}

func NewModuleManager(runtimeScope scope.Scope, compilerExecutor jsexecutor.ScriptExecutor, opts ...Option) *ModuleManager {
	m := &ModuleManager{
		runtimeScope:     runtimeScope,
		runtimeOptions:   runtimeOptionsFromScope(runtimeScope),
		compilerExecutor: compilerExecutor,
		lockerFactory: func(runtimeScope scope.Scope) statepkg.Locker {
			return lease.New(runtimeScope)
		},
		moduleSourceSnapshotSyncLocal: SyncLocalModuleSourceSnapshot,
	}

	// Default entity set: full catalog (pkg IR + dual-store raw + ops, incl. lock lease).
	m.entities = append([]any{}, modmeta.CatalogEntities()...)

	// Apply external injections.
	for _, opt := range opts {
		opt(m)
	}
	return m
}
