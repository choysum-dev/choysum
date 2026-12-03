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
var scriptFromBuildResultForInitdata = hooks.ScriptFromBuildResult

// EnsureInitdataRuntime loads installed app scripts plus the current module build
// script onto the executor so ORM initdata can resolve cross-app Model services.
// Prefer dist/bundles/index.js when present (bundle mode); otherwise load each
// installed app from dist/apps/<application>/index.js. The module being
// installed/upgraded uses buildResult so Reload does not wait for Persist.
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

	merged := append([]*jsengine.JsScript{}, jsExec.GetJsScripts()...)
	seen := make(map[string]struct{}, len(merged)+8)
	for _, s := range merged {
		if s == nil {
			continue
		}
		key := strings.TrimSpace(s.FileName)
		if key != "" {
			seen[key] = struct{}{}
		}
	}

	for _, script := range installedAppScriptsForInitdata(runtimeScope) {
		if script == nil {
			continue
		}
		key := strings.TrimSpace(script.FileName)
		if key != "" {
			if _, ok := seen[key]; ok {
				continue
			}
			seen[key] = struct{}{}
		}
		merged = append(merged, script)
	}

	if buildResult != nil {
		script, _ := scriptFromBuildResultForInitdata(buildResult)
		if script != nil {
			key := strings.TrimSpace(script.FileName)
			if key == "" {
				merged = append(merged, script)
			} else if _, ok := seen[key]; !ok {
				seen[key] = struct{}{}
				merged = append(merged, script)
			} else {
				// Prefer the in-memory build output over a stale dist copy.
				for i, existing := range merged {
					if existing != nil && strings.TrimSpace(existing.FileName) == key {
						merged[i] = script
						break
					}
				}
			}
		}
	}

	if len(merged) == 0 {
		return nil
	}
	if scriptsUnchanged(jsExec.GetJsScripts(), merged) {
		return nil
	}
	if err := jsExec.Reload(merged...); err != nil {
		return xfmt.Errorf("reload initdata runtime scripts: %w", err)
	}
	return nil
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

	// Application mode: per-app dist/apps/<app>/index.js.
	out := make([]*jsengine.JsScript, 0, len(apps))
	for _, app := range apps {
		if script := readJSScriptFile(filepath.Join(distPath, "apps", app, "index.js")); script != nil {
			out = append(out, script)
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
