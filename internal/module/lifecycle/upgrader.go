// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"log/slog"
	"strings"
	"time"

	logutil "github.com/choysum-dev/choysum/internal/logger"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	"github.com/choysum-dev/choysum/internal/module/evolution/hooks"
	"github.com/choysum-dev/choysum/internal/module/evolution/schema"
	"github.com/choysum-dev/choysum/internal/module/evolution/scripts"
	"github.com/choysum-dev/choysum/internal/module/evolution/systemidentity"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/internal/module/policy"
	"github.com/choysum-dev/choysum/internal/persistence/sqliteretry"
	importpkg "github.com/choysum-dev/choysum/pkg/import"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	xfmt "golang.org/x/exp/errors/fmt"
)

// newUpgradeSchemaMigratorFn builds upgrade commit schema migrators; tests may inject failures.
var newUpgradeSchemaMigratorFn = schema.NewMigrator

type moduleUpgrader struct {
	runtimeScope  scope.Scope
	module        *meta.Module
	moduleManager *ModuleManager
	ctx           *opContext
}

const (
	moduleStepPrepare           = "prepare"
	moduleStepBuild             = "build"
	moduleStepPersist           = "persist"
	moduleStepInitdataRuntime   = "initdata_runtime"
	moduleStepInitialize        = "initialize"
	moduleStepSchema            = "schema"
	moduleStepData              = "data"
	moduleStepSave              = "save"
	moduleStepTerminology       = "terminology"
	moduleStepCleanup           = "cleanup"
	moduleStepFinalize          = "finalize"
	moduleStepBaseEntityMigrate = "base_entity_migrate"
	moduleStepWebBuild          = "web_build"
	moduleStepOriginResolve     = "origin_resolve"
	moduleStepPhaseEnd          = "phase_end"
)

func (m *moduleUpgrader) validate() error {
	return policy.RequireInstalledForUpgrade(m.module)
}

func moduleOperationStepInfoAttrs(step string, duration time.Duration, extra ...any) []any {
	attrs := []any{"duration_ms", duration.Milliseconds()}
	step = strings.TrimSpace(step)
	if step != "" {
		attrs = append(attrs, "step", step)
	}
	if len(extra) > 0 {
		attrs = append(attrs, extra...)
	}
	return attrs
}

func moduleOperationStepMessage(op plan.OpType) string {
	switch op {
	case plan.OpInstall:
		return "module install step completed"
	case plan.OpUninstall:
		return "module uninstall step completed"
	default:
		return "module upgrade step completed"
	}
}

// Soft steps (hooks/scripts/origin_resolve) and timed soft install steps
// (data/terminology) only surface at Info when they took meaningful wall time
// and were not skipped (non-TTY / no QuietProgress). Hard steps
// (build/persist/initdata_runtime/schema/web_build) default to Info.
// applyProgressChannelStepLevel then demotes any Info step to Debug when a TTY
// ProgressLine or QuietProgress owns the timeline. Other steps (including
// base_entity_migrate) stay Debug.
//
// Dual-channel UX: ProgressLine/spinner is the user-visible timeline; Info is
// for operation boundaries, schema DDL, and failures (plus slow steps when
// there is no interactive progress channel).
const moduleOperationStepInfoMinDuration = 100 * time.Millisecond

func extrasIndicateSkipped(extra []any) bool {
	for i := 0; i+1 < len(extra); i += 2 {
		key, ok := extra[i].(string)
		if !ok || key != "skipped" {
			continue
		}
		if skipped, ok := extra[i+1].(bool); ok && skipped {
			return true
		}
	}
	return false
}

func moduleOperationStepIsSoft(step string) bool {
	step = strings.TrimSpace(step)
	if step == moduleStepOriginResolve || step == moduleStepData || step == moduleStepTerminology {
		return true
	}
	return strings.HasPrefix(step, "hook.") || strings.HasPrefix(step, "scripts.")
}

func moduleOperationStepLogLevel(step string, duration time.Duration, extra ...any) slog.Level {
	step = strings.TrimSpace(step)
	switch step {
	case moduleStepBuild, moduleStepPersist, moduleStepInitdataRuntime, moduleStepSchema, moduleStepWebBuild:
		return slog.LevelInfo
	}
	if moduleOperationStepIsSoft(step) {
		if extrasIndicateSkipped(extra) || duration < moduleOperationStepInfoMinDuration {
			return slog.LevelDebug
		}
		return slog.LevelInfo
	}
	return slog.LevelDebug
}

// applyProgressChannelStepLevel demotes Info step rows when progress UX owns
// the timeline (QuietProgress or interactive TTY ProgressLine), including soft
// slow steps and hard steps. Non-TTY keeps the base Info decision.
func applyProgressChannelStepLevel(ctx context.Context, step string, level slog.Level) slog.Level {
	if level < slog.LevelInfo {
		return level
	}
	_ = step
	if logutil.QuietProgressFromContext(ctx) {
		return slog.LevelDebug
	}
	return logutil.ProgressDetailLogLevel(ctx)
}

func moduleStepHook(phase hooks.Phase) string {
	return "hook." + string(phase)
}

func moduleStepScripts(phase scripts.Phase) string {
	return "scripts." + string(phase)
}

// shouldSkipSameVersionMigrationScripts reports whether validate/pre/post migration
// Bundle work can be skipped because the version range admits no migrations.
func shouldSkipSameVersionMigrationScripts(fromVersion string, toVersion string) bool {
	return scripts.SameNormalizedVersion(fromVersion, toVersion)
}

func logModuleOperationStep(runtimeScope scope.Scope, opCtx *opContext, op plan.OpType, moduleName string, step string, started time.Time, extra ...any) {
	if runtimeScope == nil || runtimeScope.Logger() == nil || started.IsZero() {
		return
	}
	ctx := runtimeScope.Context()
	opid := ""
	if opCtx != nil {
		opid = strings.TrimSpace(opCtx.opid)
	}
	if opid != "" {
		ctx = staging.WithOpID(ctx, opid)
	} else {
		ctx, opid = ensureOpIDInContext(ctx)
	}
	logger := moduleOpLogger(runtimeScope.Logger(), opid, op, strings.TrimSpace(moduleName))
	duration := time.Since(started)
	level := applyProgressChannelStepLevel(ctx, step, moduleOperationStepLogLevel(step, duration, extra...))
	logger.Log(ctx, level, moduleOperationStepMessage(op), moduleOperationStepInfoAttrs(step, duration, extra...)...)
}

func (m *moduleUpgrader) logUpgradeStep(moduleName string, step string, started time.Time, extra ...any) {
	if m == nil {
		return
	}
	logModuleOperationStep(m.runtimeScope, m.ctx, plan.OpUpgrade, moduleName, step, started, extra...)
}

func (m *moduleUpgrader) upgrade() error {
	if err := m.validate(); err != nil {
		return xfmt.Errorf("error validating module %s: %w", m.module.Name, err)
	}
	// Scope intents to this module so nested dependency upgrades cannot clear
	// (or read) another module's bag; restore the previous bag on unwind.
	defer m.scopeSchemaIntents()()

	fromVersion := m.module.Version
	if m.ctx != nil {
		m.ctx.setFromVersion(m.module.Name, fromVersion)
	}
	prepareStarted := time.Now()
	reuseExec := reuseExecutorScriptsEnabled(m.moduleManager)
	if m.ctx != nil {
		m.ctx.reportStepStart(m.module.Name, moduleStepHook(hooks.PhasePreUpgrade))
	}
	if err := m.runUpgradeHookPhase(hooks.PhasePreUpgrade, m.module, fromVersion, nil, reuseExec, "pre_upgrade"); err != nil {
		return err
	}

	// Resolve target module version from origin without mutating origin binding during upgrade.
	resolveStarted := time.Now()
	if m.ctx != nil {
		m.ctx.reportStepStart(m.module.Name, moduleStepOriginResolve)
	}
	target, err := resolveUpgradeModuleFromOriginFn(m.moduleManager, m.runtimeScope.Context(), m.module.Name)
	if err != nil {
		return xfmt.Errorf("error resolving module %s from origin: %w", m.module.Name, err)
	}
	m.logUpgradeStep(m.module.Name, "origin_resolve", resolveStarted, "from_version", fromVersion)
	if m.module.Id.Valid {
		target.Id = m.module.Id
	}

	installer := newModuleInstaller(m.runtimeScope, m.moduleManager.compilerExecutor, target, m.moduleManager, m.ctx)
	if err := installer.validate(); err != nil {
		return xfmt.Errorf("error validating module %s: %w", target.Name, err)
	}

	if err := m.runUpgradePrepareMigrations(m.runtimeScope.Context(), target, fromVersion, reuseExec); err != nil {
		return err
	}
	m.logUpgradeStep(target.Name, moduleStepPrepare, prepareStarted, "from_version", fromVersion, "to_version", target.Version)

	var buildResult *module.BuildResult
	persistLater := false
	if installer.builder != nil {
		if split, ok := installer.builder.(module.SplitBuilder); ok {
			buildStarted := time.Now()
			if m.ctx != nil {
				m.ctx.reportStepStart(target.Name, moduleStepBuild)
			}
			result, err := split.BuildWithoutPersist()
			if err != nil {
				return xfmt.Errorf("error building module %s: %w", target.Name, err)
			}
			buildResult = result
			persistLater = true
			m.logUpgradeStep(target.Name, moduleStepBuild, buildStarted, "from_version", fromVersion, "to_version", target.Version)
		}
	}

	return m.upgradeAfterPrepare(installer, fromVersion, buildResult, persistLater)
}

// upgradeAfterPrepare runs the upgrade commit TX and finalize steps.
func (m *moduleUpgrader) upgradeAfterPrepare(
	installer *moduleInstaller,
	fromVersion string,
	buildResult *module.BuildResult,
	persistLater bool,
) error {
	if m == nil {
		return xfmt.Errorf("scope is nil")
	}
	if m.runtimeScope == nil {
		return xfmt.Errorf("scope is nil")
	}
	runtimeStarted := time.Now()
	name := ""
	if installer != nil && installer.module != nil {
		name = installer.module.Name
	}
	if m.ctx != nil && name != "" {
		m.ctx.reportStepStart(name, moduleStepInitdataRuntime)
	}
	if err := ensureInitdataRuntime(installerCompilerExecutor(installer), m.runtimeScope, buildResult); err != nil {
		return xfmt.Errorf("error preparing initdata runtime for module %s: %w", name, err)
	}
	m.logUpgradeStep(name, moduleStepInitdataRuntime, runtimeStarted)
	txHoldStarted := time.Now()
	err := m.runUpgradeCommitTX(m.runtimeScope, m.runtimeScope.Context(), installer, fromVersion, &buildResult, persistLater)
	LogModuleCommitTxHold(m.runtimeScope.Context(), m.runtimeScope.Logger(), "upgrade", "module_commit", txHoldStarted, err)
	if err != nil {
		return err
	}
	return m.finalizeUpgrade(installer.module, fromVersion, buildResult)
}

// runUpgradeCommitTX runs the upgrade commit Required TX, pausing lease renew when a manager is set.
func (m *moduleUpgrader) runUpgradeCommitTX(
	txRoot scope.Scope,
	ctx context.Context,
	installer *moduleInstaller,
	fromVersion string,
	buildResult **module.BuildResult,
	persistLater bool,
) error {
	if txRoot == nil {
		return xfmt.Errorf("scope is nil")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if buildResult == nil {
		return xfmt.Errorf("build result slot is nil")
	}
	if installer == nil || installer.module == nil {
		return xfmt.Errorf("upgrade commit installer is nil")
	}
	var committedResult *module.BuildResult
	var committedModule *meta.Module
	var origBuildModule *meta.Module
	if *buildResult != nil {
		origBuildModule = (*buildResult).Module
	}
	err := runWithLeaseRenewPaused(m.moduleManager, func() error {
		return txRoot.Transactor().Required(ctx, func(txScope scope.Scope, _ scope.Transaction) error {
			committed := installer.forCommitScope(txScope)
			upgrader := *m
			upgrader.runtimeScope = txScope
			result, commitErr := upgrader.commitUpgrade(committed, fromVersion, *buildResult, persistLater)
			if commitErr != nil {
				return commitErr
			}
			committedResult = result
			committedModule = committed.module
			return nil
		})
	})
	if err != nil {
		// Undo bindCommitBuildModule: the TX-local target copy was discarded.
		if *buildResult != nil {
			(*buildResult).Module = origBuildModule
		}
		return err
	}
	*buildResult = committedResult
	if committedModule != nil && installer.module != nil {
		*installer.module = *committedModule
	}
	if *buildResult != nil && installer.module != nil {
		// Repoint the published result at the caller's module; the TX-local copy
		// must not escape the commit.
		(*buildResult).Module = installer.module
	}
	return nil
}

func (m *moduleUpgrader) commitUpgrade(installer *moduleInstaller, fromVersion string, buildResult *module.BuildResult, persistLater bool) (*module.BuildResult, error) {
	// Commit TX is Persist/schema/data/save only. Upgrade hooks are PhasePreUpgrade /
	// PhasePostUpgrade in prepare/finalize — not install pre_init (commitUpgrade is separate
	// from commitInstall).
	if installer == nil || installer.module == nil {
		return nil, xfmt.Errorf("upgrade commit installer is nil")
	}
	target := installer.module
	bindCommitBuildModule(buildResult, target)

	if installer.builder != nil {
		if persistLater {
			persistStarted := time.Now()
			if m.ctx != nil {
				m.ctx.reportStepStart(target.Name, moduleStepPersist)
			}
			if split, ok := installer.builder.(module.SplitBuilder); ok {
				if err := split.Persist(buildResult); err != nil {
					return nil, xfmt.Errorf("error persisting module %s: %w", target.Name, err)
				}
			} else {
				return nil, xfmt.Errorf("builder does not support Persist for module %s", target.Name)
			}
			m.logUpgradeStep(target.Name, moduleStepPersist, persistStarted, "from_version", fromVersion, "to_version", target.Version)
		} else {
			buildStarted := time.Now()
			result, err := installer.builder.Build()
			if err != nil {
				return nil, xfmt.Errorf("error building module %s: %w", target.Name, err)
			}
			buildResult = result
			m.logUpgradeStep(target.Name, moduleStepBuild, buildStarted, "from_version", fromVersion, "to_version", target.Version)
		}
	}

	migrator, err := newUpgradeSchemaMigratorFn(m.runtimeScope, target, schema.WithIntentBag(m.schemaIntents()), schema.WithToVersion(target.Version))
	if err != nil {
		return nil, xfmt.Errorf("error preparing schema migrator for module %s: %w", target.Name, err)
	}
	schemaMigrationStarted := time.Now()
	if m.ctx != nil {
		m.ctx.reportStepStart(target.Name, moduleStepSchema)
	}
	if err := migrator.Migrate(); err != nil {
		return nil, xfmt.Errorf("error migrating module %s: %w", target.Name, err)
	}
	m.logUpgradeStep(target.Name, moduleStepSchema, schemaMigrationStarted, "from_version", fromVersion, "to_version", target.Version)

	if _, err := systemidentity.EnsureSystemUser(m.runtimeScope.Context(), m.runtimeScope); err != nil {
		return nil, xfmt.Errorf("error ensuring system user after upgrade schema for module %s: %w", target.Name, err)
	}

	applyCtx := m.runtimeScope.Context()
	if applyCtx == nil {
		applyCtx = context.Background()
	}
	dataApplyStarted := time.Now()
	if m.ctx != nil {
		m.ctx.reportStepStart(target.Name, moduleStepData)
	}
	if err := applyInitdata(applyCtx, m.runtimeScope, target, importpkg.CallerLifecycle, m.ctx != nil && m.ctx.withDemo, installerCompilerExecutor(installer)); err != nil {
		return nil, xfmt.Errorf("error applying data for module %s: %w", target.Name, err)
	}
	if err := expandPlatformAclFn(m.runtimeScope, installerCompilerExecutor(installer), target); err != nil {
		return nil, xfmt.Errorf("error expanding platform ACL for module %s: %w", target.Name, err)
	}
	if _, err := systemidentity.EnsureSystemUser(applyCtx, m.runtimeScope); err != nil {
		return nil, xfmt.Errorf("error ensuring system user after upgrade data for module %s: %w", target.Name, err)
	}
	m.logUpgradeStep(target.Name, moduleStepData, dataApplyStarted, "from_version", fromVersion, "to_version", target.Version)

	persistModuleStarted := time.Now()
	target.Status = meta.Installed
	if err := sqliteretry.WithLockRetry(func() error {
		return replaceModuleDependenciesFn(m.runtimeScope.Session(), target)
	}); err != nil {
		return nil, xfmt.Errorf("error saving module dependencies: %w", err)
	}
	// Omit association trees: Persist already wrote raw + effective catalogs. Cascading
	// Models here would duplicate effective rows with module_id (see install commitSave).
	if err := sqliteretry.WithLockRetry(func() error {
		return m.runtimeScope.Session().
			Omit("Dependencies", "Dependents", "Models", "Components", "UiResources").
			Save(target).Error
	}); err != nil {
		return nil, xfmt.Errorf("error saving module: %w", err)
	}
	m.logUpgradeStep(target.Name, moduleStepSave, persistModuleStarted, "from_version", fromVersion, "to_version", target.Version)

	terminologyStarted := time.Now()
	if m.ctx != nil {
		m.ctx.reportStepStart(target.Name, moduleStepTerminology)
	}
	if err := importModuleTerminologyFn(m.runtimeScope, target, runtimeOptionsFromScope(m.runtimeScope).modulesPath, installerCompilerExecutor(installer)); err != nil {
		return nil, err
	}
	m.logUpgradeStep(target.Name, moduleStepTerminology, terminologyStarted, "from_version", fromVersion, "to_version", target.Version)
	return buildResult, nil
}

func (m *moduleUpgrader) finalizeUpgrade(target *meta.Module, fromVersion string, buildResult *module.BuildResult) error {
	if target == nil {
		return xfmt.Errorf("upgrade finalize target is nil")
	}
	finalizeStarted := time.Now()
	reuseExec := reuseExecutorScriptsEnabled(m.moduleManager)
	if err := m.runUpgradeFinalizeMigrations(m.runtimeScope.Context(), target, fromVersion, reuseExec); err != nil {
		return err
	}

	if m.ctx != nil {
		m.ctx.reportStepStart(target.Name, moduleStepHook(hooks.PhasePostUpgrade))
	}
	if err := m.runUpgradeHookPhase(hooks.PhasePostUpgrade, target, fromVersion, buildResult, reuseExec, "post_upgrade"); err != nil {
		return err
	}
	m.logUpgradeStep(target.Name, moduleStepFinalize, finalizeStarted, "from_version", fromVersion, "to_version", target.Version)
	return nil
}

func (m *moduleUpgrader) schemaIntents() schema.IntentBag {
	if m == nil || m.ctx == nil {
		return nil
	}
	return m.ctx.schemaIntents
}

// replaceModuleDependenciesFn writes module dependency associations (overridable in tests).
// Empty Dependencies clears stale join rows when the module already has a primary key.
// Brand-new modules without an Id skip the empty Replace — GORM Association requires a PK,
// and Save will create the row with no dependency links.
// Non-empty deps without an Id Create the parent first: minting Id alone would make the
// caller's later Save() UPDATE zero rows and leave only join-table orphans.
var replaceModuleDependenciesFn = func(sess *scope.Session, target *meta.Module) error {
	if sess == nil || sess.DB == nil || target == nil {
		return nil
	}
	if !target.Id.Valid || strings.TrimSpace(target.Id.String) == "" {
		if len(target.Dependencies) == 0 {
			return nil
		}
		if err := sess.
			Omit("Dependencies", "Dependents", "Models", "Components", "UiResources").
			Create(target).Error; err != nil {
			return err
		}
	}
	return sess.Model(target).Association("Dependencies").Replace(target.Dependencies)
}

// scopeSchemaIntents replaces the shared opContext bag with a fresh one for this
// upgrade and returns a restore func that puts the previous bag back.
func (m *moduleUpgrader) scopeSchemaIntents() (restore func()) {
	prev := m.schemaIntents()
	if m != nil && m.ctx != nil {
		m.ctx.schemaIntents = schema.NewMemoryIntentBag()
	}
	return func() {
		if m != nil && m.ctx != nil {
			m.ctx.schemaIntents = prev
		}
	}
}

func newModuleUpgrader(runtimeScope scope.Scope, module *meta.Module, moduleManager *ModuleManager, ctx *opContext) *moduleUpgrader {
	return &moduleUpgrader{
		runtimeScope:  runtimeScope,
		module:        module,
		moduleManager: moduleManager,
		ctx:           ctx,
	}
}
