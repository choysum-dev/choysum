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

func TestEnsureInitdataRuntime_keepsLivePrefixWhenDistEmpty(t *testing.T) {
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

func TestEnsureInitdataRuntime_midInstallKeepsLivePrefixOverStaleBundle(t *testing.T) {
	prev := installedAppScriptsForInitdata
	t.Cleanup(func() { installedAppScriptsForInitdata = prev })
	bundle := &jsengine.JsScript{FileName: "bundles/index.js", Content: "stale-bundle"}
	document := &jsengine.JsScript{FileName: "/tmp/dist/apps/document/index.js", Content: "document"}
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{bundle}
	}
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{bundle, document},
	}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "/tmp/dist/apps/audit/index.js", Contents: []byte("audit")}},
		},
	}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if exec.reloadCount != 1 {
		t.Fatalf("reloadCount=%d want 1 (Reload live prefix + audit)", exec.reloadCount)
	}
	if len(exec.reloaded) != 3 ||
		exec.reloaded[0].FileName != bundle.FileName ||
		exec.reloaded[1].FileName != document.FileName ||
		exec.reloaded[2].FileName != "/tmp/dist/apps/audit/index.js" {
		t.Fatalf("reloaded=%#v want bundle+document+audit", exec.reloaded)
	}
}

func TestEnsureInitdataRuntime_bundleModeUpgradeAddsBundleWhenLivePrefixLostIt(t *testing.T) {
	prevInstalled := installedAppScriptsForInitdata
	prevPerApp := installedPerAppDistScriptsForInitdata
	t.Cleanup(func() {
		installedAppScriptsForInitdata = prevInstalled
		installedPerAppDistScriptsForInitdata = prevPerApp
	})
	bundle := &jsengine.JsScript{FileName: "/data/dist/bundles/index.js", Content: "published-bundle"}
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{bundle}
	}
	installedPerAppDistScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript { return nil }
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{{FileName: "staging/message/index.js", Content: "message-only-live"}},
	}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "staging/message/index.js", Contents: []byte("message-staging")}},
		},
	}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if exec.reloadCount != 1 {
		t.Fatalf("reloadCount=%d want 1", exec.reloadCount)
	}
	if len(exec.reloaded) != 2 ||
		exec.reloaded[0].FileName != bundle.FileName ||
		exec.reloaded[0].Content != bundle.Content ||
		exec.reloaded[1].FileName != "staging/message/index.js" ||
		exec.reloaded[1].Content != "message-staging" {
		t.Fatalf("reloaded=%#v want published bundle then staging (no dual live+bundle)", exec.reloaded)
	}
}

func TestScriptAppName(t *testing.T) {
	cases := map[string]string{
		"/tmp/dist/apps/audit/index.js":              "audit",
		"apps/document/index.js":                     "document",
		"/work/staging/message/index.js":             "message",
		"staging/sandbox/index.js":                   "sandbox",
		"/srv/apps/acme/dist/apps/audit/index.js":    "audit",
		"/srv/apps/acme/dist/apps/document/index.js": "document",
		"/srv/apps/acme/staging/message/index.js":    "message",
		"bundles/index.js":                           "",
		"":                                           "",
	}
	for in, want := range cases {
		if got := scriptAppName(in); got != want {
			t.Fatalf("scriptAppName(%q)=%q want %q", in, got, want)
		}
	}
}

func TestEnsureInitdataRuntime_midInstallMergesPerAppDistNotInLive(t *testing.T) {
	dist := t.TempDir()
	bundleDir := filepath.Join(dist, "bundles")
	auditDir := filepath.Join(dist, "apps", "audit")
	if err := os.MkdirAll(bundleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(auditDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bundleDir, "index.js"), []byte("stale-bundle"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(auditDir, "index.js"), []byte("audit-dist"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{
		Db:       &config.DbConfig{Dialect: "sqlite", DSN: filepath.Join(t.TempDir(), "mid-per-app.db")},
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
	if err := rs.Session().DB.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := rs.Session().DB.Create(&meta.Module{
		Name: "audit", ApplicationStr: "audit", Status: meta.Installed,
	}).Error; err != nil {
		t.Fatal(err)
	}

	prev := installedAppScriptsForInitdata
	t.Cleanup(func() { installedAppScriptsForInitdata = prev })
	bundle := &jsengine.JsScript{FileName: "bundles/index.js", Content: "stale-bundle"}
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{bundle}
	}
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{
			bundle,
			{FileName: "staging/document/index.js", Content: "document-live"},
		},
	}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "staging/message/index.js", Contents: []byte("message")}},
		},
	}
	if err := EnsureInitdataRuntime(exec, rs, buildResult); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	names := make([]string, 0, len(exec.reloaded))
	for _, script := range exec.reloaded {
		names = append(names, script.FileName)
	}
	joined := strings.Join(names, ",")
	if !strings.Contains(joined, "staging/document/index.js") ||
		!strings.Contains(joined, "apps/audit/index.js") ||
		!strings.Contains(joined, "staging/message/index.js") {
		t.Fatalf("reloaded=%v want live document + dist audit + build message", names)
	}
}

func TestScriptAppNames_skipsNilAndNameless(t *testing.T) {
	got := scriptAppNames([]*jsengine.JsScript{
		nil,
		{FileName: "bundles/index.js"},
		{FileName: "apps/audit/index.js"},
	})
	if _, ok := got["audit"]; !ok || len(got) != 1 {
		t.Fatalf("got=%v", got)
	}
}

type sessionOnlyScope struct {
	sess *scope.Session
}

func (s sessionOnlyScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s sessionOnlyScope) Session() *scope.Session              { return s.sess }
func (s sessionOnlyScope) Transactor() scope.Transactor         { return nil }
func (s sessionOnlyScope) WithContext(context.Context) scope.Scope {
	return s
}
func (s sessionOnlyScope) Context() context.Context { return context.Background() }
func (s sessionOnlyScope) Logger() *slog.Logger     { return nil }

func TestInstalledPerAppDistScripts_guards(t *testing.T) {
	if installedPerAppDistScripts(nil) != nil {
		t.Fatal("nil scope")
	}
	cfg := &config.Config{
		Db:       &config.DbConfig{Dialect: "sqlite", DSN: filepath.Join(t.TempDir(), "per-app-guard.db")},
		DistPath: "   ",
	}
	rs := defaultscope.NewDefaultScope(
		context.Background(),
		scopetest.FactoryInputFromConfig(cfg),
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)
	if sqlDB, err := rs.Session().DB.DB(); err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	if got := installedPerAppDistScripts(rs); got != nil {
		t.Fatalf("blank DistPath: %#v", got)
	}
	if got := installedPerAppDistScripts(sessionOnlyScope{sess: rs.Session()}); got != nil {
		t.Fatalf("scope without PathsRuntimeOptions: %#v", got)
	}
}

func TestEnsureInitdataRuntime_midInstallSkipsNamelessDistScript(t *testing.T) {
	prevInstalled := installedAppScriptsForInitdata
	prevPerApp := installedPerAppDistScriptsForInitdata
	t.Cleanup(func() {
		installedAppScriptsForInitdata = prevInstalled
		installedPerAppDistScriptsForInitdata = prevPerApp
	})
	bundle := &jsengine.JsScript{FileName: "bundles/index.js", Content: "stale"}
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{bundle}
	}
	installedPerAppDistScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{
			{FileName: "bundles/orphan.js", Content: "skip-me"},
			{FileName: "apps/audit/index.js", Content: "audit"},
		}
	}
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{
			bundle,
			{FileName: "staging/document/index.js", Content: "document"},
		},
	}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "staging/message/index.js", Contents: []byte("message")}},
		},
	}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	for _, script := range exec.reloaded {
		if strings.Contains(script.FileName, "orphan") {
			t.Fatalf("nameless dist script must be skipped: %#v", exec.reloaded)
		}
	}
	joined := ""
	for _, script := range exec.reloaded {
		joined += script.FileName + ","
	}
	if !strings.Contains(joined, "apps/audit/index.js") {
		t.Fatalf("expected audit app folded in: %s", joined)
	}
}

func TestEnsureInitdataRuntime_midInstallSkipsDistAppAlreadyInLive(t *testing.T) {
	dist := t.TempDir()
	bundleDir := filepath.Join(dist, "bundles")
	auditDir := filepath.Join(dist, "apps", "audit")
	if err := os.MkdirAll(bundleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(auditDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(bundleDir, "index.js"), []byte("stale-bundle"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(auditDir, "index.js"), []byte("audit-dist"), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{
		Db:       &config.DbConfig{Dialect: "sqlite", DSN: filepath.Join(t.TempDir(), "mid-covered.db")},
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
	if err := rs.Session().DB.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := rs.Session().DB.Create(&meta.Module{
		Name: "audit", ApplicationStr: "audit", Status: meta.Installed,
	}).Error; err != nil {
		t.Fatal(err)
	}

	prev := installedAppScriptsForInitdata
	t.Cleanup(func() { installedAppScriptsForInitdata = prev })
	bundle := &jsengine.JsScript{FileName: "bundles/index.js", Content: "stale-bundle"}
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{bundle}
	}
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{
			bundle,
			{FileName: "staging/audit/index.js", Content: "audit-live"},
		},
	}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "staging/message/index.js", Contents: []byte("message")}},
		},
	}
	if err := EnsureInitdataRuntime(exec, rs, buildResult); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	for _, script := range exec.reloaded {
		if strings.Contains(script.FileName, "apps/audit") {
			t.Fatalf("live audit should suppress dist apps/audit: %#v", exec.reloaded)
		}
	}
}

func TestEnsureInitdataRuntime_installedBundleContentReplacesStaleLive(t *testing.T) {
	prev := installedAppScriptsForInitdata
	t.Cleanup(func() { installedAppScriptsForInitdata = prev })
	path := "bundles/index.js"
	installedAppScriptsForInitdata = func(scope.Scope) []*jsengine.JsScript {
		return []*jsengine.JsScript{{FileName: path, Content: "fresh-bundle"}}
	}
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{{FileName: path, Content: "stale-bundle"}},
	}
	if err := EnsureInitdataRuntime(exec, nil, nil); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if exec.reloadCount != 1 || len(exec.reloaded) != 1 || exec.reloaded[0].Content != "fresh-bundle" {
		t.Fatalf("reloaded=%#v count=%d want fresh bundle Reload", exec.reloaded, exec.reloadCount)
	}
}

func TestEnsureInitdataRuntime_filtersNilLiveScripts(t *testing.T) {
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{nil, {FileName: "keep.js", Content: "1"}},
	}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "extra.js", Contents: []byte("2")}},
		},
	}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("err=%v", err)
	}
	if len(exec.reloaded) != 2 || exec.reloaded[0].FileName != "keep.js" || exec.reloaded[1].FileName != "extra.js" {
		t.Fatalf("reloaded=%#v want nils filtered", exec.reloaded)
	}
}

func TestEnsureInitdataRuntime_dedupesDuplicateLiveFileNames(t *testing.T) {
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{
			{FileName: "dup.js", Content: "old"},
			{FileName: "dup.js", Content: "newer"},
		},
	}
	if err := EnsureInitdataRuntime(exec, nil, nil); err != nil {
		t.Fatalf("err=%v", err)
	}
	if exec.reloadCount != 1 || len(exec.reloaded) != 1 || exec.reloaded[0].Content != "newer" {
		t.Fatalf("reloaded=%#v want single deduped entry", exec.reloaded)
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

func TestScriptsUnchanged(t *testing.T) {
	t.Parallel()
	a := &jsengine.JsScript{FileName: "a.js", Content: "1"}
	b := &jsengine.JsScript{FileName: "a.js", Content: "1"}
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
}

func TestScriptListIncludesBundle(t *testing.T) {
	t.Parallel()
	if scriptListIncludesBundle(nil) || scriptListIncludesBundle([]*jsengine.JsScript{nil}) {
		t.Fatal("empty/nil")
	}
	if !scriptListIncludesBundle([]*jsengine.JsScript{{FileName: "/data/dist/bundles/index.js"}}) {
		t.Fatal("absolute bundle path")
	}
	if !scriptListIncludesBundle([]*jsengine.JsScript{{FileName: "bundles/index.js"}}) {
		t.Fatal("relative bundle path")
	}
	if scriptListIncludesBundle([]*jsengine.JsScript{{FileName: "apps/message/index.js"}}) {
		t.Fatal("per-app script")
	}
}

func TestIsBundleOnlyScripts(t *testing.T) {
	t.Parallel()
	if isBundleOnlyScripts(nil) || isBundleOnlyScripts([]*jsengine.JsScript{nil}) {
		t.Fatal("empty/nil")
	}
	if !isBundleOnlyScripts([]*jsengine.JsScript{{FileName: "bundles/index.js"}}) {
		t.Fatal("relative bundle")
	}
	if !isBundleOnlyScripts([]*jsengine.JsScript{{FileName: "/tmp/dist/bundles/index.js"}}) {
		t.Fatal("absolute bundle")
	}
	if isBundleOnlyScripts([]*jsengine.JsScript{{FileName: "apps/core/index.js"}}) {
		t.Fatal("apps path")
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
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{{FileName: "  ", Content: "x"}, {FileName: "", Content: "y"}},
	}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("err=%v", err)
	}
	if len(exec.reloaded) != 3 ||
		exec.reloaded[0].Content != "x" ||
		exec.reloaded[1].Content != "y" ||
		exec.reloaded[2].Content != "build" {
		t.Fatalf("reloaded=%#v want blank-name live entries + build", exec.reloaded)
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
	base := newLifecycleCommitTestScope(t)
	stub := &pathsStubScope{sess: base.Session()}
	if got := installedAppScripts(stub); got != nil {
		t.Fatalf("want nil, got %#v", got)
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
