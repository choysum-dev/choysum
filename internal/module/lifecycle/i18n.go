// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	i18nimport "github.com/choysum-dev/choysum/internal/i18n/import"
	"github.com/choysum-dev/choysum/internal/i18n/store"
	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/module/policy"
	importpkg "github.com/choysum-dev/choysum/pkg/import"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	xfmt "golang.org/x/exp/errors/fmt"
)

// languageCodePattern allows POSIX-like Language.Code values (e.g. en_US, zh_CN, tl_PH).
var languageCodePattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_]*$`)

// TerminologyReloadStats aggregates packaged PO import counters for hotreload
// and ReloadTerminologyForLang (per-language resync across installed modules).
type TerminologyReloadStats struct {
	Upserted        int
	SkippedOverride int
	RejectedNoCtxt  int
	SkippedObsolete int
	PurgedRetired   int
	ModulesScanned  int
	ModulesWithPo   int
	Lang            string
}

// frameworkModuleName is the shared platform module. Its PO catalogs are written
// to core_translation_term (Scheme B); host apps import only their own PO.
const frameworkModuleName = "core"

// Test hooks for packaged-term upsert / framework purge (production defaults below).
var upsertPackagedTerms = i18nimport.UpsertPackagedTerms
var deleteModuleTerms = i18nimport.DeleteModuleTerms

// listInstalledModulesForTerminology lists installed module rows for per-lang reload.
// Tests may stub this to avoid migrating meta_module.
var listInstalledModulesForTerminology = func(runtimeScope scope.Scope) ([]meta.Module, error) {
	if runtimeScope == nil || runtimeScope.Session() == nil {
		return nil, xfmt.Errorf("runtime session is nil")
	}
	var mods []meta.Module
	if err := runtimeScope.Session().
		Where("status = ?", meta.Installed).
		Order("id ASC").
		Find(&mods).Error; err != nil {
		return nil, xfmt.Errorf("list installed modules: %w", err)
	}
	return mods, nil
}

// ReloadTerminologyForLang re-imports i18n/<lang>.po for every installed module
// that has that file. Does not change Language.IsActive. Prefer this over
// ImportModuleI18nDir when only one language must be refreshed.
func ReloadTerminologyForLang(runtimeScope scope.Scope, lang string) (TerminologyReloadStats, error) {
	out := TerminologyReloadStats{}
	lang = strings.TrimSpace(lang)
	out.Lang = lang
	if lang == "" {
		return out, xfmt.Errorf("language code is required")
	}
	// Strict allowlist: reject path separators, drive letters, and other non-Code forms.
	if !languageCodePattern.MatchString(lang) {
		return out, xfmt.Errorf("invalid language code %q", lang)
	}
	if runtimeScope == nil {
		return out, xfmt.Errorf("runtime scope is nil")
	}

	modulesPath := strings.TrimSpace(runtimeOptionsFromScope(runtimeScope).modulesPath)
	if modulesPath == "" {
		return out, xfmt.Errorf("modules path is not configured")
	}
	resolvedModulesPath, err := evalSymlinks(modulesPath)
	if err != nil {
		return out, xfmt.Errorf("resolve modules path %q: %w", modulesPath, err)
	}

	mods, err := listInstalledModulesForTerminology(runtimeScope)
	if err != nil {
		return out, err
	}
	out.ModulesScanned = len(mods)
	reg := store.RegistryFor(runtimeScope)

	for i := range mods {
		mod := &mods[i]
		hit, stats, impErr := importModuleLanguagePo(runtimeScope, reg, mod, resolvedModulesPath, lang)
		if impErr != nil {
			return out, impErr
		}
		if !hit {
			continue
		}
		out.ModulesWithPo++
		if stats != nil {
			out.Upserted += stats.Upserted
			out.SkippedOverride += stats.SkippedOverride
			out.RejectedNoCtxt += stats.RejectedNoCtxt
			out.SkippedObsolete += stats.SkippedObsolete
			out.PurgedRetired += stats.PurgedRetired
		}
	}
	return out, nil
}

// importModuleLanguagePo upserts a single modules/<m>/i18n/<lang>.po when present.
// Missing file is a no-op (hit=false). Applies the same Scheme B application rules
// as importModuleTerminology.
func importModuleLanguagePo(
	runtimeScope scope.Scope,
	reg *store.Registry,
	mod *meta.Module,
	modulesPath, lang string,
) (hit bool, stats *i18nimport.ImportStats, err error) {
	if mod == nil {
		return false, nil, nil
	}
	application := strings.TrimSpace(mod.ApplicationStr)
	moduleName := strings.TrimSpace(mod.Name)
	lang = strings.TrimSpace(lang)
	if moduleName == "" || lang == "" || application == "" {
		return false, nil, nil
	}
	if application == frameworkModuleName && moduleName != frameworkModuleName {
		return false, nil, nil
	}

	moduleRoot := resolveModuleRoot(mod, modulesPath, moduleName)
	if moduleRoot == "" {
		return false, nil, nil
	}
	poPath := filepath.Join(moduleRoot, "i18n", lang+".po")
	raw, readErr := os.ReadFile(poPath)
	if readErr != nil {
		if os.IsNotExist(readErr) {
			return false, nil, nil
		}
		return false, nil, xfmt.Errorf("read %s: %w", poPath, readErr)
	}

	stats, err = upsertPackagedTerms(runtimeScope, reg, application, moduleName, lang, raw)
	if err != nil {
		return true, stats, xfmt.Errorf("import terminology for module %s lang %s: %w", moduleName, lang, err)
	}
	if application != frameworkModuleName {
		if purgeErr := purgeStaleFrameworkTermsFromHost(runtimeScope, application); purgeErr != nil {
			return true, stats, purgeErr
		}
	}
	return true, stats, nil
}

// ReloadModuleTerminology re-imports modules/<module>/i18n/*.po into TranslationTerm
// without a full module Upgrade. Used by server hotreload when a .po file changes.
func ReloadModuleTerminology(runtimeScope scope.Scope, moduleName string) (TerminologyReloadStats, error) {
	out := TerminologyReloadStats{}
	moduleName = strings.TrimSpace(moduleName)
	if moduleName == "" {
		return out, xfmt.Errorf("module name is required")
	}
	// Reject absolute / trivial names; path separators are caught by Rel below.
	if filepath.IsAbs(moduleName) || moduleName == "." || moduleName == ".." {
		return out, xfmt.Errorf("invalid module name %q", moduleName)
	}
	if runtimeScope == nil {
		return out, xfmt.Errorf("runtime scope is nil")
	}

	modulesPath := strings.TrimSpace(runtimeOptionsFromScope(runtimeScope).modulesPath)
	if modulesPath == "" {
		return out, xfmt.Errorf("modules path is not configured")
	}
	resolvedModulesPath, err := evalSymlinks(modulesPath)
	if err != nil {
		return out, xfmt.Errorf("resolve modules path %q: %w", modulesPath, err)
	}
	moduleRoot := filepath.Join(resolvedModulesPath, moduleName)
	if err := ensureModuleRootWithinModulesPath(resolvedModulesPath, moduleRoot); err != nil {
		return out, err
	}
	if resolvedRoot, linkErr := evalSymlinks(moduleRoot); linkErr == nil {
		if err := ensureModuleRootWithinModulesPath(resolvedModulesPath, resolvedRoot); err != nil {
			return out, err
		}
		moduleRoot = resolvedRoot
	} else if os.IsNotExist(linkErr) {
		return out, xfmt.Errorf("module %q not found under modules path", moduleName)
	} else {
		return out, xfmt.Errorf("resolve module path %q: %w", moduleRoot, linkErr)
	}
	application, err := policy.ReadModuleApplicationFromPackageJSON(resolvedModulesPath, moduleName)
	if err != nil {
		return out, xfmt.Errorf("resolve application for module %s: %w", moduleName, err)
	}
	application = strings.TrimSpace(application)

	acc := &i18nimport.ImportStats{}
	ctx := runtimeScope.Context()
	if ctx == nil {
		ctx = context.Background()
	}
	ctx = i18nimport.ContextWithStatsAccumulator(ctx, acc)
	scoped := runtimeScope.WithContext(ctx)

	mod := &meta.Module{
		Name:           moduleName,
		ApplicationStr: application,
		Path:           moduleRoot,
	}
	if err := importModuleTerminology(scoped, mod, resolvedModulesPath, nil); err != nil {
		return out, err
	}
	out.Upserted = acc.Upserted
	out.SkippedOverride = acc.SkippedOverride
	out.RejectedNoCtxt = acc.RejectedNoCtxt
	out.SkippedObsolete = acc.SkippedObsolete
	out.PurgedRetired = acc.PurgedRetired
	return out, nil
}

// evalSymlinks resolves symlinks for ReloadModuleTerminology path checks (tests may stub).
var evalSymlinks = filepath.EvalSymlinks

// ensureModuleRootWithinModulesPath rejects roots that escape modulesPath via Rel.
func ensureModuleRootWithinModulesPath(modulesPath, moduleRoot string) error {
	rel, relErr := filepath.Rel(modulesPath, moduleRoot)
	if relErr != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return xfmt.Errorf("module path %q escapes modules path %q", moduleRoot, modulesPath)
	}
	return nil
}

// importModuleTerminology loads modules/<m>/i18n/*.po into the application table.
// Missing i18n dir is a no-op. When jsExec is set, rows are written through TS ORM
// under install_mode; otherwise the writer falls back to Go UpsertPackagedTerms.
//
// Scheme B:
//   - application "core" and module "core": import into core_translation_term only.
//   - Real apps: import only that module's PO into {app}_translation_term (no fan-out).
func importModuleTerminology(runtimeScope scope.Scope, mod *meta.Module, modulesPath string, jsExec jsexecutor.ScriptExecutor) error {
	if mod == nil {
		return nil
	}
	application := strings.TrimSpace(mod.ApplicationStr)
	moduleName := strings.TrimSpace(mod.Name)
	if moduleName == "" {
		return nil
	}

	modulesPath = strings.TrimSpace(modulesPath)
	if application == "" {
		return nil
	}
	if application == frameworkModuleName {
		if moduleName != frameworkModuleName {
			return nil
		}
		moduleRoot := resolveModuleRoot(mod, modulesPath, moduleName)
		if err := runTerminologyImport(runtimeScope, frameworkModuleName, frameworkModuleName, moduleRoot, jsExec); err != nil {
			return xfmt.Errorf("import terminology for module %s: %w", moduleName, err)
		}
		return nil
	}

	moduleRoot := resolveModuleRoot(mod, modulesPath, moduleName)
	if err := runTerminologyImport(runtimeScope, application, moduleName, moduleRoot, jsExec); err != nil {
		return xfmt.Errorf("import terminology for module %s: %w", moduleName, err)
	}
	// Scheme A left Module=core rows in host tables; purge on every host import/upgrade.
	return purgeStaleFrameworkTermsFromHost(runtimeScope, application)
}

// purgeStaleFrameworkTermsFromHost deletes Module=core rows from a host app table.
func purgeStaleFrameworkTermsFromHost(runtimeScope scope.Scope, hostApplication string) error {
	hostApplication = strings.TrimSpace(hostApplication)
	if hostApplication == "" || hostApplication == frameworkModuleName {
		return nil
	}
	reg := store.RegistryFor(runtimeScope)
	if err := deleteModuleTerms(runtimeScope, reg, hostApplication, frameworkModuleName); err != nil {
		return xfmt.Errorf("purge stale framework terminology from %s: %w", hostApplication, err)
	}
	return nil
}

// deleteModuleTerminology removes TranslationTerm rows for the module and invalidates cache.
func deleteModuleTerminology(runtimeScope scope.Scope, mod *meta.Module) error {
	if mod == nil {
		return nil
	}
	application := strings.TrimSpace(mod.ApplicationStr)
	moduleName := strings.TrimSpace(mod.Name)
	if application == "" || moduleName == "" {
		return nil
	}
	if application == frameworkModuleName {
		if moduleName != frameworkModuleName {
			return nil
		}
	} else if moduleName == frameworkModuleName {
		return nil
	}
	reg := store.RegistryFor(runtimeScope)
	if err := deleteModuleTerms(runtimeScope, reg, application, moduleName); err != nil {
		return xfmt.Errorf("delete terminology for module %s: %w", moduleName, err)
	}
	return nil
}

func runTerminologyImport(runtimeScope scope.Scope, application, moduleName, moduleRoot string, jsExec jsexecutor.ScriptExecutor) error {
	ctx := context.Background()
	if runtimeScope != nil && runtimeScope.Context() != nil {
		ctx = runtimeScope.Context()
	}
	if jsExec != nil {
		// Mid-install already loaded staging apps via ensureInitdataRuntime(buildResult).
		// Reloading with buildResult=nil against a stale pre-plan bundles/index.js would
		// wipe those apps (e.g. audit) before later modules' initdata runs.
		if len(jsExec.GetJsScripts()) == 0 {
			if err := ensureInitdataRuntime(jsExec, runtimeScope, nil); err != nil {
				return xfmt.Errorf("prepare terminology runtime: %w", err)
			}
		}
		// ORM needs loaded app scripts (TranslationTerm). Empty executor keeps the
		// Go UpsertPackagedTerms path used by commit unit tests and bridge/hotreload.
		if len(jsExec.GetJsScripts()) > 0 {
			ctx = importcaller.ContextWithCaller(ctx, InstallModeORMCaller(jsExec))
		}
	}
	spec := importpkg.Spec{
		Profile:     importpkg.ProfileTerminology,
		Caller:      importpkg.CallerLifecycle,
		Policy:      importpkg.PolicyAtomic,
		Module:      moduleName,
		Application: application,
		Source: importpkg.Source{
			Format: "po",
			Path:   moduleRoot,
		},
	}
	_, err := importpkg.Run(ctx, runtimeScope, spec)
	return err
}

// Ensure scriptExecutorAsEngine stays available for terminology ORM calls.
var _ jsengine.JsEngine = scriptExecutorAsEngine{}

func resolveModuleRoot(mod *meta.Module, modulesPath, moduleName string) string {
	if mod != nil {
		if root := strings.TrimSpace(mod.Path); root != "" {
			return root
		}
	}
	if modulesPath == "" || moduleName == "" {
		return ""
	}
	return filepath.Join(modulesPath, moduleName)
}

// importModuleTerminologyFn is overridable in tests.
var importModuleTerminologyFn = importModuleTerminology
