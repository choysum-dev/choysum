// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/antchfx/htmlquery"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	"github.com/choysum-dev/choysum/internal/parser"
	defaultparser "github.com/choysum-dev/choysum/internal/parser/vueparser"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/evanw/esbuild/pkg/api"
	"golang.org/x/net/html"
)

func TestBuildCtxNilContextAndStageWraps(t *testing.T) {
	t.Parallel()
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Module{}, &meta.Component{}); err != nil {
		t.Fatal(err)
	}
	mod, entry := setupBuildPipelineTestFiles(t, ts, "export const ok = 1\n")
	missingChild := filepath.Join(mod.Path, "web", "views", "MissingExtends.vue")
	parserRes := []*parser.ParserResult{{
		Path: missingChild,
		VueComponent: &meta.Component{
			Name:    "MissingExtends",
			Path:    missingChild,
			Extends: filepath.Join(mod.Path, "web", "views", "NoSuchParent.vue"),
		},
	}}
	builder := &WebModuleBuilder{
		runtimeScope:   ts,
		module:         mod,
		entryPoint:     entry,
		prebuildPlugin: &buildTestPlugin{parserResults: parserRes},
		buildPlugin:    &buildTestPlugin{},
		publishDist:    false,
		parser:         defaultparser.NewVueParser(ts, mod),
	}
	if _, err := builder.BuildCtx(nil); err == nil || !strings.Contains(err.Error(), "Error generating component content") {
		t.Fatalf("BuildCtx(nil) err = %v", err)
	}

	if err := os.WriteFile(entry, []byte("export const = broken\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	builder.prebuildPlugin = &buildTestPlugin{parserResults: []*parser.ParserResult{{
		Path: entry, RawContent: "export const ok = 1", Content: "export const ok = 1",
	}}}
	builder.prebuildPlugin = &buildTestPlugin{parserResults: []*parser.ParserResult{{
		Path: entry, RawContent: "export const ok = 1", Content: "export const ok = 1",
	}}}
	builder.buildPlugin = &buildTestPlugin{definePlugins: []api.Plugin{{Name: "build-fail", Setup: func(build api.PluginBuild) {
		build.OnStart(func() (api.OnStartResult, error) {
			return api.OnStartResult{Errors: []api.Message{{Text: "build-stage-fail"}}}, nil
		})
	}}}}
	if err := os.WriteFile(entry, []byte("export const ok = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := builder.BuildCtx(context.Background()); err == nil || !strings.Contains(err.Error(), "Error building") {
		t.Fatalf("BuildCtx build wrap err = %v", err)
	}
}

func TestPrebuildAndBuildFirstErrorUsesPlainText(t *testing.T) {
	t.Parallel()
	ts := newTestScopeWithDB(t).(*testScope)
	mod, entry := setupBuildPipelineTestFiles(t, ts, "export const ok = 1\n")
	textOnly := &buildTestPlugin{definePlugins: []api.Plugin{{Name: "text-only", Setup: func(build api.PluginBuild) {
		build.OnStart(func() (api.OnStartResult, error) {
			return api.OnStartResult{Errors: []api.Message{{Text: "only-text"}}}, nil
		})
	}}}}
	b := &WebModuleBuilder{runtimeScope: ts, module: mod, entryPoint: entry, prebuildPlugin: textOnly}
	if _, err := b.prebuild(); err == nil || err.Error() != "only-text" {
		t.Fatalf("prebuild text-only err = %v", err)
	}
	b.buildPlugin = textOnly
	if _, err := b.build(context.Background(), &module.BuildResult{Module: mod}); err == nil || err.Error() != "only-text" {
		t.Fatalf("build text-only err = %v", err)
	}
}

func TestBuildNilContextAndCanceled(t *testing.T) {
	t.Parallel()
	ts := newTestScopeWithDB(t).(*testScope)
	mod, entry := setupBuildPipelineTestFiles(t, ts, "export const ok = 1\n")
	b := &WebModuleBuilder{runtimeScope: ts, module: mod, entryPoint: entry, buildPlugin: &buildTestPlugin{}}
	if _, err := b.build(nil, &module.BuildResult{Module: mod}); err != nil {
		t.Fatalf("build(nil ctx) unexpected err %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := b.build(ctx, &module.BuildResult{Module: mod}); !errors.Is(err, context.Canceled) {
		t.Fatalf("build canceled err = %v", err)
	}
}

func TestBuildPublishStagingPropagatesBuildError(t *testing.T) {
	t.Parallel()
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	mod, entry := setupBuildPipelineTestFiles(t, ts, "export const ok = 1\n")
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       mod,
		entryPoint:   entry,
		buildPlugin: &buildTestPlugin{definePlugins: []api.Plugin{{Name: "fail-build", Setup: func(build api.PluginBuild) {
			build.OnStart(func() (api.OnStartResult, error) {
				return api.OnStartResult{Errors: []api.Message{{Text: "staging-inner-fail"}}}, nil
			})
		}}}},
		publishDist: true,
	}
	ctx := staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), "web-staging-fail")
	if _, err := b.build(ctx, &module.BuildResult{Module: mod}); err == nil || !strings.Contains(err.Error(), "staging-inner-fail") {
		t.Fatalf("staging publish build err = %v", err)
	}
}

func TestValidateSkipsBlankNormalizedPaths(t *testing.T) {
	t.Parallel()
	b := &WebModuleBuilder{}
	buildResult := withParserResults(&module.BuildResult{},
		&parser.ParserResult{VueComponent: &meta.Component{Name: "BlankPath", Path: "   "}},
		&parser.ParserResult{VueComponent: &meta.Component{Name: "GonePath", Path: "//"}},
		&parser.ParserResult{VueComponent: &meta.Component{Name: "SoloView", Path: "/solo.vue"}},
	)
	if err := b.validate(buildResult); err != nil {
		t.Fatalf("validate blank paths err = %v", err)
	}
}

func TestUpdatePrebuildResultTsconfigError(t *testing.T) {
	t.Parallel()
	ts := newTestScopeWithDB(t).(*testScope)
	mod := &meta.Module{Name: "web", Path: t.TempDir()}
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       mod,
		entryPoint:   filepath.Join(mod.Path, "entry.ts"),
		buildPlugin:  &buildTestPlugin{},
	}
	err := b.updatePrebuildResult(withParserResults(&module.BuildResult{Module: mod}, &parser.ParserResult{Path: "/x.vue"}))
	if err == nil || !strings.Contains(err.Error(), "Error parsing tsconfig path alias") {
		t.Fatalf("tsconfig err = %v", err)
	}
}

type failOnNthParser struct {
	inner   parser.Parser
	n       int
	calls   int
	failErr error
}

func (p *failOnNthParser) Parse(pathAlias map[string]string, path string, content string) (*parser.ParserResult, error) {
	p.calls++
	if p.calls >= p.n {
		return nil, p.failErr
	}
	return p.inner.Parse(pathAlias, path, content)
}

func TestUpdateComponentErrorWraps(t *testing.T) {
	root := t.TempDir()
	ts := newTestScopeWithDB(t).(*testScope)
	ts.cfg.ModulesPath = root
	mod := &meta.Module{Name: "test", Path: root}
	realParser := defaultparser.NewVueParser(ts, mod)
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       mod,
		parser:       realParser,
	}

	t.Run("parse loaded file", func(t *testing.T) {
		badPath := filepath.Join(root, "bad.vue")
		if err := os.WriteFile(badPath, []byte("not vue {"), 0o644); err != nil {
			t.Fatal(err)
		}
		err := b.updateComponent(&module.BuildResult{}, map[string]string{}, badPath)
		if err == nil || !strings.Contains(err.Error(), "Error parsing component") {
			t.Fatalf("parse err = %v", err)
		}
	})

	t.Run("render failure after extends merge", func(t *testing.T) {
		restoreWebCoverageHooks(t)
		webRenderVueSfcFromHtmlNodeFn = func(*html.Node) (string, error) {
			return "", errors.New("render fail")
		}
		if err := ts.db.AutoMigrate(&meta.Component{}); err != nil {
			t.Fatal(err)
		}
		childPath := filepath.Join(root, "RenderChild.vue")
		parentPath := filepath.Join(root, "RenderParent.vue")
		parentSFC := `<template><div/></template><script lang="ts" _name="Parent">import { defineComponent } from 'vue'; export default defineComponent({ name: 'Parent' });</script>`
		childSFC := `<template><div/></template><script lang="ts" _name="Child">import { defineComponent } from 'vue'; import Parent from './RenderParent.vue'; export default defineComponent({ name: 'Child', extends: Parent });</script>`
		for p, c := range map[string]string{parentPath: parentSFC, childPath: childSFC} {
			if err := os.WriteFile(p, []byte(c), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		childParsed, err := realParser.Parse(map[string]string{}, childPath, childSFC)
		if err != nil {
			t.Fatal(err)
		}
		b.parser = realParser
		err = b.updateComponent(withParserResults(&module.BuildResult{}, childParsed), map[string]string{}, childPath)
		if err == nil || !strings.Contains(err.Error(), "Error rendering component") {
			t.Fatalf("render err = %v", err)
		}
	})

	t.Run("reparse after render", func(t *testing.T) {
		if err := ts.db.AutoMigrate(&meta.Component{}); err != nil {
			t.Fatal(err)
		}
		childPath := filepath.Join(root, "Child.vue")
		parentPath := filepath.Join(root, "Parent.vue")
		parentSFC := `<template><div/></template><script lang="ts" _name="Parent">import { defineComponent } from 'vue'; export default defineComponent({ name: 'Parent' });</script>`
		childSFC := `<template><div/></template><script lang="ts" _name="Child">import { defineComponent } from 'vue'; import Parent from './Parent.vue'; export default defineComponent({ name: 'Child', extends: Parent });</script>`
		for p, c := range map[string]string{parentPath: parentSFC, childPath: childSFC} {
			if err := os.WriteFile(p, []byte(c), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		childParsed, err := realParser.Parse(map[string]string{}, childPath, childSFC)
		if err != nil {
			t.Fatal(err)
		}
		b.parser = &failOnNthParser{inner: realParser, n: 2, failErr: errors.New("reparse boom")}
		err = b.updateComponent(withParserResults(&module.BuildResult{}, childParsed), map[string]string{}, childPath)
		if err == nil || !strings.Contains(err.Error(), "Error parsing extends component") {
			t.Fatalf("reparse err = %v", err)
		}
	})
}

func TestGetTemplateImportAndTagGuards(t *testing.T) {
	t.Parallel()
	b := &WebModuleBuilder{}
	if got, err := b.getTemplateImportComponents(nil); err != nil || got != nil {
		t.Fatalf("nil extends = %v %v", got, err)
	}
	if templateUsesImportAsTag(nil, "X") {
		t.Fatal("nil root tag")
	}
	if templateUsesImportInDynamicBinding(nil, "X") {
		t.Fatal("nil root binding")
	}
	doc := &html.Node{Type: html.ElementNode, Data: "div", FirstChild: &html.Node{Type: html.ElementNode, Data: "kebab-case"}}
	if !templateUsesImportAsTag(doc, "KebabCase") {
		t.Fatal("expected kebab tag match")
	}
	dyn := &html.Node{
		Type: html.ElementNode, Data: "component",
		Attr: []html.Attribute{{Key: ":is", Val: "DynamicComp"}},
	}
	if !templateUsesImportInDynamicBinding(dyn, "DynamicComp") {
		t.Fatal("expected dynamic binding match")
	}
}

func TestGetScriptNodeDoubleQuoteAndRegexFallback(t *testing.T) {
	ts := newTestScope()
	b := &WebModuleBuilder{runtimeScope: ts}
	vueParser := defaultparser.NewVueParser(ts, &meta.Module{Name: "test", Path: "/virtual/modules/test"})
	childPath := "/virtual/modules/test/web/views/Child.vue"
	parentPath := "/virtual/modules/test/web/views/Parent.vue"
	childSFC := `<template><div/></template>
<script lang="ts" _name="Child">
import { defineComponent } from 'vue';
import ParentView from "./Parent.vue";
export default defineComponent({ name: 'Child', extends: ParentView });
</script>`
	parentSFC := `<template><div><Badge/></div></template>
<script lang="ts" _name="Parent">
import { defineComponent } from 'vue';
import Badge from './Badge.vue';
export default defineComponent({ name: 'Parent', components: { Badge } });
</script>`
	childParsed, err := vueParser.Parse(map[string]string{}, childPath, childSFC)
	if err != nil {
		t.Fatal(err)
	}
	parentParsed, err := vueParser.Parse(map[string]string{}, parentPath, parentSFC)
	if err != nil {
		t.Fatal(err)
	}
	childParsed.VueComponent.RawExtends = childParsed.VueComponent.Extends
	childParsed.VueComponent.Extends = "/virtual/modules/ext/Parent.vue"
	for _, imp := range childParsed.Imports {
		if imp != nil && strings.Contains(imp.ModuleSpecText, "\"") {
			imp.ModuleSpecText = "\"./Parent.vue\""
			imp.Text = "import ParentView from \"./Parent.vue\";"
		}
	}
	node, err := b.getScriptNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("double-quote rewrite: %v", err)
	}
	content := htmlquery.InnerText(node)
	if !strings.Contains(content, "/virtual/modules/ext/Parent.vue") {
		t.Fatalf("expected rewritten import, got:\n%s", content)
	}
}

func TestGetScriptNodeNilPropertyContinue(t *testing.T) {
	ts := newTestScope()
	b := &WebModuleBuilder{runtimeScope: ts}
	xpathModuleSpec, xpathReferenceIdent := meta.XpathComponentModuleSpec(ts)
	p := defaultparser.NewVueParser(ts, &meta.Module{Name: "t", Path: "/virtual/modules/t"})
	parsed, err := p.Parse(map[string]string{}, "/virtual/modules/t/web/views/C.vue", `<template><motion.div/></template>
<script lang="ts" _name="C">
import { defineComponent } from 'vue';
import Xpath from '`+xpathModuleSpec+`';
export default defineComponent({ name: 'C', components: { Xpath } });
</script>`)
	if err != nil {
		t.Fatal(err)
	}
	parsed.VueComponentsPropertys = []*parser.PropertyNode{
		nil,
		{ModuleSpecPath: xpathModuleSpec, ReferenceIdent: xpathReferenceIdent, ValueText: "Xpath", Start: 1, End: 2},
	}
	if _, err := b.getScriptNode(parsed, nil); err != nil {
		t.Fatal(err)
	}
}

func TestRenderComponentScriptOnlyBranch(t *testing.T) {
	t.Parallel()
	b := &WebModuleBuilder{}
	_, err := b.renderComponent(&parser.ParserResult{})
	if err == nil || !strings.Contains(err.Error(), "script node node is nil") {
		t.Fatalf("nil raw script err = %v", err)
	}
	restoreWebCoverageHooks(t)
	webRenderVueSfcFromHtmlNodeFn = func(*html.Node) (string, error) {
		return "", errors.New("render failed")
	}
	ts := newTestScope()
	vueParser := defaultparser.NewVueParser(ts, &meta.Module{Name: "t", Path: "/virtual/modules/t"})
	parsed, parseErr := vueParser.Parse(map[string]string{}, "/virtual/modules/t/C.vue", `<template><div/></template>
<script lang="ts" _name="C">export default { name: 'C' };</script>`)
	if parseErr != nil {
		t.Fatal(parseErr)
	}
	parsed.ScriptNode = &html.Node{Type: html.ElementNode, Data: "script"}
	_, err = b.renderComponent(parsed)
	if err == nil || !strings.Contains(err.Error(), "Error rendering vue sfc") {
		t.Fatalf("render hook err = %v", err)
	}
}

func TestGetNewExtendsDBError(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatal(err)
	}
	sqlDB, err := ts.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.Close()
	b := &WebModuleBuilder{runtimeScope: ts}
	_, err = b.getNewExtends(nil, &meta.Component{Name: "X", Path: "/a.vue", Extends: "/b.vue"})
	if err == nil || !strings.Contains(err.Error(), "error getting last components") {
		t.Fatalf("getNewExtends db err = %v", err)
	}
}

func TestPersistWrapsRelationAndDependencyErrors(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Module{}, &meta.UiResource{}); err != nil {
		t.Fatal(err)
	}
	mod := &meta.Module{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "mod_persist_wrap", Valid: true}},
		Name:      "auth",
		Path:      t.TempDir(),
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	buildResult := withParserResults(&module.BuildResult{Module: mod},
		&parser.ParserResult{
			UiResourceDecls: []*parser.UiResourceDecl{
				{ID: "auth.menu.a", Type: parser.UiResourceTypeMenu, Title: "A", Path: "/shared"},
				{ID: "auth.route.a", Type: parser.UiResourceTypeRoute, Title: "RA", Path: "/shared"},
				{ID: "auth.route.b", Type: parser.UiResourceTypeRoute, Title: "RB", Path: "/shared"},
			},
		},
	)
	if err := b.persist(buildResult); err == nil || !strings.Contains(err.Error(), "ui resource relation validation failed") {
		t.Fatalf("relation wrap err = %v", err)
	}

	buildResult = withParserResults(&module.BuildResult{Module: mod},
		&parser.ParserResult{
			UiResourceDecls: []*parser.UiResourceDecl{
				{ID: "auth.route.x", Type: parser.UiResourceTypeRoute, Title: "X", Path: "/x", Requires: []string{"bad-require"}},
			},
		},
	)
	if err := b.persist(buildResult); err == nil || !strings.Contains(err.Error(), "ui resource dependency validation failed") {
		t.Fatalf("dependency wrap err = %v", err)
	}
}

func TestBuildUiResourceRelationsEarlyNil(t *testing.T) {
	t.Parallel()
	if refs, actions, err := buildUiResourceRelations(nil, nil); err != nil || refs != nil || actions != nil {
		t.Fatalf("nil decls = %v %v %v", refs, actions, err)
	}
}

func TestEntryPointImportsSkipsAndApplicationLookupError(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
		t.Fatal(err)
	}
	modulesDir := ts.cfg.ModulesPath
	for _, m := range []*meta.Module{
		{Name: "base", Status: meta.Installed, WebEntryPoint: "   "},
		{Name: "dup", Status: meta.Installed, WebEntryPoint: "./web/index.ts"},
	} {
		if err := ts.db.Create(m).Error; err != nil {
			t.Fatal(err)
		}
	}
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       &meta.Module{Name: "web", Path: filepath.Join(modulesDir, "web")},
	}
	imports := b.entryPointImports()
	if len(imports) != 1 || imports[0] != "@/dup/web/index" {
		t.Fatalf("imports = %#v", imports)
	}

	sqlDB, err := ts.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	imports = b.entryPointImports()
	if len(imports) != 0 {
		t.Fatalf("closed db imports = %#v", imports)
	}
}

func TestBuildOptionsSourceMapAndUpstream(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	dir := t.TempDir()
	b := &WebModuleBuilder{
		runtimeScope:   ts,
		module:         &meta.Module{Name: "web", Path: dir},
		entryPoint:     filepath.Join(dir, "entry.ts"),
		prebuildPlugin: &buildTestPlugin{},
		buildPlugin:    &buildTestPlugin{},
		runtimeOptions: runtimeOptions{
			modulesPath:        filepath.Join(dir, "modules"),
			distPath:           filepath.Join(dir, "dist"),
			defaultChoysumPath: dir,
			compileSourceMap:   true,
			esmUpstreamURL:     "https://esm.example.test",
		},
	}
	if err := os.MkdirAll(filepath.Join(dir, "modules"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "modules", "tsconfig.json"), []byte(`{"compilerOptions":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	opts := b.buildOptions(true)
	if opts == nil || opts.Sourcemap != api.SourceMapInline {
		t.Fatalf("prebuild sourcemap = %#v", opts)
	}
	opts = b.buildOptions(false)
	if opts == nil || opts.Sourcemap != api.SourceMapInline {
		t.Fatalf("build sourcemap = %#v", opts)
	}
}

func TestPersistModuleUiResourcesParentHierarchy(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	moduleID := "mod_parent_hier"
	resources := []*meta.UiResource{
		{Name: "auth.menu.parent", Type: meta.UiResourceTypeMenu, UiPath: "/p"},
		{Name: "auth.menu.child", Type: meta.UiResourceTypeMenu, UiPath: "/c", ParentResourceName: "auth.menu.parent"},
		{Name: "auth.menu.orphan", Type: meta.UiResourceTypeMenu, UiPath: "/o", ParentResourceName: "missing.parent"},
	}
	if err := b.persistModuleUiResources(moduleID, resources, nil, nil); err != nil {
		t.Fatalf("persist hierarchy err = %v", err)
	}
}

func TestUpdatePrebuildResultPropagatesUpdateComponentError(t *testing.T) {
	restoreWebCoverageHooks(t)
	webOsReadFileFn = func(string) ([]byte, error) {
		return nil, errors.New("read hook failed")
	}
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Module{}, &meta.Component{}); err != nil {
		t.Fatal(err)
	}
	mod, entry := setupBuildPipelineTestFiles(t, ts, "export const ok = 1\n")
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       mod,
		entryPoint:   entry,
		buildPlugin:  &buildTestPlugin{},
		parser:       defaultparser.NewVueParser(ts, mod),
	}
	parent := filepath.Join(mod.Path, "web", "views", "Parent.vue")
	if err := os.MkdirAll(filepath.Dir(parent), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(parent, []byte(`<template><div/></template><script lang="ts" _name="P">export default { name: 'P' };</script>`), 0o644); err != nil {
		t.Fatal(err)
	}
	child := filepath.Join(mod.Path, "web", "views", "Child.vue")
	buildResult := withParserResults(&module.BuildResult{Module: mod}, &parser.ParserResult{
		Path:         child,
		VueComponent: &meta.Component{Name: "Child", Path: child, Extends: parent},
	})
	if err := b.updatePrebuildResult(buildResult); err == nil || !strings.Contains(err.Error(), "read hook failed") {
		t.Fatalf("updatePrebuild propagate err = %v", err)
	}
}

func TestCollectUiResourceDefaultRoleRowsEmptyInput(t *testing.T) {
	t.Parallel()
	rows, err := collectUiResourceDefaultRoleRowsFn(nil, nil, nil)
	if err != nil || rows != nil {
		t.Fatalf("empty input rows = %v err=%v", rows, err)
	}
}

func TestParseRpcRequireInvalidShape(t *testing.T) {
	t.Parallel()
	if _, _, ok := parseRpcRequire("rpc:/only"); ok {
		t.Fatal("expected invalid rpc shape")
	}
}

func TestReplaceXPathComponentsNoNewImports(t *testing.T) {
	b := &WebModuleBuilder{runtimeScope: newTestScope()}
	out, err := b.replaceXPathComponents("components: { Xpath }", &parser.PropertyNode{
		ValueText: "Xpath", Start: 0, End: len("components: { Xpath }"),
	}, map[string]*parser.Import{"Keep": {ReferenceIdent: "Keep"}}, map[string]*parser.Import{"Keep": {}})
	if err != nil || out != "components: { Xpath }" {
		t.Fatalf("no-op replace = %q err=%v", out, err)
	}
}

func TestBuildUiResourceRelationsSkipsBlankAndDuplicateRefs(t *testing.T) {
	t.Parallel()
	decls := &collectedUiDecls{
		orderedIDs: []string{"ghost", "web.menu.a", "web.route.a", "web.route.a"},
		declByID: map[string]*parser.UiResourceDecl{
			"web.menu.a":  {ID: "web.menu.a", Type: parser.UiResourceTypeMenu},
			"web.route.a": {ID: "web.route.a", Type: parser.UiResourceTypeRoute, Actions: []string{"open", "open"}},
		},
	}
	resources := []*meta.UiResource{
		nil,
		{Name: "   ", Type: meta.UiResourceTypeMenu, UiPath: "/a"},
		{Name: "web.menu.a", Type: meta.UiResourceTypeMenu, UiPath: "/a"},
		{Name: "web.route.a", Type: meta.UiResourceTypeRoute, UiPath: "/a"},
		{Name: "web.route.a", Type: meta.UiResourceTypeRoute, UiPath: "   "},
	}
	refs, actions, err := buildUiResourceRelations(decls, resources)
	if err != nil || len(refs) != 1 || len(actions) != 1 {
		t.Fatalf("refs=%#v actions=%#v err=%v", refs, actions, err)
	}

	dupKey := &collectedUiDecls{
		orderedIDs: []string{"web.menu.a", "web.route.a"},
		declByID: map[string]*parser.UiResourceDecl{
			"web.menu.a":  {ID: "web.menu.a", Type: parser.UiResourceTypeMenu},
			"web.route.a": {ID: "web.route.a", Type: parser.UiResourceTypeRoute},
		},
	}
	_, _, err = buildUiResourceRelations(dupKey, []*meta.UiResource{
		{Name: "web.menu.a", Type: meta.UiResourceTypeMenu, UiPath: "/a"},
		{Name: "web.route.a", Type: meta.UiResourceTypeRoute, UiPath: "/a"},
	})
	if err != nil {
		t.Fatalf("second identical menu-route should skip duplicate key, err=%v", err)
	}
}

func TestCheckCircularDependencyVisited(t *testing.T) {
	b := &WebModuleBuilder{}
	a := &meta.Component{Name: "A", Path: "/a.vue", Extends: "/b.vue"}
	bComp := &meta.Component{Name: "B", Path: "/b.vue", Extends: "/a.vue"}
	pathMap := map[string]*meta.Component{"/a.vue": a, "/b.vue": bComp}
	visited := map[string]bool{"A:/a.vue": true}
	if err := b.checkCircularDependency(a, pathMap, visited); err == nil || !strings.Contains(err.Error(), "circular") {
		t.Fatalf("visited circular err = %v", err)
	}
}

func TestPersistWrapsUiResourcePersistAndDefaultRoleErrors(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Module{}, &meta.Component{}, &meta.UiResource{}); err != nil {
		t.Fatal(err)
	}
	mod := &meta.Module{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "mod_wrap", Valid: true}},
		Name:      "auth",
		Path:      t.TempDir(),
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	buildResult := withParserResults(&module.BuildResult{Module: mod},
		&parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
			{ID: "auth.route.x", Type: parser.UiResourceTypeRoute, Title: "R", Path: "/x", DefaultRoles: []string{"missing_role"}},
		}},
	)
	if err := ts.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_ui_resource_upsert
		BEFORE INSERT ON meta_ui_resource
		BEGIN
			SELECT RAISE(ABORT, 'blocked ui insert');
		END`).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ts.db.Exec(`DROP TRIGGER IF EXISTS block_ui_resource_upsert`) })
	if err := b.persist(buildResult); err == nil || !strings.Contains(err.Error(), "error persisting module UI resources") {
		t.Fatalf("persist ui wrap err = %v", err)
	}

	if err := ts.db.Exec(`DROP TRIGGER IF EXISTS block_ui_resource_upsert`).Error; err != nil {
		t.Fatal(err)
	}
	if err := ts.db.AutoMigrate(&meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatal(err)
	}
	mustExec(t, ts.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := ts.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatal(err)
	}
	mustExec(t, ts.db, `INSERT INTO auth_role (id, code) VALUES ('role_viewer', 'viewer')`)
	if err := ts.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_default_roles
		BEFORE INSERT ON auth_role_ui_resource
		BEGIN
			SELECT RAISE(ABORT, 'blocked role grant');
		END`).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ts.db.Exec(`DROP TRIGGER IF EXISTS block_default_roles`) })
	buildResult = withParserResults(&module.BuildResult{Module: mod},
		&parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
			{ID: "auth.route.ok", Type: parser.UiResourceTypeRoute, Title: "OK", Path: "/ok", DefaultRoles: []string{"viewer"}},
		}},
	)
	if err := b.persist(buildResult); err == nil || !strings.Contains(err.Error(), "error creating role UI resource default roles") {
		t.Fatalf("default roles wrap err = %v", err)
	}
}

