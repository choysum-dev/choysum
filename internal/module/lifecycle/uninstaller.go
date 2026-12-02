// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/choysum-dev/choysum/internal/module/evolution/hooks"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/ettle/strcase"
	xfmt "golang.org/x/exp/errors/fmt"
	"gorm.io/gorm"
)

type moduleUninstaller struct {
	runtimeScope  scope.Scope
	module        *meta.Module
	moduleManager *ModuleManager
	ctx           *opContext
	// hookRunner is retained from prepare→finalize so post_uninstall reuses the
	// bundled entry script from pre_uninstall.
	hookRunner *hooks.Runner
}

func (m *moduleUninstaller) validate() error {
	if !slices.Contains([]meta.Status{meta.Installed, meta.ToUpgrade}, m.module.Status) {
		return xfmt.Errorf("module %s is not installed", m.module.Name)
	}
	return nil
}

func (m *moduleUninstaller) cleanModels() error {
	db := m.runtimeScope.Session()

	var module meta.Module
	if err := db.Unscoped().Where("name = ?", m.module.Name).Take(&module).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		return xfmt.Errorf("error loading module for deletion: %w", err)
	}
	if !module.Id.Valid {
		return xfmt.Errorf("module %s has empty id", m.module.Name)
	}
	moduleID := module.Id.String

	// Mark status for audit before soft delete.
	if err := db.Model(&meta.Module{}).Where("id = ?", moduleID).Update("status", meta.Uninstalled).Error; err != nil {
		return xfmt.Errorf("error updating module status: %w", err)
	}

	componentIDs := db.Model(&meta.Component{}).Select("id").Where("module_id = ?", moduleID)
	uiResourceIDs := db.Model(&meta.UiResource{}).Select("id").Where("module_id = ?", moduleID)
	// Component decorators still live on the shared meta_decorator table.
	componentDecoratorIDs := db.Model(&meta.Decorator{}).Select("id").Where(
		"component_id IN (?)",
		componentIDs,
	)

	// Resolve seed table names before declarations are removed (E15).
	seedSnapshots, err := snapshotModuleSeedRows(db.DB, m.module.Name)
	if err != nil {
		return err
	}

	// Remove declaration trees then rebuild effective projections (symmetric with Replace+Flush).
	keys, err := modmeta.RemoveModuleDeclarations(db.DB, moduleID)
	if err != nil {
		return xfmt.Errorf("error removing module declarations: %w", err)
	}
	if err := modmeta.FlushEffective(db.DB, keys); err != nil {
		return xfmt.Errorf("error flushing effective models after uninstall: %w", err)
	}

	if err := db.Where("decorator_id IN (?)", componentDecoratorIDs).Delete(&meta.Argument{}).Error; err != nil {
		return xfmt.Errorf("error deleting component decorator arguments: %w", err)
	}
	if err := db.Where("id IN (?)", componentDecoratorIDs).Delete(&meta.Decorator{}).Error; err != nil {
		return xfmt.Errorf("error deleting component decorators: %w", err)
	}
	if err := db.Where("id IN (?)", componentIDs).Delete(&meta.Component{}).Error; err != nil {
		return xfmt.Errorf("error deleting components: %w", err)
	}
	if err := db.Where("menu_ui_resource_id IN (?) OR route_ui_resource_id IN (?)", uiResourceIDs, uiResourceIDs).Delete(&meta.UiResourceMenuRoute{}).Error; err != nil {
		return xfmt.Errorf("error deleting UI resource menu-route relations: %w", err)
	}
	if err := db.Where("route_ui_resource_id IN (?) OR action_ui_resource_id IN (?)", uiResourceIDs, uiResourceIDs).Delete(&meta.UiResourceRouteAction{}).Error; err != nil {
		return xfmt.Errorf("error deleting UI resource route-action relations: %w", err)
	}
	if db.Migrator().HasTable("auth_role_ui_resource") {
		if err := db.Exec(
			"DELETE FROM auth_role_ui_resource WHERE meta_ui_resource_id IN (?)",
			uiResourceIDs,
		).Error; err != nil {
			return xfmt.Errorf("error deleting role UI resource grants: %w", err)
		}
	}
	if err := db.Where("id IN (?)", uiResourceIDs).Delete(&meta.UiResource{}).Error; err != nil {
		return xfmt.Errorf("error deleting UI resources: %w", err)
	}

	// Registry many2many edges are always physically removed on uninstall (stale graph).
	// Independent of the TS MetaModuleDependency softDelete setting used for ORM reads/writes.
	if err := db.Exec(
		"DELETE FROM meta_module_dependencies WHERE module_id = ? OR depend_module_id = ?",
		moduleID, moduleID,
	).Error; err != nil {
		return xfmt.Errorf("error deleting module dependency relations: %w", err)
	}

	// Hard-delete business seed rows pointed at by this module's MetaModelData (E15),
	// then physically delete the registry rows. Soft-delete of mappings would leave
	// (module, name) unique-index collisions that block reinstall.
	if err := deleteSeedRowsForSnapshots(db.DB, seedSnapshots); err != nil {
		return err
	}
	if db.Migrator().HasTable((&modmeta.ModelData{}).TableName()) {
		if err := db.Unscoped().Where("module = ?", m.module.Name).Delete(&modmeta.ModelData{}).Error; err != nil {
			return xfmt.Errorf("error deleting meta model data mappings: %w", err)
		}
	}

	// SF7: hard-delete web.UserFilter rows only when a logical model has no remaining
	// live meta_model after this module's declarations were removed (IMD-safe).
	if err := applyUserFilterPurge(db.DB, keys); err != nil {
		return err
	}
	if err := applyExportTemplatePurge(db.DB, keys); err != nil {
		return err
	}
	// PP5: hard-delete PropertyDefinition rows for gone TargetModel / ContainerModel.
	return applyPropertyDefinitionPurge(db.DB, keys)
}

// applyExportTemplatePurge wraps purgeExportTemplatesForGoneModels so uninstall can surface purge errors.
func applyExportTemplatePurge(db *gorm.DB, keys []modmeta.LogicalKey) error {
	if err := purgeExportTemplatesForGoneModels(db, keys); err != nil {
		return err
	}
	return nil
}

// applyUserFilterPurge wraps purgeUserFiltersForGoneModels so uninstall can surface purge errors.
func applyUserFilterPurge(db *gorm.DB, keys []modmeta.LogicalKey) error {
	if err := purgeUserFiltersForGoneModels(db, keys); err != nil {
		return err
	}
	return nil
}

// applyPropertyDefinitionPurge wraps purgePropertyDefinitionsForGoneModels so uninstall can
// surface purge errors.
func applyPropertyDefinitionPurge(db *gorm.DB, keys []modmeta.LogicalKey) error {
	if err := purgePropertyDefinitionsForGoneModels(db, keys); err != nil {
		return err
	}
	return nil
}

const webUserFilterTable = "web_user_filter"

// webUserFilterTableExists reports whether the concrete favorites table is present.
// Missing-table errors are ok=false; other probe failures are returned.
func webUserFilterTableExists(db *gorm.DB) (bool, error) {
	if db == nil {
		return false, nil
	}
	var n int64
	err := db.Raw("SELECT COUNT(1) FROM " + webUserFilterTable + " WHERE 1 = 0").Scan(&n).Error
	if err == nil {
		return true, nil
	}
	if isMissingSQLTableError(err) {
		return false, nil
	}
	return false, xfmt.Errorf("error checking %s existence: %w", webUserFilterTable, err)
}

// purgeUserFiltersForGoneModels deletes Favorites for logical models that no longer
// have any live effective meta_model row. No-op when the table is missing. Never
// deletes by Application alone.
func purgeUserFiltersForGoneModels(db *gorm.DB, keys []modmeta.LogicalKey) error {
	if db == nil || len(keys) == 0 {
		return nil
	}
	// Probe the concrete base table: missing table is a no-op; other DB errors must fail
	// uninstall (HasTable alone discards lookup failures and would leave orphan favorites).
	exists, err := webUserFilterTableExists(db)
	if err != nil {
		return err
	}
	if !exists {
		return nil
	}
	seen := map[string]struct{}{}
	for _, key := range keys {
		k := key.Normalized()
		if !k.Valid() {
			continue
		}
		id := k.Application + "\x00" + k.Name
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}

		var remaining int64
		if err := db.Model(&meta.Model{}).
			Where("application = ? AND name = ?", k.Application, k.Name).
			Count(&remaining).Error; err != nil {
			return xfmt.Errorf("error counting surviving meta models for user filter purge: %w", err)
		}
		if remaining > 0 {
			continue
		}
		if err := db.Exec(
			"DELETE FROM "+webUserFilterTable+" WHERE application = ? AND model_name = ?",
			k.Application, k.Name,
		).Error; err != nil {
			return xfmt.Errorf("error deleting web user filters for %s.%s: %w", k.Application, k.Name, err)
		}
	}
	return nil
}

const webExportTemplateTable = "web_export_template"

func webExportTemplateTableExists(db *gorm.DB) (bool, error) {
	if db == nil {
		return false, nil
	}
	var n int64
	err := db.Raw("SELECT COUNT(1) FROM " + webExportTemplateTable + " WHERE 1 = 0").Scan(&n).Error
	if err == nil {
		return true, nil
	}
	if isMissingSQLTableError(err) {
		return false, nil
	}
	return false, xfmt.Errorf("error checking %s existence: %w", webExportTemplateTable, err)
}

// purgeExportTemplatesForGoneModels deletes export templates for logical models that no longer
// have any live effective meta_model row. No-op when the table is missing.
func purgeExportTemplatesForGoneModels(db *gorm.DB, keys []modmeta.LogicalKey) error {
	if db == nil || len(keys) == 0 {
		return nil
	}
	exists, err := webExportTemplateTableExists(db)
	if err != nil {
		return err
	}
	if !exists {
		return nil
	}
	seen := map[string]struct{}{}
	for _, key := range keys {
		k := key.Normalized()
		if !k.Valid() {
			continue
		}
		id := k.Application + "\x00" + k.Name
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}

		var remaining int64
		if err := db.Model(&meta.Model{}).
			Where("application = ? AND name = ?", k.Application, k.Name).
			Count(&remaining).Error; err != nil {
			return xfmt.Errorf("error counting surviving meta models for export template purge: %w", err)
		}
		if remaining > 0 {
			continue
		}
		if err := db.Exec(
			"DELETE FROM "+webExportTemplateTable+" WHERE application = ? AND model_name = ?",
			k.Application, k.Name,
		).Error; err != nil {
			return xfmt.Errorf("error deleting web export templates for %s.%s: %w", k.Application, k.Name, err)
		}
	}
	return nil
}

func propertyDefinitionTableName(application string) string {
	return strcase.ToSnake(strings.TrimSpace(application)) + "_property_definition"
}

// propertyDefinitionTableExists reports whether the app-scoped definition table is present.
// Missing-table errors are ok=false; other probe failures are returned.
func propertyDefinitionTableExists(db *gorm.DB, table string) (bool, error) {
	if db == nil || strings.TrimSpace(table) == "" {
		return false, nil
	}
	var n int64
	err := db.Raw("SELECT COUNT(1) FROM " + table + " WHERE 1 = 0").Scan(&n).Error
	if err == nil {
		return true, nil
	}
	if isMissingSQLTableError(err) {
		return false, nil
	}
	return false, xfmt.Errorf("error checking %s existence: %w", table, err)
}

// isMissingSQLTableError reports dialect-specific "table does not exist" probe failures.
// Intentionally narrow: do not match generic "does not exist" (columns/constraints).
func isMissingSQLTableError(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	if strings.Contains(msg, "no such table") || strings.Contains(msg, "unknown table") {
		return true
	}
	// MySQL 1146: Table 'db.t' doesn't exist
	if strings.Contains(msg, "table") && strings.Contains(msg, "doesn't exist") {
		return true
	}
	// Postgres 42P01: relation "t" does not exist.
	// Require the quoted-relation form and skip constraint messages such as
	// constraint "fk" of relation "t" does not exist.
	if strings.Contains(msg, `relation "`) && strings.Contains(msg, "does not exist") &&
		!strings.Contains(msg, "constraint") {
		return true
	}
	return false
}

// purgePropertyDefinitionsForGoneModels deletes PropertyDefinition rows whose
// TargetModel or ContainerModel matches a logical model that no longer has any
// live effective meta_model row. Missing per-app tables are a no-op. Never wipes
// a whole application table and never scrubs business properties JSON.
func purgePropertyDefinitionsForGoneModels(db *gorm.DB, keys []modmeta.LogicalKey) error {
	if db == nil || len(keys) == 0 {
		return nil
	}
	seen := map[string]struct{}{}
	for _, key := range keys {
		k := key.Normalized()
		if !k.Valid() {
			continue
		}
		id := k.Application + "\x00" + k.Name
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}

		table := propertyDefinitionTableName(k.Application)
		// Probe the concrete app table: missing table is a no-op; other DB errors must
		// fail uninstall (HasTable alone discards lookup failures and would leave orphans).
		exists, err := propertyDefinitionTableExists(db, table)
		if err != nil {
			return err
		}
		if !exists {
			continue
		}

		var remaining int64
		if err := db.Model(&meta.Model{}).
			Where("application = ? AND name = ?", k.Application, k.Name).
			Count(&remaining).Error; err != nil {
			return xfmt.Errorf("error counting surviving meta models for property definition purge: %w", err)
		}
		if remaining > 0 {
			continue
		}
		if err := db.Exec(
			"DELETE FROM "+table+" WHERE target_model = ? OR container_model = ?",
			k.Name, k.Name,
		).Error; err != nil {
			return xfmt.Errorf("error deleting property definitions for %s.%s: %w", k.Application, k.Name, err)
		}
	}
	return nil
}

func (m *moduleUninstaller) uninstall() error {
	prepareStarted := time.Now()
	if err := m.validate(); err != nil {
		return xfmt.Errorf("error validating module uninstallation: %w", err)
	}

	if hookRunner, err := uninstallHooksNewRunner(m.runtimeScope, moduleManagerCompilerExecutor(m.moduleManager), m.module); err != nil {
		return xfmt.Errorf("error preparing hooks for module %s: %w", m.module.Name, err)
	} else if hookRunner != nil {
		m.hookRunner = hookRunner
		if m.ctx != nil {
			m.ctx.reportStepStart(m.module.Name, moduleStepHook(hooks.PhasePreUninstall))
		}
		if err := m.runUninstallHookPhase(hookRunner, hooks.PhasePreUninstall, "pre_uninstall"); err != nil {
			return err
		}
	}
	logModuleOperationStep(m.runtimeScope, m.ctx, plan.OpUninstall, m.module.Name, moduleStepPrepare, prepareStarted)

	txRoot := m.runtimeScope
	if txRoot == nil {
		return xfmt.Errorf("scope is nil")
	}
	ctx := txRoot.Context()
	if ctx == nil {
		ctx = context.Background()
	}
	txHoldStarted := time.Now()
	err := txRoot.Transactor().Required(ctx, func(txScope scope.Scope, tx scope.Transaction) error {
		committed := *m
		committed.runtimeScope = txScope
		return committed.commitUninstall()
	})
	LogModuleCommitTxHold(m.runtimeScope.Context(), m.runtimeScope.Logger(), "uninstall", "module_commit", txHoldStarted, err)
	if err != nil {
		return err
	}

	return m.finalizeUninstall()
}

func (m *moduleUninstaller) commitUninstall() error {
	cleanupStarted := time.Now()
	if m.ctx != nil {
		m.ctx.reportStepStart(m.module.Name, moduleStepCleanup)
	}
	if err := m.cleanModels(); err != nil {
		return xfmt.Errorf("error cleaning models: %w", err)
	}
	if err := deleteModuleTerminology(m.runtimeScope, m.module); err != nil {
		return err
	}
	logModuleOperationStep(m.runtimeScope, m.ctx, plan.OpUninstall, m.module.Name, moduleStepCleanup, cleanupStarted)
	return nil
}

func (m *moduleUninstaller) finalizeUninstall() error {
	finalizeStarted := time.Now()
	hookRunner, err := m.resolveUninstallHookRunner()
	if err != nil {
		return err
	}
	if m.ctx != nil {
		m.ctx.reportStepStart(nameOrEmpty(m.module), moduleStepHook(hooks.PhasePostUninstall))
	}
	if err := m.runUninstallHookPhase(hookRunner, hooks.PhasePostUninstall, "post_uninstall"); err != nil {
		return err
	}
	logModuleOperationStep(m.runtimeScope, m.ctx, plan.OpUninstall, m.module.Name, moduleStepFinalize, finalizeStarted)
	return nil
}

// runUninstallHookPhase runs one uninstall hook with executor-script reuse enabled when possible.
func (m *moduleUninstaller) runUninstallHookPhase(hookRunner *hooks.Runner, phase hooks.Phase, phaseLabel string) error {
	if m == nil || hookRunner == nil {
		return nil
	}
	moduleName := nameOrEmpty(m.module)
	var hookScripts []*jsengine.JsScript
	hookStarted := time.Now()
	if err := hookRunner.RunPhase(m.runtimeScope.Context(), phase, hooks.RunOptions{
		Scripts:              hookScripts,
		ReuseExecutorScripts: reuseExecutorScriptsEnabled(m.moduleManager),
	}); err != nil {
		return xfmt.Errorf("error running %s hook for module %s: %w", phaseLabel, moduleName, err)
	}
	logModuleOperationStep(m.runtimeScope, m.ctx, plan.OpUninstall, moduleName, moduleStepHook(phase), hookStarted)
	return nil
}

func nameOrEmpty(module *meta.Module) string {
	if module == nil {
		return ""
	}
	return module.Name
}

// resolveUninstallHookRunner prefers the prepare-phase runner so post_uninstall
// reuses the cached entry Bundle; falls back to constructing a new runner.
func (m *moduleUninstaller) resolveUninstallHookRunner() (*hooks.Runner, error) {
	if m == nil {
		return nil, nil
	}
	if m.hookRunner != nil {
		return m.hookRunner, nil
	}
	var jsExec jsexecutor.ScriptExecutor
	if m.moduleManager != nil {
		jsExec = m.moduleManager.compilerExecutor
	}
	hookRunner, err := uninstallHooksNewRunner(m.runtimeScope, jsExec, m.module)
	if err != nil {
		return nil, xfmt.Errorf("error preparing hooks for module %s: %w", nameOrEmpty(m.module), err)
	}
	return hookRunner, nil
}

// Overridable in tests to exercise NewRunner failure on finalize.
var uninstallHooksNewRunner = hooks.NewRunner

func newModuleUninstaller(runtimeScope scope.Scope, module *meta.Module, moduleManager *ModuleManager, ctx *opContext) *moduleUninstaller {
	return &moduleUninstaller{
		runtimeScope:  runtimeScope,
		module:        module,
		moduleManager: moduleManager,
		ctx:           ctx,
	}
}
