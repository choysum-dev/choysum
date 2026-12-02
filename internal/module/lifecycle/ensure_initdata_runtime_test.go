// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/defaultscope"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/evanw/esbuild/pkg/api"
	"gorm.io/gorm"
)

type reloadCaptureExec struct {
	scripts     []*jsengine.JsScript
	reloaded    []*jsengine.JsScript
	reloadCount int
}

func (e *reloadCaptureExec) Execute(context.Context, *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	return nil, nil
}
func (e *reloadCaptureExec) GetJsScripts() []*jsengine.JsScript { return e.scripts }
func (e *reloadCaptureExec) SetJsScripts(scripts []*jsengine.JsScript) {
	e.scripts = scripts
}
func (e *reloadCaptureExec) Reload(scripts ...*jsengine.JsScript) error {
	e.reloaded = append([]*jsengine.JsScript{}, scripts...)
	e.scripts = append([]*jsengine.JsScript{}, scripts...)
	e.reloadCount++
	return nil
}
func (e *reloadCaptureExec) AppendJsScripts(...*jsengine.JsScript) {}
func (e *reloadCaptureExec) Start() error                          { return nil }
func (e *reloadCaptureExec) Stop() error                           { return nil }

// appendCaptureExec implements InitScriptAppender for prefix-extend tests.
type appendCaptureExec struct {
	reloadCaptureExec
	appended    []*jsengine.JsScript
	appendCount int
}

func (e *appendCaptureExec) LoadAppend(scripts ...*jsengine.JsScript) error {
	e.appended = append([]*jsengine.JsScript{}, scripts...)
	e.scripts = append(append([]*jsengine.JsScript{}, e.scripts...), scripts...)
	e.appendCount++
	return nil
}

type appendFailExec struct{ appendCaptureExec }

func (e *appendFailExec) LoadAppend(...*jsengine.JsScript) error {
	return errors.New("append boom")
}

func TestEnsureInitdataRuntime_keepsLivePrefixWhenDistEmpty(t *testing.T) {
	// No dist apps/bundle yet: keep live executor scripts and add the build.
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{{FileName: "apps/core/index.js", Content: "core"}},
	}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "apps/base/index.js", Contents: []byte("base")}},
		},
	}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if len(exec.reloaded) != 2 ||
		exec.reloaded[0].FileName != "apps/core/index.js" ||
		exec.reloaded[1].FileName != "apps/base/index.js" {
		t.Fatalf("reloaded=%#v want live prefix + build", exec.reloaded)
	}
}

func TestEnsureInitdataRuntime_distOverridesLiveHistory(t *testing.T) {
	prev := installedAppScriptsForInitdata
	t.Cleanup(func() { installedAppScriptsForInitdata = prev })
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{{FileName: "bundles/index.js", Content: "bundle"}}
	}
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{
			{FileName: "staging/core/index.js", Content: "core"},
			{FileName: "staging/base/index.js", Content: "base"},
		},
	}
	if err := EnsureInitdataRuntime(exec, nil, nil); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if len(exec.reloaded) != 1 || exec.reloaded[0].FileName != "bundles/index.js" {
		t.Fatalf("reloaded=%#v want dist bundle only (no live history merge)", exec.reloaded)
	}
}

func TestEnsureInitdataRuntime_nilSafe(t *testing.T) {
	if err := EnsureInitdataRuntime(nil, nil, nil); err != nil {
		t.Fatalf("nil args: %v", err)
	}
}

func TestEnsureInitdataRuntime_emptyScriptsNoReload(t *testing.T) {
	exec := &reloadCaptureExec{}
	if err := EnsureInitdataRuntime(exec, nil, nil); err != nil {
		t.Fatalf("empty: %v", err)
	}
	if len(exec.reloaded) != 0 {
		t.Fatalf("reloaded=%d want 0", len(exec.reloaded))
	}
}

func TestEnsureInitdataRuntime_appendsBuildScriptWithNewKey(t *testing.T) {
	exec := &reloadCaptureExec{}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "fresh.js", Contents: []byte("fresh")}},
		},
	}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if len(exec.reloaded) != 1 || exec.reloaded[0].FileName != "fresh.js" {
		t.Fatalf("reloaded=%#v", exec.reloaded)
	}
}

func TestEnsureInitdataRuntime_buildScriptEmptyFileName(t *testing.T) {
	exec := &reloadCaptureExec{}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "chunk.js", Contents: []byte("chunk")}},
		},
	}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if len(exec.reloaded) != 1 {
		t.Fatalf("reloaded=%#v", exec.reloaded)
	}
}

func TestEnsureInitdataRuntime_replacesSameFileName(t *testing.T) {
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{{FileName: "index.js", Content: "old"}},
	}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "index.js", Contents: []byte("new")}},
		},
	}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if len(exec.reloaded) != 1 || exec.reloaded[0].Content != "new" {
		t.Fatalf("reloaded=%#v", exec.reloaded)
	}
}

type reloadFailExec struct{ reloadCaptureExec }

func (e *reloadFailExec) Reload(scripts ...*jsengine.JsScript) error {
	return errors.New("reload boom")
}

func TestEnsureInitdataRuntime_reloadError(t *testing.T) {
	exec := &reloadFailExec{}
	exec.scripts = []*jsengine.JsScript{{FileName: "a.js", Content: "1"}}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "b.js", Contents: []byte("2")}},
		},
	}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err == nil || !strings.Contains(err.Error(), "reload initdata runtime") {
		t.Fatalf("want reload error, got %v", err)
	}
}

func TestEnsureInitdataRuntime_skipsUnchangedReload(t *testing.T) {
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "extra.js", Contents: []byte("new")}},
		},
	}
	exec := &reloadCaptureExec{}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("first: %v", err)
	}
	if exec.reloadCount != 1 {
		t.Fatalf("first reloadCount=%d want 1", exec.reloadCount)
	}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("second: %v", err)
	}
	if exec.reloadCount != 1 {
		t.Fatalf("second reloadCount=%d want 1 (unchanged skip)", exec.reloadCount)
	}
}

func TestEnsureInitdataRuntime_prefixAppend(t *testing.T) {
	prev := installedAppScriptsForInitdata
	t.Cleanup(func() { installedAppScriptsForInitdata = prev })

	core := &jsengine.JsScript{FileName: "apps/core/index.js", Content: "core"}
	base := &jsengine.JsScript{FileName: "apps/base/index.js", Content: "base"}
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{core}
	}
	exec := &appendCaptureExec{}
	exec.scripts = nil
	if err := EnsureInitdataRuntime(exec, nil, nil); err != nil {
		t.Fatalf("load core: %v", err)
	}
	if exec.appendCount != 1 || len(exec.appended) != 1 || exec.appended[0].FileName != core.FileName {
		t.Fatalf("first append=%#v count=%d", exec.appended, exec.appendCount)
	}
	if exec.reloadCount != 0 {
		t.Fatalf("first should not Reload, reloadCount=%d", exec.reloadCount)
	}

	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{core, base}
	}
	if err := EnsureInitdataRuntime(exec, nil, nil); err != nil {
		t.Fatalf("append base: %v", err)
	}
	if exec.appendCount != 2 || len(exec.appended) != 1 || exec.appended[0].FileName != base.FileName {
		t.Fatalf("second append=%#v count=%d", exec.appended, exec.appendCount)
	}
	if exec.reloadCount != 0 {
		t.Fatalf("second should not Reload, reloadCount=%d", exec.reloadCount)
	}
	if len(exec.scripts) != 2 {
		t.Fatalf("scripts=%#v", exec.scripts)
	}
}

func TestEnsureInitdataRuntime_contentChangeReloads(t *testing.T) {
	prev := installedAppScriptsForInitdata
	t.Cleanup(func() { installedAppScriptsForInitdata = prev })
	path := "apps/core/index.js"
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{{FileName: path, Content: "v2"}}
	}
	exec := &appendCaptureExec{}
	exec.scripts = []*jsengine.JsScript{{FileName: path, Content: "v1"}}
	if err := EnsureInitdataRuntime(exec, nil, nil); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if exec.reloadCount != 1 {
		t.Fatalf("reloadCount=%d want 1", exec.reloadCount)
	}
	if exec.appendCount != 0 {
		t.Fatalf("appendCount=%d want 0", exec.appendCount)
	}
	if len(exec.reloaded) != 1 || exec.reloaded[0].Content != "v2" {
		t.Fatalf("reloaded=%#v", exec.reloaded)
	}
}

func TestEnsureInitdataRuntime_appendError(t *testing.T) {
	prev := installedAppScriptsForInitdata
	t.Cleanup(func() { installedAppScriptsForInitdata = prev })
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{{FileName: "a.js", Content: "1"}}
	}
	exec := &appendFailExec{}
	if err := EnsureInitdataRuntime(exec, nil, nil); err == nil || !strings.Contains(err.Error(), "append initdata runtime") {
		t.Fatalf("want append error, got %v", err)
	}
}

func TestEnsureInitdataRuntime_noAppenderFallsBackToReload(t *testing.T) {
	prev := installedAppScriptsForInitdata
	t.Cleanup(func() { installedAppScriptsForInitdata = prev })
	core := &jsengine.JsScript{FileName: "core.js", Content: "1"}
	base := &jsengine.JsScript{FileName: "base.js", Content: "2"}
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{core, base}
	}
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{core},
	}
	if err := EnsureInitdataRuntime(exec, nil, nil); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if exec.reloadCount != 1 || len(exec.reloaded) != 2 {
		t.Fatalf("want full Reload fallback, reloaded=%#v count=%d", exec.reloaded, exec.reloadCount)
	}
}

func TestScriptsUnchangedAndPrefixExtend(t *testing.T) {
	t.Parallel()
	a := &jsengine.JsScript{FileName: "a.js", Content: "1"}
	b := &jsengine.JsScript{FileName: "a.js", Content: "1"}
	c := &jsengine.JsScript{FileName: "c.js", Content: "3"}
	if !scriptsUnchanged([]*jsengine.JsScript{a}, []*jsengine.JsScript{b}) {
		t.Fatal("equal scripts")
	}
	if scriptsUnchanged([]*jsengine.JsScript{a}, []*jsengine.JsScript{a, b}) {
		t.Fatal("len mismatch")
	}
	if scriptsUnchanged([]*jsengine.JsScript{a}, []*jsengine.JsScript{{FileName: "a.js", Content: "2"}}) {
		t.Fatal("content mismatch")
	}
	if !scriptsUnchanged([]*jsengine.JsScript{nil}, []*jsengine.JsScript{nil}) {
		t.Fatal("nil entries")
	}
	suffix, ok := scriptsPrefixExtend([]*jsengine.JsScript{a}, []*jsengine.JsScript{a, c})
	if !ok || len(suffix) != 1 || suffix[0].FileName != "c.js" {
		t.Fatalf("prefix extend got ok=%v suffix=%#v", ok, suffix)
	}
	if _, ok := scriptsPrefixExtend([]*jsengine.JsScript{a}, []*jsengine.JsScript{c}); ok {
		t.Fatal("mismatched prefix should fail")
	}
	if _, ok := scriptsPrefixExtend([]*jsengine.JsScript{a, c}, []*jsengine.JsScript{a}); ok {
		t.Fatal("shorter desired should fail")
	}
}

func TestReadJSScriptFile(t *testing.T) {
	t.Parallel()
	if got := readJSScriptFile("/no/such/file.js"); got != nil {
		t.Fatalf("missing file: %#v", got)
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "index.js")
	if err := os.WriteFile(path, []byte("console.log(1)"), 0o644); err != nil {
		t.Fatal(err)
	}
	got := readJSScriptFile(path)
	if got == nil || got.Content != "console.log(1)" || got.FileName != path {
		t.Fatalf("got=%#v", got)
	}
	empty := filepath.Join(dir, "empty.js")
	if err := os.WriteFile(empty, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if got := readJSScriptFile(empty); got != nil {
		t.Fatalf("empty file: %#v", got)
	}
}

func TestInstalledAppScripts_bundleAndApps(t *testing.T) {
	t.Parallel()
	if got := installedAppScripts(nil); got != nil {
		t.Fatalf("nil scope: %#v", got)
	}

	dist := t.TempDir()
	bundleDir := filepath.Join(dist, "bundles")
	if err := os.MkdirAll(bundleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bundleDir, "index.js"), []byte("bundle"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{
		Db: &config.DbConfig{
			Dialect: "sqlite",
			DSN:     filepath.Join(t.TempDir(), "ensure.db"),
		},
		DistPath: dist,
	}
	rs := defaultscope.NewDefaultScope(
		context.Background(),
		scopetest.FactoryInputFromConfig(cfg),
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)
	if sqlDB, err := rs.Session().DB.DB(); err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	scripts := installedAppScripts(rs)
	if len(scripts) != 1 || scripts[0].Content != "bundle" {
		t.Fatalf("bundle scripts=%#v", scripts)
	}

	// Without bundle, fall through to per-app scripts for installed modules.
	dist2 := t.TempDir()
	appDir := filepath.Join(dist2, "apps", "auth")
	if err := os.MkdirAll(appDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(appDir, "index.js"), []byte("auth-app"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg2 := &config.Config{
		Db: &config.DbConfig{
			Dialect: "sqlite",
			DSN:     filepath.Join(t.TempDir(), "ensure2.db"),
		},
		DistPath: dist2,
	}
	rs2 := defaultscope.NewDefaultScope(
		context.Background(),
		scopetest.FactoryInputFromConfig(cfg2),
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)
	if sqlDB, err := rs2.Session().DB.DB(); err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	if err := rs2.Session().DB.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := rs2.Session().DB.Create(&meta.Module{
		Name: "auth", ApplicationStr: "auth", Status: meta.Installed,
	}).Error; err != nil {
		t.Fatal(err)
	}
	scripts = installedAppScripts(rs2)
	if len(scripts) != 1 || scripts[0].Content != "auth-app" {
		t.Fatalf("app scripts=%#v", scripts)
	}

	exec := &reloadCaptureExec{}
	if err := EnsureInitdataRuntime(exec, rs2, nil); err != nil {
		t.Fatalf("EnsureInitdataRuntime with apps: %v", err)
	}
	if len(exec.reloaded) == 0 {
		t.Fatal("expected reload with app script")
	}
}

func TestEnsureInitdataRuntime_skipsWhenDesiredMatchesCurrent(t *testing.T) {
	dist := t.TempDir()
	bundlePath := filepath.Join(dist, "bundles", "index.js")
	if err := os.MkdirAll(filepath.Dir(bundlePath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bundlePath, []byte("from-dist"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{
		Db:       &config.DbConfig{Dialect: "sqlite", DSN: filepath.Join(t.TempDir(), "dup.db")},
		DistPath: dist,
	}
	rs := defaultscope.NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(cfg), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if sqlDB, err := rs.Session().DB.DB(); err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{{FileName: bundlePath, Content: "from-dist"}},
	}
	if err := EnsureInitdataRuntime(exec, rs, nil); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if exec.reloadCount != 0 {
		t.Fatalf("reloadCount=%d want 0 (desired equals current)", exec.reloadCount)
	}
}

func TestEnsureInitdataRuntime_bundleIgnoresApps(t *testing.T) {
	dist := t.TempDir()
	bundlePath := filepath.Join(dist, "bundles", "index.js")
	appPath := filepath.Join(dist, "apps", "auth", "index.js")
	if err := os.MkdirAll(filepath.Dir(bundlePath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Dir(appPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bundlePath, []byte("bundle"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(appPath, []byte("auth-app"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{
		Db:       &config.DbConfig{Dialect: "sqlite", DSN: filepath.Join(t.TempDir(), "bundle-only.db")},
		DistPath: dist,
	}
	rs := defaultscope.NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(cfg), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if sqlDB, err := rs.Session().DB.DB(); err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	if err := rs.Session().DB.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := rs.Session().DB.Create(&meta.Module{
		Name: "auth", ApplicationStr: "auth", Status: meta.Installed,
	}).Error; err != nil {
		t.Fatal(err)
	}
	scripts := installedAppScripts(rs)
	if len(scripts) != 1 || scripts[0].Content != "bundle" {
		t.Fatalf("bundle must win alone, got %#v", scripts)
	}
	exec := &reloadCaptureExec{}
	if err := EnsureInitdataRuntime(exec, rs, nil); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if len(exec.reloaded) != 1 || exec.reloaded[0].Content != "bundle" {
		t.Fatalf("reloaded=%#v want only bundle", exec.reloaded)
	}
}

func TestEnsureInitdataRuntime_emptyFilenameAndEmptyDist(t *testing.T) {
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "anon.js", Contents: []byte("build")}},
		},
	}
	exec := &reloadCaptureExec{}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("err=%v", err)
	}
	if len(exec.reloaded) != 1 {
		t.Fatal("expected reload of build script only")
	}

	cfg := &config.Config{
		Db:       &config.DbConfig{Dialect: "sqlite", DSN: filepath.Join(t.TempDir(), "empty-dist.db")},
		DistPath: "   ",
	}
	rs := defaultscope.NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(cfg), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if sqlDB, err := rs.Session().DB.DB(); err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	if got := installedAppScripts(rs); got != nil {
		t.Fatalf("empty dist: %#v", got)
	}
}

func TestInstallAfterPrepare_ensureInitdataRuntimeError(t *testing.T) {
	t.Parallel()
	rs := newLifecycleCommitTestScope(t)
	exec := &reloadFailExec{}
	exec.scripts = []*jsengine.JsScript{{FileName: "existing.js", Content: "1"}}
	inst := &moduleInstaller{
		module:        &meta.Module{Name: "cov_mod", Version: "1.0.0", Path: t.TempDir(), ApplicationStr: "auth"},
		runtimeScope:  rs,
		moduleManager: &ModuleManager{runtimeScope: rs, compilerExecutor: exec},
		ctx:           newOpContext(),
	}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "index.js", Contents: []byte("new")}},
		},
	}
	err := inst.installAfterPrepare(buildResult, false)
	if err == nil || !strings.Contains(err.Error(), "preparing initdata runtime") {
		t.Fatalf("err=%v", err)
	}
}

func TestEnsureInitdataRuntime_skipsNilInstalledScript(t *testing.T) {
	// Mutates installedAppScriptsForInitdata; must not run in parallel.
	prev := installedAppScriptsForInitdata
	t.Cleanup(func() { installedAppScriptsForInitdata = prev })
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{
			nil,
			{FileName: filepath.Join(t.TempDir(), "extra.js"), Content: "x"},
		}
	}
	exec := &reloadCaptureExec{}
	if err := EnsureInitdataRuntime(exec, nil, nil); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if len(exec.reloaded) != 1 {
		t.Fatalf("reloaded=%#v", exec.reloaded)
	}
}

func TestInstalledAppScripts_withoutPathsRuntimeOptions(t *testing.T) {
	t.Parallel()
	rs := newLifecycleCommitTestScope(t)
	if got := installedAppScripts(rs); got != nil {
		t.Fatalf("expected nil without dist path, got %#v", got)
	}
}

func TestInstalledAppScripts_dbFindError(t *testing.T) {
	t.Parallel()
	dist := t.TempDir()
	cfg := &config.Config{
		Db:       &config.DbConfig{Dialect: "sqlite", DSN: filepath.Join(t.TempDir(), "find-err.db")},
		DistPath: dist,
	}
	rs := defaultscope.NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(cfg), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if sqlDB, err := rs.Session().DB.DB(); err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	if err := rs.Session().DB.Callback().Query().Before("gorm:query").Register("lifecycle_fail_installed_mod_find", func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "meta_module" {
			_ = tx.AddError(errors.New("find boom"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	if got := installedAppScripts(rs); got != nil {
		t.Fatalf("expected nil on find error, got %#v", got)
	}
}

func TestInstalledAppScripts_skipsEmptyAppsAndDedupes(t *testing.T) {
	t.Parallel()
	dist := t.TempDir()
	appDir := filepath.Join(dist, "apps", "auth")
	if err := os.MkdirAll(appDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(appDir, "index.js"), []byte("auth"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{
		Db:       &config.DbConfig{Dialect: "sqlite", DSN: filepath.Join(t.TempDir(), "dedupe.db")},
		DistPath: dist,
	}
	rs := defaultscope.NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(cfg), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if sqlDB, err := rs.Session().DB.DB(); err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	if err := rs.Session().DB.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := rs.Session().DB.Create(&meta.Module{Name: " ", ApplicationStr: " ", Status: meta.Installed}).Error; err != nil {
		t.Fatal(err)
	}
	if err := rs.Session().DB.Create(&meta.Module{Name: "auth", ApplicationStr: "auth", Status: meta.Installed}).Error; err != nil {
		t.Fatal(err)
	}
	if err := rs.Session().DB.Create(&meta.Module{Name: "auth_copy", ApplicationStr: "auth", Status: meta.Installed}).Error; err != nil {
		t.Fatal(err)
	}
	scripts := installedAppScripts(rs)
	if len(scripts) != 1 || scripts[0].Content != "auth" {
		t.Fatalf("scripts=%#v", scripts)
	}
}

func TestUpgradeAfterPrepare_ensureInitdataRuntimeError(t *testing.T) {
	t.Parallel()
	rs := newLifecycleCommitTestScope(t)
	exec := &reloadFailExec{}
	exec.scripts = []*jsengine.JsScript{{FileName: "existing.js", Content: "1"}}
	installer := &moduleInstaller{
		module:        &meta.Module{Name: "cov_up", Version: "2.0.0", Path: t.TempDir(), ApplicationStr: "auth"},
		runtimeScope:  rs,
		moduleManager: &ModuleManager{runtimeScope: rs, compilerExecutor: exec},
		ctx:           newOpContext(),
	}
	up := &moduleUpgrader{runtimeScope: rs, moduleManager: &ModuleManager{runtimeScope: rs, compilerExecutor: exec}}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "index.js", Contents: []byte("new")}},
		},
	}
	err := up.upgradeAfterPrepare(installer, "1.0.0", buildResult, false)
	if err == nil || !strings.Contains(err.Error(), "preparing initdata runtime") {
		t.Fatalf("err=%v", err)
	}
}

func TestEnsureInitdataRuntime_emptyBuildScriptFileName(t *testing.T) {
	// Mutates scriptFromBuildResultForInitdata; must not run in parallel.
	prev := scriptFromBuildResultForInitdata
	t.Cleanup(func() { scriptFromBuildResultForInitdata = prev })
	scriptFromBuildResultForInitdata = func(*module.BuildResult) (*jsengine.JsScript, error) {
		return &jsengine.JsScript{FileName: "   ", Content: "anon"}, nil
	}
	exec := &reloadCaptureExec{}
	if err := EnsureInitdataRuntime(exec, nil, &module.BuildResult{}); err != nil {
		t.Fatalf("err=%v", err)
	}
	if len(exec.reloaded) != 1 || exec.reloaded[0].Content != "anon" {
		t.Fatalf("reloaded=%#v", exec.reloaded)
	}
}

func TestInstalledAppScripts_pathsOptionsNotOK(t *testing.T) {
	t.Parallel()
	// Session+DB present but FactoryInput/PathsRuntimeOptions absent (!ok path).
	base := newLifecycleCommitTestScope(t)
	stub := &pathsStubScope{sess: base.Session()}
	if got := installedAppScripts(stub); got != nil {
		t.Fatalf("want nil, got %#v", got)
	}
}

type pathsStubScope struct {
	sess *scope.Session
}

func (s *pathsStubScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *pathsStubScope) Session() *scope.Session              { return s.sess }
func (s *pathsStubScope) Transactor() scope.Transactor         { return nil }
func (s *pathsStubScope) WithContext(context.Context) scope.Scope {
	return s
}
func (s *pathsStubScope) Context() context.Context { return context.Background() }
func (s *pathsStubScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

type appendTimerExec struct {
	appendCaptureExec
	timing jsexecutor.LoadAppendTiming
}

func (e *appendTimerExec) LastLoadAppendTiming() jsexecutor.LoadAppendTiming {
	return e.timing
}

func TestEnsureInitdataRuntime_logsLoadAppendDetail(t *testing.T) {
	prev := installedAppScriptsForInitdata
	t.Cleanup(func() { installedAppScriptsForInitdata = prev })
	core := &jsengine.JsScript{FileName: "core.js", Content: "1"}
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{core}
	}
	exec := &appendTimerExec{
		timing: jsexecutor.LoadAppendTiming{
			ThreadCount: 2, Added: 1, Bytes: 10, TotalMs: 5,
		},
	}
	cfg := &config.Config{
		Db: &config.DbConfig{Dialect: "sqlite", DSN: filepath.Join(t.TempDir(), "append-log.db")},
	}
	rs := defaultscope.NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(cfg), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if sqlDB, err := rs.Session().DB.DB(); err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	if err := EnsureInitdataRuntime(exec, rs, nil); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if exec.appendCount != 1 {
		t.Fatalf("appendCount=%d want 1", exec.appendCount)
	}
}

func TestScriptsPrefixExtend_mismatchAtSecondIndex(t *testing.T) {
	t.Parallel()
	a := &jsengine.JsScript{FileName: "a.js", Content: "1"}
	b := &jsengine.JsScript{FileName: "b.js", Content: "2"}
	c := &jsengine.JsScript{FileName: "c.js", Content: "3"}
	if _, ok := scriptsPrefixExtend([]*jsengine.JsScript{a, b}, []*jsengine.JsScript{a, c, c}); ok {
		t.Fatal("second index mismatch should fail")
	}
}

func TestBuildInitdataDesiredScripts_direct(t *testing.T) {
	got := buildInitdataDesiredScripts(nil, nil, nil)
	if len(got) != 0 {
		t.Fatalf("nil exec: %#v", got)
	}
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{
			nil,
			{FileName: "k.js", Content: "v"},
			{FileName: "k.js", Content: "v2"},
			{FileName: " ", Content: "anon"},
		},
	}
	got = buildInitdataDesiredScripts(exec, nil, nil)
	if len(got) != 2 {
		t.Fatalf("got=%#v", got)
	}
	if got[0].Content != "v2" {
		t.Fatalf("replace same key: %#v", got[0])
	}
	if got[1].Content != "anon" {
		t.Fatalf("empty filename append: %#v", got[1])
	}
}

func TestLogInitdataRuntimeTiming_nilLoggerNoPanic(t *testing.T) {
	t.Parallel()
	logInitdataRuntimeTiming(nil, "skip", 0, 0, 0, 0, 0, 0, 0)
	base := newLifecycleCommitTestScope(t)
	logLoadAppendPoolTiming(base, &reloadCaptureExec{}, 1)
	logLoadAppendPoolTiming(nil, &appendTimerExec{}, 1)
	logLoadAppendPoolTiming(base, &appendTimerExec{
		timing: jsexecutor.LoadAppendTiming{ThreadCount: 1},
	}, 1)
}
