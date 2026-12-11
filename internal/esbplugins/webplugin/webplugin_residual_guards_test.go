// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webplugin

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/antchfx/htmlquery"
	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/internal/vueplugin"
	"github.com/evanw/esbuild/pkg/api"
)

func TestCoverageHookDefaults(t *testing.T) {
	resetWebpluginCoverageHookDefaults()
	plugin := newPluginForTest(t, fakeParser{})
	plugin.PublishParserResult(&parser.ParserResult{Path: "x.ts"})
	if err := finalizeParserResultsFn(plugin, plugin.ParserResults); err != nil {
		t.Fatal(err)
	}
}

func captureWebTsOnLoad(t *testing.T, plugin api.Plugin, buildOptions *api.BuildOptions) func(api.OnLoadArgs) (api.OnLoadResult, error) {
	t.Helper()
	var onLoad func(api.OnLoadArgs) (api.OnLoadResult, error)
	plugin.Setup(api.PluginBuild{
		InitialOptions: buildOptions,
		OnLoad: func(_ api.OnLoadOptions, callback func(api.OnLoadArgs) (api.OnLoadResult, error)) {
			onLoad = callback
		},
		OnResolve: func(api.OnResolveOptions, func(api.OnResolveArgs) (api.OnResolveResult, error)) {},
	})
	if onLoad == nil {
		t.Fatal("expected OnLoad callback")
	}
	return onLoad
}

func TestTsPlugin_OnLoadSuccessAndError(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{parseFn: func(pathAlias map[string]string, path string, content string) (*parser.ParserResult, error) {
		return &parser.ParserResult{Path: path, RawContent: content}, nil
	}})
	path := filepath.Join(t.TempDir(), "plain.ts")
	if err := os.WriteFile(path, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	onLoad := captureWebTsOnLoad(t, plugin.TsPlugin(), &api.BuildOptions{})
	got, err := onLoad(api.OnLoadArgs{Path: path})
	if err != nil || got.Contents == nil || *got.Contents == "" {
		t.Fatalf("onLoad=%#v err=%v", got, err)
	}

	errParser := newPluginForTest(t, fakeParser{parseFn: func(pathAlias map[string]string, path string, content string) (*parser.ParserResult, error) {
		return nil, errors.New("parse boom")
	}})
	onLoadErr := captureWebTsOnLoad(t, errParser.TsPlugin(), &api.BuildOptions{})
	_, err = onLoadErr(api.OnLoadArgs{Path: path})
	if err == nil || !strings.Contains(err.Error(), "parse boom") {
		t.Fatalf("err=%v", err)
	}
}

func TestHandleTsFile_CachedContentBranches(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cached.ts")
	build := api.PluginBuild{InitialOptions: &api.BuildOptions{}}

	parseEcho := fakeParser{parseFn: func(pathAlias map[string]string, path string, content string) (*parser.ParserResult, error) {
		return &parser.ParserResult{Path: path, Content: content, RawContent: content}, nil
	}}
	withContent := newPluginForTest(t, parseEcho)
	withContent.BasePlugin.ParserResults = []*parser.ParserResult{{Path: path, Content: "from-content"}}
	out, err := withContent.handleTsFile(api.OnLoadArgs{Path: path}, build)
	if err != nil || out != "from-content" {
		t.Fatalf("content branch out=%q err=%v", out, err)
	}

	withRaw := newPluginForTest(t, parseEcho)
	withRaw.BasePlugin.ParserResults = []*parser.ParserResult{{Path: path, RawContent: "from-raw"}}
	out, err = withRaw.handleTsFile(api.OnLoadArgs{Path: path}, build)
	if err != nil || out != "from-raw" {
		t.Fatalf("raw branch out=%q err=%v", out, err)
	}
}

func TestHandleTsFile_ReadAndAliasErrors(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	_, err := plugin.handleTsFile(api.OnLoadArgs{Path: filepath.Join(t.TempDir(), "missing.ts")}, api.PluginBuild{InitialOptions: &api.BuildOptions{}})
	if err == nil {
		t.Fatal("expected read error")
	}
	path := filepath.Join(t.TempDir(), "bad-alias.ts")
	if err := os.WriteFile(path, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err = plugin.handleTsFile(api.OnLoadArgs{Path: path}, api.PluginBuild{InitialOptions: &api.BuildOptions{TsconfigRaw: `{broken`}})
	if err == nil {
		t.Fatal("expected alias parse error in handleTsFile")
	}
}

func TestTsPlugin_OnResolve_RelativePathJoin(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	dir := t.TempDir()
	child := "child.ts"
	if err := os.WriteFile(filepath.Join(dir, child), []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	onResolve := captureWebTsOnResolve(t, plugin.TsPlugin(), &api.BuildOptions{})
	result, err := onResolve(api.OnResolveArgs{Path: child, ResolveDir: dir, Importer: ""})
	if err != nil || !strings.HasSuffix(result.Path, child) {
		t.Fatalf("result=%#v err=%v", result, err)
	}
}

func TestInjectEntryPointContent_AddsNewlineBeforeOthers(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	plugin.EntryPointImports = []string{"./api/web/demo/stores/index", "./boot"}
	content := "console.log('x')" // no trailing newline
	out, changed, err := plugin.injectEntryPointContent("/entry.ts", content, &parser.ParserResult{
		Exports: map[string]*parser.Export{"default": {ModuleSpecPath: "./App.vue", ReferenceIdent: "default"}},
	})
	if err != nil || !changed || !strings.Contains(out, "./boot") {
		t.Fatalf("changed=%v out=%q err=%v", changed, out, err)
	}
}

func TestBuildEndProcessor_WalkFnEntryError(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	t.Cleanup(resetWebpluginCoverageHookDefaults)
	filepathWalkFn = func(_ string, _ filepath.WalkFunc) error {
		return errors.New("walk blocked")
	}
	err := plugin.BuildEndProcessor()(&api.BuildResult{}, &api.BuildOptions{Write: true, Outdir: t.TempDir()})
	if err == nil || !strings.Contains(err.Error(), "cleaning Outdir") {
		t.Fatalf("err=%v", err)
	}
}

func TestBuildEndProcessor_WalkVisitError(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	t.Cleanup(resetWebpluginCoverageHookDefaults)
	filepathWalkFn = func(root string, fn filepath.WalkFunc) error {
		return fn(filepath.Join(root, "broken"), nil, errors.New("visit fail"))
	}
	err := plugin.BuildEndProcessor()(&api.BuildResult{}, &api.BuildOptions{Write: true, Outdir: t.TempDir()})
	if err == nil || !strings.Contains(err.Error(), "cleaning Outdir") {
		t.Fatalf("err=%v", err)
	}
}

func TestVueResolveProcessor_FinalChildHook(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	t.Cleanup(resetWebpluginCoverageHookDefaults)
	findVueComponentFinalChildFn = func([]*parser.ParserResult, string, string) string { return "/repo/Final.vue" }
	args := &api.OnResolveArgs{Importer: "/repo/Parent.vue", Path: "/repo/Child.vue"}
	if _, err := plugin.VueResolveProcessor()(args, &api.BuildOptions{}); err != nil {
		t.Fatal(err)
	}
	if args.Path != "/repo/Final.vue" {
		t.Fatalf("path=%q", args.Path)
	}
}

func TestTsPlugin_OnResolveBranches(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	dir := t.TempDir()
	target := filepath.Join(dir, "index.ts")
	if err := os.WriteFile(target, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	onResolve := captureWebTsOnResolve(t, plugin.TsPlugin(), &api.BuildOptions{})
	result, err := onResolve(api.OnResolveArgs{
		Path:       dir,
		ResolveDir: dir,
		Importer:   "",
	})
	if err != nil || result.Path == "" {
		t.Fatalf("result=%#v err=%v", result, err)
	}

	onResolveBad := captureWebTsOnResolve(t, plugin.TsPlugin(), &api.BuildOptions{TsconfigRaw: `{broken}`})
	_, err = onResolveBad(api.OnResolveArgs{Path: dir, ResolveDir: dir})
	if err == nil {
		t.Fatal("expected path alias parse error")
	}
}

func TestVueResolveProcessor_ParseAliasError(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	args := &api.OnResolveArgs{Path: "@/x.vue"}
	_, err := plugin.VueResolveProcessor()(args, &api.BuildOptions{TsconfigRaw: `{bad`})
	if err == nil {
		t.Fatal("expected alias error")
	}
}

func TestVueLoadProcessor_RawContentAndAliasError(t *testing.T) {
	path := filepath.Join(t.TempDir(), "C.vue")
	rawPlugin := newPluginForTest(t, fakeParser{parseFn: func(pathAlias map[string]string, path string, content string) (*parser.ParserResult, error) {
		return &parser.ParserResult{Path: path, Content: "PARSED"}, nil
	}})
	rawPlugin.BasePlugin.ParserResults = []*parser.ParserResult{{Path: path, RawContent: "RAW"}}
	got, err := rawPlugin.VueLoadProcessor()("<x/>", api.OnLoadArgs{Path: path}, &api.BuildOptions{})
	if err != nil || got != "RAW" {
		t.Fatalf("got=%q err=%v", got, err)
	}

	aliasErr := newPluginForTest(t, fakeParser{})
	if _, err := aliasErr.VueLoadProcessor()("<x/>", api.OnLoadArgs{Path: path}, &api.BuildOptions{TsconfigRaw: `{bad`}); err == nil {
		t.Fatal("expected vue load alias error")
	}
}

func TestBuildEndProcessor_GuardsAndRemoveError(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	proc := plugin.BuildEndProcessor()
	if err := proc(nil, &api.BuildOptions{Write: false}); err != nil {
		t.Fatal(err)
	}
	if err := proc(&api.BuildResult{}, &api.BuildOptions{Write: true, Outdir: ""}); err != nil {
		t.Fatal(err)
	}
	outDir := t.TempDir()
	stale := filepath.Join(outDir, "stale.js")
	if err := os.WriteFile(stale, []byte("s"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(resetWebpluginCoverageHookDefaults)
	osRemoveFn = func(string) error { return errors.New("remove blocked") }
	err := proc(&api.BuildResult{OutputFiles: nil}, &api.BuildOptions{Write: true, Outdir: outDir})
	if err == nil || !strings.Contains(err.Error(), "cleaning Outdir") {
		t.Fatalf("err=%v", err)
	}
}

func TestSecurityHtmlProcessor_ProdWithoutHTTPS(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	plugin.runtimeOptions.serverEnvironment = "production"
	plugin.runtimeOptions.serverEnabledTLS = false
	doc := parseHTMLDoc(t, "<html><head></head><body></body></html>")
	if err := plugin.securityHtmlProcessor()(doc, &api.BuildResult{}, &vueplugin.Options{}, &api.PluginBuild{}); err != nil {
		t.Fatal(err)
	}
	rendered := renderHTML(t, doc)
	if !strings.Contains(rendered, "Content-Security-Policy") || strings.Contains(rendered, "Strict-Transport-Security") {
		t.Fatalf("prod non-https CSP=%q", rendered)
	}
	_ = htmlquery.FindOne(doc, "//head")
}

func TestGetParserResults_FinalizeHookError(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	plugin.PublishParserResult(&parser.ParserResult{Path: "a.ts"})
	t.Cleanup(resetWebpluginCoverageHookDefaults)
	finalizeParserResultsFn = func(*WebPlugin, []*parser.ParserResult) error {
		return errors.New("finalize fail")
	}
	_, err := plugin.GetParserResults()
	if err == nil || !strings.Contains(err.Error(), "finalize fail") {
		t.Fatalf("err=%v", err)
	}
}

func TestHandleTsFile_EntryReparseError(t *testing.T) {
	entry := filepath.Join(t.TempDir(), "index.ts")
	if err := os.WriteFile(entry, []byte("export default {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	calls := 0
	plugin := newPluginForTest(t, fakeParser{parseFn: func(pathAlias map[string]string, path string, content string) (*parser.ParserResult, error) {
		calls++
		if calls == 1 {
			return &parser.ParserResult{
				Path: path, RawContent: content,
				Exports: map[string]*parser.Export{"default": {ModuleSpecPath: "./App.vue", ReferenceIdent: "default"}},
			}, nil
		}
		return nil, errors.New("reparse fail")
	}})
	plugin.EntryPoint = entry
	plugin.EntryPointImports = []string{"./boot"}
	_, err := plugin.handleTsFile(api.OnLoadArgs{Path: entry}, api.PluginBuild{InitialOptions: &api.BuildOptions{}})
	if err == nil || !strings.Contains(err.Error(), "reparse fail") {
		t.Fatalf("err=%v calls=%d", err, calls)
	}
}

func TestTsPlugin_OnResolve_StatHook(t *testing.T) {
	prev := osStatFn
	t.Cleanup(resetWebpluginCoverageHookDefaults)
	osStatFn = func(string) (os.FileInfo, error) { return nil, errors.New("stat fail") }
	plugin := newPluginForTest(t, fakeParser{})
	dir := t.TempDir()
	onResolve := captureWebTsOnResolve(t, plugin.TsPlugin(), &api.BuildOptions{})
	result, err := onResolve(api.OnResolveArgs{Path: filepath.Join(dir, "child"), ResolveDir: dir, Importer: plugin.BasePlugin.Module.Path})
	if err != nil || result.Path == "" {
		t.Fatalf("result=%#v err=%v", result, err)
	}
	_ = prev
}

func TestVueResolveProcessor_FinalChildPath(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	plugin.ParserResults = []*parser.ParserResult{{
		Path:             "/repo/Parent.vue",
		VueAppImportTree: []string{"/repo/Parent.vue", "/repo/Child.vue"},
	}}
	args := &api.OnResolveArgs{Importer: "/repo/Parent.vue", Path: "/repo/Child.vue"}
	_, err := plugin.VueResolveProcessor()(args, &api.BuildOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if args.Path != "/repo/Child.vue" {
		t.Fatalf("path=%q", args.Path)
	}
}
