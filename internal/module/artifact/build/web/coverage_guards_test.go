// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
	"golang.org/x/net/html"
)

func restoreWebCoverageHooks(t *testing.T) {
	t.Helper()
	orig := struct {
		mkdirTemp       func(string, string) (string, error)
		readFile        func(string) ([]byte, error)
		stat            func(string) (os.FileInfo, error)
		rel             func(string, string) (string, error)
		jsonMarshal     func(any) ([]byte, error)
		renderVueSfc    func(*html.Node) (string, error)
		templateImports func(b *WebModuleBuilder, extendsResult *parser.ParserResult) (map[string]*parser.Import, error)
		appendImports   func(b *WebModuleBuilder, scriptContent string, extendsImports map[string]*parser.Import, currentImports map[string]*parser.Import) (string, error)
		templateNode    func(b *WebModuleBuilder, result *parser.ParserResult, extendsResult *parser.ParserResult) (*html.Node, error)
		styleNodes      func(b *WebModuleBuilder, result *parser.ParserResult, extendsResult *parser.ParserResult) ([]*html.Node, error)
		reparseXPath    func(b *WebModuleBuilder, pathAlias map[string]string, virtualPath, scriptContent string) (*parser.ParserResult, error)
		workspaceAPI    func(modulesPath, appName, defaultChoysumPath string) (string, string, string, error)
		findRelations   func(b *WebModuleBuilder, moduleResourceIDs []string) ([]*meta.UiResource, error)
		findModels      func(b *WebModuleBuilder) ([]*meta.Model, error)
		findServices    func(b *WebModuleBuilder, modelIDs []string) ([]*meta.Service, error)
		findByNames     func(b *WebModuleBuilder, moduleID string, names []string) ([]*meta.UiResource, error)
		findByModule    func(b *WebModuleBuilder, moduleID string) ([]*meta.UiResource, error)
		getNewExtends   func(b *WebModuleBuilder, buildResult *module.BuildResult, component *meta.Component) (*meta.Component, error)
		findApps        func(b *WebModuleBuilder) ([]*meta.Application, error)
	}{
		webOsMkdirTempFn,
		webOsReadFileFn,
		webOsStatFn,
		webFilepathRelFn,
		webJSONMarshalFn,
		webRenderVueSfcFromHtmlNodeFn,
		webGetTemplateImportComponentsFn,
		webAppendNewImportsFn,
		webGetTemplateNodeFn,
		webGetStyleNodesFn,
		webReparseXPathScriptFn,
		webWorkspaceGeneratedAPITargetsFn,
		findUiResourcesByIDsForRelationsFn,
		findGlobalMetaModelsForUiDepsFn,
		findMetaServicesForUiDepsFn,
		findModuleUiResourcesByNamesFn,
		findModuleUiResourcesByModuleFn,
		webGetNewExtendsFn,
		findInstalledApplicationsForEntryImportsFn,
	}
	t.Cleanup(func() {
		webOsMkdirTempFn = orig.mkdirTemp
		webOsReadFileFn = orig.readFile
		webOsStatFn = orig.stat
		webFilepathRelFn = orig.rel
		webJSONMarshalFn = orig.jsonMarshal
		webRenderVueSfcFromHtmlNodeFn = orig.renderVueSfc
		webGetTemplateImportComponentsFn = orig.templateImports
		webAppendNewImportsFn = orig.appendImports
		webGetTemplateNodeFn = orig.templateNode
		webGetStyleNodesFn = orig.styleNodes
		webReparseXPathScriptFn = orig.reparseXPath
		webWorkspaceGeneratedAPITargetsFn = orig.workspaceAPI
		findUiResourcesByIDsForRelationsFn = orig.findRelations
		findGlobalMetaModelsForUiDepsFn = orig.findModels
		findMetaServicesForUiDepsFn = orig.findServices
		findModuleUiResourcesByNamesFn = orig.findByNames
		findModuleUiResourcesByModuleFn = orig.findByModule
		webGetNewExtendsFn = orig.getNewExtends
		findInstalledApplicationsForEntryImportsFn = orig.findApps
	})
}

func TestBuildNonPublishMkdirTempFailure(t *testing.T) {
	restoreWebCoverageHooks(t)
	webOsMkdirTempFn = func(string, string) (string, error) {
		return "", errors.New("mkdir temp failed")
	}

	ts := newTestScopeWithDB(t).(*testScope)
	moduleRef, entryPoint := setupBuildPipelineTestFiles(t, ts, "export const answer = 42\n")
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       moduleRef,
		entryPoint:   entryPoint,
		buildPlugin:  &buildTestPlugin{},
	}
	_, err := b.build(context.Background(), &module.BuildResult{Module: moduleRef})
	if err == nil || !strings.Contains(err.Error(), "mkdir temp failed") {
		t.Fatalf("build err = %v", err)
	}
}

func TestEntryPointImportsModuleLookupError(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	sqlDB, err := ts.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       &meta.Module{Name: "web", Path: filepath.Join(ts.cfg.ModulesPath, "web")},
	}
	if got := b.entryPointImports(); len(got) != 0 {
		t.Fatalf("expected empty imports on lookup error, got %#v", got)
	}
}

func TestEntryPointImportsAbsoluteEntryRelFailureUsesRawPath(t *testing.T) {
	restoreWebCoverageHooks(t)
	webFilepathRelFn = func(string, string) (string, error) {
		return "", errors.New("rel failed")
	}
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	modulesDir := ts.cfg.ModulesPath
	absEntry := filepath.Join(modulesDir, "partner", "web", "main.ts")
	if err := ts.db.Create(&meta.Module{Name: "partner", Status: meta.Installed, WebEntryPoint: absEntry}).Error; err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       &meta.Module{Name: "web", Path: filepath.Join(modulesDir, "web")},
	}
	imports := b.entryPointImports()
	found := false
	want := filepath.ToSlash(filepath.Clean(strings.TrimSuffix(absEntry, ".ts")))
	for _, imp := range imports {
		if imp == want {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("imports = %#v, want %q", imports, want)
	}
}

func TestBuildOptionsMarshalHook(t *testing.T) {
	restoreWebCoverageHooks(t)
	webJSONMarshalFn = func(any) ([]byte, error) {
		return nil, errors.New("marshal failed")
	}
	ts := newTestScopeWithDB(t).(*testScope)
	b := &WebModuleBuilder{
		runtimeScope:   ts,
		module:         &meta.Module{Name: "web", Path: t.TempDir()},
		entryPoint:     filepath.Join(t.TempDir(), "entry.ts"),
		prebuildPlugin: &buildTestPlugin{},
		buildPlugin:    &buildTestPlugin{},
		runtimeOptions: runtimeOptions{
			modulesPath:        ts.cfg.ModulesPath,
			distPath:           ts.cfg.DistPath,
			defaultChoysumPath: t.TempDir(),
			frontendEnv:        map[string]any{"ok": true},
		},
	}
	if opts := b.buildOptions(false); opts == nil || opts.Define["import.meta.env"] != "{}" {
		t.Fatalf("marshal fallback = %#v", opts)
	}
	_ = json.Marshal
}
