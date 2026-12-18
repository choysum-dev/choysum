// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"os"
	"path/filepath"
	"sort"
	"strings"

	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/module/evolution/hooks"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	xfmt "golang.org/x/exp/errors/fmt"
)

var installedAppScriptsForInitdata = installedAppScripts
var installedPerAppDistScriptsForInitdata = installedPerAppDistScripts
var scriptFromBuildResultForInitdata = hooks.ScriptFromBuildResult

// EnsureInitdataRuntime loads the canonical initdata script set onto the
// executor so ORM initdata can resolve cross-app Model services.
// Prefer dist/bundles/index.js when present; otherwise dist/apps/<app>/index.js.
// Dist and live history are never merged together (avoids dual-loading apps/*
// with a bundle). Mid-install with a stale pre-plan bundle keeps the live
// executor prefix so earlier staging scripts stay registered. The module being
// installed/upgraded uses buildResult so loading does not wait for Persist.
// Unchanged scripts skip; otherwise full Reload (no LoadAppend).
func EnsureInitdataRuntime(
	jsExec jsexecutor.ScriptExecutor,
	runtimeScope scope.Scope,
	buildResult *module.BuildResult,
) error {
	return ensureInitdataRuntime(jsExec, runtimeScope, buildResult)
}

func ensureInitdataRuntime(
	jsExec jsexecutor.ScriptExecutor,
	runtimeScope scope.Scope,
	buildResult *module.BuildResult,
) error {
	if jsExec == nil {
		return nil
	}

	desired := buildInitdataDesiredScripts(jsExec, runtimeScope, buildResult)
	if len(desired) == 0 {
		return nil
	}
	if scriptsUnchanged(jsExec.GetJsScripts(), desired) {
		return nil
	}
	if err := jsExec.Reload(desired...); err != nil {
		return xfmt.Errorf("reload initdata runtime scripts: %w", err)
	}
	return nil
}

// buildInitdataDesiredScripts returns the canonical initdata script set:
// installed dist scripts (bundle or apps) when present; otherwise the live
// executor prefix (needed mid-install before dist/apps or bundles exist).
// Mid-install with buildResult keeps the live prefix when dist still only
// exposes a stale pre-plan bundle. Build content wins on the same FileName.
// Nil scripts are dropped; duplicate FileNames keep the last write.
func buildInitdataDesiredScripts(
	jsExec jsexecutor.ScriptExecutor,
	runtimeScope scope.Scope,
	buildResult *module.BuildResult,
) []*jsengine.JsScript {
	desired := make([]*jsengine.JsScript, 0, 8)
	seen := make(map[string]int, 8) // FileName → index in desired

	appendOrReplace := func(script *jsengine.JsScript) {
		if script == nil {
			return
		}
		key := strings.TrimSpace(script.FileName)
		if key == "" {
			desired = append(desired, script)
			return
		}
		if idx, ok := seen[key]; ok {
			desired[idx] = script
			return
		}
		seen[key] = len(desired)
		desired = append(desired, script)
	}

	installed := installedAppScriptsForInitdata(runtimeScope)
	live := []*jsengine.JsScript(nil)
	if jsExec != nil {
		live = jsExec.GetJsScripts()
	}
	// Mid-install/upgrade with a buildResult: a published bundles/index.js is
	// often still the pre-plan snapshot. Prefer the live executor prefix so
	// sibling app services stay registered while we Reload with the current
	// module's staging script.
	useLivePrefix := buildResult != nil && len(live) > 0 && isBundleOnlyScripts(installed)
	switch {
	case useLivePrefix:
		for _, script := range live {
			appendOrReplace(script)
		}
		// Persist may have written dist/apps/<app>/index.js for earlier modules in
		// this plan while bundles/index.js is still pre-plan. Fold those apps in
		// when the live prefix does not already cover them (avoids dual-loading
		// the same app under staging + apps paths).
		covered := scriptAppNames(desired)
		for _, script := range installedPerAppDistScriptsForInitdata(runtimeScope) {
			app := scriptAppName(script.FileName)
			if app == "" {
				continue
			}
			if _, ok := covered[app]; ok {
				continue
			}
			appendOrReplace(script)
			covered[app] = struct{}{}
		}
		// Single-module upgrade: migration/build may leave only the target app on
		// the executor. Sibling apps then live only in bundles/index.js (per-app
		// dist is often absent in bundle mode), so cross-app initdata ORM needs
		// the published bundle when the live prefix no longer includes it.
		// Drop the live staging scripts first: bundles already eval every installed
		// app with CHOYSUM_* seeds. Keeping migration/hook module-scoped entries
		// alongside the bundle dual-registers @Hook*/@Migration and trips
		// LIFECYCLE_HOOK_DUPLICATE_NAME. buildResult below re-applies the upgrade
		// target's staging script (typically without a pre-eval seed).
		if isBundleOnlyScripts(installed) && len(installed) == 1 && !scriptListIncludesBundle(desired) {
			desired = desired[:0]
			seen = make(map[string]int, 8)
			appendOrReplace(installed[0])
		}
	case len(installed) > 0:
		for _, script := range installed {
			appendOrReplace(script)
		}
	default:
		for _, script := range live {
			appendOrReplace(script)
		}
	}

	if buildResult != nil {
		script, _ := scriptFromBuildResultForInitdata(buildResult)
		appendOrReplace(script)
	}

	return desired
}

func scriptListIncludesBundle(scripts []*jsengine.JsScript) bool {
	for _, script := range scripts {
		if script == nil {
			continue
		}
		name := filepath.ToSlash(strings.TrimSpace(script.FileName))
		if strings.HasSuffix(name, "/bundles/index.js") || name == "bundles/index.js" {
			return true
		}
	}
	return false
}

// isBundleOnlyScripts reports whether scripts is a single dist/bundles/index.js
// entry (bundle mode from installedAppScripts).
func isBundleOnlyScripts(scripts []*jsengine.JsScript) bool {
	if len(scripts) != 1 || scripts[0] == nil {
		return false
	}
	name := filepath.ToSlash(strings.TrimSpace(scripts[0].FileName))
	return strings.HasSuffix(name, "/bundles/index.js") || name == "bundles/index.js"
}

// scriptsUnchanged reports whether current and merged script lists match by
// FileName and Content in order (nil entries compared as empty).
func scriptsUnchanged(current, merged []*jsengine.JsScript) bool {
	if len(current) != len(merged) {
		return false
	}
	for i := range merged {
		var curName, curContent, merName, merContent string
		if current[i] != nil {
			curName = current[i].FileName
			curContent = current[i].Content
		}
		if merged[i] != nil {
			merName = merged[i].FileName
			merContent = merged[i].Content
		}
		if curName != merName || curContent != merContent {
			return false
		}
	}
	return true
}

func installedAppScripts(runtimeScope scope.Scope) []*jsengine.JsScript {
	if runtimeScope == nil || runtimeScope.Session() == nil || runtimeScope.Session().DB == nil {
		return nil
	}
	paths, ok := scope.PathsRuntimeOptionsFromScope(runtimeScope)
	if !ok {
		return nil
	}
	distPath := strings.TrimSpace(paths.DistPath)
	if distPath == "" {
		return nil
	}

	// Bundle mode: one shared backend script registers every installed app.
	// Prefer it alone so dual-loading apps/* does not fork service-factory Maps.
	if script := readJSScriptFile(filepath.Join(distPath, "bundles", "index.js")); script != nil {
		return []*jsengine.JsScript{script}
	}

	return installedPerAppDistScripts(runtimeScope)
}

// installedPerAppDistScripts loads dist/apps/<app>/index.js for each installed
// application (no bundles/index.js short-circuit). Used mid-install to recover
// Persist'd apps while the published bundle is still pre-plan.
func installedPerAppDistScripts(runtimeScope scope.Scope) []*jsengine.JsScript {
	if runtimeScope == nil || runtimeScope.Session() == nil || runtimeScope.Session().DB == nil {
		return nil
	}
	paths, ok := scope.PathsRuntimeOptionsFromScope(runtimeScope)
	if !ok {
		return nil
	}
	distPath := strings.TrimSpace(paths.DistPath)
	if distPath == "" {
		return nil
	}

	var modules []meta.Module
	if err := runtimeScope.Session().DB.
		Where("status = ?", meta.Installed).
		Find(&modules).Error; err != nil {
		return nil
	}

	apps := make([]string, 0, len(modules))
	seenApp := map[string]struct{}{}
	for _, mod := range modules {
		app := strings.TrimSpace(mod.ApplicationStr)
		if app == "" {
			app = strings.TrimSpace(mod.Name)
		}
		if app == "" {
			continue
		}
		if _, ok := seenApp[app]; ok {
			continue
		}
		seenApp[app] = struct{}{}
		apps = append(apps, app)
	}
	sort.Strings(apps)

	out := make([]*jsengine.JsScript, 0, len(apps))
	for _, app := range apps {
		if script := readJSScriptFile(filepath.Join(distPath, "apps", app, "index.js")); script != nil {
			out = append(out, script)
		}
	}
	return out
}

// scriptAppName extracts the application segment from apps/<app>/ or staging/<app>/ paths.
// Uses the rightmost /apps/ or /staging/ marker so DistPath prefixes like
// /srv/apps/<tenant>/dist/apps/<app>/… still resolve to <app>, not the tenant segment.
func scriptAppName(fileName string) string {
	name := filepath.ToSlash(strings.TrimSpace(fileName))
	bestI := -1
	bestMarker := ""
	for _, marker := range []string{"/apps/", "/staging/"} {
		if i := strings.LastIndex(name, marker); i >= 0 && i >= bestI {
			bestI = i
			bestMarker = marker
		}
	}
	if bestI >= 0 {
		rest := name[bestI+len(bestMarker):]
		app := strings.TrimSpace(strings.Split(rest, "/")[0])
		if app != "" && app != "index.js" {
			return app
		}
	}
	// Bare "apps/<app>/index.js" (no leading slash) from some test fixtures.
	for _, prefix := range []string{"apps/", "staging/"} {
		if strings.HasPrefix(name, prefix) {
			rest := name[len(prefix):]
			app := strings.TrimSpace(strings.Split(rest, "/")[0])
			if app != "" && app != "index.js" {
				return app
			}
		}
	}
	return ""
}

func scriptAppNames(scripts []*jsengine.JsScript) map[string]struct{} {
	out := make(map[string]struct{}, len(scripts))
	for _, script := range scripts {
		if script == nil {
			continue
		}
		if app := scriptAppName(script.FileName); app != "" {
			out[app] = struct{}{}
		}
	}
	return out
}

func readJSScriptFile(scriptPath string) *jsengine.JsScript {
	raw, err := os.ReadFile(scriptPath)
	if err != nil || len(raw) == 0 {
		return nil
	}
	return &jsengine.JsScript{
		FileName: scriptPath,
		Content:  string(raw),
	}
}
