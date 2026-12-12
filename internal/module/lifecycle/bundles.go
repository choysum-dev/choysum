// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"os"
	"path/filepath"
	"strings"

	internalbackendbuilder "github.com/choysum-dev/choysum/internal/module/artifact/build/backend"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/meta"
	xfmt "golang.org/x/exp/errors/fmt"
)

// stableTopoSortApplicationsForBundlesFn orders bundle apps; tests may inject extra targets.
var stableTopoSortApplicationsForBundlesFn = plan.StableTopoSortApplicationsForTargets

func (m *ModuleManager) buildBackendBundlesToDir(ctx context.Context, distBundlesDir string, _ map[string]string) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	default:
	}

	if err := m.ensureMetaTables(); err != nil {
		return err
	}
	runtimeOpts := m.resolvedRuntimeOptions()

	// Load all installed modules (needed for dependency graph + proto source selection).
	var installedMods []meta.Module
	if err := m.runtimeScope.Session().
		Where("status = ?", meta.Installed).
		Order("id ASC").
		Find(&installedMods).Error; err != nil {
		return xfmt.Errorf("error loading installed modules: %w", err)
	}

	// Load backend entry modules for each app in install order.
	var backendMods []meta.Module
	if err := m.runtimeScope.Session().
		Where("status = ? AND application_str <> '' AND service_entry_point <> ''", meta.Installed).
		Order("id ASC").
		Find(&backendMods).Error; err != nil {
		return xfmt.Errorf("error loading backend modules: %w", err)
	}

	modsByApp := map[string][]*meta.Module{}
	for i := range backendMods {
		app := strings.TrimSpace(backendMods[i].ApplicationStr)
		if app == "" {
			continue
		}
		modsByApp[app] = append(modsByApp[app], &backendMods[i])
	}

	appsWithBackend := make([]string, 0, len(modsByApp))
	for app := range modsByApp {
		appsWithBackend = append(appsWithBackend, app)
	}

	orderedApps, cyclic := stableTopoSortApplicationsForBundlesFn(installedMods, appsWithBackend)
	if cyclic {
		m.runtimeScope.Logger().Warn("backend bundles topo order fallback", "reason", "application_dependency_cycle", "apps", orderedApps)
	}

	// Write a synthetic entry: hook dispatcher + per-module CHOYSUM_* seed then
	// service import (ESM evaluates seed before the following entry). Keep it in a
	// subdirectory of the staging dir: Outfile is distBundlesDir/index.js, and
	// colocating the entry next to that outfile has produced intermittent esbuild
	// "Could not resolve" failures between Bundle prebuild and build.
	entryDir := filepath.Join(distBundlesDir, "_choysum_entry")
	if err := os.MkdirAll(entryDir, 0o755); err != nil {
		return xfmt.Errorf("create bundles entry dir: %w", err)
	}
	fieldDefaultOwners := make([]*meta.Module, 0, len(orderedApps))
	appSettingOwners := make([]*meta.Module, 0, len(orderedApps))
	propertyDefinitionOwners := make([]*meta.Module, 0, len(orderedApps))
	translationTermOwners := make([]*meta.Module, 0, len(orderedApps))
	orderedMods := make([]*meta.Module, 0, len(backendMods))
	for _, app := range orderedApps {
		mods := modsByApp[app]
		if len(mods) == 0 {
			continue
		}
		orderedMods = append(orderedMods, mods...)
		if owner := pickFieldDefaultOwnerModule(app, mods); owner != nil {
			fieldDefaultOwners = append(fieldDefaultOwners, owner)
		}
		if owner := pickAppSettingOwnerModule(app, mods); owner != nil {
			appSettingOwners = append(appSettingOwners, owner)
		}
		if owner := pickPropertyDefinitionOwnerModule(app, mods); owner != nil {
			propertyDefinitionOwners = append(propertyDefinitionOwners, owner)
		}
		if owner := pickTranslationTermOwnerModule(app, mods); owner != nil {
			translationTermOwners = append(translationTermOwners, owner)
		}
	}
	// backendMods excludes empty ServiceEntryPoint, so Ensure-only apps (e.g. web)
	// never reach orderedApps. Collect TranslationTerm owners from all installed
	// non-core modules so BundleInject can materialize virtual service + model.
	translationTermOwners = appendTranslationTermOwnersFromInstalled(
		translationTermOwners, installedMods,
	)
	seeded := buildSeededModuleImports(orderedMods, runtimeOpts.modulesPath)
	entryFilePath, err := writeSeededBundlesEntry(entryDir, "__choysum_bundles_entry.ts", seeded)
	if err != nil {
		return xfmt.Errorf("write bundles entry: %w", err)
	}

	// Build bundles/index.js into distBundlesDir. Prefer a backend representative;
	// fall back to a TranslationTerm Ensure owner when every app lacks a service entry.
	rep := pickBackendBundleRepresentative(orderedApps, modsByApp, translationTermOwners)
	if rep == nil {
		return nil
	}
	builder := internalbackendbuilder.NewModuleBuilder(
		m.runtimeScope,
		m.compilerExecutor,
		rep,
		entryFilePath,
		internalbackendbuilder.WithGlobalName("bundles"),
		internalbackendbuilder.WithOutFileName("index.js"),
		internalbackendbuilder.WithPublishDist(true),
	)
	// Multi-app entry only Decide/Injects against `rep` (often core). Explicitly
	// re-register C2 FieldDefault / AppSetting / PropertyDefinition / TranslationTerm
	// virtual sources for every non-core app so the final bundles/index.js contains the stores.
	if err := ensureBundleC2VirtualImports(builder, fieldDefaultOwners, appSettingOwners, propertyDefinitionOwners, translationTermOwners); err != nil {
		return err
	}
	if err := writeBackendBundleToDirFn(ctx, builder, distBundlesDir); err != nil {
		return err
	}
	return nil
}

// writeBackendBundleToDirFn is the BundleToDir step for multi-app bundles.
// Tests swap it to avoid running a full esbuild publish.
var writeBackendBundleToDirFn = writeBackendBundleToDir

// writeBackendBundleToDir type-asserts the builder and writes bundles/index.js.
func writeBackendBundleToDir(ctx context.Context, builder any, distBundlesDir string) error {
	bundlerToDir, ok := builder.(module.BundlerToDir)
	if !ok {
		return xfmt.Errorf("backend builder does not support BundleToDirCtx")
	}
	if _, err := bundlerToDir.BundleToDirCtx(ctx, distBundlesDir); err != nil {
		return xfmt.Errorf("backend bundle failed for bundles: %w", err)
	}
	return nil
}

// pickBackendBundleRepresentative chooses the ModuleBuilder host for multi-app
// bundles. Prefer the last backend module of the first topo-ordered app; if no
// backend entries exist, use the first TranslationTerm Ensure owner.
func pickBackendBundleRepresentative(orderedApps []string, modsByApp map[string][]*meta.Module, translationTermOwners []*meta.Module) *meta.Module {
	if len(orderedApps) > 0 {
		mods := modsByApp[orderedApps[0]]
		if len(mods) > 0 {
			return mods[len(mods)-1]
		}
	}
	for _, owner := range translationTermOwners {
		if owner != nil && strings.TrimSpace(owner.Path) != "" {
			return owner
		}
	}
	return nil
}

// ensureBundleC2VirtualImports registers C2 inject sources on a multi-app bundle
// builder. Extracted for unit tests of error wrapping.
func ensureBundleC2VirtualImports(builder any, fieldDefaultOwners, appSettingOwners, propertyDefinitionOwners, translationTermOwners []*meta.Module) error {
	injector, ok := builder.(interface {
		BundleInjectAppModels([]*meta.Module) error
	})
	if !ok {
		return nil
	}
	// Owners are usually the same eligible backend modules; merge preserving order
	// and uniqueness so one BundleInjectAppModels covers every Spec.
	seen := make(map[string]struct{})
	owners := make([]*meta.Module, 0, len(fieldDefaultOwners)+len(appSettingOwners)+len(propertyDefinitionOwners)+len(translationTermOwners))
	appendUnique := func(mods []*meta.Module) {
		for _, mod := range mods {
			if mod == nil {
				continue
			}
			key := strings.TrimSpace(mod.Name) + "\x00" + strings.TrimSpace(mod.Path)
			if key == "\x00" {
				continue
			}
			if _, ok := seen[key]; ok {
				continue
			}
			seen[key] = struct{}{}
			owners = append(owners, mod)
		}
	}
	appendUnique(fieldDefaultOwners)
	appendUnique(appSettingOwners)
	appendUnique(propertyDefinitionOwners)
	appendUnique(translationTermOwners)
	if err := injector.BundleInjectAppModels(owners); err != nil {
		return xfmt.Errorf("inject app models for bundles: %w", err)
	}
	return nil
}

// pickFieldDefaultOwnerModule chooses which module path hosts the C2 FieldDefault
// virtual file for an application (one store per app).
//
// Prefer the last eligible backend module so the owner matches how the multi-app
// Bundle picks its representative (`mods[len-1]`). BundleInjectAppModels still
// rewrites the path to any existing generated meta row when present.
func pickFieldDefaultOwnerModule(app string, mods []*meta.Module) *meta.Module {
	app = strings.TrimSpace(app)
	if app == "" || app == "core" || len(mods) == 0 {
		return nil
	}
	var owner *meta.Module
	for _, mod := range mods {
		if mod == nil || strings.TrimSpace(mod.ServiceEntryPoint) == "" || strings.TrimSpace(mod.Path) == "" {
			continue
		}
		owner = mod
	}
	return owner
}

// pickAppSettingOwnerModule chooses which module path hosts the C2 AppSetting
// virtual file for an application (one store per app). Same selection rules as
// pickFieldDefaultOwnerModule.
func pickAppSettingOwnerModule(app string, mods []*meta.Module) *meta.Module {
	return pickFieldDefaultOwnerModule(app, mods)
}

// pickPropertyDefinitionOwnerModule chooses which module path hosts the C2
// PropertyDefinition virtual file for an application (one store per app). Same
// selection rules as pickFieldDefaultOwnerModule.
func pickPropertyDefinitionOwnerModule(app string, mods []*meta.Module) *meta.Module {
	return pickFieldDefaultOwnerModule(app, mods)
}

// pickTranslationTermOwnerModule chooses the TranslationTerm host module.
// Unlike FieldDefault/AppSetting/PropertyDefinition, empty ServiceEntryPoint is allowed (Ensure).
func pickTranslationTermOwnerModule(app string, mods []*meta.Module) *meta.Module {
	app = strings.TrimSpace(app)
	if app == "" || len(mods) == 0 {
		return nil
	}
	var withEntry, withoutEntry *meta.Module
	for _, mod := range mods {
		if mod == nil || strings.TrimSpace(mod.Path) == "" {
			continue
		}
		if strings.TrimSpace(mod.ServiceEntryPoint) != "" {
			withEntry = mod
		} else {
			withoutEntry = mod
		}
	}
	if withEntry != nil {
		return withEntry
	}
	return withoutEntry
}

// appendTranslationTermOwnersFromInstalled adds TranslationTerm owners for apps
// that only appear with empty ServiceEntryPoint (excluded from backendMods).
func appendTranslationTermOwnersFromInstalled(owners []*meta.Module, installed []meta.Module) []*meta.Module {
	seenApp := make(map[string]struct{}, len(owners))
	for _, owner := range owners {
		if owner == nil {
			continue
		}
		if app := strings.TrimSpace(owner.ApplicationStr); app != "" {
			seenApp[app] = struct{}{}
		}
	}
	byApp := map[string][]*meta.Module{}
	appOrder := make([]string, 0)
	for i := range installed {
		mod := &installed[i]
		app := strings.TrimSpace(mod.ApplicationStr)
		if app == "" {
			continue
		}
		if _, ok := seenApp[app]; ok {
			continue
		}
		if _, ok := byApp[app]; !ok {
			appOrder = append(appOrder, app)
		}
		byApp[app] = append(byApp[app], mod)
	}
	for _, app := range appOrder {
		if owner := pickTranslationTermOwnerModule(app, byApp[app]); owner != nil {
			owners = append(owners, owner)
			seenApp[app] = struct{}{}
		}
	}
	return owners
}
