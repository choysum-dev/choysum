// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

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

// EnsureInitdataRuntime loads the canonical initdata script set onto the
// executor so ORM initdata can resolve cross-app Model services.
// Prefer dist/bundles/index.js when present; otherwise dist/apps/<app>/index.js.
// Mid-install (before those exist) keeps the live executor prefix. The module
// being installed/upgraded uses buildResult so loading does not wait for Persist.
// Unchanged scripts skip; strict suffix growth uses LoadAppend when available;
// otherwise Reload.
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

	started := time.Now()
	mode := "empty"
	var added, scriptCount int
	var desireMs, decideMs, loadMs int64
	var loadBytes int
	defer func() {
		logInitdataRuntimeTiming(runtimeScope, mode, added, scriptCount, loadBytes,
			desireMs, decideMs, loadMs, time.Since(started).Milliseconds())
	}()

	desireStarted := time.Now()
	desired := buildInitdataDesiredScripts(jsExec, runtimeScope, buildResult)
	desireMs = time.Since(desireStarted).Milliseconds()
	scriptCount = len(desired)
	if scriptCount == 0 {
		return nil
	}

	decideStarted := time.Now()
	current := jsExec.GetJsScripts()
	if scriptsUnchanged(current, desired) {
		decideMs = time.Since(decideStarted).Milliseconds()
		mode = "skip"
		return nil
	}

	if suffix, ok := scriptsPrefixExtend(current, desired); ok {
		if appender, ok := jsExec.(jsexecutor.InitScriptAppender); ok {
			decideMs = time.Since(decideStarted).Milliseconds()
			loadBytes = scriptsContentBytes(suffix)
			loadStarted := time.Now()
			if err := appender.LoadAppend(suffix...); err != nil {
				mode = "append_error"
				return xfmt.Errorf("append initdata runtime scripts: %w", err)
			}
			loadMs = time.Since(loadStarted).Milliseconds()
			mode = "append"
			added = len(suffix)
			logLoadAppendPoolTiming(runtimeScope, jsExec, loadMs)
			return nil
		}
	}
	decideMs = time.Since(decideStarted).Milliseconds()

	loadBytes = scriptsContentBytes(desired)
	loadStarted := time.Now()
	if err := jsExec.Reload(desired...); err != nil {
		mode = "reload_error"
		return xfmt.Errorf("reload initdata runtime scripts: %w", err)
	}
	loadMs = time.Since(loadStarted).Milliseconds()
	mode = "reload"
	added = len(desired)
	return nil
}

// buildInitdataDesiredScripts returns the canonical initdata script set:
// installed dist scripts (bundle or apps) when present; otherwise the live
// executor prefix (needed mid-install before dist/apps or bundles exist).
// Build content wins on the same FileName. Dist and live history are never
// merged together, so staging vs dist FileNames do not double-stack.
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
	if len(installed) > 0 {
		for _, script := range installed {
			appendOrReplace(script)
		}
	} else if jsExec != nil {
		// Cold install / pre-publish: dist has no apps or bundle yet, so keep the
		// already-loaded executor prefix and extend it with the current build.
		for _, script := range jsExec.GetJsScripts() {
			appendOrReplace(script)
		}
	}

	if buildResult != nil {
		script, _ := scriptFromBuildResultForInitdata(buildResult)
		appendOrReplace(script)
	}

	return desired
}

func scriptsContentBytes(scripts []*jsengine.JsScript) int {
	n := 0
	for _, s := range scripts {
		if s != nil {
			n += len(s.Content)
		}
	}
	return n
}

func logInitdataRuntimeTiming(
	runtimeScope scope.Scope,
	mode string,
	added, scriptCount, loadBytes int,
	desireMs, decideMs, loadMs, totalMs int64,
) {
	if runtimeScope == nil || runtimeScope.Logger() == nil {
		return
	}
	runtimeScope.Logger().Debug("initdata runtime timing",
		"mode", mode,
		"added", added,
		"script_count", scriptCount,
		"load_bytes", loadBytes,
		"desire_ms", desireMs,
		"decide_ms", decideMs,
		"load_ms", loadMs,
		"total_ms", totalMs,
	)
}

func logLoadAppendPoolTiming(runtimeScope scope.Scope, jsExec jsexecutor.ScriptExecutor, loadMs int64) {
	if runtimeScope == nil || runtimeScope.Logger() == nil {
		return
	}
	timer, ok := jsExec.(jsexecutor.LoadAppendTimer)
	if !ok {
		return
	}
	t := timer.LastLoadAppendTiming()
	runtimeScope.Logger().Debug("initdata runtime loadappend detail",
		"thread_count", t.ThreadCount,
		"added", t.Added,
		"bytes", t.Bytes,
		"pool_total_ms", t.TotalMs,
		"thread_ms_sum", t.ThreadMsSum,
		"thread_ms_max", t.ThreadMsMax,
		"eval_ms_max", t.EvalMsMax,
		"compile_probe_ms_max", t.CompileProbeMsMax,
		"ensure_load_ms", loadMs,
	)
}

// scriptsUnchanged reports whether current and merged script lists match by
// FileName and Content in order (nil entries compared as empty).
func scriptsUnchanged(current, merged []*jsengine.JsScript) bool {
	if len(current) != len(merged) {
		return false
	}
	for i := range merged {
		if !scriptEntryEqual(current[i], merged[i]) {
			return false
		}
	}
	return true
}

// scriptsPrefixExtend reports whether desired extends current as a strict
// suffix (same FileName+Content prefix). Returns the new trailing scripts.
func scriptsPrefixExtend(current, desired []*jsengine.JsScript) ([]*jsengine.JsScript, bool) {
	if len(desired) <= len(current) {
		return nil, false
	}
	for i := range current {
		if !scriptEntryEqual(current[i], desired[i]) {
			return nil, false
		}
	}
	suffix := append([]*jsengine.JsScript{}, desired[len(current):]...)
	if len(suffix) == 0 {
		return nil, false
	}
	return suffix, true
}

func scriptEntryEqual(a, b *jsengine.JsScript) bool {
	var aName, aContent, bName, bContent string
	if a != nil {
		aName = a.FileName
		aContent = a.Content
	}
	if b != nil {
		bName = b.FileName
		bContent = b.Content
	}
	return aName == bName && aContent == bContent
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
