// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"bytes"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"github.com/antchfx/htmlquery"
	"github.com/choysum-dev/choysum/internal/esbplugins"
	defaultesbplugins "github.com/choysum-dev/choysum/internal/esbplugins/webprebuildplugin"
	"github.com/choysum-dev/choysum/internal/esmresolver"
	logutil "github.com/choysum-dev/choysum/internal/logger"
	modulegenerator "github.com/choysum-dev/choysum/internal/module/artifact/generate"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	"github.com/choysum-dev/choysum/internal/parser"
	defaultparser "github.com/choysum-dev/choysum/internal/parser/vueparser"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/internal/vueplugin"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine/scripts/choysummount"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/evanw/esbuild/pkg/api"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"
)

// Merged script asserts: component keys inside `components: { ... }`, not template markup or values.
var (
	// First key (`{ Key`) or later key (`, Key`); values like `Foo: SidebarProvider` do not match.
	mergedComponentsSidebarProviderRe = regexp.MustCompile(`components:\s*\{(?:\s*|[^}]*,\s*)SidebarProvider\s*[,}]`)
	mergedComponentsChoyGuestHeaderRe = regexp.MustCompile(`components:\s*\{(?:\s*|[^}]*,\s*)ChoyGuestHeader\s*[,}]`)
	mergedComponentsChoyAppHeaderRe   = regexp.MustCompile(`components:\s*\{(?:\s*|[^}]*,\s*)ChoyAppHeader\s*[,}]`)
	mergedComponentsXpathRe           = regexp.MustCompile(`components:\s*\{(?:\s*|[^}]*,\s*)Xpath\s*[,}]`)
)

type testScope struct {
	ctx context.Context
	cfg *config.Config
	db  *gorm.DB
	log *slog.Logger
}

type webBuilderTestTransaction struct {
	ctx     context.Context
	session *scope.Session
}

func withParserResults(result *module.BuildResult, parserResults ...*parser.ParserResult) *module.BuildResult {
	return module.WithParserResults(result, parserResults)
}

func parserResultsOf(result *module.BuildResult) []*parser.ParserResult {
	return module.ParserResults(result)
}

func (e *testScope) Run(fn func(runtimeScope scope.Scope) error) error { return fn(e) }
func (e *testScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(e)
}
func (e *testScope) Session() *scope.Session {
	if e == nil {
		return nil
	}
	if tx, ok := scope.TransactionFromContext(e.ctx); ok {
		if sess := tx.Session(); sess != nil {
			return sess
		}
	}
	if sess, ok := scope.SessionFromContext(e.ctx); ok {
		return sess
	}
	if e.db == nil {
		return nil
	}
	return &scope.Session{DB: e.db}
}
func (e *testScope) WithContext(ctx context.Context) scope.Scope {
	return &testScope{ctx: ctx, cfg: e.cfg, db: e.db, log: e.log}
}
func (e *testScope) Context() context.Context { return e.ctx }
func (e *testScope) Logger() *slog.Logger {
	if e.log != nil {
		return e.log
	}
	return slog.Default()
}
func (e *testScope) Config() *config.Config { return e.cfg }

func (e *testScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.Config())
}

func (tx *webBuilderTestTransaction) Context() context.Context {
	if tx == nil {
		return nil
	}
	return tx.ctx
}

func (tx *webBuilderTestTransaction) Session() *scope.Session {
	if tx == nil {
		return nil
	}
	return tx.session
}

func (tx *webBuilderTestTransaction) Savepoint(string) error           { return nil }
func (tx *webBuilderTestTransaction) RollbackToSavepoint(string) error { return nil }
func (tx *webBuilderTestTransaction) ReleaseSavepoint(string) error    { return nil }

func newTestScope() scope.Scope {
	return &testScope{
		ctx: context.Background(),
		cfg: &config.Config{ModulesPath: "/virtual/modules", DefaultChoysumPath: "/virtual/.choysum"},
	}
}

func newTestScopeWithDB(t *testing.T) scope.Scope {
	t.Helper()

	dsn := "file:web_builder_" + strings.ReplaceAll(t.Name(), "/", "_") + "?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite failed: %v", err)
	}

	return &testScope{
		ctx: context.Background(),
		cfg: &config.Config{ModulesPath: "/virtual/modules", DefaultChoysumPath: t.TempDir()},
		db:  db,
	}
}

// isolatedChoysumHome returns a writable per-test DefaultChoysumPath under t.TempDir.
// Real-module tests may keep ModulesPath pointed at the repo modules tree, but must
// not use repoRoot/.choysum (that pollutes the workspace with pkg/esm and dist).
func isolatedChoysumHome(t *testing.T) string {
	t.Helper()
	home := filepath.Join(t.TempDir(), ".choysum")
	if err := os.MkdirAll(home, 0o755); err != nil {
		t.Fatalf("mkdir isolated choysum home: %v", err)
	}
	return home
}

func normalizeAbsImportPath(path string) string {
	absPath := path
	if resolved, err := filepath.Abs(path); err == nil {
		absPath = resolved
	}
	return filepath.ToSlash(filepath.Clean(absPath))
}

func mustExec(t *testing.T, db *gorm.DB, query string, args ...any) {
	t.Helper()
	if err := db.Exec(query, args...).Error; err != nil {
		t.Fatalf("exec failed: %v, query=%s", err, query)
	}
}

func parseVueResult(t *testing.T, runtimeScope scope.Scope, path string, content string) *parser.ParserResult {
	t.Helper()
	p := defaultparser.NewVueParser(runtimeScope, &meta.Module{Path: "/virtual/modules/test"})
	parsed, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if parsed.VueComponent == nil {
		t.Fatalf("expected VueComponent to be parsed")
	}
	if parsed.VueExtendsProperty == nil {
		t.Fatalf("expected VueExtendsProperty to be parsed")
	}
	if parsed.RawScriptNode == nil {
		t.Fatalf("expected RawScriptNode to be parsed")
	}
	return parsed
}

type buildTestPlugin struct {
	parserResults     []*parser.ParserResult
	storedResults     []*parser.ParserResult
	getErr            error
	definePlugins     []api.Plugin
	defineCalls       int
	entryPointImports []string
	indexHtmlOutFile  string
	writeIndexHTML    bool
}

type fixedParser struct {
	result *parser.ParserResult
	err    error
}

func (p *buildTestPlugin) DefinePlugins(runtimeScope scope.Scope, jsExecutor jsexecutor.ScriptExecutor, module *meta.Module, options ...esbplugins.EsbPluginOptions) []api.Plugin {
	p.defineCalls++
	for _, opt := range options {
		opt(p)
	}
	plugins := append([]api.Plugin(nil), p.definePlugins...)
	if p.writeIndexHTML {
		plugins = append(plugins, api.Plugin{
			Name: "write-index-html",
			Setup: func(build api.PluginBuild) {
				build.OnEnd(func(result *api.BuildResult) (api.OnEndResult, error) {
					if strings.TrimSpace(p.indexHtmlOutFile) == "" {
						return api.OnEndResult{}, nil
					}
					if err := os.MkdirAll(filepath.Dir(p.indexHtmlOutFile), 0o755); err != nil {
						return api.OnEndResult{}, err
					}
					if err := os.WriteFile(p.indexHtmlOutFile, []byte("<html><body>ok</body></html>"), 0o644); err != nil {
						return api.OnEndResult{}, err
					}
					return api.OnEndResult{}, nil
				})
			},
		})
	}
	return plugins
}

func (p *buildTestPlugin) GetParserResults() ([]*parser.ParserResult, error) {
	if p.getErr != nil {
		return nil, p.getErr
	}
	if p.parserResults != nil {
		return p.parserResults, nil
	}
	return p.storedResults, nil
}

func (p *buildTestPlugin) SetParserResults(parserResults []*parser.ParserResult) error {
	p.storedResults = parserResults
	return nil
}

func (p *buildTestPlugin) SetEntryPointImports(imports []string) {
	p.entryPointImports = append([]string(nil), imports...)
}

func (p *buildTestPlugin) SetIndexHtmlOutFile(outFile string) {
	p.indexHtmlOutFile = outFile
}

func (p fixedParser) Parse(pathAlias map[string]string, path string, content string) (*parser.ParserResult, error) {
	return p.result, p.err
}

func setupBuildPipelineTestFiles(t *testing.T, testRuntimeScope *testScope, entryContent string) (*meta.Module, string) {
	t.Helper()

	root := t.TempDir()
	modulesPath := filepath.Join(root, "modules")
	modulePath := filepath.Join(modulesPath, "auth")
	webPath := filepath.Join(modulePath, "web")
	entryPoint := filepath.Join(webPath, "index.ts")

	for _, dir := range []string{modulesPath, webPath, filepath.Join(root, "dist")} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s failed: %v", dir, err)
		}
	}
	if err := os.WriteFile(filepath.Join(modulesPath, "tsconfig.json"), []byte(`{
	"compilerOptions": {
		"target": "ES2020",
		"module": "ESNext",
		"moduleResolution": "bundler"
	}
}`), 0o644); err != nil {
		t.Fatalf("write tsconfig failed: %v", err)
	}
	if err := os.WriteFile(entryPoint, []byte(entryContent), 0o644); err != nil {
		t.Fatalf("write entry point failed: %v", err)
	}

	testRuntimeScope.cfg.ModulesPath = modulesPath
	testRuntimeScope.cfg.DistPath = filepath.Join(root, "dist")
	testRuntimeScope.cfg.Compile = config.NewDefaultCompileConfig()
	testRuntimeScope.cfg.Server = config.NewDefaultServerConfig()
	testRuntimeScope.cfg.FrontendEnv = map[string]any{"CHOYSUM_APP_NAME": "build-pipeline-test"}

	return &meta.Module{Name: "auth", Path: modulePath}, entryPoint
}

func TestGetScriptNode_RewritesExtendsImport_SingleLineImport(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	path := "/virtual/modules/test/web/views/ChildView.vue"
	newExtendsPath := "/virtual/modules/ext/web/views/BaseView.vue"

	sfc := `<template><div/></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from './BaseView.vue';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
  setup(props, ctx) {
    const baseSetup = BaseView?.setup?.(props, ctx) || {};
    return {
      ...baseSetup,
    };
  },
});
</script>`

	parsed := parseVueResult(t, testRuntimeScope, path, sfc)
	oldExtendsPath := parsed.VueComponent.RawExtends
	if oldExtendsPath == "" {
		t.Fatalf("expected old extends path to be parsed")
	}
	parsed.VueComponent.Extends = newExtendsPath

	scriptNode, err := b.getScriptNode(parsed, nil)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if !strings.Contains(content, "extends: BaseView") {
		t.Fatalf("expected extends identifier to remain BaseView, got:\n%s", content)
	}
	if !strings.Contains(content, "BaseView?.setup?.(props, ctx)") {
		t.Fatalf("expected setup to keep BaseView parent call, got:\n%s", content)
	}
	if !strings.Contains(content, "import BaseView from '"+newExtendsPath+"'") {
		t.Fatalf("expected import path to be rewritten from %s to %s, got:\n%s", oldExtendsPath, newExtendsPath, content)
	}
}

func TestGetScriptNode_RewritesExtendsImport_MultiLineImport(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	path := "/virtual/modules/test/web/views/ChildView.vue"
	newExtendsPath := filepath.Join("/virtual/modules/ext/web/views", "BaseView.vue")

	sfc := `<template><div/></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from
	'./BaseView.vue';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
  setup(props, ctx) {
    const baseSetup = BaseView?.setup?.(props, ctx) || {};
    return {
      ...baseSetup,
    };
  },
});
</script>`

	parsed := parseVueResult(t, testRuntimeScope, path, sfc)
	if parsed.VueComponent.RawExtends == "" {
		t.Fatalf("expected old extends path to be parsed")
	}
	parsed.VueComponent.Extends = newExtendsPath

	scriptNode, err := b.getScriptNode(parsed, nil)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if !strings.Contains(content, "extends: BaseView") {
		t.Fatalf("expected extends identifier to remain BaseView, got:\n%s", content)
	}
	if !strings.Contains(content, "BaseView?.setup?.(props, ctx)") {
		t.Fatalf("expected setup to keep BaseView parent call, got:\n%s", content)
	}
	if !strings.Contains(content, "from '"+newExtendsPath+"'") {
		t.Fatalf("expected multiline import from path to be rewritten to %s, got:\n%s", newExtendsPath, content)
	}
}

func TestGetScriptNode_MultiLineExtendsImport_WithXPathReplacement(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	childPath := "/virtual/modules/test/web/views/ChildView.vue"
	parentPath := "/virtual/modules/test/web/views/BaseView.vue"
	newExtendsPath := "/virtual/modules/ext/web/views/BaseView.vue"

	childSFC := `<template><div/></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from
	'./BaseView.vue';
import Xpath from '/virtual/modules/core/web/component/xpath.vue';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
  components: { Xpath },
});
</script>`

	parentSFC := `<template><div><ParentBadge /></div></template>
<script lang="ts" _name="BaseView">
import { defineComponent } from 'vue';
import ParentBadge from './ParentBadge.vue';
import LegacyOnly from './LegacyOnly.vue';

export default defineComponent({
  name: 'BaseView',
	extends: LegacyOnly,
  components: { ParentBadge },
});
</script>`

	childParsed := parseVueResult(t, testRuntimeScope, childPath, childSFC)
	parentParsed := parseVueResult(t, testRuntimeScope, parentPath, parentSFC)
	childParsed.VueComponent.Extends = newExtendsPath

	scriptNode, err := b.getScriptNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if !strings.Contains(content, "from '"+newExtendsPath+"'") {
		t.Fatalf("expected multiline extends import to be rewritten, got:\n%s", content)
	}
	if strings.Contains(content, "components: { Xpath }") || strings.Contains(content, "components: {Xpath}") {
		t.Fatalf("expected xpath placeholder to be replaced, got:\n%s", content)
	}
	if !(strings.Contains(content, "components: {ParentBadge") || strings.Contains(content, "components: { ParentBadge")) {
		t.Fatalf("expected parent component to replace xpath placeholder, got:\n%s", content)
	}
	if !strings.Contains(content, "import ParentBadge from '/virtual/modules/test/web/views/ParentBadge.vue';") {
		t.Fatalf("expected missing parent import to be appended, got:\n%s", content)
	}
}

func TestGetScriptNode_RewritesExtendsImport_WithStableFieldsOnly(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	path := "/virtual/modules/test/web/views/ChildView.vue"
	newExtendsPath := "/virtual/modules/ext/web/views/BaseView.vue"

	sfc := `<template><div/></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from './BaseView.vue';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
});
</script>`

	parsed := parseVueResult(t, testRuntimeScope, path, sfc)
	parsed.VueComponent.Extends = newExtendsPath

	// Legacy AstNode fields were removed; stable fields must be enough.

	scriptNode, err := b.getScriptNode(parsed, nil)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if !strings.Contains(content, "extends: BaseView") {
		t.Fatalf("expected extends identifier to remain BaseView, got:\n%s", content)
	}
	if !strings.Contains(content, "import BaseView from '"+newExtendsPath+"'") {
		t.Fatalf("expected import path to be rewritten with stable fields, got:\n%s", content)
	}
}

func TestGetScriptNode_MultipleRewrites_WithMultibyteContent(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	childPath := "/virtual/modules/test/web/views/ChildView.vue"
	parentPath := "/virtual/modules/test/web/views/BaseView.vue"
	newExtendsPath := "/virtual/modules/ext/web/views/BaseView.vue"

	childSFC := `<template><div/></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from './BaseView.vue';
import Xpath from '/virtual/modules/core/web/component/xpath.vue';

// emoji😀 keep offset
export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
  components: { Xpath },
});
</script>`

	parentSFC := `<template><div><ParentBadge /></div></template>
<script lang="ts" _name="BaseView">
import { defineComponent } from 'vue';
import ParentBadge from './ParentBadge.vue';
import LegacyOnly from './LegacyOnly.vue';

export default defineComponent({
  name: 'BaseView',
  extends: LegacyOnly,
  components: { ParentBadge },
});
</script>`

	childParsed := parseVueResult(t, testRuntimeScope, childPath, childSFC)
	parentParsed := parseVueResult(t, testRuntimeScope, parentPath, parentSFC)
	childParsed.VueComponent.Extends = newExtendsPath

	scriptNode, err := b.getScriptNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if !strings.Contains(content, "// emoji😀 keep offset") {
		t.Fatalf("expected multibyte content to remain unchanged, got:\n%s", content)
	}
	if !strings.Contains(content, "extends: BaseView") {
		t.Fatalf("expected extends identifier to remain BaseView, got:\n%s", content)
	}
	if !strings.Contains(content, "import BaseView from '"+newExtendsPath+"'") {
		t.Fatalf("expected extends import path to be rewritten, got:\n%s", content)
	}
	if strings.Contains(content, "./BaseView.vue") {
		t.Fatalf("expected old extends import path to be removed, got:\n%s", content)
	}
	if !(strings.Contains(content, "components: {ParentBadge") || strings.Contains(content, "components: { ParentBadge")) {
		t.Fatalf("expected xpath component placeholder to be replaced by parent template imports, got:\n%s", content)
	}
	if !strings.Contains(content, "import ParentBadge from '/virtual/modules/test/web/views/ParentBadge.vue';") {
		t.Fatalf("expected missing parent component import to be appended, got:\n%s", content)
	}
}

func TestGetScriptNode_MultipleRewrites_DeterministicAcrossRuns(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	childPath := "/virtual/modules/test/web/views/ChildView.vue"
	parentPath := "/virtual/modules/test/web/views/BaseView.vue"
	newExtendsPath := "/virtual/modules/ext/web/views/BaseView.vue"

	childSFC := `<template><div/></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from './BaseView.vue';
import Xpath from '/virtual/modules/core/web/component/xpath.vue';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
  components: { Xpath },
});
</script>`

	parentSFC := `<template><div><ParentBadge /><AncillaryPanel /><AlphaWidget /><HelperWidget /></div></template>
<script lang="ts" _name="BaseView">
import { defineComponent } from 'vue';
import ParentBadge from './ParentBadge.vue';
import AncillaryPanel from '../panel/AncillaryPanel.vue';
import { HelperWidget, AlphaWidget } from './widgets';
import LegacyOnly from './LegacyOnly.vue';

export default defineComponent({
  name: 'BaseView',
  extends: LegacyOnly,
  components: { ParentBadge, AncillaryPanel, HelperWidget, AlphaWidget },
});
</script>`

	buildOutput := func() string {
		childParsed := parseVueResult(t, testRuntimeScope, childPath, childSFC)
		parentParsed := parseVueResult(t, testRuntimeScope, parentPath, parentSFC)
		childParsed.VueComponent.Extends = newExtendsPath

		scriptNode, err := b.getScriptNode(childParsed, parentParsed)
		if err != nil {
			t.Fatalf("getScriptNode failed: %v", err)
		}
		return htmlquery.InnerText(scriptNode)
	}

	first := buildOutput()
	second := buildOutput()

	if first != second {
		t.Fatalf("expected deterministic output across repeated runs\nfirst:\n%s\nsecond:\n%s", first, second)
	}

	if idxA, idxB := strings.Index(first, "AlphaWidget"), strings.Index(first, "AncillaryPanel"); idxA < 0 || idxB < 0 || idxA > idxB {
		t.Fatalf("expected stable sorted component order in xpath replacement, got:\n%s", first)
	}

	if !strings.Contains(first, "import AncillaryPanel from '/virtual/modules/test/web/panel/AncillaryPanel.vue';") {
		t.Fatalf("expected AncillaryPanel import to be appended, got:\n%s", first)
	}
	if !strings.Contains(first, "import ParentBadge from '/virtual/modules/test/web/views/ParentBadge.vue';") {
		t.Fatalf("expected ParentBadge import to be appended, got:\n%s", first)
	}
	if !strings.Contains(first, "import { AlphaWidget, HelperWidget } from '/virtual/modules/test/web/views/widgets';") {
		t.Fatalf("expected named imports to be sorted deterministically, got:\n%s", first)
	}

	ancillaryImportIdx := strings.Index(first, "import AncillaryPanel from '/virtual/modules/test/web/panel/AncillaryPanel.vue';")
	parentImportIdx := strings.Index(first, "import ParentBadge from '/virtual/modules/test/web/views/ParentBadge.vue';")
	widgetsImportIdx := strings.Index(first, "import { AlphaWidget, HelperWidget } from '/virtual/modules/test/web/views/widgets';")
	if ancillaryImportIdx < 0 || parentImportIdx < 0 || widgetsImportIdx < 0 || !(ancillaryImportIdx < parentImportIdx && parentImportIdx < widgetsImportIdx) {
		t.Fatalf("expected deterministic import group order by module path, got:\n%s", first)
	}
}

func TestGetTemplateImportComponents_CollectsScriptSetupTemplateImports(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	parentPath := "/virtual/modules/test/web/components/layout/ChoyHeader.vue"
	parentSFC := `<template>
  <div>
    <HelpCircle />
  </div>
</template>
<script setup lang="ts">
import { HelpCircle } from 'lucide-vue-next';
</script>`

	parentParsed, err := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/test"}).Parse(map[string]string{"@": "/virtual/modules"}, parentPath, parentSFC)
	if err != nil {
		t.Fatalf("parse parent failed: %v", err)
	}

	imports, err := b.getTemplateImportComponents(parentParsed)
	if err != nil {
		t.Fatalf("getTemplateImportComponents failed: %v", err)
	}

	if _, ok := imports["HelpCircle"]; !ok {
		t.Fatalf("expected HelpCircle to be collected from script setup template usage, got %+v", imports)
	}
}

func TestStripJSQuotedSpans(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"", ""},
		{`_t('Select Company')`, `_t( )`},
		{`_t("Select Company")`, `_t( )`},
		{"_t(`Select Company`)", `_t( )`},
		{`CompanyListView`, `CompanyListView`},
		{`foo + 'bar' + Company`, `foo +   + Company`},
		{`'a\'b' + Company`, `  + Company`},
		{"`'unclosed", " "},
		{"'\\", " "},
		{"`prefix ${CompanyListView.name} suffix`", "${CompanyListView.name}"},
		{"`nested ${foo({ bar: 1 })}`", "${foo({ bar: 1 })}"},
		{"`a\\nb ${Name}`", "${Name}"},
		{"`${a\\nb}`", "${a\\nb}"},
		{"`${fn('}') + CompanyListView.name}`", "${fn('}') + CompanyListView.name}"},
		{"`${fn(\"}\")}`", "${fn(\"}\")}"},
		{"`${fn(`}`)}`", "${fn(`}`)}"},
		{"`trailing $`", " "},
		{"`trailing $x`", " "},
		{"`${fn('\\` ", "${fn('\\` "},
		{"`${fn('unclosed`", "${fn('unclosed`"},
	}
	for _, tc := range cases {
		if got := stripJSQuotedSpans(tc.in); got != tc.want {
			t.Fatalf("stripJSQuotedSpans(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestSkipJSQuotedSpan(t *testing.T) {
	if got := skipJSQuotedSpan("", 0); got != 0 {
		t.Fatalf("skipJSQuotedSpan(empty) = %d, want 0", got)
	}
	if got := skipJSQuotedSpan("'", 1); got != 1 {
		t.Fatalf("skipJSQuotedSpan past end = %d, want 1", got)
	}
	if got := skipJSQuotedSpan("'abc", 0); got != 4 {
		t.Fatalf("skipJSQuotedSpan(unclosed) = %d, want 4", got)
	}
	if got := skipJSQuotedSpan("'a\\'b'", 0); got != 6 {
		t.Fatalf("skipJSQuotedSpan(escaped) = %d, want 6", got)
	}
	if got := skipJSQuotedSpan("'\\", 0); got != 2 {
		t.Fatalf("skipJSQuotedSpan(trailing slash) = %d, want 2", got)
	}
}

func TestGetTemplateImportComponents_IgnoresIdentifierInsideStringLiteral(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	parentPath := "/virtual/modules/partner/web/views/PartnerFormView.vue"
	parentSFC := `<template>
  <div :title="_t('Select Company')" />
</template>
<script setup lang="ts">
import Company from '@/base/service/models/company';
const _t = (s: string) => s;
void Company;
</script>`

	parentParsed, err := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/partner"}).Parse(map[string]string{"@": "/virtual/modules"}, parentPath, parentSFC)
	if err != nil {
		t.Fatalf("parse parent failed: %v", err)
	}
	if parentParsed.Imports["Company"] == nil || parentParsed.Imports["Company"].IsTypeOnly {
		t.Fatalf("expected Company to be a value import for this case, got %#v", parentParsed.Imports["Company"])
	}

	imports, err := b.getTemplateImportComponents(parentParsed)
	if err != nil {
		t.Fatalf("getTemplateImportComponents failed: %v", err)
	}
	if _, ok := imports["Company"]; ok {
		t.Fatalf("Company mentioned only inside a string literal must not be treated as a template component, got %+v", imports)
	}
}

func TestGetTemplateImportComponents_KeepsTemplateLiteralInterpolation(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	parentPath := "/virtual/modules/partner/web/views/PartnerFormView.vue"
	parentSFC := "<template>\n  <div :is=\"`${CompanyListView.name}`\" />\n</template>\n<script setup lang=\"ts\">\nimport CompanyListView from '@/base/web/views/CompanyListView.vue';\n</script>"

	parentParsed, err := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/partner"}).Parse(map[string]string{"@": "/virtual/modules"}, parentPath, parentSFC)
	if err != nil {
		t.Fatalf("parse parent failed: %v", err)
	}
	imports, err := b.getTemplateImportComponents(parentParsed)
	if err != nil {
		t.Fatalf("getTemplateImportComponents failed: %v", err)
	}
	if _, ok := imports["CompanyListView"]; !ok {
		t.Fatalf("CompanyListView used in a template interpolation must be collected, got %+v", imports)
	}
}

func TestGetTemplateImportComponents_SkipsTypeOnlyAndStringLiteralNameHits(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	parentPath := "/virtual/modules/partner/web/views/PartnerFormView.vue"
	parentSFC := `<template>
  <div>
    <CompanyListView />
    <ChoyManyToOneIdField
      :searchView="CompanyListView"
      :search-view-title="_t('Select Company')"
      @value-click="onCompanyValueClick"
    />
  </div>
</template>
<script setup lang="ts">
import type Company from '@/base/service/models/company';
import CompanyListView from '@/base/web/views/CompanyListView.vue';
import type { ValueClickPayload as ManyToOneValueClickPayload } from '@/web/web/components/field/manyToOneTypes';
function onCompanyValueClick(_payload: ManyToOneValueClickPayload<Company>) {}
const _t = (s: string) => s;
</script>`

	parentParsed, err := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/partner"}).Parse(map[string]string{"@": "/virtual/modules"}, parentPath, parentSFC)
	if err != nil {
		t.Fatalf("parse parent failed: %v", err)
	}
	if parentParsed.Imports["Company"] == nil || !parentParsed.Imports["Company"].IsTypeOnly {
		t.Fatalf("expected Company to be parsed as type-only import, got %#v", parentParsed.Imports["Company"])
	}

	imports, err := b.getTemplateImportComponents(parentParsed)
	if err != nil {
		t.Fatalf("getTemplateImportComponents failed: %v", err)
	}
	if _, ok := imports["Company"]; ok {
		t.Fatalf("type-only Company must not be promoted to xpath components, got %+v", imports)
	}
	if _, ok := imports["CompanyListView"]; !ok {
		t.Fatalf("expected CompanyListView to remain a template component, got %+v", imports)
	}
}

func TestGetScriptNode_DoesNotAppendTypeOnlyServiceModelImports(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	childPath := "/virtual/modules/partner_bank/web/views/PartnerFormView.vue"
	parentPath := "/virtual/modules/partner/web/views/PartnerFormView.vue"

	childSFC := `<template>
  <Xpath expr="//div[@data-region='partner-panel']" position="inside" />
</template>
<script lang="ts" _name="PartnerFormView">
import { defineComponent } from 'vue';
import { Xpath } from '@/core/web';
import PartnerFormView from '@/partner/web/views/PartnerFormView.vue';

export default defineComponent({
  extends: PartnerFormView,
  components: { Xpath },
});
</script>`

	parentSFC := `<template>
  <div data-region="partner-panel">
    <CompanyListView />
    <span :title="_t('Select Company')" />
  </div>
</template>
<script setup lang="ts">
import type Company from '@/base/service/models/company';
import CompanyListView from '@/base/web/views/CompanyListView.vue';
const _t = (s: string) => s;
void 0 as unknown as Company;
</script>`

	childParsed := parseVueResult(t, testRuntimeScope, childPath, childSFC)
	parentParsed, err := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/partner"}).Parse(map[string]string{"@": "/virtual/modules"}, parentPath, parentSFC)
	if err != nil {
		t.Fatalf("parse parent failed: %v", err)
	}

	scriptNode, err := b.getScriptNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if strings.Contains(content, "service/models/company") {
		t.Fatalf("xpath merge must not append type-only service model import, got:\n%s", content)
	}
	if !strings.Contains(content, "CompanyListView") {
		t.Fatalf("expected CompanyListView to be merged into xpath child, got:\n%s", content)
	}
	if strings.Contains(content, "components: { Xpath }") || strings.Contains(content, "components: {Xpath}") {
		t.Fatalf("expected xpath placeholder to be replaced, got:\n%s", content)
	}
}

func TestGetScriptNode_AppendsScriptSetupParentTemplateIconImports(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	childPath := "/virtual/modules/test/web/components/layout/ChoyHeader.vue"
	parentPath := "/virtual/modules/web/web/components/layout/ChoyHeader.vue"

	childSFC := `<template>
  <Xpath expr="//div[@class='choy-header__actions-primary']" position="inside" />
</template>
<script lang="ts" _name="ChoyHeader">
import { defineComponent } from 'vue';
import { Xpath } from '@/core/web';
import ChoyHeader from '@/web/web/components/layout/ChoyHeader.vue';

export default defineComponent({
  extends: ChoyHeader,
  components: { Xpath },
});
</script>`

	parentSFC := `<template>
  <div class="choy-header__actions-primary">
    <HelpCircle />
  </div>
</template>
<script setup lang="ts">
import { HelpCircle } from 'lucide-vue-next';
</script>`

	childParsed := parseVueResult(t, testRuntimeScope, childPath, childSFC)
	parentParsed, err := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/web"}).Parse(map[string]string{"@": "/virtual/modules"}, parentPath, parentSFC)
	if err != nil {
		t.Fatalf("parse parent failed: %v", err)
	}

	scriptNode, err := b.getScriptNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if !strings.Contains(content, "HelpCircle") || strings.Contains(content, "components: { Xpath }") {
		t.Fatalf("expected xpath placeholder to be replaced by parent script-setup icon import, got:\n%s", content)
	}
	if !strings.Contains(content, "import { HelpCircle } from") || !strings.Contains(content, "lucide-vue-next") {
		t.Fatalf("expected HelpCircle import to be appended, got:\n%s", content)
	}
}

func TestMergedComponentsRegexes_MatchMidObjectKeys(t *testing.T) {
	if !mergedComponentsSidebarProviderRe.MatchString("components: { SidebarProvider }") {
		t.Fatal("expected SidebarProvider regex to match a first-object key")
	}
	if !mergedComponentsSidebarProviderRe.MatchString("components: { Foo, SidebarProvider }") {
		t.Fatal("expected SidebarProvider regex to match a mid-object key")
	}
	if !mergedComponentsSidebarProviderRe.MatchString("components: { Foo, SidebarProvider, Bar }") {
		t.Fatal("expected SidebarProvider regex to match a middle key among three")
	}
	if !mergedComponentsXpathRe.MatchString("components: {\n  Foo,\n  Xpath\n}") {
		t.Fatal("expected Xpath regex to match a mid-object key")
	}
	if mergedComponentsXpathRe.MatchString("components: { Foo, SidebarProvider }") {
		t.Fatal("expected Xpath regex not to match when Xpath is absent")
	}
	if mergedComponentsSidebarProviderRe.MatchString("components: { Foo: SidebarProvider }") {
		t.Fatal("expected SidebarProvider regex not to match a value reference")
	}
	// Value after a prior entry must not match either (key-vs-value guard).
	if mergedComponentsSidebarProviderRe.MatchString("components: { Foo: Bar, Baz: SidebarProvider }") {
		t.Fatal("expected SidebarProvider regex not to match a later entry's value reference")
	}
}

func TestGetScriptNode_InjectsParentLayout_ForRealAuthChoyAppShell(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	childPath := "/virtual/modules/auth/web/components/layout/ChoyAppShell.vue"
	parentPath := "/virtual/modules/web/web/components/layout/ChoyAppShell.vue"

	repoRoot, err := findRepoRootFromWD()
	if err != nil {
		t.Fatalf("locate repo root failed: %v", err)
	}

	childContent, err := os.ReadFile(filepath.Join(repoRoot, "modules", "auth", "web", "components", "layout", "ChoyAppShell.vue"))
	if err != nil {
		t.Fatalf("read child ChoyAppShell failed: %v", err)
	}
	parentContent, err := os.ReadFile(filepath.Join(repoRoot, "modules", "web", "web", "components", "layout", "ChoyAppShell.vue"))
	if err != nil {
		t.Fatalf("read parent ChoyAppShell failed: %v", err)
	}

	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})
	alias := map[string]string{"@": "/virtual/modules"}

	childParsed, err := p.Parse(alias, childPath, string(childContent))
	if err != nil {
		t.Fatalf("parse child ChoyAppShell failed: %v", err)
	}
	parentParsed, err := p.Parse(alias, parentPath, string(parentContent))
	if err != nil {
		t.Fatalf("parse parent ChoyAppShell failed: %v", err)
	}

	if childParsed == nil || childParsed.VueComponent == nil {
		t.Fatalf("expected child VueComponent")
	}
	if parentParsed == nil || parentParsed.VueComponent == nil {
		t.Fatalf("expected parent VueComponent")
	}

	childParsed.VueComponent.Extends = parentPath

	scriptNode, err := b.getScriptNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if !mergedComponentsSidebarProviderRe.MatchString(content) {
		t.Fatalf("expected merged script to register SidebarProvider from parent, got:\n%s", content)
	}
	if mergedComponentsXpathRe.MatchString(content) {
		t.Fatalf("expected xpath placeholder to be replaced, got:\n%s", content)
	}
}

func TestGetScriptNode_InjectsParentLayout_ForRealAuthChoyGuestShell(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	childPath := "/virtual/modules/auth/web/components/layout/ChoyGuestShell.vue"
	parentPath := "/virtual/modules/web/web/components/layout/ChoyGuestShell.vue"

	repoRoot, err := findRepoRootFromWD()
	if err != nil {
		t.Fatalf("locate repo root failed: %v", err)
	}

	childContent, err := os.ReadFile(filepath.Join(repoRoot, "modules", "auth", "web", "components", "layout", "ChoyGuestShell.vue"))
	if err != nil {
		t.Fatalf("read child ChoyGuestShell failed: %v", err)
	}
	parentContent, err := os.ReadFile(filepath.Join(repoRoot, "modules", "web", "web", "components", "layout", "ChoyGuestShell.vue"))
	if err != nil {
		t.Fatalf("read parent ChoyGuestShell failed: %v", err)
	}

	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})
	alias := map[string]string{"@": "/virtual/modules"}

	childParsed, err := p.Parse(alias, childPath, string(childContent))
	if err != nil {
		t.Fatalf("parse child ChoyGuestShell failed: %v", err)
	}
	parentParsed, err := p.Parse(alias, parentPath, string(parentContent))
	if err != nil {
		t.Fatalf("parse parent ChoyGuestShell failed: %v", err)
	}

	if childParsed == nil || childParsed.VueComponent == nil {
		t.Fatalf("expected child VueComponent")
	}
	if parentParsed == nil || parentParsed.VueComponent == nil {
		t.Fatalf("expected parent VueComponent")
	}

	childParsed.VueComponent.Extends = parentPath

	scriptNode, err := b.getScriptNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if !mergedComponentsChoyGuestHeaderRe.MatchString(content) {
		t.Fatalf("expected merged script to register ChoyGuestHeader from parent, got:\n%s", content)
	}
	if mergedComponentsChoyAppHeaderRe.MatchString(content) {
		t.Fatalf("expected guest merged script not to register ChoyAppHeader, got:\n%s", content)
	}
	if mergedComponentsSidebarProviderRe.MatchString(content) {
		t.Fatalf("expected guest merged script not to register SidebarProvider, got:\n%s", content)
	}
	if mergedComponentsXpathRe.MatchString(content) {
		t.Fatalf("expected xpath placeholder to be replaced, got:\n%s", content)
	}
}

func TestGetScriptNode_InjectsParentLayout_WithRelativeModulesPath(t *testing.T) {
	repoRoot, err := findRepoRootFromWD()
	if err != nil {
		t.Fatalf("locate repo root failed: %v", err)
	}

	testRuntimeScope := &testScope{
		ctx: context.Background(),
		cfg: &config.Config{ModulesPath: filepath.Join(repoRoot, "modules")},
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	childPath := filepath.Join(repoRoot, "modules", "auth", "web", "components", "layout", "ChoyAppShell.vue")
	parentPath := filepath.Join(repoRoot, "modules", "web", "web", "components", "layout", "ChoyAppShell.vue")

	childContent, err := os.ReadFile(childPath)
	if err != nil {
		t.Fatalf("read child ChoyAppShell failed: %v", err)
	}
	parentContent, err := os.ReadFile(parentPath)
	if err != nil {
		t.Fatalf("read parent ChoyAppShell failed: %v", err)
	}

	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: filepath.Join(repoRoot, "modules", "auth")})
	alias := map[string]string{"@": filepath.Join(repoRoot, "modules")}

	childParsed, err := p.Parse(alias, childPath, string(childContent))
	if err != nil {
		t.Fatalf("parse child ChoyAppShell failed: %v", err)
	}
	parentParsed, err := p.Parse(alias, parentPath, string(parentContent))
	if err != nil {
		t.Fatalf("parse parent ChoyAppShell failed: %v", err)
	}

	if childParsed == nil || childParsed.VueComponent == nil {
		t.Fatalf("expected child VueComponent")
	}
	childParsed.VueComponent.Extends = parentPath

	scriptNode, err := b.getScriptNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if !mergedComponentsSidebarProviderRe.MatchString(content) {
		t.Fatalf("expected merged script to register SidebarProvider from parent, got:\n%s", content)
	}
	if mergedComponentsXpathRe.MatchString(content) {
		t.Fatalf("expected xpath placeholder to be replaced, got:\n%s", content)
	}
}

func TestGetScriptNode_InjectsParentLayout_ResolvesAliasViaTsconfig(t *testing.T) {
	repoRoot, err := findRepoRootFromWD()
	if err != nil {
		t.Fatalf("locate repo root failed: %v", err)
	}

	testRuntimeScope := &testScope{
		ctx: context.Background(),
		cfg: &config.Config{ModulesPath: "./modules"},
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	childPath := filepath.Join(repoRoot, "modules", "auth", "web", "components", "layout", "ChoyAppShell.vue")
	parentPath := filepath.Join(repoRoot, "modules", "web", "web", "components", "layout", "ChoyAppShell.vue")

	childContent, err := os.ReadFile(childPath)
	if err != nil {
		t.Fatalf("read child ChoyAppShell failed: %v", err)
	}
	parentContent, err := os.ReadFile(parentPath)
	if err != nil {
		t.Fatalf("read parent ChoyAppShell failed: %v", err)
	}

	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: filepath.Join(repoRoot, "modules", "auth")})

	// Intentionally do not pass runtime path aliases; getScriptNode should resolve
	// '@/core/web' using ParseTsconfigPathAlias + ApplyPathAlias.
	childParsed, err := p.Parse(map[string]string{}, childPath, string(childContent))
	if err != nil {
		t.Fatalf("parse child ChoyAppShell failed: %v", err)
	}
	parentParsed, err := p.Parse(map[string]string{}, parentPath, string(parentContent))
	if err != nil {
		t.Fatalf("parse parent ChoyAppShell failed: %v", err)
	}

	if childParsed == nil || childParsed.VueComponent == nil {
		t.Fatalf("expected child VueComponent")
	}
	childParsed.VueComponent.Extends = parentPath

	scriptNode, err := b.getScriptNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if !mergedComponentsSidebarProviderRe.MatchString(content) {
		t.Fatalf("expected merged script to register SidebarProvider from parent, got:\n%s", content)
	}
	if mergedComponentsXpathRe.MatchString(content) {
		t.Fatalf("expected xpath placeholder to be replaced, got:\n%s", content)
	}
}

func TestGetScriptNode_InjectsParentLayout_WithRuntimeTsconfigAliasMap(t *testing.T) {
	repoRoot, err := findRepoRootFromWD()
	if err != nil {
		t.Fatalf("locate repo root failed: %v", err)
	}

	testRuntimeScope := &testScope{
		ctx: context.Background(),
		cfg: &config.Config{ModulesPath: "./modules"},
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	childPath := filepath.Join(repoRoot, "modules", "auth", "web", "components", "layout", "ChoyAppShell.vue")
	parentPath := filepath.Join(repoRoot, "modules", "web", "web", "components", "layout", "ChoyAppShell.vue")

	childContent, err := os.ReadFile(childPath)
	if err != nil {
		t.Fatalf("read child ChoyAppShell failed: %v", err)
	}
	parentContent, err := os.ReadFile(parentPath)
	if err != nil {
		t.Fatalf("read parent ChoyAppShell failed: %v", err)
	}

	tsconfigPath := filepath.Join(repoRoot, "modules", "tsconfig.json")
	if err := esmresolver.UpdateTsconfigPaths(tsconfigPath, nil); err != nil {
		t.Fatalf("ensure modules tsconfig failed: %v", err)
	}

	pathAlias, err := parser.ParseTsconfigPathAlias(&api.BuildOptions{Tsconfig: tsconfigPath})
	if err != nil {
		t.Fatalf("parse tsconfig path alias failed: %v", err)
	}

	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: filepath.Join(repoRoot, "modules", "auth")})
	childParsed, err := p.Parse(pathAlias, childPath, string(childContent))
	if err != nil {
		t.Fatalf("parse child ChoyAppShell failed: %v", err)
	}
	parentParsed, err := p.Parse(pathAlias, parentPath, string(parentContent))
	if err != nil {
		t.Fatalf("parse parent ChoyAppShell failed: %v", err)
	}

	if childParsed == nil || childParsed.VueComponent == nil {
		t.Fatalf("expected child VueComponent")
	}
	childParsed.VueComponent.Extends = parentPath

	scriptNode, err := b.getScriptNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if !mergedComponentsSidebarProviderRe.MatchString(content) {
		t.Fatalf("expected merged script to register SidebarProvider from parent, got:\n%s", content)
	}
	if mergedComponentsXpathRe.MatchString(content) {
		t.Fatalf("expected xpath placeholder to be replaced, got:\n%s", content)
	}
}

func TestUpdateComponent_MergesAuthChoyAppShellIntoWeb(t *testing.T) {
	repoRoot, err := findRepoRootFromWD()
	if err != nil {
		t.Fatalf("locate repo root failed: %v", err)
	}

	modulesPath := filepath.Join(repoRoot, "modules")
	choysumHome := isolatedChoysumHome(t)
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	testRuntimeScope.cfg.ModulesPath = modulesPath
	testRuntimeScope.cfg.DefaultChoysumPath = choysumHome
	if err := testRuntimeScope.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatalf("auto migrate components failed: %v", err)
	}
	mod := &meta.Module{Path: filepath.Join(modulesPath, "auth")}
	b := &WebModuleBuilder{
		runtimeScope: testRuntimeScope,
		module:       mod,
		parser:       defaultparser.NewVueParser(testRuntimeScope, mod),
	}

	tsconfigPath := filepath.Join(modulesPath, "tsconfig.json")
	if err := esmresolver.UpdateTsconfigPaths(tsconfigPath, nil); err != nil {
		t.Fatalf("ensure modules tsconfig failed: %v", err)
	}

	pathAlias, err := parser.ParseTsconfigPathAlias(&api.BuildOptions{Tsconfig: tsconfigPath})
	if err != nil {
		t.Fatalf("parse tsconfig alias failed: %v", err)
	}

	childPath := filepath.Join(modulesPath, "auth", "web", "components", "layout", "ChoyAppShell.vue")
	parentPath := filepath.Join(modulesPath, "web", "web", "components", "layout", "ChoyAppShell.vue")

	childContentBytes, err := os.ReadFile(childPath)
	if err != nil {
		t.Fatalf("read child ChoyAppShell failed: %v", err)
	}
	parentContentBytes, err := os.ReadFile(parentPath)
	if err != nil {
		t.Fatalf("read parent ChoyAppShell failed: %v", err)
	}

	childContent := vueplugin.ResolveVueStylePath(string(childContentBytes), childPath, pathAlias)
	parentContent := vueplugin.ResolveVueStylePath(string(parentContentBytes), parentPath, pathAlias)

	childParsed, err := b.parser.Parse(pathAlias, childPath, childContent)
	if err != nil {
		t.Fatalf("parse child ChoyAppShell failed: %v", err)
	}
	parentParsed, err := b.parser.Parse(pathAlias, parentPath, parentContent)
	if err != nil {
		t.Fatalf("parse parent ChoyAppShell failed: %v", err)
	}

	buildResult := withParserResults(&module.BuildResult{}, childParsed, parentParsed)
	if err := b.updateComponent(buildResult, pathAlias, childPath); err != nil {
		t.Fatalf("updateComponent failed: %v", err)
	}

	if childParsed.Content == "" {
		t.Fatal("expected merged child content after update")
	}
	if !strings.Contains(childParsed.Content, "auth-user-menu-trigger") {
		t.Fatalf("expected merged content to keep auth user menu testid, got:\n%s", childParsed.Content)
	}
	// Child Xpath expr uses single quotes; double-quoted markup comes from the parent shell.
	if !strings.Contains(childParsed.Content, `data-anchor="choy.shell.header-actions"`) {
		t.Fatalf("expected merged content to include the parent shell header-actions anchor, got:\n%s", childParsed.Content)
	}
	if !mergedComponentsSidebarProviderRe.MatchString(childParsed.Content) {
		t.Fatalf("expected merged script to register SidebarProvider from parent, got:\n%s", childParsed.Content)
	}
}

func TestUpdateComponent_MergesAuthChoyGuestShellIntoWeb(t *testing.T) {
	repoRoot, err := findRepoRootFromWD()
	if err != nil {
		t.Fatalf("locate repo root failed: %v", err)
	}

	modulesPath := filepath.Join(repoRoot, "modules")
	choysumHome := isolatedChoysumHome(t)
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	testRuntimeScope.cfg.ModulesPath = modulesPath
	testRuntimeScope.cfg.DefaultChoysumPath = choysumHome
	if err := testRuntimeScope.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatalf("auto migrate components failed: %v", err)
	}
	mod := &meta.Module{Path: filepath.Join(modulesPath, "auth")}
	b := &WebModuleBuilder{
		runtimeScope: testRuntimeScope,
		module:       mod,
		parser:       defaultparser.NewVueParser(testRuntimeScope, mod),
	}

	tsconfigPath := filepath.Join(modulesPath, "tsconfig.json")
	if err := esmresolver.UpdateTsconfigPaths(tsconfigPath, nil); err != nil {
		t.Fatalf("ensure modules tsconfig failed: %v", err)
	}

	pathAlias, err := parser.ParseTsconfigPathAlias(&api.BuildOptions{Tsconfig: tsconfigPath})
	if err != nil {
		t.Fatalf("parse tsconfig alias failed: %v", err)
	}

	childPath := filepath.Join(modulesPath, "auth", "web", "components", "layout", "ChoyGuestShell.vue")
	parentPath := filepath.Join(modulesPath, "web", "web", "components", "layout", "ChoyGuestShell.vue")

	childContentBytes, err := os.ReadFile(childPath)
	if err != nil {
		t.Fatalf("read child ChoyGuestShell failed: %v", err)
	}
	parentContentBytes, err := os.ReadFile(parentPath)
	if err != nil {
		t.Fatalf("read parent ChoyGuestShell failed: %v", err)
	}

	childContent := vueplugin.ResolveVueStylePath(string(childContentBytes), childPath, pathAlias)
	parentContent := vueplugin.ResolveVueStylePath(string(parentContentBytes), parentPath, pathAlias)

	childParsed, err := b.parser.Parse(pathAlias, childPath, childContent)
	if err != nil {
		t.Fatalf("parse child ChoyGuestShell failed: %v", err)
	}
	parentParsed, err := b.parser.Parse(pathAlias, parentPath, parentContent)
	if err != nil {
		t.Fatalf("parse parent ChoyGuestShell failed: %v", err)
	}

	buildResult := withParserResults(&module.BuildResult{}, childParsed, parentParsed)
	if err := b.updateComponent(buildResult, pathAlias, childPath); err != nil {
		t.Fatalf("updateComponent failed: %v", err)
	}

	if childParsed.Content == "" {
		t.Fatal("expected merged child content after update")
	}
	if !strings.Contains(childParsed.Content, "choy-shell-login") {
		t.Fatalf("expected merged content to keep guest login testid, got:\n%s", childParsed.Content)
	}
	if !strings.Contains(childParsed.Content, `data-anchor="choy.shell.header-actions"`) {
		t.Fatalf("expected merged content to include the parent shell header-actions anchor, got:\n%s", childParsed.Content)
	}
	if !mergedComponentsChoyGuestHeaderRe.MatchString(childParsed.Content) {
		t.Fatalf("expected merged script to register ChoyGuestHeader from parent, got:\n%s", childParsed.Content)
	}
	if mergedComponentsSidebarProviderRe.MatchString(childParsed.Content) {
		t.Fatalf("expected guest merged script not to register SidebarProvider, got:\n%s", childParsed.Content)
	}
}

func TestPrebuildUpdatePrebuildResult_RealAuthChoyAppShellMerges(t *testing.T) {
	repoRoot, err := findRepoRootFromWD()
	if err != nil {
		t.Fatalf("locate repo root failed: %v", err)
	}

	modulesPath := filepath.Join(repoRoot, "modules")
	choysumHome := isolatedChoysumHome(t)
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	testRuntimeScope.cfg.ModulesPath = modulesPath
	testRuntimeScope.cfg.DistPath = filepath.Join(choysumHome, "dist")
	testRuntimeScope.cfg.DefaultChoysumPath = choysumHome
	testRuntimeScope.cfg.Server = &config.ServerConfig{WebBaseURL: "/web"}
	testRuntimeScope.cfg.Compile = config.NewDefaultCompileConfig()
	testRuntimeScope.cfg.FrontendEnv = map[string]any{}
	if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Component{}); err != nil {
		t.Fatalf("auto migrate failed: %v", err)
	}

	moduleRef := &meta.Module{Name: "auth", Path: filepath.Join(modulesPath, "auth")}
	entryPoint := filepath.Join(modulesPath, "auth", "web", "index.ts")
	// Kit CSS is gitignored; gallery/dogfood pages import it via the web barrel.
	// Emit under choysumHome so @choysum/generated resolves to the same root the builder uses.
	if _, err := EnsureChoyTailwindCSS(modulesPath, choysumHome); err != nil {
		t.Fatalf("EnsureChoyTailwindCSS: %v", err)
	}
	builder, ok := NewWebBuilder(testRuntimeScope, nil, moduleRef, entryPoint).(*WebModuleBuilder)
	if !ok {
		t.Fatal("expected NewWebBuilder to return *WebModuleBuilder")
	}
	builder.buildPlugin = &buildTestPlugin{}

	prebuildResult, err := builder.prebuild()
	if err != nil {
		t.Fatalf("prebuild failed: %v", err)
	}

	childPath := filepath.Join(modulesPath, "auth", "web", "components", "layout", "ChoyAppShell.vue")
	var beforeChild *parser.ParserResult
	for _, r := range parserResultsOf(prebuildResult) {
		if r != nil && r.Path == childPath {
			beforeChild = r
			break
		}
	}
	if beforeChild == nil {
		t.Fatalf("expected prebuild result for %s", childPath)
	}

	if err := builder.updatePrebuildResult(prebuildResult); err != nil {
		t.Fatalf("updatePrebuildResult failed: %v", err)
	}

	var childResult *parser.ParserResult
	for _, r := range parserResultsOf(prebuildResult) {
		if r != nil && r.Path == childPath {
			childResult = r
			break
		}
	}
	if childResult == nil {
		t.Fatalf("expected prebuild result for %s", childPath)
	}
	if strings.TrimSpace(childResult.Content) == "" {
		t.Fatalf("expected merged content for %s", childPath)
	}

	if !strings.Contains(childResult.Content, "auth-user-menu-trigger") {
		t.Fatalf("expected merged content to keep auth user menu testid, got:\n%s", childResult.Content)
	}
	// Child Xpath expr uses single quotes; double-quoted markup comes from the parent shell.
	if !strings.Contains(childResult.Content, `data-anchor="choy.shell.header-actions"`) {
		t.Fatalf("expected merged content to include the parent shell header-actions anchor, got:\n%s", childResult.Content)
	}
	if !mergedComponentsSidebarProviderRe.MatchString(childResult.Content) {
		t.Fatalf("expected merged script to register SidebarProvider from parent, got:\n%s", childResult.Content)
	}
	if mergedComponentsXpathRe.MatchString(childResult.Content) {
		t.Fatalf("expected xpath placeholder to be replaced in merged content, got:\n%s", childResult.Content)
	}
}

func TestGetScriptNode_RecognizesCoreWebDefaultImportFallback(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	childParsed := parseVueResult(t, testRuntimeScope, "/virtual/modules/test/web/views/ChildView.vue", `<template><div/></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from './BaseView.vue';
import Xpath from '/virtual/modules/core/web/index';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
  components: { Xpath },
});
</script>`)
	parentParsed := parseVueResult(t, testRuntimeScope, "/virtual/modules/test/web/views/BaseView.vue", `<template><div><ParentBadge /></div></template>
<script lang="ts" _name="BaseView">
import { defineComponent } from 'vue';
import ParentBadge from './ParentBadge.vue';
import LegacyOnly from './LegacyOnly.vue';

export default defineComponent({
  name: 'BaseView',
  extends: LegacyOnly,
  components: { ParentBadge },
});
</script>`)

	scriptNode, err := b.getScriptNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	content := htmlquery.InnerText(scriptNode)

	if strings.Contains(content, "components: { Xpath }") || strings.Contains(content, "components: {Xpath}") {
		t.Fatalf("expected fallback xpath placeholder to be replaced, got:\n%s", content)
	}
	if !strings.Contains(content, "ParentBadge") {
		t.Fatalf("expected parent template import to be injected, got:\n%s", content)
	}
	if !strings.Contains(content, "import ParentBadge from '/virtual/modules/test/web/views/ParentBadge.vue';") {
		t.Fatalf("expected parent import to be appended, got:\n%s", content)
	}
}

func TestGetScriptNode_ErrorPaths(t *testing.T) {
	t.Run("returns replace error when xpath fallback cannot locate symbol", func(t *testing.T) {
		testRuntimeScope := newTestScope()
		b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

		childParsed := parseVueResult(t, testRuntimeScope, "/virtual/modules/test/web/views/ChildView.vue", `<template><div/></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from './BaseView.vue';
import Xpath from '/virtual/modules/core/web/component/xpath.vue';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
  components: { Xpath },
});
</script>`)
		parentParsed := parseVueResult(t, testRuntimeScope, "/virtual/modules/test/web/views/BaseView.vue", `<template><div><ParentBadge /></div></template>
<script lang="ts" _name="BaseView">
import { defineComponent } from 'vue';
import ParentBadge from './ParentBadge.vue';

export default defineComponent({
  name: 'BaseView',
  extends: ParentBadge,
  components: { ParentBadge },
});
</script>`)

		childParsed.VueComponentsPropertys = []*parser.PropertyNode{{
			ModuleSpecPath: "/virtual/modules/core/web/component/xpath.vue",
			ReferenceIdent: "Xpath",
			ValueText:      "MissingXpathSymbol",
			Start:          -1,
			End:            -1,
		}}

		if _, err := b.getScriptNode(childParsed, parentParsed); err == nil || !strings.Contains(err.Error(), "failed to replace xpath components for symbol MissingXpathSymbol") {
			t.Fatalf("expected xpath replacement failure, got %v", err)
		}
	})

	t.Run("returns extends rewrite error when no matching import can be found", func(t *testing.T) {
		testRuntimeScope := newTestScope()
		b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

		parsed := parseVueResult(t, testRuntimeScope, "/virtual/modules/test/web/views/ChildView.vue", `<template><div/></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from './BaseView.vue';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
});
</script>`)
		parsed.VueComponent.Extends = "/virtual/modules/ext/web/views/BaseView.vue"
		parsed.Imports = map[string]*parser.Import{}
		parsed.VueExtendsProperty.ValueText = "MissingRef.setup"

		if _, err := b.getScriptNode(parsed, nil); err == nil || !strings.Contains(err.Error(), "failed to rewrite extends import path") {
			t.Fatalf("expected extends rewrite failure, got %v", err)
		}
	})
}

func findRepoRootFromWD() (string, error) {
	wd, err := os.Getwd()
	if err != nil {
		return "", err
	}

	cur := wd
	for {
		if _, err := os.Stat(filepath.Join(cur, "go.mod")); err == nil {
			// Resolve symlinks so paths match parser/esbuild results (macOS /tmp → /private/tmp).
			if resolved, err := filepath.EvalSymlinks(cur); err == nil {
				return resolved, nil
			}
			return cur, nil
		}
		parent := filepath.Dir(cur)
		if parent == cur {
			return "", fmt.Errorf("go.mod not found from working directory %s", wd)
		}
		cur = parent
	}
}

func TestWebRuntime_NoLegacyPermissionAnyOfKeys(t *testing.T) {
	repoRoot, err := findRepoRootFromWD()
	if err != nil {
		t.Fatalf("locate repo root failed: %v", err)
	}
	webRoot := filepath.Join(repoRoot, "modules")
	legacyAnyOfPattern := regexp.MustCompile(`(?s)permission\s*:\s*\{[^\}]*?anyOf\s*:\s*\[[^\]]*(rpc:/|role:)`)

	var violations []string
	err = filepath.WalkDir(webRoot, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			name := d.Name()
			if name == "tests" || name == "test" || name == "e2e" || name == "node_modules" {
				return filepath.SkipDir
			}
			return nil
		}

		clean := filepath.ToSlash(path)
		if !strings.Contains(clean, "/web/") {
			return nil
		}
		if strings.HasSuffix(clean, ".test.ts") || strings.HasSuffix(clean, ".spec.ts") {
			return nil
		}
		if !(strings.HasSuffix(clean, ".ts") || strings.HasSuffix(clean, ".tsx") || strings.HasSuffix(clean, ".vue")) {
			return nil
		}

		data, readErr := os.ReadFile(path)
		if readErr != nil {
			return readErr
		}
		if legacyAnyOfPattern.MatchString(string(data)) {
			rel, relErr := filepath.Rel(repoRoot, path)
			if relErr != nil {
				rel = path
			}
			violations = append(violations, filepath.ToSlash(rel))
		}
		return nil
	})
	if err != nil {
		t.Fatalf("scan web runtime files failed: %v", err)
	}
	if len(violations) > 0 {
		sort.Strings(violations)
		t.Fatalf("legacy permission.anyOf key usage found in runtime web files: %v", violations)
	}
}

func TestReplaceXPathComponents_UsesStableFieldsWithoutAstNode(t *testing.T) {
	b := &WebModuleBuilder{}
	scriptContent := "components: {\n  __XPATH__\n}\n"
	xpathNode := &parser.PropertyNode{
		Line: 2,
		Text: "__XPATH__",
	}

	extendsImports := map[string]*parser.Import{
		"CompA": {ModuleSpecPath: "/virtual/a"},
		"CompB": {ModuleSpecPath: "/virtual/b"},
	}
	currentImports := map[string]*parser.Import{}

	updated, err := b.replaceXPathComponents(scriptContent, xpathNode, extendsImports, currentImports)
	if err != nil {
		t.Fatalf("replaceXPathComponents failed: %v", err)
	}

	if !strings.Contains(updated, "CompA") || !strings.Contains(updated, "CompB") {
		t.Fatalf("expected xpath replacement to inject new components, got:\n%s", updated)
	}
	if strings.Contains(updated, "__XPATH__") {
		t.Fatalf("expected xpath placeholder to be replaced, got:\n%s", updated)
	}
}

func TestReplaceXPathComponents_DeterministicComponentOrder(t *testing.T) {
	b := &WebModuleBuilder{}
	scriptContent := "components: {\n  __XPATH__\n}\n"
	xpathNode := &parser.PropertyNode{Line: 2, Text: "__XPATH__"}

	extendsImports := map[string]*parser.Import{
		"CompB": {ModuleSpecPath: "/virtual/b"},
		"CompA": {ModuleSpecPath: "/virtual/a"},
	}

	updated, err := b.replaceXPathComponents(scriptContent, xpathNode, extendsImports, map[string]*parser.Import{})
	if err != nil {
		t.Fatalf("replaceXPathComponents failed: %v", err)
	}

	if !strings.Contains(updated, "CompA,\n    CompB") {
		t.Fatalf("expected deterministic sorted component order, got:\n%s", updated)
	}
}

func TestReplaceXPathComponents_ReturnsErrorWhenXpathNodeIsNil(t *testing.T) {
	b := &WebModuleBuilder{}
	scriptContent := "components: {\n  __XPATH__\n}\n"

	extendsImports := map[string]*parser.Import{
		"CompA": {ModuleSpecPath: "/virtual/a"},
	}

	_, err := b.replaceXPathComponents(scriptContent, nil, extendsImports, map[string]*parser.Import{})
	if err == nil {
		t.Fatalf("expected error when xpath node is nil")
	}
}

func TestReplaceXPathComponents_ReturnsErrorWhenNoReplacementOccurs(t *testing.T) {
	b := &WebModuleBuilder{}
	scriptContent := "components: {\n  Xpath\n}\n"
	xpathNode := &parser.PropertyNode{Line: 2, Text: "__MISSING_SYMBOL__"}

	extendsImports := map[string]*parser.Import{
		"CompA": {ModuleSpecPath: "/virtual/a"},
	}

	_, err := b.replaceXPathComponents(scriptContent, xpathNode, extendsImports, map[string]*parser.Import{})
	if err == nil {
		t.Fatalf("expected error when xpath replacement target is not found")
	}
}

func TestReplaceXPathComponents_ReparseFallbackReplacesPropertyAssignment(t *testing.T) {
	b := &WebModuleBuilder{runtimeScope: newTestScope(), module: &meta.Module{Path: "/virtual/modules/test"}}
	scriptContent := "import { defineComponent } from 'vue';\n" +
		"import Xpath from '/virtual/modules/core/web/component/xpath.vue';\n\n" +
		"export default defineComponent({\n" +
		"  components: {\n" +
		"    Xpath: Xpath,\n" +
		"  },\n" +
		"});\n"
	xpathNode := &parser.PropertyNode{ValueText: "Xpath"}

	extendsImports := map[string]*parser.Import{
		"CompA": {ModuleSpecPath: "/virtual/a"},
	}

	updated, err := b.replaceXPathComponents(scriptContent, xpathNode, extendsImports, map[string]*parser.Import{})
	if err != nil {
		t.Fatalf("replaceXPathComponents failed: %v", err)
	}
	if !strings.Contains(updated, "CompA") {
		t.Fatalf("expected reparse fallback to inject replacement component, got:\n%s", updated)
	}
	if strings.Contains(updated, "Xpath: Xpath") {
		t.Fatalf("expected full property assignment to be replaced via reparse fallback, got:\n%s", updated)
	}
}

func TestAppendNewImports_DeterministicOrderAndNamedSorting(t *testing.T) {
	b := &WebModuleBuilder{}
	scriptContent := "import { defineComponent } from 'vue';"

	extendsImports := map[string]*parser.Import{
		"ZComp": {
			ModuleSpecPath: "/virtual/pkg/base",
			ReferenceIdent: "named",
		},
		"AComp": {
			ModuleSpecPath: "/virtual/pkg/base",
			ReferenceIdent: "named",
		},
		"BaseDefault": {
			ModuleSpecPath: "/virtual/pkg/base",
			ReferenceIdent: "default",
		},
		"Widget": {
			ModuleSpecPath: "/virtual/pkg/widgets",
			ReferenceIdent: "default",
		},
	}

	updated, err := b.appendNewImports(scriptContent, extendsImports, map[string]*parser.Import{})
	if err != nil {
		t.Fatalf("appendNewImports failed: %v", err)
	}

	expectedSuffix := "\nimport BaseDefault, { AComp, ZComp } from '/virtual/pkg/base';\nimport Widget from '/virtual/pkg/widgets';\n"
	if !strings.HasSuffix(updated, expectedSuffix) {
		t.Fatalf("expected deterministic import output, got:\n%s", updated)
	}
}

func TestTsParser_CollectsUiResourceDecls(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/route/routes.ts"
	content := `
import { defineRoute, defineAction } from '@/core/web/app/resource';

export const userListRoute = defineRoute('auth.route.user_list', {
	actions: ['auth.action.user_export'],
	requires: [{ model: 'auth.User', method: 'List' }],
  path: '/auth/users',
  meta: { pageTitle: 'User List' }
});

export const exportAction = defineAction('auth.action.user_export', {
	title: 'Export Users',
	requires: [{ kind: 'rpc', model: 'auth.User' }]
});
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDecls) != 2 {
		t.Fatalf("expected 2 ui resource decls, got %d", len(r.UiResourceDecls))
	}

	ids := []string{r.UiResourceDecls[0].ID, r.UiResourceDecls[1].ID}
	if !slices.Contains(ids, "auth.route.user_list") || !slices.Contains(ids, "auth.action.user_export") {
		t.Fatalf("unexpected ui resource ids: %v", ids)
	}

	for _, decl := range r.UiResourceDecls {
		switch decl.ID {
		case "auth.route.user_list":
			if !slices.Equal(decl.Requires, []string{"rpc:/auth.User/List"}) {
				t.Fatalf("unexpected route requires: %v", decl.Requires)
			}
			if !slices.Equal(decl.Actions, []string{"auth.action.user_export"}) {
				t.Fatalf("unexpected route actions: %v", decl.Actions)
			}
		case "auth.action.user_export":
			if !slices.Equal(decl.Requires, []string{"rpc:/auth.User/*"}) {
				t.Fatalf("unexpected action requires: %v", decl.Requires)
			}
		}
	}
}

func TestVueParser_CollectsUiResourceDeclsFromScriptSetup(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/views/UserListView.vue"
	content := `<template><div /></template>
<script setup lang="ts">
import { defineMenu, defineModelActions } from '@/core/web/app/resource';

const menus = [
	defineMenu('auth.menu.user_list', {
		title: 'User List',
		path: '/auth/users',
	})
];

const userActions = defineModelActions('auth.User', {
	entityTitle: 'User',
	titles: { delete: 'Deactivate User' },
	exclude: ['copy']
});
</script>`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDecls) != 5 {
		t.Fatalf("expected 5 ui resource decls (1 menu + 4 actions), got %d", len(r.UiResourceDecls))
	}

	declByID := make(map[string]*parser.UiResourceDecl)
	for _, decl := range r.UiResourceDecls {
		if decl == nil {
			continue
		}
		declByID[decl.ID] = decl
	}

	if _, ok := declByID["auth.menu.user_list"]; !ok {
		t.Fatalf("expected auth.menu.user_list to be collected")
	}

	expected := map[string]struct {
		requires []string
		title    string
	}{
		"auth.action.user_create":  {requires: []string{"rpc:/auth.User/Create"}, title: "Create User"},
		"auth.action.user_edit":    {requires: []string{"rpc:/auth.User/UpdateById"}, title: "Edit User"},
		"auth.action.user_delete":  {requires: []string{"rpc:/auth.User/Delete", "rpc:/auth.User/DeleteById"}, title: "Deactivate User"},
		"auth.action.user_restore": {requires: []string{"rpc:/auth.User/Restore", "rpc:/auth.User/RestoreById"}, title: "Restore User"},
	}
	for id, expectedDecl := range expected {
		decl, ok := declByID[id]
		if !ok {
			t.Fatalf("expected %s to be collected", id)
		}
		if strings.TrimSpace(decl.ParentMenu) != "" {
			t.Fatalf("expected %s parentMenu empty, got %q", id, decl.ParentMenu)
		}
		if !slices.Equal(decl.Requires, expectedDecl.requires) {
			t.Fatalf("unexpected requires for %s: %v", id, decl.Requires)
		}
		if strings.TrimSpace(decl.Title) != expectedDecl.title {
			t.Fatalf("unexpected title for %s: %q", id, decl.Title)
		}
	}

	if _, ok := declByID["auth.action.user_copy"]; ok {
		t.Fatalf("did not expect excluded action auth.action.user_copy")
	}
}

func TestVueParser_CollectsUiResourceDeclsFromScript(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/views/RouteActionView.vue"
	content := `<template><div /></template>
<script lang="ts">
import { defineRoute, defineAction } from '@/core/web/app/resource';

export const userListRoute = defineRoute('auth.route.user_list', {
	actions: ['auth.action.user_export'],
	requires: [{ model: 'auth.User', method: 'List' }],
	path: '/auth/users',
	meta: { pageTitle: 'User List' }
});

export const exportAction = defineAction('auth.action.user_export', {
	title: 'Export Users',
	requires: [{ model: 'auth.User' }]
});
</script>`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDecls) != 2 {
		t.Fatalf("expected 2 ui resource decls, got %d", len(r.UiResourceDecls))
	}

	declByID := make(map[string]*parser.UiResourceDecl)
	for _, decl := range r.UiResourceDecls {
		if decl == nil {
			continue
		}
		declByID[decl.ID] = decl
	}

	routeDecl, ok := declByID["auth.route.user_list"]
	if !ok {
		t.Fatalf("expected auth.route.user_list to be collected")
	}
	if !slices.Equal(routeDecl.Requires, []string{"rpc:/auth.User/List"}) {
		t.Fatalf("unexpected route requires: %v", routeDecl.Requires)
	}
	if !slices.Equal(routeDecl.Actions, []string{"auth.action.user_export"}) {
		t.Fatalf("unexpected route actions: %v", routeDecl.Actions)
	}

	actionDecl, ok := declByID["auth.action.user_export"]
	if !ok {
		t.Fatalf("expected auth.action.user_export to be collected")
	}
	if !slices.Equal(actionDecl.Requires, []string{"rpc:/auth.User/*"}) {
		t.Fatalf("unexpected action requires: %v", actionDecl.Requires)
	}
}

func TestTsParser_InheritsParentMenuFromNestedDefineMenuChildren(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/menu/menus.ts"
	content := `
import { defineMenu } from '@/core/web/app/resource';

export const menus = [
  defineMenu('auth.menu.root', {
    title: 'Root',
    children: [
      defineMenu('auth.menu.user_list', {
        title: 'Users',
        path: '/auth/users'
      }),
      defineMenu('auth.menu.role_list', {
        title: 'Roles',
        path: '/auth/roles',
        parentMenu: 'auth.menu.manual_override'
      }),
      defineMenu('auth.menu.profile_root', {
        title: 'Profile',
        children: [
          defineMenu('auth.menu.profile_security', {
            title: 'Security',
            path: '/auth/profile/security'
          })
        ]
      })
    ]
  })
];
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDecls) != 5 {
		t.Fatalf("expected 5 ui resource decls, got %d", len(r.UiResourceDecls))
	}

	declByID := make(map[string]*parser.UiResourceDecl)
	for _, decl := range r.UiResourceDecls {
		if decl == nil {
			continue
		}
		declByID[decl.ID] = decl
	}

	if got := strings.TrimSpace(declByID["auth.menu.root"].ParentMenu); got != "" {
		t.Fatalf("expected root parentMenu empty, got %q", got)
	}
	if got := strings.TrimSpace(declByID["auth.menu.user_list"].ParentMenu); got != "auth.menu.root" {
		t.Fatalf("expected user_list parentMenu=auth.menu.root, got %q", got)
	}
	if got := strings.TrimSpace(declByID["auth.menu.role_list"].ParentMenu); got != "auth.menu.manual_override" {
		t.Fatalf("expected explicit parentMenu to be preserved, got %q", got)
	}
	if got := strings.TrimSpace(declByID["auth.menu.profile_root"].ParentMenu); got != "auth.menu.root" {
		t.Fatalf("expected profile_root parentMenu=auth.menu.root, got %q", got)
	}
	if got := strings.TrimSpace(declByID["auth.menu.profile_security"].ParentMenu); got != "auth.menu.profile_root" {
		t.Fatalf("expected profile_security parentMenu=auth.menu.profile_root, got %q", got)
	}
}

func TestExtractUiResources_UsesInheritedParentMenuFromNestedMenus(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/menu/menus.ts"
	content := `
import { defineMenu } from '@/core/web/app/resource';

export const menus = [
  defineMenu('auth.menu.root', {
    title: 'Root',
    children: [
      defineMenu('auth.menu.user_list', {
        title: 'Users',
        path: '/auth/users',
        children: [
          defineMenu('auth.menu.user_detail', {
						title: 'User Detail'
          })
        ]
      })
    ]
  })
];
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}

	module := &meta.Module{Name: "auth"}
	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{r})
	if err != nil {
		t.Fatalf("extract ui resources failed: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("expected no warnings, got %d", len(warnings))
	}
	if len(resources) != 3 {
		t.Fatalf("expected 3 extracted resources, got %d", len(resources))
	}

	parentByName := make(map[string]string)
	for _, res := range resources {
		if res == nil {
			continue
		}
		parentByName[res.Name] = strings.TrimSpace(res.ParentResourceName)
	}

	if got := parentByName["auth.menu.root"]; got != "" {
		t.Fatalf("expected root parent empty, got %q", got)
	}
	if got := parentByName["auth.menu.user_list"]; got != "auth.menu.root" {
		t.Fatalf("expected user_list parent auth.menu.root, got %q", got)
	}
	if got := parentByName["auth.menu.user_detail"]; got != "auth.menu.user_list" {
		t.Fatalf("expected user_detail parent auth.menu.user_list, got %q", got)
	}
}

func TestTsParser_DefaultsMissingRequireMethodToWildcard(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/views/actions.ts"
	content := `
import { defineAction } from '@/core/web/app/resource';

export const actionExport = defineAction('auth.action.user_export', {
  requires: [{ model: 'auth.User' }],
	title: 'Export Users'
});
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDecls) != 1 {
		t.Fatalf("expected 1 ui resource decl, got %d", len(r.UiResourceDecls))
	}
	if !slices.Equal(r.UiResourceDecls[0].Requires, []string{"rpc:/auth.User/*"}) {
		t.Fatalf("expected missing method to normalize to wildcard require, got %v", r.UiResourceDecls[0].Requires)
	}
}

func TestTsParser_SkipsPublicRouteRequiresAuthFalse(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/route/routes.ts"
	content := `
import { defineRoute } from '@/core/web/app/resource';

export const loginRoute = defineRoute('auth.route.login', {
  path: '/login',
	meta: { requiresAuth: false, pageTitle: 'Login' }
});

export const userListRoute = defineRoute('auth.route.user_list', {
  path: '/auth/users',
	requires: [{ model: 'auth.User', method: 'Browse' }],
	meta: { requiresAuth: true, pageTitle: 'User List' }
});
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDecls) != 1 {
		t.Fatalf("expected 1 ui resource decl after skipping public route, got %d", len(r.UiResourceDecls))
	}
	if r.UiResourceDecls[0].ID != "auth.route.user_list" {
		t.Fatalf("unexpected route id: %s", r.UiResourceDecls[0].ID)
	}
}

func TestTsParser_ReportsFatalForNonLiteralResourceID(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/route/routes.ts"
	content := `
import { defineRoute } from '@/core/web/app/resource';

const routeId = 'auth.route.user_list';

export const userListRoute = defineRoute(routeId, {
  path: '/auth/users',
	meta: { pageTitle: 'User List' }
});
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDecls) != 0 {
		t.Fatalf("expected no extracted decls for non-literal id, got %d", len(r.UiResourceDecls))
	}
	if len(r.UiResourceDeclIssues) == 0 {
		t.Fatalf("expected parser issues for non-literal id")
	}
	issue := r.UiResourceDeclIssues[0]
	if issue.Severity != parser.UiResourceIssueSeverityFatal {
		t.Fatalf("expected fatal severity, got %s", issue.Severity)
	}
	if issue.Code != parser.UiResourceIssueCodeDeclIDNotLiteral {
		t.Fatalf("expected issue code %s, got %s", parser.UiResourceIssueCodeDeclIDNotLiteral, issue.Code)
	}
	if !strings.Contains(issue.Message, "string literal resource id") {
		t.Fatalf("unexpected issue message: %s", issue.Message)
	}
	if issue.Line <= 0 || issue.Column <= 0 {
		t.Fatalf("expected issue location, got line=%d col=%d", issue.Line, issue.Column)
	}

	module := &meta.Module{Name: "auth"}
	_, _, extractErr := extractUiResources(module, []*parser.ParserResult{r})
	if extractErr == nil {
		t.Fatalf("expected extractor to fail on parser fatal issue")
	}
	if !strings.Contains(extractErr.Error(), path) {
		t.Fatalf("expected error to contain source path, got: %v", extractErr)
	}
	if !strings.Contains(extractErr.Error(), string(parser.UiResourceIssueCodeDeclIDNotLiteral)) {
		t.Fatalf("expected error to contain issue code, got: %v", extractErr)
	}
}

func TestTsParser_ReportsFatalForDynamicRequires(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/views/actions.ts"
	content := `
import { defineAction } from '@/core/web/app/resource';

const req = ['rpc:/auth.User/Export'];

export const actionExport = defineAction('auth.action.user_export', {
  requires: req,
	title: 'Export Users'
});
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDeclIssues) == 0 {
		t.Fatalf("expected parser issues for dynamic requires")
	}
	var found bool
	for _, issue := range r.UiResourceDeclIssues {
		if issue.Severity == parser.UiResourceIssueSeverityFatal && issue.Code == parser.UiResourceIssueCodeDeclRequiresNotLiteral && strings.Contains(issue.Message, "requires must be an object-literal array") {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("expected fatal requires issue, got: %#v", r.UiResourceDeclIssues)
	}
}

func TestTsParser_ReportsFatalForLegacyStringRequires(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/views/actions.ts"
	content := `
import { defineAction } from '@/core/web/app/resource';

export const actionExport = defineAction('auth.action.user_export', {
  requires: ['rpc:/auth.User/Export'],
	title: 'Export Users'
});
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDeclIssues) == 0 {
		t.Fatalf("expected parser issues for legacy string requires")
	}
	var found bool
	for _, issue := range r.UiResourceDeclIssues {
		if issue.Severity == parser.UiResourceIssueSeverityFatal && issue.Code == parser.UiResourceIssueCodeDeclRequiresNotLiteral && strings.Contains(issue.Message, "requires must be an object-literal array") {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("expected fatal requires issue for legacy string syntax, got: %#v", r.UiResourceDeclIssues)
	}
}

func TestTsParser_ReportsFatalForEmptyRequireMethod(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/views/actions.ts"
	content := `
import { defineAction } from '@/core/web/app/resource';

export const actionExport = defineAction('auth.action.user_export', {
  requires: [{ model: 'auth.User', method: '' }],
	title: 'Export Users'
});
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDeclIssues) == 0 {
		t.Fatalf("expected parser issues for empty require method")
	}
	var found bool
	for _, issue := range r.UiResourceDeclIssues {
		if issue.Severity == parser.UiResourceIssueSeverityFatal && issue.Code == parser.UiResourceIssueCodeDeclRequiresNotLiteral && strings.Contains(issue.Message, "property \"method\" must not be empty") {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("expected fatal requires issue for empty method, got: %#v", r.UiResourceDeclIssues)
	}
}

func TestExtractUiResources_ExpandsModelActions(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/route/routes.ts"
	content := `
import { defineMenu, defineModelActions, defineRoute } from '@/core/web/app/resource';

export const menus = [
	defineMenu('auth.menu.user_list', {
		title: 'User List',
		path: '/auth/users',
	})
];

export const routes = [
	defineRoute('auth.route.user_list', {
		path: '/auth/users'
	})
];

export const userActions = defineModelActions('auth.User', {
	entityTitle: 'User',
	titles: { delete: 'Deactivate User' },
	exclude: ['copy']
});
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDecls) != 6 {
		t.Fatalf("expected 6 ui resource decls (1 menu + 1 route + 4 actions), got %d", len(r.UiResourceDecls))
	}

	module := &meta.Module{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "m1", Valid: true}},
		Name:      "auth",
	}
	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{r})
	if err != nil {
		t.Fatalf("extract ui resources failed: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("expected no warnings, got %d", len(warnings))
	}
	if len(resources) != 6 {
		t.Fatalf("expected 6 extracted ui resources (1 menu + 1 route + 4 actions), got %d", len(resources))
	}

	resourceIDs := []string{}
	actionCount := 0
	titleByName := map[string]string{}
	for _, v := range resources {
		resourceIDs = append(resourceIDs, v.Name)
		titleByName[v.Name] = v.Title
		if v.Type == meta.UiResourceTypeAction {
			actionCount++
		}
	}
	if actionCount != 4 {
		t.Fatalf("expected 4 action resources, got %d", actionCount)
	}
	if !slices.Contains(resourceIDs, "auth.menu.user_list") {
		t.Fatalf("expected parent menu resource present, got IDs: %v", resourceIDs)
	}

	if !slices.Contains(resourceIDs, "auth.action.user_create") ||
		!slices.Contains(resourceIDs, "auth.action.user_edit") ||
		!slices.Contains(resourceIDs, "auth.action.user_delete") ||
		!slices.Contains(resourceIDs, "auth.action.user_restore") {
		t.Fatalf("unexpected resource IDs: %v", resourceIDs)
	}
	if titleByName["auth.action.user_create"] != "Create User" ||
		titleByName["auth.action.user_edit"] != "Edit User" ||
		titleByName["auth.action.user_delete"] != "Deactivate User" ||
		titleByName["auth.action.user_restore"] != "Restore User" {
		t.Fatalf("unexpected model action titles: %#v", titleByName)
	}
}

func TestTsParser_RejectsInvalidDefineModelActionDisplayOptions(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/views/UserListView.vue"
	content := `<template><div /></template>
<script setup lang="ts">
const entityTitle = 'User';
const userActions = defineModelActions('auth.User', {
	entityTitle: entityTitle,
	titles: { create: makeTitle() }
});
</script>`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDeclIssues) == 0 {
		t.Fatalf("expected parser issues for invalid defineModelActions display options")
	}
	var hasEntityTitleIssue bool
	var hasTitlesIssue bool
	for _, issue := range r.UiResourceDeclIssues {
		if issue == nil || issue.Severity != parser.UiResourceIssueSeverityFatal {
			continue
		}
		if issue.Code == parser.UiResourceIssueCodeModelActionEntityTitleNotLiteral {
			hasEntityTitleIssue = true
		}
		if issue.Code == parser.UiResourceIssueCodeModelActionTitlesInvalid {
			hasTitlesIssue = true
		}
	}
	if !hasEntityTitleIssue || !hasTitlesIssue {
		t.Fatalf("expected UI_DECL_012 and UI_DECL_013, got %#v", r.UiResourceDeclIssues)
	}
}

func TestTsParser_AcceptsDefineModelActionTitlesWithTrailingComma(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/meta"})

	path := "/virtual/modules/meta/web/views/ModuleListView.vue"
	content := `<template><div /></template>
<script setup lang="ts">
const moduleActions = defineModelActions('meta.ModuleIndex', {
	entityTitle: 'Module Index',
	titles: {
		edit: 'Edit Module Index',
		copy: 'Copy Module Index',
		delete: 'Delete Module Index',
	},
});
</script>`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	for _, issue := range r.UiResourceDeclIssues {
		if issue != nil && issue.Code == parser.UiResourceIssueCodeModelActionTitlesInvalid {
			t.Fatalf("expected trailing comma in titles to be accepted, got issue: %#v", issue)
		}
	}

	declByID := make(map[string]*parser.UiResourceDecl, len(r.UiResourceDecls))
	for _, decl := range r.UiResourceDecls {
		if decl == nil {
			continue
		}
		declByID[decl.ID] = decl
	}

	if got := strings.TrimSpace(declByID["meta.action.module_index_edit"].Title); got != "Edit Module Index" {
		t.Fatalf("unexpected edit title: %q", got)
	}
	if got := strings.TrimSpace(declByID["meta.action.module_index_copy"].Title); got != "Copy Module Index" {
		t.Fatalf("unexpected copy title: %q", got)
	}
	if got := strings.TrimSpace(declByID["meta.action.module_index_delete"].Title); got != "Delete Module Index" {
		t.Fatalf("unexpected delete title: %q", got)
	}
}

func TestTsParser_RejectsParentMenuOutsideDefineMenu(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/route/routes.ts"
	content := `
import { defineRoute } from '@/core/web/app/resource';

export const userListRoute = defineRoute('auth.route.user_list', {
  parentMenu: 'auth.menu.user_list',
  path: '/auth/users'
});
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDeclIssues) == 0 {
		t.Fatalf("expected parser issue for legacy route parentMenu")
	}
	var found bool
	for _, issue := range r.UiResourceDeclIssues {
		if issue.Severity == parser.UiResourceIssueSeverityFatal && issue.Code == parser.UiResourceIssueCodeParentMenuOnlyForMenu {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("expected %s issue, got %#v", parser.UiResourceIssueCodeParentMenuOnlyForMenu, r.UiResourceDeclIssues)
	}
}

func TestExtractUiResourceRelations_InfersMenuRouteAndRouteActions(t *testing.T) {
	module := &meta.Module{Name: "auth"}
	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeMenu, Path: "/auth/users"},
		{ID: "auth.route.user_list", Type: parser.UiResourceTypeRoute, Path: "/auth/users", Actions: []string{"auth.action.user_create", "auth.action.user_edit"}},
		{ID: "auth.action.user_create", Type: parser.UiResourceTypeAction},
		{ID: "auth.action.user_edit", Type: parser.UiResourceTypeAction},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resources failed: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("expected no warnings, got %d", len(warnings))
	}

	menuRoutes, routeActions, err := extractUiResourceRelations(resources, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resource relations failed: %v", err)
	}
	if len(menuRoutes) != 1 {
		t.Fatalf("expected 1 menu_route relation, got %d", len(menuRoutes))
	}
	if menuRoutes[0].MenuName != "auth.menu.user_list" || menuRoutes[0].RouteName != "auth.route.user_list" {
		t.Fatalf("unexpected menu_route relation: %#v", menuRoutes[0])
	}
	if len(routeActions) != 2 {
		t.Fatalf("expected 2 route_action relations, got %d", len(routeActions))
	}
	if routeActions[0].RouteName != "auth.route.user_list" || routeActions[0].ActionName != "auth.action.user_create" {
		t.Fatalf("unexpected first route_action relation: %#v", routeActions[0])
	}
	if routeActions[1].RouteName != "auth.route.user_list" || routeActions[1].ActionName != "auth.action.user_edit" {
		t.Fatalf("unexpected second route_action relation: %#v", routeActions[1])
	}
}

func TestExtractUiResourceRelations_InfersPrefixMenuRoutes(t *testing.T) {
	module := &meta.Module{Name: "auth"}
	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "auth.menu.root", Type: parser.UiResourceTypeMenu},
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeMenu, Path: "/auth/users"},
		{ID: "auth.menu.user_admin", Type: parser.UiResourceTypeMenu, Path: "/auth/users/admin"},
		{ID: "auth.route.user_list", Type: parser.UiResourceTypeRoute, Path: "/auth/users"},
		{ID: "auth.route.user_create", Type: parser.UiResourceTypeRoute, Path: "/auth/users/new"},
		{ID: "auth.route.user_detail", Type: parser.UiResourceTypeRoute, Path: "/auth/users/:id"},
		{ID: "auth.route.user_admin", Type: parser.UiResourceTypeRoute, Path: "/auth/users/admin"},
		{ID: "auth.route.login", Type: parser.UiResourceTypeRoute, Path: "/login"},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resources failed: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("expected no warnings, got %d", len(warnings))
	}

	menuRoutes, _, err := extractUiResourceRelations(resources, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resource relations failed: %v", err)
	}

	got := map[string][]string{}
	for _, rel := range menuRoutes {
		got[rel.RouteName] = append(got[rel.RouteName], rel.MenuName)
	}
	for route, menus := range got {
		sort.Strings(menus)
		got[route] = menus
	}
	if !slices.Equal(got["auth.route.user_list"], []string{"auth.menu.user_list"}) {
		t.Fatalf("exact list route menus = %#v", got["auth.route.user_list"])
	}
	if !slices.Equal(got["auth.route.user_create"], []string{"auth.menu.user_list"}) {
		t.Fatalf("create route menus = %#v", got["auth.route.user_create"])
	}
	if !slices.Equal(got["auth.route.user_detail"], []string{"auth.menu.user_list"}) {
		t.Fatalf("detail route menus = %#v", got["auth.route.user_detail"])
	}
	if !slices.Equal(got["auth.route.user_admin"], []string{"auth.menu.user_admin", "auth.menu.user_list"}) {
		t.Fatalf("admin route should belong to both prefix menus, got %#v", got["auth.route.user_admin"])
	}
	if _, ok := got["auth.route.login"]; ok {
		t.Fatalf("login route should stay ungrouped, got %#v", got)
	}
}

func TestExtractUiResourceRelations_LinksSharedPrefixRouteToEveryMatchingMenu(t *testing.T) {
	module := &meta.Module{Name: "web"}
	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "web.menu.props_a", Type: parser.UiResourceTypeMenu, Path: "/web/property-definitions/auth"},
		{ID: "web.menu.props_b", Type: parser.UiResourceTypeMenu, Path: "/web/property-definitions/base"},
		{ID: "web.route.props_a", Type: parser.UiResourceTypeRoute, Path: "/web/property-definitions/auth"},
		{ID: "web.route.props_b", Type: parser.UiResourceTypeRoute, Path: "/web/property-definitions/base"},
		{ID: "web.route.props_shared", Type: parser.UiResourceTypeRoute, Path: "/web/property-definitions/:app/new"},
	}}

	resources, _, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resources failed: %v", err)
	}
	menuRoutes, _, err := extractUiResourceRelations(resources, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resource relations failed: %v", err)
	}
	got := map[string][]string{}
	for _, rel := range menuRoutes {
		got[rel.RouteName] = append(got[rel.RouteName], rel.MenuName)
	}
	sort.Strings(got["web.route.props_shared"])
	if !slices.Equal(got["web.route.props_shared"], []string{"web.menu.props_a", "web.menu.props_b"}) {
		t.Fatalf("shared create route menus = %#v", got["web.route.props_shared"])
	}
}

func TestExtractUiResourceRelations_AllowsTwoMenusMappingToSameRoute(t *testing.T) {
	module := &meta.Module{Name: "web"}
	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "base.menu.terminology_core", Type: parser.UiResourceTypeMenu, Path: "/web/terminology/core"},
		{ID: "web.menu.terminology_core", Type: parser.UiResourceTypeMenu, Path: "/web/terminology/core"},
		{ID: "core.route.terminology_list", Type: parser.UiResourceTypeRoute, Path: "/web/terminology/core"},
	}}

	resources, _, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resources failed: %v", err)
	}
	menuRoutes, _, err := extractUiResourceRelations(resources, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resource relations failed: %v", err)
	}
	got := make([]string, 0, len(menuRoutes))
	for _, rel := range menuRoutes {
		if rel.RouteName != "core.route.terminology_list" {
			t.Fatalf("unexpected relation: %#v", rel)
		}
		got = append(got, rel.MenuName)
	}
	sort.Strings(got)
	if !slices.Equal(got, []string{"base.menu.terminology_core", "web.menu.terminology_core"}) {
		t.Fatalf("shared path menus = %#v", got)
	}
}

func TestPersistModuleUiResources_UpdatesTitleTextOnConflict(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t)
	tenv, ok := testRuntimeScope.(*testScope)
	if !ok {
		t.Fatalf("unexpected env type")
	}
	if err := tenv.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatalf("automigrate failed: %v", err)
	}

	b := &WebModuleBuilder{runtimeScope: tenv}
	moduleID := "m_sandbox"
	first := []*meta.UiResource{{
		Name:  "sandbox.menu.root",
		Type:  meta.UiResourceTypeMenu,
		Title: "Sandbox",
	}}
	if err := b.persistModuleUiResources(moduleID, first, nil, nil); err != nil {
		t.Fatalf("first persist failed: %v", err)
	}

	titleText := []byte(`{"src":"Sandbox","module":"sandbox","scope":"web/menu/menus","kind":"literal"}`)
	second := []*meta.UiResource{{
		Name:      "sandbox.menu.root",
		Type:      meta.UiResourceTypeMenu,
		Title:     "Sandbox",
		TitleText: titleText,
	}}
	if err := b.persistModuleUiResources(moduleID, second, nil, nil); err != nil {
		t.Fatalf("second persist failed: %v", err)
	}

	var row meta.UiResource
	if err := tenv.db.Where("name = ?", "sandbox.menu.root").First(&row).Error; err != nil {
		t.Fatalf("load persisted menu failed: %v", err)
	}
	if string(row.TitleText) != string(titleText) {
		t.Fatalf("title_text = %s, want %s", row.TitleText, titleText)
	}
}

func TestPersistModuleUiResources_PersistsUiResourceRelations(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t)
	tenv, ok := testRuntimeScope.(*testScope)
	if !ok {
		t.Fatalf("unexpected env type")
	}
	if err := tenv.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatalf("automigrate failed: %v", err)
	}

	b := &WebModuleBuilder{runtimeScope: tenv}
	module := &meta.Module{BaseModel: meta.BaseModel{Id: sql.NullString{String: "m_auth", Valid: true}}, Name: "auth"}
	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeMenu, Path: "/auth/users"},
		{ID: "auth.route.user_list", Type: parser.UiResourceTypeRoute, Path: "/auth/users", Actions: []string{"auth.action.user_create"}},
		{ID: "auth.action.user_create", Type: parser.UiResourceTypeAction},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resources failed: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("expected no warnings, got %d", len(warnings))
	}
	menuRoutes, routeActions, err := extractUiResourceRelations(resources, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resource relations failed: %v", err)
	}

	if err := b.persistModuleUiResources(module.Id.String, resources, menuRoutes, routeActions); err != nil {
		t.Fatalf("persist module ui resources failed: %v", err)
	}
	stableIDs := make(map[string]string, len(resources))
	for _, r := range resources {
		if r == nil || !r.Id.Valid {
			t.Fatalf("expected in-memory ui resource Id after first persist")
		}
		stableIDs[r.Name] = r.Id.String
	}

	// Second persist uses fresh in-memory objects (empty Ids) for existing names,
	// matching hot-reload / re-extract callers.
	freshResources, freshWarnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("re-extract ui resources failed: %v", err)
	}
	if len(freshWarnings) != 0 {
		t.Fatalf("expected no warnings on re-extract, got %d", len(freshWarnings))
	}
	freshMenuRoutes, freshRouteActions, err := extractUiResourceRelations(freshResources, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("re-extract ui resource relations failed: %v", err)
	}
	if err := b.persistModuleUiResources(module.Id.String, freshResources, freshMenuRoutes, freshRouteActions); err != nil {
		t.Fatalf("persist module ui resources second time failed: %v", err)
	}
	for _, r := range freshResources {
		if r == nil || !r.Id.Valid {
			t.Fatalf("expected in-memory ui resource Id after second persist")
		}
		want, ok := stableIDs[r.Name]
		if !ok {
			t.Fatalf("unexpected ui resource %q after second persist", r.Name)
		}
		if got := r.Id.String; got != want {
			t.Fatalf("ui resource %q Id drifted after upsert: got %q want %q", r.Name, got, want)
		}
		var dbID string
		if err := tenv.db.Model(&meta.UiResource{}).Select("id").Where("name = ?", r.Name).Limit(1).Scan(&dbID).Error; err != nil {
			t.Fatalf("load db id for %q failed: %v", r.Name, err)
		}
		if dbID != want {
			t.Fatalf("ui resource %q memory Id %q does not match db Id %q", r.Name, r.Id.String, dbID)
		}
	}

	var menuRouteCount int64
	if err := tenv.db.Model(&meta.UiResourceMenuRoute{}).Count(&menuRouteCount).Error; err != nil {
		t.Fatalf("count menu_route failed: %v", err)
	}
	if menuRouteCount != 1 {
		t.Fatalf("expected 1 menu_route row, got %d", menuRouteCount)
	}

	var routeActionCount int64
	if err := tenv.db.Model(&meta.UiResourceRouteAction{}).Count(&routeActionCount).Error; err != nil {
		t.Fatalf("count route_action failed: %v", err)
	}
	if routeActionCount != 1 {
		t.Fatalf("expected 1 route_action row, got %d", routeActionCount)
	}

	rows := make([]*meta.UiResource, 0)
	if err := tenv.db.
		Where("name IN ?", []string{"auth.menu.user_list", "auth.route.user_list", "auth.action.user_create"}).
		Find(&rows).Error; err != nil {
		t.Fatalf("load ui resource rows failed: %v", err)
	}
	if len(rows) != 3 {
		t.Fatalf("expected 3 ui resource rows, got %d", len(rows))
	}

	rowByName := make(map[string]*meta.UiResource, len(rows))
	for _, row := range rows {
		if row == nil {
			continue
		}
		rowByName[row.Name] = row
	}

	menuRow := rowByName["auth.menu.user_list"]
	if menuRow == nil || !menuRow.Id.Valid {
		t.Fatalf("expected persisted menu row with id")
	}
	if menuRow.ParentPath != menuRow.Id.String+"/" {
		t.Fatalf("expected root menu parent_path %q, got %q", menuRow.Id.String+"/", menuRow.ParentPath)
	}

	routeRow := rowByName["auth.route.user_list"]
	if routeRow == nil {
		t.Fatalf("expected persisted route row")
	}
	if routeRow.ParentPath != "" {
		t.Fatalf("expected route parent_path empty, got %q", routeRow.ParentPath)
	}

	actionRow := rowByName["auth.action.user_create"]
	if actionRow == nil {
		t.Fatalf("expected persisted action row")
	}
	if actionRow.ParentPath != "" {
		t.Fatalf("expected action parent_path empty, got %q", actionRow.ParentPath)
	}
}

func TestPersistModuleUiResources_CleansModuleRowsWhenNamesEmpty(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatalf("automigrate failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	seedRows := []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_mod1", Valid: true}}, Name: "auth.menu.root", Type: meta.UiResourceTypeMenu, ModuleId: sql.NullString{String: "mod1", Valid: true}},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "route_mod1", Valid: true}}, Name: "auth.route.root", Type: meta.UiResourceTypeRoute, ModuleId: sql.NullString{String: "mod1", Valid: true}},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "action_mod1", Valid: true}}, Name: "auth.action.root", Type: meta.UiResourceTypeAction, ModuleId: sql.NullString{String: "mod1", Valid: true}},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_mod2", Valid: true}}, Name: "other.menu.root", Type: meta.UiResourceTypeMenu, ModuleId: sql.NullString{String: "mod2", Valid: true}},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "route_mod2", Valid: true}}, Name: "other.route.root", Type: meta.UiResourceTypeRoute, ModuleId: sql.NullString{String: "mod2", Valid: true}},
	}
	for _, row := range seedRows {
		if err := testRuntimeScope.db.Create(row).Error; err != nil {
			t.Fatalf("seed ui resource %s: %v", row.Name, err)
		}
	}
	if err := testRuntimeScope.db.Create(&meta.UiResourceMenuRoute{
		MenuUiResourceId:  sql.NullString{String: "menu_mod1", Valid: true},
		RouteUiResourceId: sql.NullString{String: "route_mod1", Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed mod1 menu route: %v", err)
	}
	if err := testRuntimeScope.db.Create(&meta.UiResourceRouteAction{
		RouteUiResourceId:  sql.NullString{String: "route_mod1", Valid: true},
		ActionUiResourceId: sql.NullString{String: "action_mod1", Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed mod1 route action: %v", err)
	}
	if err := testRuntimeScope.db.Create(&meta.UiResourceMenuRoute{
		MenuUiResourceId:  sql.NullString{String: "menu_mod2", Valid: true},
		RouteUiResourceId: sql.NullString{String: "route_mod2", Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed mod2 menu route: %v", err)
	}

	if err := b.persistModuleUiResources("mod1", nil, nil, nil); err != nil {
		t.Fatalf("persistModuleUiResources cleanup failed: %v", err)
	}

	var mod1Count int64
	if err := testRuntimeScope.db.Model(&meta.UiResource{}).Where("module_id = ?", "mod1").Count(&mod1Count).Error; err != nil {
		t.Fatalf("count mod1 ui resources failed: %v", err)
	}
	if mod1Count != 0 {
		t.Fatalf("expected mod1 resources to be deleted, got %d", mod1Count)
	}

	var mod2Count int64
	if err := testRuntimeScope.db.Model(&meta.UiResource{}).Where("module_id = ?", "mod2").Count(&mod2Count).Error; err != nil {
		t.Fatalf("count mod2 ui resources failed: %v", err)
	}
	if mod2Count != 2 {
		t.Fatalf("expected mod2 resources to remain, got %d", mod2Count)
	}

	var menuRoutes []meta.UiResourceMenuRoute
	if err := testRuntimeScope.db.Order("menu_ui_resource_id").Find(&menuRoutes).Error; err != nil {
		t.Fatalf("query menu routes failed: %v", err)
	}
	if len(menuRoutes) != 1 || menuRoutes[0].MenuUiResourceId.String != "menu_mod2" {
		t.Fatalf("expected only unrelated menu route to remain, got %#v", menuRoutes)
	}

	var routeActions []meta.UiResourceRouteAction
	if err := testRuntimeScope.db.Find(&routeActions).Error; err != nil {
		t.Fatalf("query route actions failed: %v", err)
	}
	if len(routeActions) != 0 {
		t.Fatalf("expected mod1 route actions to be deleted, got %#v", routeActions)
	}

	if err := b.persistModuleUiResources("   ", []*meta.UiResource{{Name: "ignored"}}, nil, nil); err != nil {
		t.Fatalf("blank module id fast path failed: %v", err)
	}
	if err := b.persistModuleUiResources("mod1", []*meta.UiResource{{Name: "   "}}, nil, nil); err != nil {
		t.Fatalf("blank resource name cleanup failed: %v", err)
	}
}

func TestBuildUiResourceParentPathByName(t *testing.T) {
	t.Run("builds nested paths and falls back for missing parent", func(t *testing.T) {
		paths, err := buildUiResourceParentPathByName(
			map[string]string{"root": "menu_root", "child": "menu_child", "orphan": "menu_orphan"},
			map[string]string{"root": "", "child": "root", "orphan": "missing"},
		)
		if err != nil {
			t.Fatalf("buildUiResourceParentPathByName returned error: %v", err)
		}
		if paths["root"] != "menu_root/" {
			t.Fatalf("expected root path, got %q", paths["root"])
		}
		if paths["child"] != "menu_root/menu_child/" {
			t.Fatalf("expected nested child path, got %q", paths["child"])
		}
		if paths["orphan"] != "menu_orphan/" {
			t.Fatalf("expected missing parent to fall back to root path, got %q", paths["orphan"])
		}
	})

	t.Run("detects parent cycles", func(t *testing.T) {
		_, err := buildUiResourceParentPathByName(
			map[string]string{"a": "id_a", "b": "id_b"},
			map[string]string{"a": "b", "b": "a"},
		)
		if err == nil || !strings.Contains(err.Error(), "parent cycle detected") {
			t.Fatalf("expected cycle error, got %v", err)
		}
	})

	t.Run("fails when resource id is missing", func(t *testing.T) {
		_, err := buildUiResourceParentPathByName(
			map[string]string{"broken": "   "},
			map[string]string{"broken": ""},
		)
		if err == nil || !strings.Contains(err.Error(), "id not found") {
			t.Fatalf("expected missing id error, got %v", err)
		}
	})
}

func TestPersist_IntegratesUiResourcesComponentsAndWarnings(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	var logs bytes.Buffer
	testRuntimeScope.log = slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelWarn}))
	if err := testRuntimeScope.db.AutoMigrate(&meta.Component{}, &meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}, &meta.Model{}, &meta.Service{}); err != nil {
		t.Fatalf("automigrate failed: %v", err)
	}
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := testRuntimeScope.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatalf("automigrate auth_role_ui_resource failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	if err := testRuntimeScope.db.Create(&meta.Model{
		BaseModel:   meta.BaseModel{Id: sql.NullString{String: "model_lead", Valid: true}},
		Application: "crm",
		Name:        "Lead",
		Path:        "/virtual/modules/crm/models/lead.ts",
	}).Error; err != nil {
		t.Fatalf("seed model failed: %v", err)
	}
	if err := testRuntimeScope.db.Create(&meta.Service{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "svc_read", Valid: true}},
		ModelId:   sql.NullString{String: "model_lead", Valid: true},
		Name:      "Read",
	}).Error; err != nil {
		t.Fatalf("seed service failed: %v", err)
	}
	if err := testRuntimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role_user", "base.user").Error; err != nil {
		t.Fatalf("seed auth_role failed: %v", err)
	}

	mod := &meta.Module{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "mod_auth", Valid: true}},
		Name:      "auth",
		Path:      "/virtual/modules/auth",
	}
	insidePath := filepath.Join(mod.Path, "web", "views", "DashboardView.vue")
	outsidePath := "/virtual/modules/other/web/views/ForeignView.vue"
	buildResult := withParserResults(
		&module.BuildResult{Module: mod},
		&parser.ParserResult{
			Path: insidePath,
			VueComponent: &meta.Component{
				Name: "DashboardView",
				Path: insidePath,
			},
			UiResourceDecls: []*parser.UiResourceDecl{
				{ID: "auth.menu.dashboard", Type: parser.UiResourceTypeMenu, Path: "/auth/dashboard", DefaultRoles: []string{"base.user"}},
				{ID: "auth.route.dashboard", Type: parser.UiResourceTypeRoute, Path: "/auth/dashboard", Actions: []string{"auth.action.dashboard_read"}},
				{ID: "auth.action.dashboard_read", Type: parser.UiResourceTypeAction, Requires: []string{"rpc:/crm.Lead/read"}},
			},
			UiResourceDeclIssues: []*parser.UiResourceDeclIssue{{
				Severity:   parser.UiResourceIssueSeverityWarning,
				Code:       parser.UiResourceIssueCodeDeclIDNamingSuggested,
				Factory:    "defineRoute",
				ResourceID: "auth.route.dashboard",
				Message:    "prefer module-scoped route ids",
				SourcePath: insidePath,
				Line:       12,
				Column:     4,
			}},
		},
		&parser.ParserResult{
			Path: outsidePath,
			VueComponent: &meta.Component{
				Name: "ForeignView",
				Path: outsidePath,
			},
		},
	)

	if err := b.persist(buildResult); err != nil {
		t.Fatalf("persist returned error: %v", err)
	}

	if len(mod.Components) != 1 || mod.Components[0].Path != insidePath {
		t.Fatalf("expected only in-module component to be collected, got %#v", mod.Components)
	}
	if len(mod.UiResources) != 3 {
		t.Fatalf("expected 3 ui resources on module, got %d", len(mod.UiResources))
	}

	var componentRows []*meta.Component
	if err := testRuntimeScope.db.Where("module_id = ?", mod.Id.String).Find(&componentRows).Error; err != nil {
		t.Fatalf("query components failed: %v", err)
	}
	if len(componentRows) != 1 || componentRows[0].Path != insidePath {
		t.Fatalf("expected one persisted in-module component, got %#v", componentRows)
	}

	uiRows := make([]*meta.UiResource, 0)
	if err := testRuntimeScope.db.Where("module_id = ?", mod.Id.String).Order("name").Find(&uiRows).Error; err != nil {
		t.Fatalf("query ui resources failed: %v", err)
	}
	if len(uiRows) != 3 {
		t.Fatalf("expected 3 persisted ui resources, got %#v", uiRows)
	}
	uiByName := make(map[string]*meta.UiResource, len(uiRows))
	for _, row := range uiRows {
		uiByName[row.Name] = row
	}
	if uiByName["auth.menu.dashboard"] == nil || uiByName["auth.menu.dashboard"].ParentPath == "" {
		t.Fatalf("expected menu row with root parent path, got %#v", uiByName["auth.menu.dashboard"])
	}

	var menuRouteCount int64
	if err := testRuntimeScope.db.Model(&meta.UiResourceMenuRoute{}).Count(&menuRouteCount).Error; err != nil {
		t.Fatalf("count menu routes failed: %v", err)
	}
	if menuRouteCount != 1 {
		t.Fatalf("expected 1 menu route, got %d", menuRouteCount)
	}

	var routeActionCount int64
	if err := testRuntimeScope.db.Model(&meta.UiResourceRouteAction{}).Count(&routeActionCount).Error; err != nil {
		t.Fatalf("count route actions failed: %v", err)
	}
	if routeActionCount != 1 {
		t.Fatalf("expected 1 route action, got %d", routeActionCount)
	}

	var grants []roleUiResourceGrantRow
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Find(&grants).Error; err != nil {
		t.Fatalf("query default role grants failed: %v", err)
	}
	if len(grants) != 1 || grants[0].RoleId.String != "role_user" {
		t.Fatalf("expected one default role grant for base.user, got %#v", grants)
	}

	logOutput := logs.String()
	if !strings.Contains(logOutput, "ui resource validation warning") || !strings.Contains(logOutput, string(parser.UiResourceIssueCodeDeclIDNamingSuggested)) {
		t.Fatalf("expected warning log to include code, got %q", logOutput)
	}
}

func TestPersist_DeduplicatesSymlinkAliasComponents(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.Component{}, &meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatalf("automigrate components failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	realRoot := filepath.Join(t.TempDir(), "real")
	moduleRealRoot := filepath.Join(realRoot, "modules", "auth")
	realComponentPath := filepath.Join(moduleRealRoot, "web", "views", "DashboardView.vue")
	if err := os.MkdirAll(filepath.Dir(realComponentPath), 0o755); err != nil {
		t.Fatalf("mkdir real component directory: %v", err)
	}
	if err := os.WriteFile(realComponentPath, []byte("<template><div/></template>\n"), 0o644); err != nil {
		t.Fatalf("write real component file: %v", err)
	}

	aliasRoot := filepath.Join(t.TempDir(), "alias")
	if err := os.Symlink(realRoot, aliasRoot); err != nil {
		t.Skipf("symlink not supported in this environment: %v", err)
	}
	moduleAliasRoot := filepath.Join(aliasRoot, "modules", "auth")
	aliasComponentPath := filepath.Join(moduleAliasRoot, "web", "views", "DashboardView.vue")

	mod := &meta.Module{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "mod_auth_symlink", Valid: true}},
		Name:      "auth",
		Path:      moduleAliasRoot,
	}
	buildResult := withParserResults(
		&module.BuildResult{Module: mod},
		&parser.ParserResult{Path: realComponentPath, VueComponent: &meta.Component{Name: "DashboardView", Path: realComponentPath}},
		&parser.ParserResult{Path: aliasComponentPath, VueComponent: &meta.Component{Name: "DashboardView", Path: aliasComponentPath}},
	)

	if err := b.persist(buildResult); err != nil {
		t.Fatalf("persist returned error: %v", err)
	}

	wantPath := normalizeWebBuilderPath(realComponentPath)
	if len(mod.Components) != 1 {
		t.Fatalf("expected one deduplicated component, got %#v", mod.Components)
	}
	if mod.Components[0].Path != wantPath {
		t.Fatalf("expected normalized persisted component path %q, got %q", wantPath, mod.Components[0].Path)
	}

	var componentRows []*meta.Component
	if err := testRuntimeScope.db.Where("module_id = ?", mod.Id.String).Find(&componentRows).Error; err != nil {
		t.Fatalf("query persisted components failed: %v", err)
	}
	if len(componentRows) != 1 || componentRows[0].Path != wantPath {
		t.Fatalf("expected one normalized persisted component row, got %#v", componentRows)
	}
}

func TestExtractUiResources_DuplicateWithoutOverrideFails(t *testing.T) {
	module := &meta.Module{Name: "auth"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeMenu, Title: "User List"},
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeMenu, Title: "Users"},
	}}

	_, _, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err == nil {
		t.Fatalf("expected duplicate id error")
	}
	if !strings.Contains(err.Error(), "[UI_VAL_002]") {
		t.Fatalf("expected diagnostic code UI_VAL_002, got: %v", err)
	}
}

func TestExtractUiResources_DuplicateEquivalentDeclsAreDeduped(t *testing.T) {
	module := &meta.Module{Name: "auth"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{
			ID:         "auth.action.session_create",
			Type:       parser.UiResourceTypeAction,
			Requires:   []string{"rpc:/auth.Session/Create"},
			SourcePath: "/modules/auth/web/views/SessionListView.vue",
			SourceLine: 10,
		},
		{
			ID:         "auth.action.session_create",
			Type:       parser.UiResourceTypeAction,
			Requires:   []string{"rpc:/auth.Session/Create"},
			SourcePath: "/modules/auth/web/views/SessionFormView.vue",
			SourceLine: 35,
		},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("expected equivalent duplicates to be deduped, got error: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("expected no warnings, got %d", len(warnings))
	}
	if len(resources) != 1 {
		t.Fatalf("expected 1 deduped resource, got %d", len(resources))
	}
	if resources[0].Name != "auth.action.session_create" {
		t.Fatalf("unexpected deduped resource: %s", resources[0].Name)
	}
}

func TestExtractUiResources_DuplicateModelActionsWithDifferentTitleTextScopesAreDeduped(t *testing.T) {
	module := &meta.Module{Name: "base"}

	listTitleText := &meta.TermReference{
		Key:    "list-key",
		Module: "base",
		Scope:  "web/views/CountryListView",
		Src:    "Create Country",
		Kind:   "literal",
	}
	formTitleText := &meta.TermReference{
		Key:    "form-key",
		Module: "base",
		Scope:  "web/views/CountryFormView",
		Src:    "Create Country",
		Kind:   "literal",
	}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{
			ID:         "base.action.country_create",
			Type:       parser.UiResourceTypeAction,
			Title:      "Create Country",
			TitleText:  listTitleText,
			Requires:   []string{"rpc:/base.Country/Create"},
			SourcePath: "/modules/base/web/views/CountryListView.vue",
			SourceLine: 20,
		},
		{
			ID:         "base.action.country_create",
			Type:       parser.UiResourceTypeAction,
			Title:      "Create Country",
			TitleText:  formTitleText,
			Requires:   []string{"rpc:/base.Country/Create"},
			SourcePath: "/modules/base/web/views/CountryFormView.vue",
			SourceLine: 26,
		},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("expected scope-only TitleText duplicates to be deduped, got error: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("expected no warnings, got %d", len(warnings))
	}
	if len(resources) != 1 {
		t.Fatalf("expected 1 deduped resource, got %d", len(resources))
	}
	if resources[0].Name != "base.action.country_create" {
		t.Fatalf("unexpected deduped resource: %s", resources[0].Name)
	}
	if len(resources[0].TitleText) == 0 {
		t.Fatal("expected TitleText to be preserved on deduped resource")
	}
}

func TestWebBuilder_IntegratesCrossFileDuplicateModelActionsFromVue(t *testing.T) {
	tmpDir := t.TempDir()
	modulesPath := filepath.Join(tmpDir, "modules")
	distPath := filepath.Join(tmpDir, "dist")
	modulePath := filepath.Join(modulesPath, "auth")
	viewsPath := filepath.Join(modulePath, "web", "views")
	entryPoint := filepath.Join(modulePath, "web", "index.ts")

	mustMkdirAll := func(path string) {
		t.Helper()
		if err := os.MkdirAll(path, 0755); err != nil {
			t.Fatalf("mkdir failed: %v", err)
		}
	}

	mustWrite := func(path string, content string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(content), 0644); err != nil {
			t.Fatalf("write file failed: %v", err)
		}
	}

	mustMkdirAll(modulesPath)
	mustMkdirAll(viewsPath)
	mustMkdirAll(distPath)

	mustWrite(filepath.Join(modulesPath, "tsconfig.json"), `{
	"compilerOptions": {
		"target": "ES2020",
		"module": "ESNext",
		"moduleResolution": "bundler",
		"baseUrl": ".",
		"paths": {
			"@/*": ["*"]
		}
	}
}`)

	mustWrite(entryPoint, `import './views/SessionListView.vue';
import './views/SessionFormView.vue';

export default {
	mount() {}
};
`)

	mustWrite(filepath.Join(viewsPath, "SessionListView.vue"), `<template><div>list</div></template>
<script setup lang="ts">
const listActions = defineModelActions('auth.Session', {
	exclude: ['create', 'edit', 'delete', 'restore']
});
</script>
`)

	mustWrite(filepath.Join(viewsPath, "SessionFormView.vue"), `<template><div>form</div></template>
<script setup lang="ts">
const formActions = defineModelActions('auth.Session', {
	exclude: ['create', 'edit', 'delete', 'restore']
});
</script>
`)

	testRuntimeScope := newTestScopeWithDB(t)
	tenv, ok := testRuntimeScope.(*testScope)
	if !ok {
		t.Fatalf("unexpected env type")
	}
	tenv.cfg = &config.Config{
		ModulesPath: modulesPath,
		DistPath:    distPath,
		Compile:     config.NewDefaultCompileConfig(),
		Server:      config.NewDefaultServerConfig(),
		FrontendEnv: map[string]any{},
		BackendEnv:  map[string]any{},
		Log:         config.NewDefaultLogConfig(),
		Db:          config.NewDefaultDbConfig(),
		Auth:        config.NewDefaultAuthConfig(),
		Task:        config.NewDefaultTaskConfig(),
	}

	if err := tenv.db.AutoMigrate(&meta.Module{}, &meta.Application{}, &meta.Component{}, &meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatalf("automigrate failed: %v", err)
	}

	module := &meta.Module{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "m_auth_builder", Valid: true}},
		Name:      "auth",
		Path:      modulePath,
		Status:    meta.Installed,
	}

	prebuildPlugin := defaultesbplugins.NewWebPrebuildPlugin(tenv, module, entryPoint)
	buildPlugin := defaultesbplugins.NewWebPrebuildPlugin(tenv, module, entryPoint)
	b := NewWebBuilder(
		tenv,
		nil,
		module,
		entryPoint,
		WithPublishDist(false),
		WithPrebuildPlugin(prebuildPlugin),
		WithBuildPlugin(buildPlugin),
	)

	buildResult, err := b.Build()
	if err != nil {
		t.Fatalf("builder build failed: %v", err)
	}
	if buildResult == nil {
		t.Fatalf("expected non-nil build result")
	}

	var count int64
	if err := tenv.db.
		Table("meta_ui_resource").
		Where("name = ? AND type = ?", "auth.action.session_copy", "ACTION").
		Count(&count).Error; err != nil {
		t.Fatalf("count ACTION rows failed: %v", err)
	}
	if count != 1 {
		t.Fatalf("expected exactly 1 persisted ACTION row for duplicated model-actions copy id, got %d", count)
	}
}

func TestWebBuilder_IntegratesCrossFileConflictingRouteActionsFromVueFailsUIVal002(t *testing.T) {
	tmpDir := t.TempDir()
	modulesPath := filepath.Join(tmpDir, "modules")
	distPath := filepath.Join(tmpDir, "dist")
	modulePath := filepath.Join(modulesPath, "auth")
	viewsPath := filepath.Join(modulePath, "web", "views")
	entryPoint := filepath.Join(modulePath, "web", "index.ts")

	mustMkdirAll := func(path string) {
		t.Helper()
		if err := os.MkdirAll(path, 0755); err != nil {
			t.Fatalf("mkdir failed: %v", err)
		}
	}

	mustWrite := func(path string, content string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(content), 0644); err != nil {
			t.Fatalf("write file failed: %v", err)
		}
	}

	mustMkdirAll(modulesPath)
	mustMkdirAll(viewsPath)
	mustMkdirAll(distPath)

	mustWrite(filepath.Join(modulesPath, "tsconfig.json"), `{
	"compilerOptions": {
		"target": "ES2020",
		"module": "ESNext",
		"moduleResolution": "bundler",
		"baseUrl": ".",
		"paths": {
			"@/*": ["*"]
		}
	}
}`)

	mustWrite(entryPoint, `import './views/SessionListView.vue';
import './views/SessionFormView.vue';

export default {
	mount() {}
};
`)

	mustWrite(filepath.Join(viewsPath, "SessionListView.vue"), `<template><div>list</div></template>
<script setup lang="ts">
const listRoute = defineRoute('auth.route.session_list', {
	path: '/auth/sessions',
	actions: ['auth.action.session_copy']
});
</script>
`)

	mustWrite(filepath.Join(viewsPath, "SessionFormView.vue"), `<template><div>form</div></template>
<script setup lang="ts">
const formRoute = defineRoute('auth.route.session_list', {
	path: '/auth/sessions',
	actions: ['auth.action.session_delete']
});
</script>
`)

	testRuntimeScope := newTestScopeWithDB(t)
	tenv, ok := testRuntimeScope.(*testScope)
	if !ok {
		t.Fatalf("unexpected env type")
	}
	tenv.cfg = &config.Config{
		ModulesPath: modulesPath,
		DistPath:    distPath,
		Compile:     config.NewDefaultCompileConfig(),
		Server:      config.NewDefaultServerConfig(),
		FrontendEnv: map[string]any{},
		BackendEnv:  map[string]any{},
		Log:         config.NewDefaultLogConfig(),
		Db:          config.NewDefaultDbConfig(),
		Auth:        config.NewDefaultAuthConfig(),
		Task:        config.NewDefaultTaskConfig(),
	}

	if err := tenv.db.AutoMigrate(&meta.Module{}, &meta.Application{}, &meta.Component{}, &meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatalf("automigrate failed: %v", err)
	}

	module := &meta.Module{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "m_auth_conflict", Valid: true}},
		Name:      "auth",
		Path:      modulePath,
		Status:    meta.Installed,
	}

	prebuildPlugin := defaultesbplugins.NewWebPrebuildPlugin(tenv, module, entryPoint)
	buildPlugin := defaultesbplugins.NewWebPrebuildPlugin(tenv, module, entryPoint)
	b := NewWebBuilder(
		tenv,
		nil,
		module,
		entryPoint,
		WithPublishDist(false),
		WithPrebuildPlugin(prebuildPlugin),
		WithBuildPlugin(buildPlugin),
	)

	_, err := b.Build()
	if err == nil {
		t.Fatalf("expected build to fail with UI_VAL_002 for conflicting duplicate model actions")
	}
	if !strings.Contains(err.Error(), "[UI_VAL_002]") {
		t.Fatalf("expected UI_VAL_002 in error, got: %v", err)
	}
	if !strings.Contains(err.Error(), "auth.route.session_list") {
		t.Fatalf("expected conflicting route id in error, got: %v", err)
	}
}

func TestExtractUiResources_DiagnosticIncludesLocationAndHintForDuplicate(t *testing.T) {
	module := &meta.Module{Name: "auth"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeMenu, Title: "User List", SourcePath: "/modules/auth/web/menu/menus.ts", SourceLine: 12, SourceColumn: 5},
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeMenu, Title: "Users", SourcePath: "/modules/auth/web/menu/override.ts", SourceLine: 20, SourceColumn: 9},
	}}

	_, _, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err == nil {
		t.Fatalf("expected duplicate id error")
	}
	msg := err.Error()
	if !strings.Contains(msg, "[UI_VAL_002]") {
		t.Fatalf("expected rule code in diagnostic, got: %s", msg)
	}
	if !strings.Contains(msg, "/modules/auth/web/menu/override.ts:20:9") {
		t.Fatalf("expected source location in diagnostic, got: %s", msg)
	}
	if !strings.Contains(msg, "hint:") {
		t.Fatalf("expected remediation hint in diagnostic, got: %s", msg)
	}
}

func TestTsParser_WarnsForNonRecommendedResourceIDNaming(t *testing.T) {
	testRuntimeScope := newTestScope()
	p := defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Path: "/virtual/modules/auth"})

	path := "/virtual/modules/auth/web/route/routes.ts"
	content := `
import { defineRoute } from '@/core/web/app/resource';

export const userListRoute = defineRoute('UserList', {
  path: '/auth/users',
	meta: { pageTitle: 'User List' }
});
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.UiResourceDecls) != 1 {
		t.Fatalf("expected 1 ui resource decl, got %d", len(r.UiResourceDecls))
	}
	if len(r.UiResourceDeclIssues) == 0 {
		t.Fatalf("expected parser warning for non-recommended id naming")
	}
	issue := r.UiResourceDeclIssues[0]
	if issue.Severity != parser.UiResourceIssueSeverityWarning {
		t.Fatalf("expected warning severity, got %s", issue.Severity)
	}
	if issue.Code != parser.UiResourceIssueCodeDeclIDNamingSuggested {
		t.Fatalf("expected issue code %s, got %s", parser.UiResourceIssueCodeDeclIDNamingSuggested, issue.Code)
	}
	if !strings.Contains(issue.Message, "recommended naming form") {
		t.Fatalf("unexpected issue message: %s", issue.Message)
	}

	resources, warnings, err := extractUiResources(&meta.Module{Name: "auth"}, []*parser.ParserResult{r})
	if err != nil {
		t.Fatalf("expected extractor to accept non-recommended id naming, got: %v", err)
	}
	if len(resources) != 1 {
		t.Fatalf("expected 1 resource, got %d", len(resources))
	}
	if len(warnings) == 0 {
		t.Fatalf("expected propagated warning")
	}
	if warnings[0].code != string(parser.UiResourceIssueCodeDeclIDNamingSuggested) {
		t.Fatalf("expected warning code %s, got %s", parser.UiResourceIssueCodeDeclIDNamingSuggested, warnings[0].code)
	}
}

func TestExtractUiResources_OverrideTypeChangeFails(t *testing.T) {
	module := &meta.Module{Name: "auth"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeMenu},
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeRoute, Override: true},
	}}

	_, _, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err == nil {
		t.Fatalf("expected override type change error")
	}
}

func TestExtractUiResources_OverrideSameIdentityPasses(t *testing.T) {
	module := &meta.Module{Name: "auth"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeMenu, Title: "A", Sequence: 10},
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeMenu, Title: "B", Sequence: 20, Override: true},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("expected override with same identity to pass, got: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("expected no warnings, got %d", len(warnings))
	}
	if len(resources) != 1 {
		t.Fatalf("expected 1 resource, got %d", len(resources))
	}
	if resources[0].Title != "B" || resources[0].Sequence != 20 {
		t.Fatalf("expected overridden fields to take effect, got title=%q sequence=%d", resources[0].Title, resources[0].Sequence)
	}
}

func TestExtractUiResources_DanglingParentWarnsAndFallsBack(t *testing.T) {
	module := &meta.Module{Name: "auth"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "auth.route.user_list", Type: parser.UiResourceTypeRoute, Path: "/auth/users"},
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeMenu, Path: "/auth/users", ParentMenu: "auth.menu.missing"},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resources failed: %v", err)
	}
	if len(warnings) == 0 {
		t.Fatalf("expected dangling parent warning")
	}
	if !strings.Contains(warnings[0].message, "[UI_VAL_005]") {
		t.Fatalf("expected warning code UI_VAL_005, got: %s", warnings[0].message)
	}
	if warnings[0].code != "UI_VAL_005" {
		t.Fatalf("expected structured warning code UI_VAL_005, got: %s", warnings[0].code)
	}
	if strings.TrimSpace(warnings[0].hint) == "" {
		t.Fatalf("expected structured warning hint")
	}
	if !strings.Contains(warnings[0].message, "hint:") {
		t.Fatalf("expected warning hint in message, got: %s", warnings[0].message)
	}
	if len(resources) != 2 {
		t.Fatalf("expected 2 resources, got %d", len(resources))
	}
	for _, r := range resources {
		if r.Name == "auth.menu.user_list" && r.ParentResourceName != "" {
			t.Fatalf("expected dangling parent to be cleared, got %q", r.ParentResourceName)
		}
	}
}

func TestExtractUiResources_RouteMissingRequiresWarns(t *testing.T) {
	module := &meta.Module{Name: "base"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{
			ID:       "base.route.company_list",
			Type:     parser.UiResourceTypeRoute,
			Path:     "/base/companies",
			PageKind: "collection",
			Model:    "base.Company",
		},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resources failed: %v", err)
	}
	if len(resources) != 1 {
		t.Fatalf("expected 1 resource, got %d", len(resources))
	}
	if len(warnings) == 0 {
		t.Fatalf("expected UI_VAL_010 warning")
	}
	if warnings[0].code != "UI_VAL_010" {
		t.Fatalf("expected UI_VAL_010, got %s", warnings[0].code)
	}
	if !strings.Contains(warnings[0].message, "[UI_VAL_010]") {
		t.Fatalf("expected UI_VAL_010 in message, got: %s", warnings[0].message)
	}
}

func TestExtractUiResources_ParserWarningCarriesCodeAndHint(t *testing.T) {
	module := &meta.Module{Name: "auth"}

	pr := &parser.ParserResult{
		UiResourceDecls: []*parser.UiResourceDecl{
			{ID: "auth.route.user_list", Type: parser.UiResourceTypeRoute, SourcePath: "/modules/auth/web/route/routes.ts", SourceLine: 10, SourceColumn: 2},
		},
		UiResourceDeclIssues: []*parser.UiResourceDeclIssue{
			{
				Severity:   parser.UiResourceIssueSeverityWarning,
				Code:       parser.UiResourceIssueCodeDeclRequiresNotLiteral,
				Factory:    "defineRoute",
				ResourceID: "auth.route.user_list",
				Message:    "requires must be an object-literal array like [{ model: 'auth.User' }] or [{ model: 'auth.User', method: 'Browse' }]",
				SourcePath: "/modules/auth/web/route/routes.ts",
				Line:       11,
				Column:     6,
			},
		},
	}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resources failed: %v", err)
	}
	if len(resources) != 1 {
		t.Fatalf("expected 1 resource, got %d", len(resources))
	}
	if len(warnings) == 0 {
		t.Fatalf("expected parser warning to be propagated")
	}
	if warnings[0].code != string(parser.UiResourceIssueCodeDeclRequiresNotLiteral) {
		t.Fatalf("expected warning code %s, got %s", parser.UiResourceIssueCodeDeclRequiresNotLiteral, warnings[0].code)
	}
	if strings.TrimSpace(warnings[0].hint) == "" {
		t.Fatalf("expected propagated warning hint")
	}
	if !strings.Contains(warnings[0].message, "hint:") {
		t.Fatalf("expected warning message to include hint, got: %s", warnings[0].message)
	}
}

func TestExtractUiResources_MenuPathMustMatchRoute(t *testing.T) {
	module := &meta.Module{Name: "auth"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "auth.route.user_list", Type: parser.UiResourceTypeRoute, Path: "/auth/users"},
		{ID: "auth.menu.user_list", Type: parser.UiResourceTypeMenu, Path: "/auth/unknown"},
	}}

	_, _, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err == nil {
		t.Fatalf("expected menu path mismatch error")
	}
	if !strings.Contains(err.Error(), "[UI_VAL_006]") {
		t.Fatalf("expected UI_VAL_006 in error, got: %v", err)
	}
}

func TestExtractUiResources_ExternalLeafMenuDoesNotRequireRouteMatch(t *testing.T) {
	module := &meta.Module{Name: "auth"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "auth.menu.docs", Type: parser.UiResourceTypeMenu, Path: "https://docs.choysum.example"},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("expected external leaf menu to pass, got error: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("expected no warnings, got %d", len(warnings))
	}
	if len(resources) != 1 {
		t.Fatalf("expected 1 resource, got %d", len(resources))
	}
}

func TestExtractUiResources_ActionWithRequiresCanDeclareDefaultRoles(t *testing.T) {
	module := &meta.Module{Name: "auth"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{
			ID:           "auth.action.user_export",
			Type:         parser.UiResourceTypeAction,
			Requires:     []string{"rpc:/auth.User/Export"},
			DefaultRoles: []string{"base.user"},
		},
	}}

	resources, _, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("expected action with requires and defaultRoles to pass, got %v", err)
	}
	if len(resources) != 1 {
		t.Fatalf("expected 1 resource, got %d", len(resources))
	}
}

func TestExtractUiResources_ActionWithoutRequiresCanDeclareDefaultRoles(t *testing.T) {
	module := &meta.Module{Name: "auth"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{
			ID:           "auth.action.user_tour",
			Type:         parser.UiResourceTypeAction,
			Requires:     []string{},
			DefaultRoles: []string{"base.user"},
		},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("expected action defaultRoles without requires to pass, got: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("expected no warnings, got %d", len(warnings))
	}
	if len(resources) != 1 {
		t.Fatalf("expected 1 resource, got %d", len(resources))
	}
}

func TestExtractUiResources_MenuAndRoutePreserveBaselineDefaultRoles(t *testing.T) {
	module := &meta.Module{Name: "web"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{
			ID:           "web.menu.sample",
			Type:         parser.UiResourceTypeMenu,
			Path:         "/sample",
			DefaultRoles: []string{"base.user"},
		},
		{
			ID:           "web.route.sample",
			Type:         parser.UiResourceTypeRoute,
			Path:         "sample",
			DefaultRoles: []string{"base.user"},
		},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("expected baseline menu/route defaultRoles to pass, got: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("expected no warnings, got %d", len(warnings))
	}
	if len(resources) != 2 {
		t.Fatalf("expected 2 resources, got %d", len(resources))
	}

	defaultRolesByName := map[string][]string{}
	for _, resource := range resources {
		if resource == nil {
			continue
		}
		defaultRolesByName[resource.Name] = parseJSONStrings(resource.DefaultRoles)
	}

	if !slices.Equal(defaultRolesByName["web.menu.sample"], []string{"base.user"}) {
		t.Fatalf("unexpected menu defaultRoles: %v", defaultRolesByName["web.menu.sample"])
	}
	if !slices.Equal(defaultRolesByName["web.route.sample"], []string{"base.user"}) {
		t.Fatalf("unexpected route defaultRoles: %v", defaultRolesByName["web.route.sample"])
	}

	menuRoutes, routeActions, err := extractUiResourceRelations(resources, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("extract ui resource relations failed: %v", err)
	}
	if len(routeActions) != 0 {
		t.Fatalf("expected no route actions, got %d", len(routeActions))
	}
	if len(menuRoutes) != 1 {
		t.Fatalf("expected 1 menu_route relation, got %d", len(menuRoutes))
	}
	if menuRoutes[0].MenuName != "web.menu.sample" || menuRoutes[0].RouteName != "web.route.sample" {
		t.Fatalf("unexpected menu_route relation: %#v", menuRoutes[0])
	}
}

func TestExtractUiResources_InjectsApplicationFromModuleOwnership(t *testing.T) {
	module := &meta.Module{
		Name:           "sale_marketing",
		ApplicationId:  sql.NullString{String: "app_sale_001", Valid: true},
		ApplicationStr: "sale",
	}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "whatever-id", Type: parser.UiResourceTypeMenu, SourcePath: "/modules/sale_marketing/web/menu/menus.ts", SourceLine: 9, SourceColumn: 3},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("expected module ownership injection to pass, got: %v", err)
	}
	if len(warnings) != 0 {
		t.Fatalf("expected no warnings, got %d", len(warnings))
	}
	if len(resources) != 1 {
		t.Fatalf("expected 1 resource, got %d", len(resources))
	}
	if resources[0].MetaApplicationId != "app_sale_001" {
		t.Fatalf("expected module application id to be injected, got %q", resources[0].MetaApplicationId)
	}
}

func TestExtractUiResources_CrossModuleAppendPassesWithoutNamespaceProtocol(t *testing.T) {
	module := &meta.Module{Name: "sale_marketing", ApplicationStr: "sale"}

	pr := &parser.ParserResult{UiResourceDecls: []*parser.UiResourceDecl{
		{ID: "dashboard-route", Type: parser.UiResourceTypeRoute, Path: "/sale/marketing/dashboard"},
		{
			ID:         "marketing-menu",
			Type:       parser.UiResourceTypeMenu,
			ParentMenu: "base.menu.settings",
			Path:       "/sale/marketing/dashboard",
		},
	}}

	resources, warnings, err := extractUiResources(module, []*parser.ParserResult{pr})
	if err != nil {
		t.Fatalf("expected same-application append to pass, got: %v", err)
	}
	if len(resources) != 2 {
		t.Fatalf("expected 2 resources, got %d", len(resources))
	}
	if len(warnings) == 0 {
		t.Fatalf("expected dangling parent warning due external parent id")
	}
	if warnings[0].code != "UI_VAL_005" {
		t.Fatalf("expected UI_VAL_005 warning, got %s", warnings[0].code)
	}
	for _, resource := range resources {
		if resource.MetaApplicationId != "sale" {
			t.Fatalf("expected module application fallback to be injected, got %q", resource.MetaApplicationId)
		}
	}
}

func TestCollectUiResourceDefaultRoleRows_BuildsDistinctRows(t *testing.T) {
	uiResources := []*meta.UiResource{
		{
			BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}},
			Name:      "auth.menu.root",
			DefaultRoles: []byte(`[
"base.user",
"base.user",
"sys.admin"
]`),
		},
		{
			BaseModel:    meta.BaseModel{Id: sql.NullString{String: "ui_2", Valid: true}},
			Name:         "auth.route.home",
			DefaultRoles: []byte(`["base.user"]`),
		},
	}

	rows, err := collectUiResourceDefaultRoleRows(uiResources, map[string]string{
		"base.user": "role_base_user",
		"sys.admin": "role_sys_admin",
	}, nil)
	if err != nil {
		t.Fatalf("collectUiResourceDefaultRoleRows returned error: %v", err)
	}
	if len(rows) != 3 {
		t.Fatalf("expected 3 rows, got %d", len(rows))
	}

	pairSet := map[string]bool{}
	for _, row := range rows {
		pairSet[row.RoleId.String+"/"+row.MetaUiResourceId.String] = true
		if !row.Allow {
			t.Fatalf("expected defaultRoles seed allow, got %#v", row.Allow)
		}
	}

	if !pairSet["role_base_user/ui_1"] {
		t.Fatalf("expected base.user grant for ui_1")
	}
	if !pairSet["role_sys_admin/ui_1"] {
		t.Fatalf("expected sys.admin grant for ui_1")
	}
	if !pairSet["role_base_user/ui_2"] {
		t.Fatalf("expected base.user grant for ui_2")
	}

	skipped, err := collectUiResourceDefaultRoleRows(uiResources, map[string]string{
		"base.user": "role_base_user",
		"sys.admin": "role_sys_admin",
	}, map[string]bool{"role_sys_admin": true})
	if err != nil {
		t.Fatalf("collectUiResourceDefaultRoleRows with skip returned error: %v", err)
	}
	if len(skipped) != 2 {
		t.Fatalf("expected 2 rows after skipping sys.admin, got %d", len(skipped))
	}
	skippedPairs := map[string]bool{}
	for _, row := range skipped {
		if row.RoleId.String == "role_sys_admin" {
			t.Fatalf("sys.admin grant should have been skipped, got %#v", row)
		}
		skippedPairs[row.RoleId.String+"/"+row.MetaUiResourceId.String] = true
	}
	if !skippedPairs["role_base_user/ui_1"] || !skippedPairs["role_base_user/ui_2"] {
		t.Fatalf("expected only base.user grants after skip, got %#v", skippedPairs)
	}
}

func TestCollectUiResourceDefaultRoleRows_MissingRoleFails(t *testing.T) {
	uiResources := []*meta.UiResource{
		{
			BaseModel:    meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}},
			Name:         "auth.menu.root",
			DefaultRoles: []byte(`["base.user"]`),
		},
	}

	_, err := collectUiResourceDefaultRoleRows(uiResources, map[string]string{}, nil)
	if err == nil {
		t.Fatalf("expected missing role error")
	}
	if !strings.Contains(err.Error(), `defaultRoles role "base.user" not found`) {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestTemplateStyleAndRenderComponentChain(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	parentPath := "/virtual/modules/test/web/base/BaseView.vue"
	childPath := "/virtual/modules/test/web/views/ChildView.vue"

	parentSFC := `<template><div id="root"><p id="target">base</p></div></template>
<script lang="ts" _name="BaseView">
import { defineComponent } from 'vue';
import LegacyView from './LegacyView.vue';

export default defineComponent({
  name: 'BaseView',
  extends: LegacyView,
});
</script>
<style scoped>@import "./base.css";
.base { color: red; }</style>
<style>.shared { background: url("./img/bg.png"); }</style>`

	childSFC := `<template><xpath expr="//*[@id='target']" position="replace"><strong id="new">child</strong></xpath></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from '../base/BaseView.vue';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
});
</script>
<style scoped>.child { color: blue; }</style>
<style module>.module { display: block; }</style>`

	parentParsed := parseVueResult(t, testRuntimeScope, parentPath, parentSFC)
	childParsed := parseVueResult(t, testRuntimeScope, childPath, childSFC)

	templateNode, err := b.getTemplateNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getTemplateNode failed: %v", err)
	}
	if htmlquery.FindOne(templateNode, "//*[@id='new']") == nil {
		t.Fatalf("expected xpath replacement node in merged template")
	}
	if htmlquery.FindOne(templateNode, "//*[@id='target']") != nil {
		t.Fatalf("expected target node to be replaced in merged template")
	}

	styleNodes, err := b.getStyleNodes(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getStyleNodes failed: %v", err)
	}
	if len(styleNodes) != 3 {
		t.Fatalf("expected 3 merged style nodes, got %d", len(styleNodes))
	}
	var foundMergedScoped bool
	var foundShared bool
	var foundModule bool
	for _, node := range styleNodes {
		content := htmlquery.InnerText(node)
		attrs := map[string]string{}
		for _, attr := range node.Attr {
			attrs[attr.Key] = attr.Val
		}
		if _, ok := attrs["scoped"]; ok {
			foundMergedScoped = strings.Contains(content, ".child { color: blue; }") && strings.Contains(content, "../base/base.css")
		}
		if _, ok := attrs["module"]; ok && strings.Contains(content, ".module { display: block; }") {
			foundModule = true
		}
		if strings.Contains(content, "../base/img/bg.png") {
			foundShared = true
		}
	}
	if !foundMergedScoped || !foundShared || !foundModule {
		t.Fatalf("unexpected merged style nodes: mergedScoped=%v shared=%v module=%v", foundMergedScoped, foundShared, foundModule)
	}

	scriptNode, err := b.getScriptNode(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getScriptNode failed: %v", err)
	}
	childParsed.ScriptNode = scriptNode
	childParsed.TemplateNode = templateNode
	childParsed.StyleNodes = styleNodes

	rendered, err := b.renderComponent(childParsed)
	if err != nil {
		t.Fatalf("renderComponent failed: %v", err)
	}
	for _, want := range []string{"<strong id=\"new\">child</strong>", "../base/base.css", "../base/img/bg.png", ".module { display: block; }"} {
		if !strings.Contains(rendered, want) {
			t.Fatalf("expected rendered component to contain %q, got:\n%s", want, rendered)
		}
	}
	if strings.Contains(rendered, "<xpath") {
		t.Fatalf("expected xpath directives to be consumed during render, got:\n%s", rendered)
	}

	t.Run("renderComponent fails without raw script node", func(t *testing.T) {
		_, err := b.renderComponent(&parser.ParserResult{})
		if err == nil || !strings.Contains(err.Error(), "script node node is nil") {
			t.Fatalf("expected missing raw script node error, got %v", err)
		}
	})
}

func TestGetStyleNodes_HoistsSassModuleDirectivesAfterPathRewrite(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	parentPath := "/virtual/modules/test/web/base/BaseView.vue"
	childPath := "/virtual/modules/test/web/views/ChildView.vue"

	parentSFC := `<template><div/></template>
<script lang="ts" _name="BaseView">
import { defineComponent } from 'vue';
import LegacyView from './LegacyView.vue';

export default defineComponent({
  name: 'BaseView',
  extends: LegacyView,
});
</script>
<style scoped lang="scss">@charset "UTF-8";
@use "./theme.scss" as *;
@forward "./tokens.scss";
.base { color: red; }</style>
<style>.shared { background: url("./img/bg.png"); }</style>`

	childSFC := `<template><div/></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from '../base/BaseView.vue';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
});
</script>
<style scoped lang="scss">@use "../base/theme.scss" as *;
@forward "../base/tokens.scss";
.child { color: blue; }</style>
<style scoped lang="scss">@use "./local.scss" as *;
.child-2 { color: green; }</style>`

	parentParsed := parseVueResult(t, testRuntimeScope, parentPath, parentSFC)
	childParsed := parseVueResult(t, testRuntimeScope, childPath, childSFC)

	styleNodes, err := b.getStyleNodes(childParsed, parentParsed)
	if err != nil {
		t.Fatalf("getStyleNodes failed: %v", err)
	}
	if len(styleNodes) != 2 {
		t.Fatalf("expected 2 merged style nodes, got %d", len(styleNodes))
	}

	firstContent := htmlquery.InnerText(styleNodes[0])
	secondContent := htmlquery.InnerText(styleNodes[1])
	if !strings.Contains(firstContent, `@charset "UTF-8";`) {
		t.Fatalf("expected merged scoped style to keep charset directive, got:\n%s", firstContent)
	}
	if strings.Count(firstContent, `@use "../base/theme.scss" as *;`) != 1 {
		t.Fatalf("expected merged scoped style to dedupe rewritten @use directive, got:\n%s", firstContent)
	}
	if strings.Count(firstContent, `@forward "../base/tokens.scss";`) != 1 {
		t.Fatalf("expected merged scoped style to dedupe rewritten @forward directive, got:\n%s", firstContent)
	}
	for _, want := range []string{
		`@use "./local.scss" as *;`,
		`.base { color: red; }`,
		`.child { color: blue; }`,
		`.child-2 { color: green; }`,
	} {
		if !strings.Contains(firstContent, want) {
			t.Fatalf("expected merged scoped style to contain %q, got:\n%s", want, firstContent)
		}
	}
	charsetIdx := strings.Index(firstContent, `@charset "UTF-8";`)
	useIdx := strings.Index(firstContent, `@use "../base/theme.scss" as *;`)
	forwardIdx := strings.Index(firstContent, `@forward "../base/tokens.scss";`)
	localUseIdx := strings.Index(firstContent, `@use "./local.scss" as *;`)
	bodyIdx := strings.Index(firstContent, `.base { color: red; }`)
	if !(charsetIdx != -1 && useIdx > charsetIdx && forwardIdx > useIdx && localUseIdx > forwardIdx && bodyIdx > localUseIdx) {
		t.Fatalf("expected hoisted directives to appear before merged body content, got:\n%s", firstContent)
	}
	if !strings.Contains(secondContent, `../base/img/bg.png`) {
		t.Fatalf("expected shared style url to be rewritten with stable ordering, got:\n%s", secondContent)
	}
}

func TestGetTemplateNode_UsesRenderedParentAndWrapsErrors(t *testing.T) {
	testRuntimeScope := newTestScope()
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	t.Run("prefers rendered parent template node when available", func(t *testing.T) {
		parentRaw := parseVueResult(t, testRuntimeScope, "/virtual/modules/test/web/base/BaseView.vue", `<template><section id="raw-target"><p>raw</p></section></template>
<script lang="ts" _name="BaseView">
import { defineComponent } from 'vue';
import LegacyView from './LegacyView.vue';

export default defineComponent({
  name: 'BaseView',
  extends: LegacyView,
});
</script>`)
		parentRendered := parseVueResult(t, testRuntimeScope, "/virtual/modules/test/web/base/BaseViewRendered.vue", `<template><section id="target"><p>rendered</p></section></template>
<script lang="ts" _name="BaseViewRendered">
import { defineComponent } from 'vue';
import LegacyView from './LegacyView.vue';

export default defineComponent({
  name: 'BaseViewRendered',
  extends: LegacyView,
});
</script>`)
		childParsed := parseVueResult(t, testRuntimeScope, "/virtual/modules/test/web/views/ChildView.vue", `<template><xpath expr="//*[@id='target']" position="replace"><strong id="new">child</strong></xpath></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from '../base/BaseView.vue';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
});
</script>`)

		parentRaw.TemplateNode = parentRendered.RawTemplateNode

		templateNode, err := b.getTemplateNode(childParsed, parentRaw)
		if err != nil {
			t.Fatalf("getTemplateNode failed: %v", err)
		}
		if htmlquery.FindOne(templateNode, "//*[@id='new']") == nil {
			t.Fatalf("expected xpath replacement to use rendered parent template")
		}
		if htmlquery.FindOne(templateNode, "//*[@id='raw-target']") != nil {
			t.Fatalf("expected raw parent template to be ignored when TemplateNode is set")
		}
	})

	t.Run("wraps xpath application errors", func(t *testing.T) {
		parentParsed := parseVueResult(t, testRuntimeScope, "/virtual/modules/test/web/base/BaseView.vue", `<template><div id="target">base</div></template>
<script lang="ts" _name="BaseView">
import { defineComponent } from 'vue';
import LegacyView from './LegacyView.vue';

export default defineComponent({
  name: 'BaseView',
  extends: LegacyView,
});
</script>`)
		childParsed := parseVueResult(t, testRuntimeScope, "/virtual/modules/test/web/views/ChildView.vue", `<template><xpath expr="//*[" position="replace"><strong id="new">child</strong></xpath></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from '../base/BaseView.vue';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
});
</script>`)

		if _, err := b.getTemplateNode(childParsed, parentParsed); err == nil || !strings.Contains(err.Error(), "Error applying XPath to template") {
			t.Fatalf("expected wrapped xpath error, got %v", err)
		}
	})
}

func TestGetNewExtendsPrefersConnectedInMemoryCandidate(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatalf("auto migrate components failed: %v", err)
	}

	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	if got, err := b.getNewExtends(nil, &meta.Component{Name: "DemoView", Path: "/child.vue"}); err != nil || got != nil {
		t.Fatalf("getNewExtends(no extends) = %#v, %v, want nil, nil", got, err)
	}

	base := &meta.Component{Name: "DemoView", Path: "/base.vue"}
	legacy := &meta.Component{Name: "DemoView", Path: "/legacy.vue", Extends: "/elsewhere.vue"}
	for _, comp := range []*meta.Component{base, legacy} {
		if err := testRuntimeScope.db.Create(comp).Error; err != nil {
			t.Fatalf("create component %s: %v", comp.Path, err)
		}
	}

	inMemory := &meta.Component{Name: "DemoView", Path: "/mid.vue", Extends: "/base.vue"}
	buildResult := withParserResults(&module.BuildResult{}, &parser.ParserResult{
		Path:         inMemory.Path,
		Content:      "rendered",
		VueComponent: inMemory,
	})

	next, err := b.getNewExtends(buildResult, &meta.Component{Name: "DemoView", Path: "/child.vue", Extends: "/base.vue"})
	if err != nil {
		t.Fatalf("getNewExtends returned error: %v", err)
	}
	if next == nil || next.Path != "/mid.vue" {
		t.Fatalf("expected connected in-memory component to be selected, got %#v", next)
	}

	next, err = b.getNewExtends(nil, &meta.Component{Name: "DemoView", Path: "/child.vue", Extends: "/unknown.vue"})
	if err != nil {
		t.Fatalf("getNewExtends(disconnected) returned error: %v", err)
	}
	if next != nil {
		t.Fatalf("expected no candidate for disconnected extends chain, got %#v", next)
	}
}

func TestValidateUiResourceDependencies(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.Model{}, &meta.Service{}); err != nil {
		t.Fatalf("auto migrate failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	t.Run("invalid requires entry fails fast", func(t *testing.T) {
		err := b.validateUiResourceDependencies([]*meta.UiResource{{
			Name:     "menu.invalid",
			Requires: []byte(`["oops"]`),
		}})
		if err == nil || !strings.Contains(err.Error(), `resource menu.invalid has invalid requires entry "oops"`) {
			t.Fatalf("expected invalid requires error, got %v", err)
		}
	})

	t.Run("missing model fails", func(t *testing.T) {
		err := b.validateUiResourceDependencies([]*meta.UiResource{{
			Name:     "route.missing-model",
			Requires: []byte(`["rpc:/crm.Lead/read"]`),
		}})
		if err == nil || !strings.Contains(err.Error(), `referenced model "crm.Lead" not found`) {
			t.Fatalf("expected missing model error, got %v", err)
		}
	})

	model := &meta.Model{
		BaseModel:   meta.BaseModel{Id: sql.NullString{String: "model_lead", Valid: true}},
		Application: "crm",
		Name:        "Lead",
		Path:        "/virtual/modules/crm/models/lead.ts",
	}
	if err := testRuntimeScope.db.Create(model).Error; err != nil {
		t.Fatalf("create model: %v", err)
	}
	if err := testRuntimeScope.db.Create(&meta.Service{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "svc_read", Valid: true}},
		ModelId:   sql.NullString{String: "model_lead", Valid: true},
		Name:      "Read",
	}).Error; err != nil {
		t.Fatalf("create service: %v", err)
	}

	t.Run("missing method fails", func(t *testing.T) {
		err := b.validateUiResourceDependencies([]*meta.UiResource{{
			Name:     "action.missing-method",
			Requires: []byte(`["rpc:/crm.Lead/write"]`),
		}})
		if err == nil || !strings.Contains(err.Error(), `resource action.missing-method requires "rpc:/crm.Lead/write" but service method not found`) {
			t.Fatalf("expected missing service method error, got %v", err)
		}
	})

	t.Run("known method and wildcard pass", func(t *testing.T) {
		resources := []*meta.UiResource{
			{Name: "route.read", Requires: []byte(`["rpc:/crm.Lead/read"]`)},
			{Name: "route.any", Requires: []byte(`["rpc:/crm.Lead/*"]`)},
		}
		if err := b.validateUiResourceDependencies(resources); err != nil {
			t.Fatalf("expected valid dependencies, got %v", err)
		}
	})

	t.Run("prefers effective model over declaration shell", func(t *testing.T) {
		shell := &meta.Model{
			BaseModel:   meta.BaseModel{Id: sql.NullString{String: "shell_model", Valid: true}},
			Application: "app",
			Name:        "Model",
			ModuleId:    sql.NullString{String: "mod-shell", Valid: true},
			Path:        "/virtual/shell",
		}
		effective := &meta.Model{
			BaseModel:   meta.BaseModel{Id: sql.NullString{String: "eff_model", Valid: true}},
			Application: "app",
			Name:        "Model",
			Path:        "/effective/model",
		}
		// Insert effective first so the later shell hits the skip-continue branch.
		if err := testRuntimeScope.db.Create(effective).Error; err != nil {
			t.Fatalf("create effective model: %v", err)
		}
		if err := testRuntimeScope.db.Create(shell).Error; err != nil {
			t.Fatalf("create shell model: %v", err)
		}
		if err := testRuntimeScope.db.Create(&meta.Service{
			BaseModel: meta.BaseModel{Id: sql.NullString{String: "svc_create", Valid: true}},
			ModelId:   sql.NullString{String: "eff_model", Valid: true},
			Name:      "Create",
		}).Error; err != nil {
			t.Fatalf("create service: %v", err)
		}
		err := b.validateUiResourceDependencies([]*meta.UiResource{{
			Name:     "action.create",
			Requires: []byte(`["rpc:/app.Model/Create"]`),
		}})
		if err != nil {
			t.Fatalf("expected validation success, got %v", err)
		}
	})
}

func TestReplaceUiResourceRelationsReplacesAndDedupesRows(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatalf("auto migrate failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	resources := []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_1", Valid: true}}, Name: "menu.root", Type: meta.UiResourceTypeMenu},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "route_1", Valid: true}}, Name: "route.home", Type: meta.UiResourceTypeRoute},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "action_1", Valid: true}}, Name: "action.save", Type: meta.UiResourceTypeAction},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "other_1", Valid: true}}, Name: "other.misc", Type: meta.UiResourceTypeAction},
	}
	for _, resource := range resources {
		if err := testRuntimeScope.db.Create(resource).Error; err != nil {
			t.Fatalf("create resource %s: %v", resource.Name, err)
		}
	}
	if err := testRuntimeScope.db.Create(&meta.UiResourceMenuRoute{
		MenuUiResourceId:  sql.NullString{String: "menu_1", Valid: true},
		RouteUiResourceId: sql.NullString{String: "other_1", Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed menu route relation: %v", err)
	}
	// Leftover link from a menu outside the module id set onto route_1 is cleared
	// because this module owns route_1.
	if err := testRuntimeScope.db.Create(&meta.UiResource{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_foreign", Valid: true}},
		Name:      "foreign.menu.home",
		Type:      meta.UiResourceTypeMenu,
	}).Error; err != nil {
		t.Fatalf("seed foreign menu: %v", err)
	}
	if err := testRuntimeScope.db.Create(&meta.UiResourceMenuRoute{
		MenuUiResourceId:  sql.NullString{String: "menu_foreign", Valid: true},
		RouteUiResourceId: sql.NullString{String: "route_1", Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed foreign menu route on route_1: %v", err)
	}
	if err := testRuntimeScope.db.Create(&meta.UiResourceRouteAction{
		RouteUiResourceId:  sql.NullString{String: "route_1", Valid: true},
		ActionUiResourceId: sql.NullString{String: "other_1", Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed route action relation: %v", err)
	}

	if err := testRuntimeScope.db.Create(&meta.UiResource{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_2", Valid: true}},
		Name:      "menu.other",
		Type:      meta.UiResourceTypeMenu,
	}).Error; err != nil {
		t.Fatalf("seed second menu: %v", err)
	}

	err := b.replaceUiResourceRelations(
		[]string{"menu_1", "menu_2", "route_1", "action_1"},
		[]uiResourceMenuRouteRef{
			{MenuName: "menu.root", RouteName: "route.home"},
			{MenuName: "menu.root", RouteName: "route.home"},
			{MenuName: "menu.other", RouteName: "route.home"},
			{MenuName: "route.home", RouteName: "menu.root"},
		},
		[]uiResourceRouteActionRef{{RouteName: "route.home", ActionName: "action.save"}, {RouteName: "route.home", ActionName: "action.save"}, {RouteName: "menu.root", ActionName: "action.save"}},
	)
	if err != nil {
		t.Fatalf("replaceUiResourceRelations returned error: %v", err)
	}

	var menuRoutes []meta.UiResourceMenuRoute
	if err := testRuntimeScope.db.Order("menu_ui_resource_id, route_ui_resource_id").Find(&menuRoutes).Error; err != nil {
		t.Fatalf("query menu route rows: %v", err)
	}
	if len(menuRoutes) != 2 ||
		menuRoutes[0].MenuUiResourceId.String != "menu_1" || menuRoutes[0].RouteUiResourceId.String != "route_1" ||
		menuRoutes[1].MenuUiResourceId.String != "menu_2" || menuRoutes[1].RouteUiResourceId.String != "route_1" {
		t.Fatalf("unexpected menu route rows: %#v", menuRoutes)
	}

	var routeActions []meta.UiResourceRouteAction
	if err := testRuntimeScope.db.Order("route_ui_resource_id, action_ui_resource_id").Find(&routeActions).Error; err != nil {
		t.Fatalf("query route action rows: %v", err)
	}
	if len(routeActions) != 1 || routeActions[0].RouteUiResourceId.String != "route_1" || routeActions[0].ActionUiResourceId.String != "action_1" {
		t.Fatalf("unexpected route action rows: %#v", routeActions)
	}

	if err := b.deleteUiResourceRelationsByIDs(nil); err != nil {
		t.Fatalf("deleteUiResourceRelationsByIDs(nil) error = %v", err)
	}
}

func TestDeleteMenuRoutesForRouteIDs(t *testing.T) {
	if err := deleteMenuRoutesForRouteIDs(nil, []string{"route_1"}); err != nil {
		t.Fatalf("nil session: %v", err)
	}
	if err := deleteMenuRoutesForRouteIDs(&scope.Session{}, nil); err != nil {
		t.Fatalf("empty route ids: %v", err)
	}

	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.UiResourceMenuRoute{}); err != nil {
		t.Fatalf("auto migrate failed: %v", err)
	}
	sess := testRuntimeScope.Session()
	if err := testRuntimeScope.db.Create(&meta.UiResourceMenuRoute{
		MenuUiResourceId:  sql.NullString{String: "menu_1", Valid: true},
		RouteUiResourceId: sql.NullString{String: "route_1", Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed menu route: %v", err)
	}
	if err := deleteMenuRoutesForRouteIDs(sess, []string{"route_1"}); err != nil {
		t.Fatalf("deleteMenuRoutesForRouteIDs: %v", err)
	}
	var count int64
	if err := testRuntimeScope.db.Model(&meta.UiResourceMenuRoute{}).Count(&count).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 0 {
		t.Fatalf("expected 0 rows, got %d", count)
	}

	if err := testRuntimeScope.db.Migrator().DropTable(&meta.UiResourceMenuRoute{}); err != nil {
		t.Fatalf("drop menu route table: %v", err)
	}
	if err := deleteMenuRoutesForRouteIDs(sess, []string{"route_1"}); err == nil {
		t.Fatal("expected delete error when menu_route table is missing")
	}
}

func TestReplaceUiResourceRelationsPropagatesRelationDeleteError(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatalf("auto migrate failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	for _, resource := range []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_1", Valid: true}}, Name: "menu.root", Type: meta.UiResourceTypeMenu},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "route_1", Valid: true}}, Name: "route.home", Type: meta.UiResourceTypeRoute},
	} {
		if err := testRuntimeScope.db.Create(resource).Error; err != nil {
			t.Fatalf("create resource %s: %v", resource.Name, err)
		}
	}
	if err := testRuntimeScope.db.Migrator().DropTable(&meta.UiResourceMenuRoute{}); err != nil {
		t.Fatalf("drop menu route table: %v", err)
	}
	err := b.replaceUiResourceRelations(
		[]string{"menu_1", "route_1"},
		[]uiResourceMenuRouteRef{{MenuName: "menu.root", RouteName: "route.home"}},
		nil,
	)
	if err == nil {
		t.Fatal("expected relation delete error when menu_route table is missing")
	}
}

func TestReplaceUiResourceRelationsPersistsMultipleMenusPerRoute(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatalf("auto migrate failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	for _, resource := range []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_1", Valid: true}}, Name: "menu.root", Type: meta.UiResourceTypeMenu},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_2", Valid: true}}, Name: "menu.other", Type: meta.UiResourceTypeMenu},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "route_1", Valid: true}}, Name: "route.home", Type: meta.UiResourceTypeRoute},
	} {
		if err := testRuntimeScope.db.Create(resource).Error; err != nil {
			t.Fatalf("create resource %s: %v", resource.Name, err)
		}
	}
	if err := b.replaceUiResourceRelations(
		[]string{"menu_1", "menu_2", "route_1"},
		[]uiResourceMenuRouteRef{
			{MenuName: "menu.root", RouteName: "route.home"},
			{MenuName: "menu.other", RouteName: "route.home"},
		},
		nil,
	); err != nil {
		t.Fatalf("replaceUiResourceRelations: %v", err)
	}
	var menuRoutes []meta.UiResourceMenuRoute
	if err := testRuntimeScope.db.Order("menu_ui_resource_id").Find(&menuRoutes).Error; err != nil {
		t.Fatalf("query menu routes: %v", err)
	}
	if len(menuRoutes) != 2 ||
		menuRoutes[0].MenuUiResourceId.String != "menu_1" ||
		menuRoutes[1].MenuUiResourceId.String != "menu_2" {
		t.Fatalf("expected both MENU→ROUTE rows, got %#v", menuRoutes)
	}
}

func TestReplaceUiResourceRelationsDeleteError(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatalf("auto migrate failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	if err := testRuntimeScope.db.Create(&meta.UiResource{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_1", Valid: true}},
		Name:      "menu.root",
		Type:      meta.UiResourceTypeMenu,
	}).Error; err != nil {
		t.Fatalf("create menu: %v", err)
	}
	if err := testRuntimeScope.db.Create(&meta.UiResource{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "route_1", Valid: true}},
		Name:      "route.home",
		Type:      meta.UiResourceTypeRoute,
	}).Error; err != nil {
		t.Fatalf("create route: %v", err)
	}
	if err := testRuntimeScope.db.Migrator().DropTable(&meta.UiResourceMenuRoute{}); err != nil {
		t.Fatalf("drop menu route table: %v", err)
	}
	err := b.replaceUiResourceRelations(
		[]string{"menu_1", "route_1"},
		[]uiResourceMenuRouteRef{{MenuName: "menu.root", RouteName: "route.home"}},
		nil,
	)
	if err == nil {
		t.Fatal("expected delete error when menu_route table is missing")
	}
}

func TestPersistUiResourceDefaultRolesInsertsAndDedupes(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := testRuntimeScope.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatalf("automigrate auth_role_ui_resource failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	if err := testRuntimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?), (?, ?)`, "role_user", "base.user", "role_admin", "sys.admin").Error; err != nil {
		t.Fatalf("seed auth_role failed: %v", err)
	}
	resources := []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "menu.root", DefaultRoles: []byte(`["base.user","base.user","sys.admin"]`)},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_2", Valid: true}}, Name: "route.home", DefaultRoles: []byte(`["base.user"]`)},
	}

	if err := b.persistUiResourceDefaultRoles(resources); err != nil {
		t.Fatalf("persistUiResourceDefaultRoles returned error: %v", err)
	}
	if err := b.persistUiResourceDefaultRoles(resources); err != nil {
		t.Fatalf("persistUiResourceDefaultRoles second call returned error: %v", err)
	}

	var rows []roleUiResourceGrantRow
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Order("role_id, meta_ui_resource_id").Find(&rows).Error; err != nil {
		t.Fatalf("query auth_role_ui_resource failed: %v", err)
	}
	if len(rows) != 3 {
		t.Fatalf("expected 3 distinct persisted default role rows, got %d (%#v)", len(rows), rows)
	}
	seen := map[string]bool{}
	for _, row := range rows {
		seen[row.RoleId.String+"/"+row.MetaUiResourceId.String] = true
		if !row.Allow {
			t.Fatalf("expected allow grant, got %#v", row)
		}
	}
	for _, key := range []string{"role_admin/ui_1", "role_user/ui_1", "role_user/ui_2"} {
		if !seen[key] {
			t.Fatalf("missing persisted default role mapping %s in %#v", key, rows)
		}
	}

	if err := b.persistUiResourceDefaultRoles([]*meta.UiResource{{Name: "menu.empty"}}); err != nil {
		t.Fatalf("expected no-defaultRoles fast path to succeed, got %v", err)
	}
}

func TestPersistUiResourceDefaultRolesSkipsRolesWithGlobalAllow(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := testRuntimeScope.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatalf("automigrate auth_role_ui_resource failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	if err := testRuntimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?), (?, ?)`, "role_user", "base.user", "role_admin", "sys.admin").Error; err != nil {
		t.Fatalf("seed auth_role failed: %v", err)
	}
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Create(&roleUiResourceGrantRow{
		RoleId: sql.NullString{String: "role_admin", Valid: true},
		Allow:  true,
	}).Error; err != nil {
		t.Fatalf("seed global allow failed: %v", err)
	}

	resources := []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "menu.root", DefaultRoles: []byte(`["base.user","sys.admin"]`)},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_2", Valid: true}}, Name: "route.home", DefaultRoles: []byte(`["sys.admin"]`)},
	}
	if err := b.persistUiResourceDefaultRoles(resources); err != nil {
		t.Fatalf("persistUiResourceDefaultRoles returned error: %v", err)
	}

	var rows []roleUiResourceGrantRow
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Order("role_id, meta_ui_resource_id").Find(&rows).Error; err != nil {
		t.Fatalf("query auth_role_ui_resource failed: %v", err)
	}
	if len(rows) != 2 {
		t.Fatalf("expected global allow + one base.user grant, got %d (%#v)", len(rows), rows)
	}
	seen := map[string]bool{}
	for _, row := range rows {
		key := row.RoleId.String + "/"
		if row.MetaUiResourceId.Valid {
			key += row.MetaUiResourceId.String
		}
		seen[key] = true
	}
	if !seen["role_admin/"] {
		t.Fatalf("expected sys.admin global allow to remain, got %#v", rows)
	}
	if !seen["role_user/ui_1"] {
		t.Fatalf("expected base.user resource grant, got %#v", rows)
	}
	if seen["role_admin/ui_1"] || seen["role_admin/ui_2"] {
		t.Fatalf("sys.admin with global allow must not receive per-resource defaultRoles, got %#v", rows)
	}
}

func TestPersistUiResourceDefaultRolesSeedsMethodFromRequires(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE meta_application (id TEXT PRIMARY KEY, name TEXT, deleted_at DATETIME)`)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE meta_model (id TEXT PRIMARY KEY, name TEXT, application TEXT, deleted_at DATETIME)`)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE meta_service (id TEXT PRIMARY KEY, name TEXT, model_id TEXT, deleted_at DATETIME)`)
	if err := testRuntimeScope.db.AutoMigrate(&roleUiResourceGrantRow{}, &roleMethodAccessGrantRow{}); err != nil {
		t.Fatalf("automigrate grant tables failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	if err := testRuntimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?), (?, ?)`, "role_user", "base.user", "role_admin", "sys.admin").Error; err != nil {
		t.Fatalf("seed auth_role failed: %v", err)
	}
	if err := testRuntimeScope.db.Exec(`INSERT INTO meta_model (id, name, application) VALUES (?, ?, ?)`, "model_user", "User", "auth").Error; err != nil {
		t.Fatalf("seed meta_model failed: %v", err)
	}
	if err := testRuntimeScope.db.Exec(`INSERT INTO meta_service (id, name, model_id) VALUES (?, ?, ?)`, "svc_search", "Search", "model_user").Error; err != nil {
		t.Fatalf("seed meta_service failed: %v", err)
	}
	if err := testRuntimeScope.db.Table("auth_role_method_access").Create(&roleMethodAccessGrantRow{
		RoleId: sql.NullString{String: "role_admin", Valid: true},
		Allow:  true,
		Source: "manual",
	}).Error; err != nil {
		t.Fatalf("seed sys.admin global Method allow failed: %v", err)
	}

	resources := []*meta.UiResource{
		{
			BaseModel:    meta.BaseModel{Id: sql.NullString{String: "ui_route", Valid: true}},
			Name:         "auth.route.user_list",
			Requires:     []byte(`["rpc:/auth.User/Search"]`),
			DefaultRoles: []byte(`["base.user","sys.admin"]`),
		},
	}
	if err := b.persistUiResourceDefaultRoles(resources); err != nil {
		t.Fatalf("persistUiResourceDefaultRoles returned error: %v", err)
	}

	var methodRows []roleMethodAccessGrantRow
	if err := testRuntimeScope.db.Table("auth_role_method_access").Order("role_id").Find(&methodRows).Error; err != nil {
		t.Fatalf("query auth_role_method_access failed: %v", err)
	}
	if len(methodRows) != 2 {
		t.Fatalf("expected sys.admin global allow + base.user Search allow, got %d (%#v)", len(methodRows), methodRows)
	}
	foundUserSearch := false
	for _, row := range methodRows {
		if row.RoleId.String == "role_user" && row.MetaServiceId.String == "svc_search" && row.Allow {
			foundUserSearch = true
		}
		if row.RoleId.String == "role_admin" && row.MetaServiceId.Valid {
			t.Fatalf("sys.admin with global Method allow must not receive per-service defaultRoles, got %#v", methodRows)
		}
	}
	if !foundUserSearch {
		t.Fatalf("expected base.user Search Method allow, got %#v", methodRows)
	}
}

func TestPersistUiResourceDefaultRolesSkipsWhenAuthTablesMissing(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	resources := []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "menu.root", DefaultRoles: []byte(`["base.user"]`)},
	}

	if err := b.persistUiResourceDefaultRoles(resources); err != nil {
		t.Fatalf("expected missing auth tables to be skipped, got %v", err)
	}
}

func TestDeleteUiResourceGrantsByIDsRemovesMatchingRows(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatalf("automigrate auth_role_ui_resource failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	if err := b.deleteUiResourceGrantsByIDs(nil); err != nil {
		t.Fatalf("empty ids should no-op: %v", err)
	}

	seed := []roleUiResourceGrantRow{
		{RoleId: sql.NullString{String: "role_a", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "ui_drop", Valid: true}},
		{RoleId: sql.NullString{String: "role_b", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "ui_keep", Valid: true}},
	}
	for i := range seed {
		if err := testRuntimeScope.db.Table("auth_role_ui_resource").Create(&seed[i]).Error; err != nil {
			t.Fatalf("seed grant: %v", err)
		}
	}

	if err := b.deleteUiResourceGrantsByIDs([]string{"ui_drop"}); err != nil {
		t.Fatalf("deleteUiResourceGrantsByIDs: %v", err)
	}

	var rows []roleUiResourceGrantRow
	if err := testRuntimeScope.db.Unscoped().Table("auth_role_ui_resource").Find(&rows).Error; err != nil {
		t.Fatalf("query grants: %v", err)
	}
	if len(rows) != 1 || rows[0].MetaUiResourceId.String != "ui_keep" {
		t.Fatalf("expected only ui_keep grant to remain, got %#v", rows)
	}
}

func TestPersistModuleUiResourcesRemovesGrantsOnEmptyAndPrune(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}, &roleUiResourceGrantRow{}); err != nil {
		t.Fatalf("automigrate failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	moduleID := "mod_grants"

	keep := &meta.UiResource{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_keep", Valid: true}},
		Name:      "auth.menu.keep",
		Type:      meta.UiResourceTypeMenu,
		ModuleId:  sql.NullString{String: moduleID, Valid: true},
	}
	drop := &meta.UiResource{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_drop", Valid: true}},
		Name:      "auth.menu.drop",
		Type:      meta.UiResourceTypeMenu,
		ModuleId:  sql.NullString{String: moduleID, Valid: true},
	}
	for _, row := range []*meta.UiResource{keep, drop} {
		if err := testRuntimeScope.db.Create(row).Error; err != nil {
			t.Fatalf("seed ui resource: %v", err)
		}
	}
	for _, grant := range []roleUiResourceGrantRow{
		{RoleId: sql.NullString{String: "role_keep", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "ui_keep", Valid: true}},
		{RoleId: sql.NullString{String: "role_drop", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "ui_drop", Valid: true}},
	} {
		row := grant
		if err := testRuntimeScope.db.Table("auth_role_ui_resource").Create(&row).Error; err != nil {
			t.Fatalf("seed grant: %v", err)
		}
	}

	if err := b.persistModuleUiResources(moduleID, []*meta.UiResource{{Name: "auth.menu.keep", Type: meta.UiResourceTypeMenu}}, nil, nil); err != nil {
		t.Fatalf("prune persist failed: %v", err)
	}

	var afterPrune []roleUiResourceGrantRow
	if err := testRuntimeScope.db.Unscoped().Table("auth_role_ui_resource").Find(&afterPrune).Error; err != nil {
		t.Fatalf("query grants after prune: %v", err)
	}
	if len(afterPrune) != 1 || afterPrune[0].MetaUiResourceId.String != "ui_keep" {
		t.Fatalf("expected prune to drop ui_drop grant only, got %#v", afterPrune)
	}

	if err := b.persistModuleUiResources(moduleID, nil, nil, nil); err != nil {
		t.Fatalf("empty-names persist failed: %v", err)
	}
	var afterEmpty int64
	if err := testRuntimeScope.db.Unscoped().Table("auth_role_ui_resource").Count(&afterEmpty).Error; err != nil {
		t.Fatalf("count grants after empty cleanup: %v", err)
	}
	if afterEmpty != 0 {
		t.Fatalf("expected empty-names cleanup to delete remaining grants, got %d", afterEmpty)
	}
}

func TestPersistUiResourceDefaultRolesPurgesSoftDeletedPairsInBatches(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := testRuntimeScope.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatalf("automigrate auth_role_ui_resource failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	if err := testRuntimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role_user", "base.user").Error; err != nil {
		t.Fatalf("seed auth_role failed: %v", err)
	}

	const pairCount = 1001
	resources := make([]*meta.UiResource, 0, pairCount)
	for i := 0; i < pairCount; i++ {
		uiID := fmt.Sprintf("ui_%04d", i)
		resources = append(resources, &meta.UiResource{
			BaseModel:    meta.BaseModel{Id: sql.NullString{String: uiID, Valid: true}},
			Name:         "menu." + uiID,
			DefaultRoles: []byte(`["base.user"]`),
		})
		if err := testRuntimeScope.db.Table("auth_role_ui_resource").Create(&roleUiResourceGrantRow{
			RoleId:           sql.NullString{String: "role_user", Valid: true},
			Allow:            true,
			MetaUiResourceId: sql.NullString{String: uiID, Valid: true},
		}).Error; err != nil {
			t.Fatalf("seed grant %s: %v", uiID, err)
		}
	}
	if err := testRuntimeScope.db.Exec(`UPDATE auth_role_ui_resource SET deleted_at = CURRENT_TIMESTAMP`).Error; err != nil {
		t.Fatalf("soft-delete grants: %v", err)
	}

	if err := b.persistUiResourceDefaultRoles(resources); err != nil {
		t.Fatalf("batched purge/insert failed: %v", err)
	}
	var live int64
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Count(&live).Error; err != nil {
		t.Fatalf("count live grants: %v", err)
	}
	if live != pairCount {
		t.Fatalf("expected %d live grants after batched purge, got %d", pairCount, live)
	}
}

func TestPersistUiResourceDefaultRolesPurgesSoftDeletedPairs(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := testRuntimeScope.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatalf("automigrate auth_role_ui_resource failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	if err := testRuntimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role_user", "base.user").Error; err != nil {
		t.Fatalf("seed auth_role failed: %v", err)
	}
	tombstone := roleUiResourceGrantRow{
		RoleId:           sql.NullString{String: "role_user", Valid: true},
		Allow:            true,
		MetaUiResourceId: sql.NullString{String: "ui_1", Valid: true},
	}
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Create(&tombstone).Error; err != nil {
		t.Fatalf("seed grant: %v", err)
	}
	if err := testRuntimeScope.db.Exec(
		`UPDATE auth_role_ui_resource SET deleted_at = CURRENT_TIMESTAMP WHERE role_id = ? AND meta_ui_resource_id = ?`,
		"role_user", "ui_1",
	).Error; err != nil {
		t.Fatalf("soft-delete grant: %v", err)
	}
	unrelated := roleUiResourceGrantRow{
		RoleId:           sql.NullString{String: "role_user", Valid: true},
		Allow:            true,
		MetaUiResourceId: sql.NullString{String: "ui_other", Valid: true},
	}
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Create(&unrelated).Error; err != nil {
		t.Fatalf("seed unrelated grant: %v", err)
	}
	if err := testRuntimeScope.db.Exec(
		`UPDATE auth_role_ui_resource SET deleted_at = CURRENT_TIMESTAMP WHERE role_id = ? AND meta_ui_resource_id = ?`,
		"role_user", "ui_other",
	).Error; err != nil {
		t.Fatalf("soft-delete unrelated grant: %v", err)
	}

	resources := []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "menu.root", DefaultRoles: []byte(`["base.user"]`)},
	}
	if err := b.persistUiResourceDefaultRoles(resources); err != nil {
		t.Fatalf("persistUiResourceDefaultRoles: %v", err)
	}

	var live []roleUiResourceGrantRow
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Find(&live).Error; err != nil {
		t.Fatalf("query live grants: %v", err)
	}
	if len(live) != 1 || live[0].MetaUiResourceId.String != "ui_1" {
		t.Fatalf("expected revived ui_1 grant only, got %#v", live)
	}
	var otherTombstones int64
	if err := testRuntimeScope.db.Unscoped().Table("auth_role_ui_resource").
		Where("meta_ui_resource_id = ? AND deleted_at IS NOT NULL", "ui_other").
		Count(&otherTombstones).Error; err != nil {
		t.Fatalf("count unrelated tombstone: %v", err)
	}
	if otherTombstones != 1 {
		t.Fatalf("expected unrelated soft-deleted grant to remain, got %d", otherTombstones)
	}
}

func TestFilterNewUiResourceDefaultRoleRowsEdgeCases(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role_ui_resource (
		id TEXT PRIMARY KEY,
		role_id TEXT NOT NULL,
		allow INTEGER NOT NULL DEFAULT 1,
		meta_ui_resource_id TEXT,
		deleted_at DATETIME
	)`)
	session := testRuntimeScope.Session()

	empty, err := filterNewUiResourceDefaultRoleRows(session, []roleUiResourceGrantRow{
		{RoleId: sql.NullString{String: "role_a", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "   ", Valid: true}},
		{RoleId: sql.NullString{String: "role_b", Valid: true}, Allow: true},
	})
	if err != nil {
		t.Fatalf("empty resource ids: %v", err)
	}
	if empty != nil {
		t.Fatalf("expected nil rows when all resource ids are blank, got %#v", empty)
	}

	if err := testRuntimeScope.db.Exec(
		`INSERT INTO auth_role_ui_resource (id, role_id, allow, meta_ui_resource_id) VALUES (?, ?, 1, ?)`,
		"g1", "role_user", "ui_1",
	).Error; err != nil {
		t.Fatalf("seed live grant: %v", err)
	}
	filtered, err := filterNewUiResourceDefaultRoleRows(session, []roleUiResourceGrantRow{
		{RoleId: sql.NullString{String: "role_user", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "ui_1", Valid: true}},
		{RoleId: sql.NullString{String: "role_user", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "ui_1", Valid: true}},
		{RoleId: sql.NullString{String: "role_user", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "ui_2", Valid: true}},
		{RoleId: sql.NullString{String: "role_user", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "", Valid: true}},
	})
	if err != nil {
		t.Fatalf("filter live pairs: %v", err)
	}
	if len(filtered) != 1 || filtered[0].MetaUiResourceId.String != "ui_2" {
		t.Fatalf("expected only ui_2 to remain, got %#v", filtered)
	}

	mustExec(t, testRuntimeScope.db, `DROP TABLE auth_role_ui_resource`)
	if _, err := filterNewUiResourceDefaultRoleRows(session, []roleUiResourceGrantRow{
		{RoleId: sql.NullString{String: "role_user", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "ui_1", Valid: true}},
	}); err == nil || !strings.Contains(err.Error(), "query existing defaultRoles grants failed") {
		t.Fatalf("expected query failure after drop, got %v", err)
	}
}

func TestPersistUiResourceDefaultRolesFilterErrorWithoutUniqueIndex(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role_ui_resource (
		id TEXT PRIMARY KEY,
		role_id TEXT,
		allow INTEGER NOT NULL DEFAULT 1,
		meta_application_id TEXT,
		meta_ui_resource_id TEXT,
		deleted_at DATETIME
	)`)
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	if err := testRuntimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role_user", "base.user").Error; err != nil {
		t.Fatalf("seed auth_role: %v", err)
	}
	prev := filterNewUiResourceDefaultRoleRowsFn
	filterNewUiResourceDefaultRoleRowsFn = func(session *scope.Session, grantRows []roleUiResourceGrantRow) ([]roleUiResourceGrantRow, error) {
		return nil, errors.New("forced filter failure")
	}
	t.Cleanup(func() { filterNewUiResourceDefaultRoleRowsFn = prev })
	err := b.persistUiResourceDefaultRoles([]*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "menu.root", DefaultRoles: []byte(`["base.user"]`)},
	})
	if err == nil || !strings.Contains(err.Error(), "forced filter failure") {
		t.Fatalf("expected forced filter error, got %v", err)
	}
}

func TestPersistUiResourceDefaultRolesInsertsWithoutUniqueIndex(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role_ui_resource (
		id TEXT PRIMARY KEY,
		created_at DATETIME,
		updated_at DATETIME,
		deleted_at DATETIME,
		created_uid TEXT,
		updated_uid TEXT,
		deleted_uid TEXT,
		role_id TEXT NOT NULL,
		allow INTEGER NOT NULL DEFAULT 1,
		meta_application_id TEXT,
		meta_ui_resource_id TEXT
	)`)
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	if err := testRuntimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role_user", "base.user").Error; err != nil {
		t.Fatalf("seed auth_role failed: %v", err)
	}
	resources := []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "menu.root", DefaultRoles: []byte(`["base.user"]`)},
	}
	if err := b.persistUiResourceDefaultRoles(resources); err != nil {
		t.Fatalf("persist without unique index: %v", err)
	}
	var count int64
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Count(&count).Error; err != nil {
		t.Fatalf("count grants: %v", err)
	}
	if count != 1 {
		t.Fatalf("expected 1 grant without OnConflict index, got %d", count)
	}

	// Re-seed with an existing live grant (deny) must not duplicate or overwrite.
	if err := testRuntimeScope.db.Exec(
		`UPDATE auth_role_ui_resource SET allow = 0 WHERE role_id = ? AND meta_ui_resource_id = ?`,
		"role_user", "ui_1",
	).Error; err != nil {
		t.Fatalf("flip live grant to deny: %v", err)
	}
	if err := b.persistUiResourceDefaultRoles(resources); err != nil {
		t.Fatalf("re-persist without unique index: %v", err)
	}
	var rows []roleUiResourceGrantRow
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Find(&rows).Error; err != nil {
		t.Fatalf("query grants after re-persist: %v", err)
	}
	if len(rows) != 1 || rows[0].Allow {
		t.Fatalf("expected existing live deny grant kept (no duplicate), got %#v", rows)
	}
}

func TestDeleteUiResourceGrantsByIDsPropagatesDeleteError(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}, &roleUiResourceGrantRow{}); err != nil {
		t.Fatalf("automigrate failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	moduleID := "mod_grant_err"
	if err := testRuntimeScope.db.Create(&meta.UiResource{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}},
		Name:      "auth.menu.one",
		Type:      meta.UiResourceTypeMenu,
		ModuleId:  sql.NullString{String: moduleID, Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed ui resource: %v", err)
	}
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Create(&roleUiResourceGrantRow{
		RoleId:           sql.NullString{String: "role_a", Valid: true},
		Allow:            true,
		MetaUiResourceId: sql.NullString{String: "ui_1", Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed grant: %v", err)
	}
	if err := testRuntimeScope.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_auth_role_ui_resource_delete
		BEFORE DELETE ON auth_role_ui_resource
		BEGIN
			SELECT RAISE(ABORT, 'blocked grant delete');
		END`).Error; err != nil {
		t.Fatalf("create delete trigger: %v", err)
	}
	t.Cleanup(func() {
		_ = testRuntimeScope.db.Exec(`DROP TRIGGER IF EXISTS block_auth_role_ui_resource_delete`)
	})
	if err := b.deleteUiResourceGrantsByIDs([]string{"ui_1"}); err == nil {
		t.Fatal("expected deleteUiResourceGrantsByIDs error")
	}
	if err := b.persistModuleUiResources(moduleID, nil, nil, nil); err == nil {
		t.Fatal("expected empty-names persist to fail when grant delete is blocked")
	}
	if err := testRuntimeScope.db.Create(&meta.UiResource{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_2", Valid: true}},
		Name:      "auth.menu.two",
		Type:      meta.UiResourceTypeMenu,
		ModuleId:  sql.NullString{String: moduleID, Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed second ui resource: %v", err)
	}
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Create(&roleUiResourceGrantRow{
		RoleId:           sql.NullString{String: "role_b", Valid: true},
		Allow:            true,
		MetaUiResourceId: sql.NullString{String: "ui_2", Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed second grant: %v", err)
	}
	if err := b.persistModuleUiResources(moduleID, []*meta.UiResource{{Name: "auth.menu.one", Type: meta.UiResourceTypeMenu}}, nil, nil); err == nil {
		t.Fatal("expected prune persist to fail when grant delete is blocked")
	}
}

func TestPersistModuleUiResourcesPropagatesRelationDeleteErrors(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatalf("automigrate failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	if err := testRuntimeScope.db.Create(&meta.UiResource{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}},
		Name:      "auth.menu.one",
		ModuleId:  sql.NullString{String: "mod_rel_err", Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed ui resource: %v", err)
	}
	if err := testRuntimeScope.db.Migrator().DropTable(&meta.UiResourceMenuRoute{}); err != nil {
		t.Fatalf("drop menu route table: %v", err)
	}
	if err := b.persistModuleUiResources("mod_rel_err", nil, nil, nil); err == nil {
		t.Fatal("expected empty-names persist to fail when relation delete fails")
	}
}

func TestUiResourceRemovedIDsSkipsNilAndInvalidRows(t *testing.T) {
	got := uiResourceRemovedIDs([]*meta.UiResource{
		nil,
		{Name: "missing.id"},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_keep", Valid: true}}, Name: "auth.menu.keep"},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_drop", Valid: true}}, Name: "auth.menu.drop"},
	}, []string{"auth.menu.keep"})
	if len(got) != 1 || got[0] != "ui_drop" {
		t.Fatalf("expected only ui_drop removed, got %#v", got)
	}
}

func TestCollectUiResourceDefaultRoleRowsSkipsNilResourcesAndDedupes(t *testing.T) {
	rows, err := collectUiResourceDefaultRoleRows(
		[]*meta.UiResource{
			nil,
			{Name: "no-id", DefaultRoles: []byte(`["base.user"]`)},
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "menu.root", DefaultRoles: []byte(`["base.user","","  ", "base.user"]`)},
		},
		map[string]string{"base.user": "role_user"},
		map[string]bool{"role_skip": true},
	)
	if err != nil {
		t.Fatalf("collectUiResourceDefaultRoleRows: %v", err)
	}
	if len(rows) != 1 || rows[0].RoleId.String != "role_user" || rows[0].MetaUiResourceId.String != "ui_1" {
		t.Fatalf("expected one deduped grant after skipping blanks/nil, got %#v", rows)
	}
}

func TestPersistUiResourceDefaultRolesSkipsBlankRoleRowsAndEmptyGrants(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := testRuntimeScope.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatalf("automigrate auth_role_ui_resource failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	if err := testRuntimeScope.db.Exec(
		`INSERT INTO auth_role (id, code) VALUES (?, ?), (?, ?), (?, ?), (?, ?)`,
		"role_user", "base.user",
		"", "ghost.role",
		"role_blank", "   ",
		"role_admin", "sys.admin",
	).Error; err != nil {
		t.Fatalf("seed auth_role failed: %v", err)
	}
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Create(&roleUiResourceGrantRow{
		RoleId: sql.NullString{String: "role_admin", Valid: true},
		Allow:  true,
	}).Error; err != nil {
		t.Fatalf("seed global allow: %v", err)
	}

	// Empty role id is skipped; missing mapped code then fails collect.
	err := b.persistUiResourceDefaultRoles([]*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "menu.root", DefaultRoles: []byte(`["base.user","ghost.role"]`)},
	})
	if err == nil || !strings.Contains(err.Error(), "ghost.role") {
		t.Fatalf("expected ghost.role mapping failure after skipping blank id, got %v", err)
	}

	// sys.admin alone is covered by global allow, so grantRows stay empty.
	if err := b.persistUiResourceDefaultRoles([]*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_2", Valid: true}}, Name: "menu.other", DefaultRoles: []byte(`["sys.admin"]`)},
	}); err != nil {
		t.Fatalf("expected empty grantRows fast path, got %v", err)
	}
	var adminResourceGrants int64
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").
		Where("role_id = ? AND meta_ui_resource_id = ?", "role_admin", "ui_2").
		Count(&adminResourceGrants).Error; err != nil {
		t.Fatalf("count sys.admin resource grant: %v", err)
	}
	if adminResourceGrants != 0 {
		t.Fatalf("expected no per-resource grant for global-allow role, got %d", adminResourceGrants)
	}
}

func TestPersistUiResourceDefaultRolesGlobalAllowQueryError(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role_ui_resource (id TEXT PRIMARY KEY)`)
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	if err := testRuntimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role_user", "base.user").Error; err != nil {
		t.Fatalf("seed auth_role failed: %v", err)
	}
	err := b.persistUiResourceDefaultRoles([]*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "menu.root", DefaultRoles: []byte(`["base.user"]`)},
	})
	if err == nil || !strings.Contains(err.Error(), "query global UI allows failed") {
		t.Fatalf("expected global allow query error, got %v", err)
	}
}

func TestPersistUiResourceDefaultRolesSkipsEmptyPairClauses(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := testRuntimeScope.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatalf("automigrate auth_role_ui_resource failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	if err := testRuntimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role_user", "base.user").Error; err != nil {
		t.Fatalf("seed auth_role failed: %v", err)
	}

	prev := collectUiResourceDefaultRoleRowsFn
	collectUiResourceDefaultRoleRowsFn = func(
		uiResources []*meta.UiResource,
		roleIDByCode map[string]string,
		skipRoleIDs map[string]bool,
	) ([]roleUiResourceGrantRow, error) {
		return []roleUiResourceGrantRow{
			{RoleId: sql.NullString{String: "   ", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "ui_1", Valid: true}},
			{RoleId: sql.NullString{String: "role_user", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "", Valid: true}},
			{RoleId: sql.NullString{String: "role_user", Valid: true}, Allow: true, MetaUiResourceId: sql.NullString{String: "ui_1", Valid: true}},
		}, nil
	}
	t.Cleanup(func() { collectUiResourceDefaultRoleRowsFn = prev })

	if err := b.persistUiResourceDefaultRoles([]*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "menu.root", DefaultRoles: []byte(`["base.user"]`)},
	}); err != nil {
		t.Fatalf("persistUiResourceDefaultRoles: %v", err)
	}
	var live []roleUiResourceGrantRow
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Find(&live).Error; err != nil {
		t.Fatalf("query grants: %v", err)
	}
	foundValid := false
	for _, row := range live {
		if strings.TrimSpace(row.RoleId.String) == "role_user" && row.MetaUiResourceId.String == "ui_1" {
			foundValid = true
		}
	}
	if !foundValid {
		t.Fatalf("expected valid pair to insert despite empty pair skips, got %#v", live)
	}
}

func TestPersistUiResourceDefaultRolesPurgeSoftDeletedError(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	mustExec(t, testRuntimeScope.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := testRuntimeScope.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatalf("automigrate auth_role_ui_resource failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
	if err := testRuntimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role_user", "base.user").Error; err != nil {
		t.Fatalf("seed auth_role failed: %v", err)
	}
	if err := testRuntimeScope.db.Table("auth_role_ui_resource").Create(&roleUiResourceGrantRow{
		RoleId:           sql.NullString{String: "role_user", Valid: true},
		Allow:            true,
		MetaUiResourceId: sql.NullString{String: "ui_1", Valid: true},
	}).Error; err != nil {
		t.Fatalf("seed grant: %v", err)
	}
	if err := testRuntimeScope.db.Exec(
		`UPDATE auth_role_ui_resource SET deleted_at = CURRENT_TIMESTAMP WHERE meta_ui_resource_id = ?`,
		"ui_1",
	).Error; err != nil {
		t.Fatalf("soft-delete grant: %v", err)
	}
	if err := testRuntimeScope.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_auth_role_ui_resource_purge
		BEFORE DELETE ON auth_role_ui_resource
		BEGIN
			SELECT RAISE(ABORT, 'blocked grant purge');
		END`).Error; err != nil {
		t.Fatalf("create purge trigger: %v", err)
	}
	t.Cleanup(func() {
		_ = testRuntimeScope.db.Exec(`DROP TRIGGER IF EXISTS block_auth_role_ui_resource_purge`)
	})
	err := b.persistUiResourceDefaultRoles([]*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "menu.root", DefaultRoles: []byte(`["base.user"]`)},
	})
	if err == nil || !strings.Contains(err.Error(), "purge soft-deleted defaultRoles grants failed") {
		t.Fatalf("expected purge error, got %v", err)
	}
}

func TestPersistModuleComponentsReplacesAndDedupesByPath(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	if err := testRuntimeScope.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatalf("auto migrate components failed: %v", err)
	}
	b := &WebModuleBuilder{runtimeScope: testRuntimeScope}

	seedRows := []*meta.Component{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "old_mod1", Valid: true}}, Name: "OldComp", Path: "/old.vue", ModuleId: sql.NullString{String: "mod1", Valid: true}},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "keep_mod2", Valid: true}}, Name: "KeepComp", Path: "/keep.vue", ModuleId: sql.NullString{String: "mod2", Valid: true}},
	}
	for _, row := range seedRows {
		if err := testRuntimeScope.db.Create(row).Error; err != nil {
			t.Fatalf("seed component %s: %v", row.Path, err)
		}
	}

	if err := b.persistModuleComponents("", []*meta.Component{{Name: "Ignored", Path: "/ignored.vue"}}); err != nil {
		t.Fatalf("persistModuleComponents(blank moduleID) error = %v", err)
	}

	rows := []*meta.Component{
		{Name: "First", Path: "/dup.vue"},
		{Name: "LastWins", Path: "/dup.vue", Extends: "/base.vue"},
		nil,
		{Name: "Other", Path: "/other.vue"},
		{Name: "BlankPath", Path: "   "},
	}
	if err := b.persistModuleComponents("mod1", rows); err != nil {
		t.Fatalf("persistModuleComponents(mod1) error = %v", err)
	}

	var mod1Rows []*meta.Component
	if err := testRuntimeScope.db.Where("module_id = ?", "mod1").Order("path").Find(&mod1Rows).Error; err != nil {
		t.Fatalf("query mod1 components failed: %v", err)
	}
	if len(mod1Rows) != 2 {
		t.Fatalf("expected 2 deduped mod1 rows, got %#v", mod1Rows)
	}
	if mod1Rows[0].Path != "/dup.vue" || mod1Rows[0].Name != "LastWins" || mod1Rows[0].Extends != "/base.vue" {
		t.Fatalf("expected duplicate path to keep last row, got %#v", mod1Rows[0])
	}
	for _, row := range mod1Rows {
		if row.ModuleId.String != "mod1" {
			t.Fatalf("expected module id mod1, got %#v", row)
		}
	}

	var mod2Rows []*meta.Component
	if err := testRuntimeScope.db.Where("module_id = ?", "mod2").Find(&mod2Rows).Error; err != nil {
		t.Fatalf("query mod2 components failed: %v", err)
	}
	if len(mod2Rows) != 1 || mod2Rows[0].Path != "/keep.vue" {
		t.Fatalf("expected unrelated module rows to remain, got %#v", mod2Rows)
	}

	if err := b.persistModuleComponents("mod1", nil); err != nil {
		t.Fatalf("persistModuleComponents(delete only) error = %v", err)
	}
	var afterDelete []*meta.Component
	if err := testRuntimeScope.db.Where("module_id = ?", "mod1").Find(&afterDelete).Error; err != nil {
		t.Fatalf("query mod1 after delete failed: %v", err)
	}
	if len(afterDelete) != 0 {
		t.Fatalf("expected mod1 rows to be deleted on empty input, got %#v", afterDelete)
	}
}

func TestUpdateComponentBranches(t *testing.T) {
	root := t.TempDir()
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	testRuntimeScope.cfg.ModulesPath = root
	if err := testRuntimeScope.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatalf("auto migrate components failed: %v", err)
	}
	b := &WebModuleBuilder{
		runtimeScope: testRuntimeScope,
		module:       &meta.Module{Name: "test", Path: root},
		parser:       defaultparser.NewVueParser(testRuntimeScope, &meta.Module{Name: "test", Path: root}),
	}

	t.Run("missing file returns read error", func(t *testing.T) {
		buildResult := &module.BuildResult{}
		err := b.updateComponent(buildResult, map[string]string{}, filepath.Join(root, "missing.vue"))
		if err == nil || !strings.Contains(err.Error(), "Error reading file") {
			t.Fatalf("expected read error, got %v", err)
		}
	})

	t.Run("existing parsed result without extends copies raw content", func(t *testing.T) {
		buildResult := withParserResults(&module.BuildResult{}, &parser.ParserResult{
			Path:       filepath.Join(root, "plain.vue"),
			RawContent: "<template><div>plain</div></template>",
			VueComponent: &meta.Component{
				Name: "PlainView",
				Path: filepath.Join(root, "plain.vue"),
			},
		})
		if err := b.updateComponent(buildResult, map[string]string{}, filepath.Join(root, "plain.vue")); err != nil {
			t.Fatalf("updateComponent(no extends) error = %v", err)
		}
		results := parserResultsOf(buildResult)
		if got := results[0].Content; got != results[0].RawContent {
			t.Fatalf("expected raw content to be copied, got %q", got)
		}
	})

	t.Run("already updated result is a no-op", func(t *testing.T) {
		buildResult := withParserResults(&module.BuildResult{}, &parser.ParserResult{
			Path:    filepath.Join(root, "done.vue"),
			Content: "ready",
			VueComponent: &meta.Component{
				Name: "DoneView",
				Path: filepath.Join(root, "done.vue"),
			},
		})
		if err := b.updateComponent(buildResult, map[string]string{}, filepath.Join(root, "done.vue")); err != nil {
			t.Fatalf("updateComponent(already updated) error = %v", err)
		}
		results := parserResultsOf(buildResult)
		if results[0].Content != "ready" {
			t.Fatalf("expected existing content to remain untouched, got %q", results[0].Content)
		}
	})

	t.Run("loads missing parse result from file and renders extends chain", func(t *testing.T) {
		basePath := filepath.Join(root, "BaseView.vue")
		childPath := filepath.Join(root, "ChildView.vue")
		baseSFC := `<template><div><p id="target">base</p></div></template>
<script lang="ts" _name="BaseView">
import { defineComponent } from 'vue';

export default defineComponent({
  name: 'BaseView',
});
</script>
<style>.base { color: red; }</style>`
		childSFC := `<template><xpath expr="//*[@id='target']" position="replace"><span id="child">child</span></xpath></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import BaseView from './BaseView.vue';

export default defineComponent({
  name: 'ChildView',
  extends: BaseView,
});
</script>
<style>.child { color: blue; }</style>`
		for path, content := range map[string]string{basePath: baseSFC, childPath: childSFC} {
			if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
				t.Fatalf("write %s: %v", path, err)
			}
		}

		childParsed, err := b.parser.Parse(map[string]string{}, childPath, childSFC)
		if err != nil {
			t.Fatalf("parse child: %v", err)
		}
		buildResult := withParserResults(&module.BuildResult{}, childParsed)

		if err := b.updateComponent(buildResult, map[string]string{}, childPath); err != nil {
			t.Fatalf("updateComponent(recursive) error = %v", err)
		}
		results := parserResultsOf(buildResult)
		if len(results) < 2 {
			t.Fatalf("expected parent parse result to be loaded, got %#v", results)
		}
		if childParsed.Content == "" {
			t.Fatal("expected child content to be rendered")
		}
		for _, want := range []string{"id=\"child\"", ".base { color: red; }", ".child { color: blue; }"} {
			if !strings.Contains(childParsed.Content, want) {
				t.Fatalf("expected rendered child content to contain %q, got:\n%s", want, childParsed.Content)
			}
		}
		if childParsed.VueComponent == nil || childParsed.RawTemplateNode == nil || childParsed.RawScriptNode == nil {
			t.Fatalf("expected reparsed child result to refresh parsed nodes, got %#v", childParsed)
		}
	})
}

func TestWebBuilderHelperFunctions(t *testing.T) {
	if got := (roleUiResourceGrantRow{}).TableName(); got != "auth_role_ui_resource" {
		t.Fatalf("TableName() = %q, want %q", got, "auth_role_ui_resource")
	}

	parentCases := []struct {
		name       string
		path       string
		selfID     string
		wantParent string
	}{
		{name: "empty path", path: "", selfID: "child", wantParent: ""},
		{name: "top level self", path: "child/", selfID: "child", wantParent: ""},
		{name: "nested self", path: "root/child/", selfID: "child", wantParent: "root"},
		{name: "path without self suffix", path: "root/child", selfID: "leaf", wantParent: "child"},
	}
	for _, tc := range parentCases {
		t.Run(tc.name, func(t *testing.T) {
			if got := parentIDFromPath(tc.path, tc.selfID); got != tc.wantParent {
				t.Fatalf("parentIDFromPath(%q, %q) = %q, want %q", tc.path, tc.selfID, got, tc.wantParent)
			}
		})
	}

	if got, ok := normalizeModelKey(" auth.User "); !ok || got != "auth.User" {
		t.Fatalf("normalizeModelKey(valid) = %q, %v", got, ok)
	}
	for _, raw := range []string{"auth", "auth.", ".User"} {
		if _, ok := normalizeModelKey(raw); ok {
			t.Fatalf("normalizeModelKey(%q) unexpectedly succeeded", raw)
		}
	}

	modelKey, method, ok := parseRpcRequire("service:/auth.User/read")
	if !ok || modelKey != "auth.User" || method != "read" {
		t.Fatalf("parseRpcRequire(service alias) = %q, %q, %v", modelKey, method, ok)
	}
	modelKey, method, ok = parseRpcRequire("rpc:/auth.User/*")
	if !ok || modelKey != "auth.User" || method != "*" {
		t.Fatalf("parseRpcRequire(wildcard) = %q, %q, %v", modelKey, method, ok)
	}
	for _, raw := range []string{"auth.User/read", "rpc:/auth/read", "rpc:/auth.User/"} {
		if _, _, ok := parseRpcRequire(raw); ok {
			t.Fatalf("parseRpcRequire(%q) unexpectedly succeeded", raw)
		}
	}
}

func TestBuildCtxAndBuildToDirCtxRespectCanceledContext(t *testing.T) {
	b := &WebModuleBuilder{
		runtimeScope:       newTestScope(),
		module:             &meta.Module{Name: "web", Path: "/virtual/modules/web"},
		publishDist:        false,
		distWebDirOverride: "previous",
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	if _, err := b.BuildCtx(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("BuildCtx(canceled) error = %v, want context.Canceled", err)
	}
	if b.distWebDirOverride != "previous" {
		t.Fatalf("BuildCtx should not mutate override, got %q", b.distWebDirOverride)
	}

	if _, err := b.BuildToDirCtx(ctx, "/tmp/dist/web"); !errors.Is(err, context.Canceled) {
		t.Fatalf("BuildToDirCtx(canceled) error = %v, want context.Canceled", err)
	}
	if b.distWebDirOverride != "previous" {
		t.Fatalf("BuildToDirCtx should restore override, got %q", b.distWebDirOverride)
	}
}

func TestBuildPipelineHelpers(t *testing.T) {
	t.Run("prebuild update build and BuildCtx succeed with fake plugins", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		if err := testRuntimeScope.db.Create(&meta.Module{
			BaseModel:     meta.BaseModel{Id: sql.NullString{String: "installed_auth", Valid: true}},
			Name:          "auth",
			Status:        meta.Installed,
			WebEntryPoint: entryPoint,
		}).Error; err != nil {
			t.Fatalf("seed installed module failed: %v", err)
		}

		preResults := []*parser.ParserResult{{Path: entryPoint, RawContent: "export const answer = 42", Content: "export const answer = 42"}}
		prePlugin := &buildTestPlugin{parserResults: preResults}
		buildPlugin := &buildTestPlugin{}
		builder := &WebModuleBuilder{
			runtimeScope:   testRuntimeScope,
			module:         moduleRef,
			entryPoint:     entryPoint,
			parser:         defaultparser.NewVueParser(testRuntimeScope, moduleRef),
			prebuildPlugin: prePlugin,
			buildPlugin:    buildPlugin,
			publishDist:    false,
		}

		prebuildResult, err := builder.prebuild()
		if err != nil {
			t.Fatalf("prebuild failed: %v", err)
		}
		prebuildParserResults := parserResultsOf(prebuildResult)
		if prebuildResult.Module != moduleRef || len(prebuildParserResults) != 1 {
			t.Fatalf("unexpected prebuild result: %#v", prebuildResult)
		}
		if prePlugin.defineCalls == 0 {
			t.Fatalf("expected prebuild plugin DefinePlugins to be called")
		}

		if err := builder.updatePrebuildResult(prebuildResult); err != nil {
			t.Fatalf("updatePrebuildResult failed: %v", err)
		}
		prebuildParserResults = parserResultsOf(prebuildResult)
		if len(prebuildParserResults[0].VueAppImportTree) != 1 || prebuildParserResults[0].VueAppImportTree[0] != entryPoint {
			t.Fatalf("expected VueAppImportTree to be populated, got %#v", prebuildParserResults[0].VueAppImportTree)
		}

		buildResult, err := builder.build(context.Background(), prebuildResult)
		if err != nil {
			t.Fatalf("build failed: %v", err)
		}
		if buildPlugin.defineCalls == 0 {
			t.Fatalf("expected build plugin DefinePlugins to be called")
		}
		if len(buildPlugin.storedResults) != 1 || buildPlugin.storedResults[0].Path != entryPoint {
			t.Fatalf("expected build plugin to receive prebuild parser results, got %#v", buildPlugin.storedResults)
		}
		buildParserResults := parserResultsOf(buildResult)
		if len(buildParserResults) != 1 || buildParserResults[0].Path != entryPoint {
			t.Fatalf("unexpected build result parser results: %#v", buildParserResults)
		}

		buildCtxPlugin := &buildTestPlugin{parserResults: []*parser.ParserResult{{Path: entryPoint, RawContent: "export const answer = 42", Content: "export const answer = 42"}}}
		buildCtxBuildPlugin := &buildTestPlugin{}
		buildCtxBuilder := &WebModuleBuilder{
			runtimeScope:   testRuntimeScope,
			module:         moduleRef,
			entryPoint:     entryPoint,
			parser:         defaultparser.NewVueParser(testRuntimeScope, moduleRef),
			prebuildPlugin: buildCtxPlugin,
			buildPlugin:    buildCtxBuildPlugin,
			publishDist:    false,
		}

		fullResult, err := buildCtxBuilder.BuildCtx(context.Background())
		if err != nil {
			t.Fatalf("BuildCtx failed: %v", err)
		}
		if fullResult == nil || fullResult.Module != moduleRef || len(parserResultsOf(fullResult)) != 1 {
			t.Fatalf("unexpected BuildCtx result: %#v", fullResult)
		}
		if buildCtxBuildPlugin.defineCalls == 0 {
			t.Fatalf("expected BuildCtx build plugin DefinePlugins to be called")
		}
	})

	t.Run("BuildCtx uses context session for runtime state", func(t *testing.T) {
		baseScope := newTestScopeWithDB(t).(*testScope)
		if err := baseScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("migrate base db: %v", err)
		}

		runtimeDB, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "webbuilder_runtime.db")), &gorm.Config{})
		if err != nil {
			t.Fatalf("open runtime sqlite: %v", err)
		}
		if err := runtimeDB.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("migrate runtime db: %v", err)
		}

		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, baseScope, "export const answer = 42\n")
		if err := runtimeDB.Create(&meta.Module{
			BaseModel:     meta.BaseModel{Id: sql.NullString{String: "installed_base", Valid: true}},
			Name:          "base",
			Status:        meta.Installed,
			WebEntryPoint: "./web/index.ts",
		}).Error; err != nil {
			t.Fatalf("seed runtime installed module: %v", err)
		}

		prebuildPlugin := &buildTestPlugin{parserResults: []*parser.ParserResult{{Path: entryPoint, RawContent: "export const answer = 42", Content: "export const answer = 42"}}}
		buildPlugin := &buildTestPlugin{}
		var parserRuntimeScope scope.Scope
		builder := &WebModuleBuilder{
			runtimeScope:   baseScope,
			module:         moduleRef,
			entryPoint:     entryPoint,
			prebuildPlugin: prebuildPlugin,
			buildPlugin:    buildPlugin,
			publishDist:    false,
			parserFactory: func(runtimeScope scope.Scope, module *meta.Module) parser.Parser {
				parserRuntimeScope = runtimeScope
				return fixedParser{}
			},
		}

		runtimeScope := &testScope{ctx: context.Background(), cfg: baseScope.cfg, db: runtimeDB, log: baseScope.log}
		ctx := scope.ContextWithScope(context.Background(), runtimeScope)
		if _, err := builder.BuildCtx(ctx); err != nil {
			t.Fatalf("BuildCtx(runtime scope) error = %v", err)
		}
		if len(prebuildPlugin.entryPointImports) != 1 || prebuildPlugin.entryPointImports[0] != "@/base/web/index" {
			t.Fatalf("prebuild entry imports = %#v, want [@/base/web/index]", prebuildPlugin.entryPointImports)
		}
		if len(buildPlugin.entryPointImports) != 1 || buildPlugin.entryPointImports[0] != "@/base/web/index" {
			t.Fatalf("build entry imports = %#v, want [@/base/web/index]", buildPlugin.entryPointImports)
		}
		if parserRuntimeScope == nil || parserRuntimeScope.Session() == nil || parserRuntimeScope.Session().DB != runtimeDB {
			t.Fatalf("expected runtime parser env to use runtime DB, got %#v", parserRuntimeScope)
		}
	})

	t.Run("BuildToDirCtx preserves runtime transaction when caller context has no transaction", func(t *testing.T) {
		baseScope := newTestScopeWithDB(t).(*testScope)
		if err := baseScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("migrate base db: %v", err)
		}

		runtimeDB, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "webbuilder_runtime_fallback.db")), &gorm.Config{})
		if err != nil {
			t.Fatalf("open runtime sqlite: %v", err)
		}
		if err := runtimeDB.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("migrate runtime db: %v", err)
		}

		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, baseScope, "export const answer = 42\n")
		if err := runtimeDB.Create(&meta.Module{
			BaseModel:     meta.BaseModel{Id: sql.NullString{String: "installed_base_tx", Valid: true}},
			Name:          "base",
			Status:        meta.Installed,
			WebEntryPoint: "./web/index.ts",
		}).Error; err != nil {
			t.Fatalf("seed runtime installed module: %v", err)
		}

		prebuildPlugin := &buildTestPlugin{parserResults: []*parser.ParserResult{{Path: entryPoint, RawContent: "export const answer = 42", Content: "export const answer = 42"}}}
		buildPlugin := &buildTestPlugin{}
		var parserRuntimeScope scope.Scope
		builder := &WebModuleBuilder{
			runtimeScope:   baseScope,
			module:         moduleRef,
			entryPoint:     entryPoint,
			prebuildPlugin: prebuildPlugin,
			buildPlugin:    buildPlugin,
			publishDist:    false,
			parserFactory: func(runtimeScope scope.Scope, module *meta.Module) parser.Parser {
				parserRuntimeScope = runtimeScope
				return fixedParser{}
			},
		}

		txSession := &scope.Session{DB: runtimeDB}
		tx := &webBuilderTestTransaction{session: txSession}
		tx.ctx = scope.ContextWithTransaction(context.Background(), tx)
		builder.runtimeScope = &testScope{ctx: tx.ctx, cfg: baseScope.cfg, db: baseScope.db, log: baseScope.log}

		if _, err := builder.BuildToDirCtx(context.Background(), filepath.Join(t.TempDir(), "dist", "web")); err != nil {
			t.Fatalf("BuildToDirCtx(background) error = %v", err)
		}

		if parserRuntimeScope == nil || parserRuntimeScope.Session() == nil || parserRuntimeScope.Session().DB != runtimeDB {
			t.Fatalf("expected runtime parser env to preserve transaction DB, got %#v", parserRuntimeScope)
		}
		if len(prebuildPlugin.entryPointImports) != 1 || prebuildPlugin.entryPointImports[0] != "@/base/web/index" {
			t.Fatalf("prebuild entry imports = %#v, want [@/base/web/index]", prebuildPlugin.entryPointImports)
		}
		if len(buildPlugin.entryPointImports) != 1 || buildPlugin.entryPointImports[0] != "@/base/web/index" {
			t.Fatalf("build entry imports = %#v, want [@/base/web/index]", buildPlugin.entryPointImports)
		}
	})

	t.Run("prebuild wraps esbuild errors", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const = 42\n")
		builder := &WebModuleBuilder{
			runtimeScope:   testRuntimeScope,
			module:         moduleRef,
			entryPoint:     entryPoint,
			prebuildPlugin: &buildTestPlugin{},
			buildPlugin:    &buildTestPlugin{},
			publishDist:    false,
		}

		if _, err := builder.prebuild(); err == nil || !strings.Contains(err.Error(), "Expected identifier") {
			t.Fatalf("expected esbuild syntax error, got %v", err)
		}
	})

	t.Run("prebuild aggregates plugin errors without locations", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		builder := &WebModuleBuilder{
			runtimeScope: testRuntimeScope,
			module:       moduleRef,
			entryPoint:   entryPoint,
			prebuildPlugin: &buildTestPlugin{definePlugins: []api.Plugin{{
				Name: "prebuild-multi-error",
				Setup: func(build api.PluginBuild) {
					build.OnStart(func() (api.OnStartResult, error) {
						return api.OnStartResult{Errors: []api.Message{{Text: ""}, {Text: "second prebuild error"}}}, nil
					})
				},
			}}},
			buildPlugin: &buildTestPlugin{},
		}

		if _, err := builder.prebuild(); err == nil || !strings.Contains(err.Error(), "second prebuild error : Unknown error") {
			t.Fatalf("expected aggregated prebuild plugin errors, got %v", err)
		}
	})

	t.Run("prebuild wraps parser result fetch errors", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		builder := &WebModuleBuilder{
			runtimeScope:   testRuntimeScope,
			module:         moduleRef,
			entryPoint:     entryPoint,
			prebuildPlugin: &buildTestPlugin{getErr: errors.New("prebuild parser boom")},
			buildPlugin:    &buildTestPlugin{},
			publishDist:    false,
		}

		if _, err := builder.prebuild(); err == nil || !strings.Contains(err.Error(), "Error getting parser results") {
			t.Fatalf("expected parser result fetch error, got %v", err)
		}
	})

	t.Run("build wraps esbuild errors and parser result fetch errors", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const = 42\n")
		builder := &WebModuleBuilder{
			runtimeScope: testRuntimeScope,
			module:       moduleRef,
			entryPoint:   entryPoint,
			buildPlugin:  &buildTestPlugin{},
			publishDist:  false,
		}

		if _, err := builder.build(context.Background(), &module.BuildResult{Module: moduleRef}); err == nil || !strings.Contains(err.Error(), "Expected identifier") {
			t.Fatalf("expected build syntax error, got %v", err)
		}

		moduleRef, entryPoint = setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		builder = &WebModuleBuilder{
			runtimeScope: testRuntimeScope,
			module:       moduleRef,
			entryPoint:   entryPoint,
			buildPlugin:  &buildTestPlugin{getErr: errors.New("build parser boom")},
			publishDist:  false,
		}

		if _, err := builder.build(context.Background(), &module.BuildResult{Module: moduleRef}); err == nil || !strings.Contains(err.Error(), "Error getting parser results") {
			t.Fatalf("expected build parser result error, got %v", err)
		}
	})

	t.Run("build aggregates plugin errors without locations", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		builder := &WebModuleBuilder{
			runtimeScope: testRuntimeScope,
			module:       moduleRef,
			entryPoint:   entryPoint,
			buildPlugin: &buildTestPlugin{definePlugins: []api.Plugin{{
				Name: "build-multi-error",
				Setup: func(build api.PluginBuild) {
					build.OnStart(func() (api.OnStartResult, error) {
						return api.OnStartResult{Errors: []api.Message{{Text: ""}, {Text: "second build error"}}}, nil
					})
				},
			}}},
			publishDist: false,
		}

		if _, err := builder.build(context.Background(), &module.BuildResult{Module: moduleRef}); err == nil || !strings.Contains(err.Error(), "second build error : Unknown error") {
			t.Fatalf("expected aggregated build plugin errors, got %v", err)
		}
	})

	t.Run("build publish mode requires generated index html", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		publishDir := filepath.Join(t.TempDir(), "publish-web")

		builder := &WebModuleBuilder{
			runtimeScope:       testRuntimeScope,
			module:             moduleRef,
			entryPoint:         entryPoint,
			buildPlugin:        &buildTestPlugin{},
			publishDist:        true,
			distWebDirOverride: publishDir,
		}
		if _, err := builder.build(context.Background(), &module.BuildResult{Module: moduleRef}); err == nil || !strings.Contains(err.Error(), "index.html not generated") {
			t.Fatalf("expected missing index.html error, got %v", err)
		}

		builder.buildPlugin = &buildTestPlugin{writeIndexHTML: true}
		buildResult, err := builder.build(context.Background(), &module.BuildResult{Module: moduleRef})
		if err != nil {
			t.Fatalf("expected publish build success, got %v", err)
		}
		if buildResult == nil {
			t.Fatalf("expected build result in publish mode")
		}
		if _, err := os.Stat(filepath.Join(publishDir, "index.html")); err != nil {
			t.Fatalf("expected generated index.html, got %v", err)
		}
	})

	t.Run("build publish mode stages into dist web when override is empty", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		targetDir := filepath.Join(testRuntimeScope.cfg.DistPath, "web")
		if err := os.MkdirAll(targetDir, 0o755); err != nil {
			t.Fatalf("mkdir target dir failed: %v", err)
		}
		if err := os.WriteFile(filepath.Join(targetDir, "old.txt"), []byte("old"), 0o644); err != nil {
			t.Fatalf("seed old target file failed: %v", err)
		}

		builder := &WebModuleBuilder{
			runtimeScope: testRuntimeScope,
			module:       moduleRef,
			entryPoint:   entryPoint,
			buildPlugin:  &buildTestPlugin{writeIndexHTML: true},
			publishDist:  true,
		}

		tmpRoot := filepath.Join(t.TempDir(), "custom-tmp")
		ctx := staging.WithOpID(staging.WithTmpRoot(context.Background(), tmpRoot), "webmodulebuilder-build-stage")
		buildResult, err := builder.build(ctx, &module.BuildResult{Module: moduleRef})
		if err != nil {
			t.Fatalf("expected staging publish build success, got %v", err)
		}
		if buildResult == nil {
			t.Fatalf("expected build result for staging publish")
		}
		if _, err := os.Stat(filepath.Join(targetDir, "index.html")); err != nil {
			t.Fatalf("expected staged index.html in final dist/web, got %v", err)
		}
		if _, err := os.Stat(filepath.Join(targetDir, "old.txt")); err == nil {
			t.Fatalf("expected staging commit to replace previous dist contents")
		}
		if _, err := os.Stat(filepath.Join(filepath.Dir(testRuntimeScope.cfg.DistPath), ".choysum", "tmp", "staging", "webmodulebuilder-build-stage")); err == nil {
			t.Fatalf("expected staging op directory to be cleaned up after commit")
		}
	})

	t.Run("updatePrebuildResult wraps db errors", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		builder := &WebModuleBuilder{
			runtimeScope: testRuntimeScope,
			module:       moduleRef,
			entryPoint:   entryPoint,
			buildPlugin:  &buildTestPlugin{},
			parser:       defaultparser.NewVueParser(testRuntimeScope, moduleRef),
		}

		err := builder.updatePrebuildResult(withParserResults(&module.BuildResult{Module: moduleRef}, &parser.ParserResult{Path: entryPoint, Content: "export const answer = 42"}))
		if err == nil || !strings.Contains(err.Error(), "Error finding module web entry points") {
			t.Fatalf("expected db error, got %v", err)
		}
	})
}

func TestBuildCtx_ChoyTailwindHook(t *testing.T) {
	t.Run("logs successful generate when web kit present", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		if err := testRuntimeScope.db.Create(&meta.Module{
			BaseModel:     meta.BaseModel{Id: sql.NullString{String: "installed_auth_tw", Valid: true}},
			Name:          "auth",
			Status:        meta.Installed,
			WebEntryPoint: entryPoint,
		}).Error; err != nil {
			t.Fatalf("seed installed module failed: %v", err)
		}

		modulesPath := filepath.Join(t.TempDir(), "modules")
		choyWeb := filepath.Join(modulesPath, "web", "web")
		styles := filepath.Join(choyWeb, "styles")
		pages := filepath.Join(choyWeb, "pages")
		for _, dir := range []string{styles, pages} {
			if err := os.MkdirAll(dir, 0o755); err != nil {
				t.Fatal(err)
			}
		}
		if err := os.WriteFile(filepath.Join(styles, "theme.css"), []byte(`@theme { --color-primary: red; }`), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(pages, "Gallery.vue"), []byte(`<div class="flex"></div>`), 0o644); err != nil {
			t.Fatal(err)
		}

		var logBuf bytes.Buffer
		testRuntimeScope.log = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))

		choysumHome := filepath.Join(t.TempDir(), ".choysum")
		builder := &WebModuleBuilder{
			runtimeScope: testRuntimeScope,
			runtimeOptions: runtimeOptions{
				modulesPath:        modulesPath,
				distPath:           filepath.Join(t.TempDir(), "dist"),
				defaultChoysumPath: choysumHome,
				webBaseURL:         "/web/",
			},
			module:         moduleRef,
			entryPoint:     entryPoint,
			parser:         defaultparser.NewVueParser(testRuntimeScope, moduleRef),
			prebuildPlugin: &buildTestPlugin{parserResults: []*parser.ParserResult{{Path: entryPoint, RawContent: "export const answer = 42", Content: "export const answer = 42"}}},
			buildPlugin:    &buildTestPlugin{},
			publishDist:    false,
		}
		if _, err := builder.BuildCtx(context.Background()); err != nil {
			t.Fatalf("BuildCtx: %v", err)
		}
		if !strings.Contains(logBuf.String(), "Choy kit Tailwind generated") {
			t.Fatalf("expected tailwind generate log, got %q", logBuf.String())
		}
		outPath, err := ChoyTailwindGeneratedCSSPath(choysumHome)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := os.Stat(outPath); err != nil {
			t.Fatalf("expected generated css at %s: %v", outPath, err)
		}
	})

	t.Run("quiet progress demotes generate info", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		if err := testRuntimeScope.db.Create(&meta.Module{
			BaseModel:     meta.BaseModel{Id: sql.NullString{String: "installed_auth_tw_quiet", Valid: true}},
			Name:          "auth",
			Status:        meta.Installed,
			WebEntryPoint: entryPoint,
		}).Error; err != nil {
			t.Fatalf("seed installed module failed: %v", err)
		}

		prev := ensureChoyTailwindCSS
		t.Cleanup(func() { ensureChoyTailwindCSS = prev })
		ensureChoyTailwindCSS = func(string, string) (*ChoyTailwindGenerateResult, error) {
			return &ChoyTailwindGenerateResult{
				Duration:       time.Millisecond,
				CandidateCount: 1,
				OutputPath:     "generated/styles/choy-tailwind.generated.css",
			}, nil
		}

		var logBuf bytes.Buffer
		testRuntimeScope.log = slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))

		builder := &WebModuleBuilder{
			runtimeScope: testRuntimeScope,
			runtimeOptions: runtimeOptions{
				modulesPath:        filepath.Join(t.TempDir(), "modules"),
				distPath:           filepath.Join(t.TempDir(), "dist"),
				defaultChoysumPath: filepath.Join(t.TempDir(), ".choysum"),
				webBaseURL:         "/web/",
			},
			module:         moduleRef,
			entryPoint:     entryPoint,
			parser:         defaultparser.NewVueParser(testRuntimeScope, moduleRef),
			prebuildPlugin: &buildTestPlugin{parserResults: []*parser.ParserResult{{Path: entryPoint, RawContent: "export const answer = 42", Content: "export const answer = 42"}}},
			buildPlugin:    &buildTestPlugin{},
			publishDist:    false,
		}
		ctx := logutil.WithQuietProgress(context.Background())
		if _, err := builder.BuildCtx(ctx); err != nil {
			t.Fatalf("BuildCtx: %v", err)
		}
		if logs := logBuf.String(); strings.Contains(logs, "Choy kit Tailwind generated") {
			t.Fatalf("quiet progress must demote Tailwind Info, got %q", logs)
		}
	})

	t.Run("warns when generate exceeds soft budget", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		if err := testRuntimeScope.db.Create(&meta.Module{
			BaseModel:     meta.BaseModel{Id: sql.NullString{String: "installed_auth_tw_budget", Valid: true}},
			Name:          "auth",
			Status:        meta.Installed,
			WebEntryPoint: entryPoint,
		}).Error; err != nil {
			t.Fatalf("seed installed module failed: %v", err)
		}

		prev := ensureChoyTailwindCSS
		t.Cleanup(func() { ensureChoyTailwindCSS = prev })
		ensureChoyTailwindCSS = func(string, string) (*ChoyTailwindGenerateResult, error) {
			return &ChoyTailwindGenerateResult{
				Duration:       ChoyTailwindBudget + time.Millisecond,
				CandidateCount: 1,
				OutputPath:     "generated/styles/choy-tailwind.generated.css",
			}, nil
		}

		var logBuf bytes.Buffer
		testRuntimeScope.log = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))

		builder := &WebModuleBuilder{
			runtimeScope: testRuntimeScope,
			runtimeOptions: runtimeOptions{
				modulesPath:        filepath.Join(t.TempDir(), "modules"),
				distPath:           filepath.Join(t.TempDir(), "dist"),
				defaultChoysumPath: filepath.Join(t.TempDir(), ".choysum"),
				webBaseURL:         "/web/",
			},
			module:         moduleRef,
			entryPoint:     entryPoint,
			parser:         defaultparser.NewVueParser(testRuntimeScope, moduleRef),
			prebuildPlugin: &buildTestPlugin{parserResults: []*parser.ParserResult{{Path: entryPoint, RawContent: "export const answer = 42", Content: "export const answer = 42"}}},
			buildPlugin:    &buildTestPlugin{},
			publishDist:    false,
		}
		if _, err := builder.BuildCtx(context.Background()); err != nil {
			t.Fatalf("BuildCtx: %v", err)
		}
		logs := logBuf.String()
		if !strings.Contains(logs, "Choy kit Tailwind generation exceeded soft budget") {
			t.Fatalf("expected soft-budget warn log, got %q", logs)
		}
		if !strings.Contains(logs, "Choy kit Tailwind generated") {
			t.Fatalf("expected tailwind generate info log, got %q", logs)
		}
	})

	t.Run("wraps generate errors", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")

		modulesPath := filepath.Join(t.TempDir(), "modules")
		styles := filepath.Join(modulesPath, "web", "web", "styles")
		if err := os.MkdirAll(styles, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(styles, "theme.css"), []byte(`@theme { --color-primary: red; }`), 0o644); err != nil {
			t.Fatal(err)
		}
		choysumHome := filepath.Join(t.TempDir(), ".choysum")
		outPath, err := ChoyTailwindGeneratedCSSPath(choysumHome)
		if err != nil {
			t.Fatal(err)
		}
		// Directory at the generated CSS path forces rename failure without chmod.
		if err := os.MkdirAll(outPath, 0o755); err != nil {
			t.Fatal(err)
		}

		builder := &WebModuleBuilder{
			runtimeScope: testRuntimeScope,
			runtimeOptions: runtimeOptions{
				modulesPath:        modulesPath,
				distPath:           filepath.Join(t.TempDir(), "dist"),
				defaultChoysumPath: choysumHome,
				webBaseURL:         "/web/",
			},
			module:         moduleRef,
			entryPoint:     entryPoint,
			parser:         defaultparser.NewVueParser(testRuntimeScope, moduleRef),
			prebuildPlugin: &buildTestPlugin{parserResults: []*parser.ParserResult{{Path: entryPoint, RawContent: "export const answer = 42", Content: "export const answer = 42"}}},
			buildPlugin:    &buildTestPlugin{},
		}
		_, err = builder.BuildCtx(context.Background())
		if err == nil || !strings.Contains(err.Error(), "Error generating Choy kit Tailwind CSS") {
			t.Fatalf("expected wrapped tailwind error, got %v", err)
		}
	})
}

func TestBuildCtx_WrapsStageErrors(t *testing.T) {
	t.Run("wraps prebuild errors", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const = 42\n")
		builder := &WebModuleBuilder{
			runtimeScope:   testRuntimeScope,
			module:         moduleRef,
			entryPoint:     entryPoint,
			parser:         defaultparser.NewVueParser(testRuntimeScope, moduleRef),
			prebuildPlugin: &buildTestPlugin{},
			buildPlugin:    &buildTestPlugin{},
		}

		if _, err := builder.BuildCtx(context.Background()); err == nil || !strings.Contains(err.Error(), "Error prebuilding") {
			t.Fatalf("expected wrapped prebuild error, got %v", err)
		}
	})

	t.Run("wraps validate errors", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		builder := &WebModuleBuilder{
			runtimeScope:   testRuntimeScope,
			module:         moduleRef,
			entryPoint:     entryPoint,
			parser:         defaultparser.NewVueParser(testRuntimeScope, moduleRef),
			prebuildPlugin: &buildTestPlugin{parserResults: []*parser.ParserResult{{Path: entryPoint, RawContent: "export const answer = 42", Content: "export const answer = 42"}}},
			buildPlugin: &buildTestPlugin{parserResults: []*parser.ParserResult{{
				Path:         entryPoint,
				VueComponent: &meta.Component{Name: "CycleView", Path: "/a.vue", Extends: "/a.vue"},
			}}},
		}

		if _, err := builder.BuildCtx(context.Background()); err == nil || !strings.Contains(err.Error(), "Error validating") || !strings.Contains(err.Error(), "circular dependency detected") {
			t.Fatalf("expected wrapped validate error, got %v", err)
		}
	})

	t.Run("wraps persist errors", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		moduleRef.Id = sql.NullString{String: "mod_build_ctx", Valid: true}
		builder := &WebModuleBuilder{
			runtimeScope:   testRuntimeScope,
			module:         moduleRef,
			entryPoint:     entryPoint,
			parser:         defaultparser.NewVueParser(testRuntimeScope, moduleRef),
			prebuildPlugin: &buildTestPlugin{parserResults: []*parser.ParserResult{{Path: entryPoint, RawContent: "export const answer = 42", Content: "export const answer = 42"}}},
			buildPlugin: &buildTestPlugin{parserResults: []*parser.ParserResult{{
				Path:       entryPoint,
				RawContent: "export const answer = 42",
				Content:    "export const answer = 42",
			}}},
		}

		if _, err := builder.BuildCtx(context.Background()); err == nil || !strings.Contains(err.Error(), "Error persisting build result") || !strings.Contains(err.Error(), "error persisting module components") {
			t.Fatalf("expected wrapped persist error, got %v", err)
		}
	})
}

func TestValidateWrapsBuildResultErrors(t *testing.T) {
	b := &WebModuleBuilder{}

	t.Run("wraps invalid inheritance chain", func(t *testing.T) {
		buildResult := withParserResults(&module.BuildResult{},
			&parser.ParserResult{VueComponent: &meta.Component{Name: "DemoView", Path: "/child.vue", Extends: "/base.vue"}},
			&parser.ParserResult{VueComponent: &meta.Component{Name: "DemoView", Path: "/sibling.vue", Extends: "/other.vue"}},
		)
		err := b.validate(buildResult)
		if err == nil || !strings.Contains(err.Error(), "invalid inheritance chain") {
			t.Fatalf("expected wrapped inheritance error, got %v", err)
		}
	})

	t.Run("wraps circular dependency", func(t *testing.T) {
		buildResult := withParserResults(&module.BuildResult{},
			&parser.ParserResult{VueComponent: &meta.Component{Name: "CycleView", Path: "/a.vue", Extends: "/a.vue"}},
		)
		err := b.validate(buildResult)
		if err == nil || !strings.Contains(err.Error(), "circular dependency detected") {
			t.Fatalf("expected wrapped circular dependency error, got %v", err)
		}
	})

	t.Run("ignores nil parser results and unrelated names", func(t *testing.T) {
		buildResult := withParserResults(&module.BuildResult{},
			&parser.ParserResult{},
			&parser.ParserResult{VueComponent: &meta.Component{Name: "FirstView", Path: "/first.vue"}},
			&parser.ParserResult{VueComponent: &meta.Component{Name: "SecondView", Path: "/second.vue", Extends: "/missing.vue"}},
		)
		if err := b.validate(buildResult); err != nil {
			t.Fatalf("expected validate to ignore unrelated components, got %v", err)
		}
	})

	t.Run("deduplicates symlink alias component paths", func(t *testing.T) {
		realRoot := filepath.Join(t.TempDir(), "real")
		realComponentPath := filepath.Join(realRoot, "views", "CompanyListView.vue")
		if err := os.MkdirAll(filepath.Dir(realComponentPath), 0o755); err != nil {
			t.Fatalf("mkdir component directory: %v", err)
		}
		if err := os.WriteFile(realComponentPath, []byte("<template><div/></template>\n"), 0o644); err != nil {
			t.Fatalf("write component file: %v", err)
		}

		aliasRoot := filepath.Join(t.TempDir(), "alias")
		if err := os.Symlink(realRoot, aliasRoot); err != nil {
			t.Skipf("symlink not supported in this environment: %v", err)
		}
		aliasComponentPath := filepath.Join(aliasRoot, "views", "CompanyListView.vue")

		realResult := &parser.ParserResult{VueComponent: &meta.Component{Name: "CompanyListView", Path: realComponentPath}}
		aliasResult := &parser.ParserResult{VueComponent: &meta.Component{Name: "CompanyListView", Path: aliasComponentPath}}
		buildResult := withParserResults(&module.BuildResult{}, realResult, aliasResult)
		if err := b.validate(buildResult); err != nil {
			t.Fatalf("expected validate to deduplicate symlink alias paths, got %v", err)
		}
		if aliasResult.VueComponent != realResult.VueComponent {
			t.Fatalf("expected deduplicated parser results to share canonical component pointer")
		}
	})
}

func TestWebBuilderPathWithinRoot_ResolvesSymlinkAliases(t *testing.T) {
	realRoot := filepath.Join(t.TempDir(), "real")
	moduleRealRoot := filepath.Join(realRoot, "modules", "base")
	insideRealPath := filepath.Join(moduleRealRoot, "web", "views", "CompanyListView.vue")
	if err := os.MkdirAll(filepath.Dir(insideRealPath), 0o755); err != nil {
		t.Fatalf("mkdir inside real path: %v", err)
	}
	if err := os.WriteFile(insideRealPath, []byte("<template><div/></template>\n"), 0o644); err != nil {
		t.Fatalf("write inside real file: %v", err)
	}

	aliasRoot := filepath.Join(t.TempDir(), "alias")
	if err := os.Symlink(realRoot, aliasRoot); err != nil {
		t.Skipf("symlink not supported in this environment: %v", err)
	}

	moduleAliasRoot := filepath.Join(aliasRoot, "modules", "base")
	insideAliasPath := filepath.Join(moduleAliasRoot, "web", "views", "CompanyListView.vue")
	if !webBuilderPathWithinRoot(insideRealPath, moduleAliasRoot) {
		t.Fatalf("expected real path %q to be within alias module root %q", insideRealPath, moduleAliasRoot)
	}
	if !webBuilderPathWithinRoot(insideAliasPath, moduleAliasRoot) {
		t.Fatalf("expected alias path %q to be within alias module root %q", insideAliasPath, moduleAliasRoot)
	}

	outsideRealPath := filepath.Join(realRoot, "modules", "auth", "web", "views", "LoginView.vue")
	if err := os.MkdirAll(filepath.Dir(outsideRealPath), 0o755); err != nil {
		t.Fatalf("mkdir outside real path: %v", err)
	}
	if err := os.WriteFile(outsideRealPath, []byte("<template><div/></template>\n"), 0o644); err != nil {
		t.Fatalf("write outside real file: %v", err)
	}
	if webBuilderPathWithinRoot(outsideRealPath, moduleAliasRoot) {
		t.Fatalf("expected outside path %q not to be within alias module root %q", outsideRealPath, moduleAliasRoot)
	}
}

func TestReparseXPathComponentsPropertyNode(t *testing.T) {
	t.Run("finds component property after reparsing", func(t *testing.T) {
		testRuntimeScope := newTestScope().(*testScope)
		root := t.TempDir()
		testRuntimeScope.cfg.ModulesPath = root
		if err := os.WriteFile(filepath.Join(root, "tsconfig.json"), []byte(`{"compilerOptions":{}}`), 0o644); err != nil {
			t.Fatalf("write tsconfig failed: %v", err)
		}
		builder := &WebModuleBuilder{runtimeScope: testRuntimeScope, module: &meta.Module{Name: "test", Path: root}}
		vueParser := defaultparser.NewVueParser(testRuntimeScope, builder.module)
		parsed, err := vueParser.Parse(map[string]string{}, filepath.Join(root, "ChildView.vue"), `<template><div/></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import Xpath from '/virtual/modules/core/web/component/xpath.vue';
import KeepMe from './KeepMe.vue';

export default defineComponent({
  name: 'ChildView',
  components: { Xpath: Xpath, KeepMe },
});
</script>`)
		if err != nil {
			t.Fatalf("parse failed: %v", err)
		}
		if parsed == nil || parsed.RawScriptNode == nil {
			t.Fatalf("expected RawScriptNode to be parsed")
		}

		node, err := builder.reparseXPathComponentsPropertyNode(htmlquery.InnerText(parsed.RawScriptNode), "Xpath")
		if err != nil {
			t.Fatalf("reparseXPathComponentsPropertyNode failed: %v", err)
		}
		if node == nil || !(strings.Contains(strings.TrimSpace(node.Text), "Xpath") || strings.Contains(strings.TrimSpace(node.ValueText), "Xpath")) {
			t.Fatalf("expected reparsed xpath property node, got %#v", node)
		}
	})

	t.Run("returns clear errors for invalid inputs", func(t *testing.T) {
		builder := &WebModuleBuilder{}
		if _, err := builder.reparseXPathComponentsPropertyNode("", "Xpath"); err == nil || !strings.Contains(err.Error(), "script content is empty") {
			t.Fatalf("expected empty content error, got %v", err)
		}
		if _, err := builder.reparseXPathComponentsPropertyNode("export default {}", "Xpath"); err == nil || !strings.Contains(err.Error(), "web builder context is not available") {
			t.Fatalf("expected missing builder context error, got %v", err)
		}
	})

	t.Run("returns symbol not found when reparsed script has no xpath component", func(t *testing.T) {
		testRuntimeScope := newTestScope().(*testScope)
		root := t.TempDir()
		testRuntimeScope.cfg.ModulesPath = root
		if err := os.WriteFile(filepath.Join(root, "tsconfig.json"), []byte(`{"compilerOptions":{}}`), 0o644); err != nil {
			t.Fatalf("write tsconfig failed: %v", err)
		}
		builder := &WebModuleBuilder{runtimeScope: testRuntimeScope, module: &meta.Module{Name: "test", Path: root}}
		vueParser := defaultparser.NewVueParser(testRuntimeScope, builder.module)
		parsed, err := vueParser.Parse(map[string]string{}, filepath.Join(root, "ChildView.vue"), `<template><div/></template>
<script lang="ts" _name="ChildView">
import { defineComponent } from 'vue';
import KeepMe from './KeepMe.vue';

export default defineComponent({
  name: 'ChildView',
  components: { KeepMe },
});
</script>`)
		if err != nil {
			t.Fatalf("parse failed: %v", err)
		}
		if parsed == nil || parsed.RawScriptNode == nil {
			t.Fatalf("expected RawScriptNode to be parsed")
		}

		if _, err := builder.reparseXPathComponentsPropertyNode(htmlquery.InnerText(parsed.RawScriptNode), "Xpath"); err == nil || !strings.Contains(err.Error(), "not found after reparse") {
			t.Fatalf("expected symbol not found error, got %v", err)
		}
	})
}

func TestInheritanceValidationHelpers(t *testing.T) {
	b := &WebModuleBuilder{}
	base := &meta.Component{Name: "DemoView", Path: "/base.vue"}
	child := &meta.Component{Name: "DemoView", Path: "/child.vue", Extends: "/base.vue"}
	grandchild := &meta.Component{Name: "DemoView", Path: "/grandchild.vue", Extends: "/child.vue"}
	pathMap := map[string]*meta.Component{
		base.Path:       base,
		child.Path:      child,
		grandchild.Path: grandchild,
	}

	if err := b.checkInheritanceChain([]*meta.Component{base, child, grandchild}, pathMap); err != nil {
		t.Fatalf("checkInheritanceChain(valid) error = %v", err)
	}

	sibling := &meta.Component{Name: "DemoView", Path: "/sibling.vue", Extends: "/other.vue"}
	if err := b.checkInheritanceChain([]*meta.Component{child, sibling}, map[string]*meta.Component{
		child.Path:   child,
		sibling.Path: sibling,
	}); err == nil || !strings.Contains(err.Error(), "same name but not in inheritance chain") {
		t.Fatalf("expected invalid inheritance chain error, got %v", err)
	}

	if err := b.checkCircularDependency(nil, pathMap, map[string]bool{}); err != nil {
		t.Fatalf("checkCircularDependency(nil) error = %v", err)
	}
	if err := b.checkCircularDependency(base, pathMap, map[string]bool{}); err != nil {
		t.Fatalf("checkCircularDependency(no extends) error = %v", err)
	}

	cycleA := &meta.Component{Name: "CycleView", Path: "/cycle-a.vue", Extends: "/cycle-b.vue"}
	cycleB := &meta.Component{Name: "CycleView", Path: "/cycle-b.vue", Extends: "/cycle-a.vue"}
	cycleMap := map[string]*meta.Component{
		cycleA.Path: cycleA,
		cycleB.Path: cycleB,
	}
	if err := b.checkCircularDependency(cycleA, cycleMap, map[string]bool{}); err == nil || !strings.Contains(err.Error(), "circular dependency detected") {
		t.Fatalf("expected circular dependency error, got %v", err)
	}
}

func TestEntryPointImportsCollectsModulesAndAppStores(t *testing.T) {
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	modulesDir := t.TempDir()
	testRuntimeScope.cfg.ModulesPath = modulesDir
	db := testRuntimeScope.db

	if err := db.AutoMigrate(&meta.Application{}, &meta.Module{}); err != nil {
		t.Fatalf("auto migrate failed: %v", err)
	}

	absEntry := filepath.Join(modulesDir, "partner", "web", "main.ts")
	if err := os.MkdirAll(filepath.Dir(absEntry), 0o755); err != nil {
		t.Fatalf("mkdir abs entry dir: %v", err)
	}
	if err := os.WriteFile(absEntry, []byte("export {}"), 0o644); err != nil {
		t.Fatalf("write abs entry: %v", err)
	}
	_, crmWebDir, _, err := modulegenerator.WorkspaceGeneratedAPITargets(modulesDir, "crm", runtimeOptionsFromScope(testRuntimeScope).defaultChoysumPath)
	if err != nil {
		t.Fatalf("WorkspaceGeneratedAPITargets(crm) error = %v", err)
	}
	appStore := filepath.Join(crmWebDir, "stores", "index.ts")
	crmStoreImportPath := normalizeAbsImportPath(appStore)
	if err := os.MkdirAll(filepath.Dir(appStore), 0o755); err != nil {
		t.Fatalf("mkdir app store dir: %v", err)
	}
	if err := os.WriteFile(appStore, []byte("export {}"), 0o644); err != nil {
		t.Fatalf("write app store: %v", err)
	}
	_, hrWebDir, _, err := modulegenerator.WorkspaceGeneratedAPITargets(modulesDir, "hr", runtimeOptionsFromScope(testRuntimeScope).defaultChoysumPath)
	if err != nil {
		t.Fatalf("WorkspaceGeneratedAPITargets(hr) error = %v", err)
	}
	hrStoreImportPath := normalizeAbsImportPath(filepath.Join(hrWebDir, "stores", "index.ts"))

	modules := []*meta.Module{
		{Name: "auth", Status: meta.Installed, WebEntryPoint: "./web/index.ts"},
		{Name: "base", Status: meta.Installed, WebEntryPoint: "./web/entry.ts"},
		{Name: "partner", Status: meta.Installed, WebEntryPoint: absEntry},
		{Name: "draft", Status: meta.Uninstalled, WebEntryPoint: "./web/draft.ts"},
	}
	for _, m := range modules {
		if err := db.Create(m).Error; err != nil {
			t.Fatalf("create module %s: %v", m.Name, err)
		}
	}
	for _, app := range []*meta.Application{{Name: "crm"}, {Name: "hr"}} {
		if err := db.Create(app).Error; err != nil {
			t.Fatalf("create app %s: %v", app.Name, err)
		}
	}

	b := &WebModuleBuilder{
		runtimeScope: testRuntimeScope,
		module:       &meta.Module{Name: "auth", Path: filepath.Join(modulesDir, "auth")},
	}

	imports := b.entryPointImports()
	importSet := make(map[string]bool, len(imports))
	for _, item := range imports {
		importSet[item] = true
	}

	if importSet["@/auth/web/index"] {
		t.Fatalf("expected builder to skip importing its own module entrypoint, got %#v", imports)
	}
	if !importSet["@/base/web/entry"] {
		t.Fatalf("expected relative installed module entrypoint to be imported, got %#v", imports)
	}
	if !importSet["@/partner/web/main"] {
		t.Fatalf("expected absolute installed module entrypoint to be normalized and imported, got %#v", imports)
	}
	if !importSet[crmStoreImportPath] {
		t.Fatalf("expected existing application store import, got %#v", imports)
	}
	if importSet["@/draft/web/draft"] {
		t.Fatalf("expected uninstalled module entrypoint to be skipped, got %#v", imports)
	}
	if importSet[hrStoreImportPath] {
		t.Fatalf("expected missing application store file to be skipped, got %#v", imports)
	}
}

func TestPersistModuleUiResourcesDeleteErrors(t *testing.T) {
	t.Run("empty names delete ui resources", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
			t.Fatalf("automigrate failed: %v", err)
		}
		b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
		if err := testRuntimeScope.db.Create(&meta.UiResource{
			BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_del", Valid: true}},
			Name:      "auth.menu.delete",
			ModuleId:  sql.NullString{String: "mod_del", Valid: true},
		}).Error; err != nil {
			t.Fatalf("seed ui resource: %v", err)
		}
		if err := testRuntimeScope.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_ui_resource_soft_delete
			BEFORE UPDATE OF deleted_at ON meta_ui_resource
			WHEN NEW.deleted_at IS NOT NULL
			BEGIN
				SELECT RAISE(ABORT, 'blocked ui resource soft delete');
			END`).Error; err != nil {
			t.Fatalf("create ui resource soft delete trigger: %v", err)
		}
		t.Cleanup(func() {
			_ = testRuntimeScope.db.Exec(`DROP TRIGGER IF EXISTS block_ui_resource_soft_delete`)
		})
		if err := b.persistModuleUiResources("mod_del", nil, nil, nil); err == nil {
			t.Fatal("expected delete ui resources error")
		}
	})

	t.Run("not in names delete ui resources", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
			t.Fatalf("automigrate failed: %v", err)
		}
		b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
		moduleID := "mod_prune"
		for _, row := range []*meta.UiResource{
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_keep", Valid: true}}, Name: "auth.menu.keep", ModuleId: sql.NullString{String: moduleID, Valid: true}},
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_drop", Valid: true}}, Name: "auth.menu.drop", ModuleId: sql.NullString{String: moduleID, Valid: true}},
		} {
			if err := testRuntimeScope.db.Create(row).Error; err != nil {
				t.Fatalf("seed ui resource: %v", err)
			}
		}
		resources := []*meta.UiResource{
			{Name: "auth.menu.keep", Type: meta.UiResourceTypeMenu},
			{Name: "auth.menu.drop", Type: meta.UiResourceTypeMenu},
		}
		if err := b.persistModuleUiResources(moduleID, resources, nil, nil); err != nil {
			t.Fatalf("initial persist failed: %v", err)
		}
		if err := testRuntimeScope.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_ui_resource_soft_delete
			BEFORE UPDATE OF deleted_at ON meta_ui_resource
			WHEN NEW.deleted_at IS NOT NULL
			BEGIN
				SELECT RAISE(ABORT, 'blocked ui resource soft delete');
			END`).Error; err != nil {
			t.Fatalf("create ui resource soft delete trigger: %v", err)
		}
		t.Cleanup(func() {
			_ = testRuntimeScope.db.Exec(`DROP TRIGGER IF EXISTS block_ui_resource_soft_delete`)
		})
		if err := b.persistModuleUiResources(moduleID, []*meta.UiResource{{Name: "auth.menu.keep", Type: meta.UiResourceTypeMenu}}, nil, nil); err == nil {
			t.Fatal("expected NOT IN delete ui resources error")
		}
	})

	t.Run("delete menu route relations", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.UiResourceMenuRoute{}); err != nil {
			t.Fatalf("automigrate menu routes failed: %v", err)
		}
		b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
		if err := testRuntimeScope.db.Migrator().DropTable(&meta.UiResourceMenuRoute{}); err != nil {
			t.Fatalf("drop menu route table: %v", err)
		}
		if err := b.deleteUiResourceRelationsByIDs([]string{"menu_1"}); err == nil {
			t.Fatal("expected delete menu route relations error")
		}
	})

	t.Run("delete route action relations", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
			t.Fatalf("automigrate relation tables failed: %v", err)
		}
		b := &WebModuleBuilder{runtimeScope: testRuntimeScope}
		if err := testRuntimeScope.db.Migrator().DropTable(&meta.UiResourceRouteAction{}); err != nil {
			t.Fatalf("drop route action table: %v", err)
		}
		if err := b.deleteUiResourceRelationsByIDs([]string{"menu_1"}); err == nil {
			t.Fatal("expected delete route action relations error")
		}
	})
}

func TestBuildOptionsExactPinsFromPackageJSON(t *testing.T) {
	t.Run("applies exact pins on prebuild and build", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		pkg := `{"peerDependencies":{"@tanstack/vue-table":"8.21.3","reka-ui":"2.10.4"}}`
		if err := os.WriteFile(filepath.Join(moduleRef.Path, "package.json"), []byte(pkg), 0o644); err != nil {
			t.Fatal(err)
		}
		plugin := &buildTestPlugin{}
		builder := &WebModuleBuilder{
			runtimeScope:   testRuntimeScope,
			module:         moduleRef,
			entryPoint:     entryPoint,
			prebuildPlugin: plugin,
			buildPlugin:    plugin,
		}
		var logBuf bytes.Buffer
		testRuntimeScope.log = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn}))
		for _, prebuild := range []bool{true, false} {
			opts := builder.buildOptions(prebuild)
			if opts == nil || len(opts.Plugins) == 0 {
				t.Fatalf("prebuild=%v: expected plugins from exact pins path", prebuild)
			}
		}
		if strings.Contains(logBuf.String(), "exact peer pins from package.json unavailable") {
			t.Fatalf("expected package.json pins to be read, got warn %q", logBuf.String())
		}
	})

	t.Run("warns when package.json pins are unreadable", func(t *testing.T) {
		testRuntimeScope := newTestScopeWithDB(t).(*testScope)
		if err := testRuntimeScope.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
			t.Fatalf("auto migrate failed: %v", err)
		}
		moduleRef, entryPoint := setupBuildPipelineTestFiles(t, testRuntimeScope, "export const answer = 42\n")
		if err := os.Mkdir(filepath.Join(moduleRef.Path, "package.json"), 0o755); err != nil {
			t.Fatal(err)
		}
		var logBuf bytes.Buffer
		testRuntimeScope.log = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn}))
		plugin := &buildTestPlugin{}
		builder := &WebModuleBuilder{
			runtimeScope:   testRuntimeScope,
			module:         moduleRef,
			entryPoint:     entryPoint,
			prebuildPlugin: plugin,
			buildPlugin:    plugin,
		}
		for _, prebuild := range []bool{true, false} {
			_ = builder.buildOptions(prebuild)
		}
		if !strings.Contains(logBuf.String(), "exact peer pins from package.json unavailable") {
			t.Fatalf("expected pin warn log, got %q", logBuf.String())
		}
	})
}

func TestAppendExactPinsFromPackageJSONNilReceiver(t *testing.T) {
	opts := []esmresolver.Option{esmresolver.WithTarget("es2020")}
	var nilBuilder *WebModuleBuilder
	got := nilBuilder.appendExactPinsFromPackageJSON(opts)
	if len(got) != len(opts) {
		t.Fatalf("nil receiver must return opts unchanged, got %d", len(got))
	}
	empty := &WebModuleBuilder{}
	got = empty.appendExactPinsFromPackageJSON(opts)
	if len(got) != len(opts) {
		t.Fatalf("nil module must return opts unchanged, got %d", len(got))
	}
	blankPath := &WebModuleBuilder{module: &meta.Module{Name: "partner", Path: "  "}}
	got = blankPath.appendExactPinsFromPackageJSON(opts)
	if len(got) != len(opts) {
		t.Fatalf("blank module path must return opts unchanged, got %d", len(got))
	}
}

func TestAppendExactPinsFromPackageJSONSkipsVue(t *testing.T) {
	root := t.TempDir()
	domain := filepath.Join(root, "partner")
	if err := os.MkdirAll(domain, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(domain, "package.json"), []byte(`{"dependencies":{"vue":"3.5.13"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	builder := &WebModuleBuilder{module: &meta.Module{Name: "partner", Path: domain}}
	opts := builder.appendExactPinsFromPackageJSON(nil)
	if len(opts) != 1 {
		t.Fatalf("host vue pins must always apply, got %d opts", len(opts))
	}
	r := esmresolver.New(opts...)
	// No sibling modules/web ⇒ fallback const; domain exact vue must not win.
	if got := r.BareImportPin("vue"); got != choysummount.VuePackageVersion {
		t.Fatalf("vue pin = %q want fallback %q (domain vue must not win)", got, choysummount.VuePackageVersion)
	}
	if got := r.BareImportPin("@vue/runtime-core"); got != choysummount.VuePackageVersion {
		t.Fatalf("@vue/runtime-core pin = %q want %q", got, choysummount.VuePackageVersion)
	}
	if err := os.WriteFile(filepath.Join(domain, "package.json"), []byte(`{"dependencies":{"vue":"3.5.13","local-only":"1.2.3"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	opts = builder.appendExactPinsFromPackageJSON(nil)
	if len(opts) != 1 {
		t.Fatalf("non-vue exact pins must still apply, got %d", len(opts))
	}
	r = esmresolver.New(opts...)
	if r.BareImportPin("local-only") != "1.2.3" {
		t.Fatalf("expected local-only pin, got %q", r.BareImportPin("local-only"))
	}
	if r.BareImportPin("vue") != choysummount.VuePackageVersion {
		t.Fatalf("fallback vue must still win over domain, got %q", r.BareImportPin("vue"))
	}
}

func TestAppendExactPinsFromPackageJSONKitVueIsSSOT(t *testing.T) {
	root := t.TempDir()
	domain := filepath.Join(root, "partner")
	kit := filepath.Join(root, "web")
	for _, dir := range []string{domain, kit} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(kit, "package.json"), []byte(`{"peerDependencies":{"vue":"3.9.9","reka-ui":"2.10.4","@vue/test-utils":"2.4.6"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(domain, "package.json"), []byte(`{"dependencies":{"vue":"1.0.0","local-only":"1.2.3","@vue/test-utils":"2.4.0","@vue/runtime-dom":"1.0.0"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	builder := &WebModuleBuilder{module: &meta.Module{Name: "partner", Path: domain}}
	opts := builder.appendExactPinsFromPackageJSON(nil)
	r := esmresolver.New(opts...)
	if got := r.BareImportPin("vue"); got != "3.9.9" {
		t.Fatalf("kit modules/web exact vue is SSOT, got %q", got)
	}
	if got := r.BareImportPin("@vue/runtime-dom"); got != "3.9.9" {
		t.Fatalf("domain @vue/runtime-dom must not override host vue, got %q", got)
	}
	// Non-host @vue/* keeps nearest-module-wins (domain overrides kit).
	if got := r.BareImportPin("@vue/test-utils"); got != "2.4.0" {
		t.Fatalf("@vue/test-utils should not be host-skipped, got %q", got)
	}
	if r.BareImportPin("reka-ui") != "2.10.4" || r.BareImportPin("local-only") != "1.2.3" {
		t.Fatalf("other exact pins missing: reka=%q local=%q", r.BareImportPin("reka-ui"), r.BareImportPin("local-only"))
	}
}

func TestAppendExactPinsFromPackageJSONVueSourceWarn(t *testing.T) {
	root := t.TempDir()
	domain := filepath.Join(root, "partner")
	kit := filepath.Join(root, "web")
	for _, dir := range []string{domain, kit} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	// kit package.json as a directory → ExactPinsFromPackageJSON error on vueSource.
	if err := os.Mkdir(filepath.Join(kit, "package.json"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(domain, "package.json"), []byte(`{"dependencies":{"local-only":"1.2.3"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	var logBuf bytes.Buffer
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	testRuntimeScope.log = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn}))
	builder := &WebModuleBuilder{
		runtimeScope: testRuntimeScope,
		module:       &meta.Module{Name: "partner", Path: domain},
	}
	opts := builder.appendExactPinsFromPackageJSON(nil)
	r := esmresolver.New(opts...)
	if got := r.BareImportPin("vue"); got != choysummount.VuePackageVersion {
		t.Fatalf("unreadable kit ⇒ fallback vue, got %q", got)
	}
	if r.BareImportPin("local-only") != "1.2.3" {
		t.Fatalf("domain pins must still apply, got %q", r.BareImportPin("local-only"))
	}
	if !strings.Contains(logBuf.String(), "exact peer pins from package.json unavailable") {
		t.Fatalf("expected vueSource warn, got %q", logBuf.String())
	}
	// Cached read: unavailable must appear once for the kit path (not duplicated by mergePins).
	if strings.Count(logBuf.String(), "exact peer pins from package.json unavailable") != 1 {
		t.Fatalf("expected a single unavailable warn (pin cache), got %q", logBuf.String())
	}
	if strings.Contains(logBuf.String(), "no exact vue pin in package.json") {
		t.Fatalf("unreadable package.json must not emit missing-pin warn, got %q", logBuf.String())
	}
}

func TestAppendExactPinsFromPackageJSONWebModuleIsKitHost(t *testing.T) {
	root := t.TempDir()
	web := filepath.Join(root, "web")
	if err := os.MkdirAll(web, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(web, "package.json"), []byte(`{"peerDependencies":{"vue":"3.8.8","reka-ui":"2.10.4"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	builder := &WebModuleBuilder{module: &meta.Module{Name: "web", Path: web}}
	opts := builder.appendExactPinsFromPackageJSON(nil)
	r := esmresolver.New(opts...)
	if got := r.BareImportPin("vue"); got != "3.8.8" {
		t.Fatalf("building kit host must use its own exact vue, got %q", got)
	}
	if got := r.BareImportPin("reka-ui"); got != "2.10.4" {
		t.Fatalf("reka-ui pin = %q", got)
	}
}

func TestAppendExactPinsFromPackageJSONNoExactVueWarn(t *testing.T) {
	root := t.TempDir()
	domain := filepath.Join(root, "partner")
	kit := filepath.Join(root, "web")
	for _, dir := range []string{domain, kit} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(kit, "package.json"), []byte(`{"peerDependencies":{"vue":"^3.5.35","reka-ui":"2.10.4"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(domain, "package.json"), []byte(`{"dependencies":{"local-only":"1.2.3"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	var logBuf bytes.Buffer
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	testRuntimeScope.log = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn}))
	builder := &WebModuleBuilder{
		runtimeScope: testRuntimeScope,
		module:       &meta.Module{Name: "partner", Path: domain},
	}
	opts := builder.appendExactPinsFromPackageJSON(nil)
	r := esmresolver.New(opts...)
	if got := r.BareImportPin("vue"); got != choysummount.VuePackageVersion {
		t.Fatalf("range vue ⇒ fallback, got %q", got)
	}
	if !strings.Contains(logBuf.String(), "no exact vue pin in package.json; using fallback") {
		t.Fatalf("expected fallback warn, got %q", logBuf.String())
	}
	if r.BareImportPin("reka-ui") != "2.10.4" {
		t.Fatalf("reka-ui must still pin, got %q", r.BareImportPin("reka-ui"))
	}
}

func TestAppendExactPinsFromPackageJSONRejectedKitVueWarn(t *testing.T) {
	root := t.TempDir()
	domain := filepath.Join(root, "partner")
	kit := filepath.Join(root, "web")
	for _, dir := range []string{domain, kit} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	// "3.5.38.4" passes ExactPinsFromPackageJSON but fails exactVuePin.
	if err := os.WriteFile(filepath.Join(kit, "package.json"), []byte(`{"peerDependencies":{"vue":"3.5.38.4","reka-ui":"2.10.4"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(domain, "package.json"), []byte(`{"dependencies":{"local-only":"1.2.3"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	var logBuf bytes.Buffer
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	testRuntimeScope.log = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn}))
	builder := &WebModuleBuilder{
		runtimeScope: testRuntimeScope,
		module:       &meta.Module{Name: "partner", Path: domain},
	}
	opts := builder.appendExactPinsFromPackageJSON(nil)
	r := esmresolver.New(opts...)
	if got := r.BareImportPin("vue"); got != choysummount.VuePackageVersion {
		t.Fatalf("rejected kit vue ⇒ fallback, got %q", got)
	}
	if !strings.Contains(logBuf.String(), "kit exact vue rejected by host pin validator; using fallback") {
		t.Fatalf("expected rejection warn, got %q", logBuf.String())
	}
	if !strings.Contains(logBuf.String(), "3.5.38.4") {
		t.Fatalf("warn should include declared version, got %q", logBuf.String())
	}
}

func TestAppendExactPinsFromPackageJSONMergesKitHost(t *testing.T) {
	root := t.TempDir()
	domain := filepath.Join(root, "partner")
	kit := filepath.Join(root, "web")
	for _, dir := range []string{domain, kit} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(kit, "package.json"), []byte(`{"peerDependencies":{"reka-ui":"2.10.4","shared":"1.0.0"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(domain, "package.json"), []byte(`{"dependencies":{"shared":"9.9.9","local-only":"1.2.3"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	var logBuf bytes.Buffer
	testRuntimeScope := newTestScopeWithDB(t).(*testScope)
	testRuntimeScope.log = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn}))
	builder := &WebModuleBuilder{
		runtimeScope: testRuntimeScope,
		module:       &meta.Module{Name: "partner", Path: domain},
	}
	opts := builder.appendExactPinsFromPackageJSON(nil)
	if len(opts) != 1 {
		t.Fatalf("expected one WithBareImportPins option from kit+own merge, got %d", len(opts))
	}
	if !strings.Contains(logBuf.String(), "conflicting exact pins") || !strings.Contains(logBuf.String(), "shared") {
		t.Fatalf("expected conflict warn for shared pin, got %q", logBuf.String())
	}
	// Trailing separator on module path must still resolve sibling modules/web.
	builder.module.Path = domain + string(os.PathSeparator)
	opts = builder.appendExactPinsFromPackageJSON(nil)
	if len(opts) != 1 {
		t.Fatalf("trailing-separator module path must still merge kit pins, got %d", len(opts))
	}
	// Whitespace-padded paths must TrimSpace before Clean/I/O.
	builder.module.Path = "  " + domain + "  "
	opts = builder.appendExactPinsFromPackageJSON(nil)
	if len(opts) != 1 {
		t.Fatalf("whitespace-padded module path must still merge kit pins, got %d", len(opts))
	}
	// Domain-only empty pins still pick up kit host pins.
	if err := os.WriteFile(filepath.Join(domain, "package.json"), []byte(`{"dependencies":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	builder.module.Path = domain
	opts = builder.appendExactPinsFromPackageJSON(nil)
	if len(opts) != 1 {
		t.Fatalf("kit host pins alone must still produce an option, got %d", len(opts))
	}
}

func TestHintForParserIssueCode(t *testing.T) {
	t.Parallel()
	want := map[parser.UiResourceIssueCode]string{
		parser.UiResourceIssueCodeDeclIDNotLiteral:           "use a string literal id in defineRoute/defineMenu/defineAction",
		parser.UiResourceIssueCodeDeclRequiresNotLiteral:     "use a static object array for requires, for example [{ model: 'auth.User' }] or [{ model: 'auth.User', method: 'Browse' }]",
		parser.UiResourceIssueCodeDeclDefaultRolesNotLiteral: "use a static string array for defaultRoles, for example ['auth.user']",
		parser.UiResourceIssueCodeDeclIDNamingSuggested:      "prefer [application].[type].[name] with lowercase snake_case segments, for example auth.route.user_list",
		parser.UiResourceIssueCodeModelIDNotLiteral:          "use a literal model id like auth.User in defineModelActions",
		parser.UiResourceIssueCodeModelIDInvalidFormat:       "model id must follow [application].[ModelName], for example auth.User",
		parser.UiResourceIssueCodeModelIDEmptySegment:        "model id must follow [application].[ModelName], for example auth.User",
		parser.UiResourceIssueCodeRouteActionsNotLiteral:     "use a static string array for actions, for example ['auth.action.user_edit']",
		parser.UiResourceIssueCodeRouteActionEntryNotLiteral: "use a static string array for actions, for example ['auth.action.user_edit']",
		parser.UiResourceIssueCodePublicRouteHasActions:      "remove actions from public routes; only authenticated routes can bind ACTION resources",
		parser.UiResourceIssueCodeParentMenuOnlyForMenu:      "keep parentMenu only on defineMenu; use menu path inference and route.actions for other relations",
	}
	for code, expected := range want {
		if got := hintForParserIssueCode(code); got != expected {
			t.Fatalf("%v hint = %q want %q", code, got, expected)
		}
	}
	if got := hintForParserIssueCode(parser.UiResourceIssueCode("unknown")); got != "" {
		t.Fatalf("unknown code hint = %q", got)
	}
}

func TestMustJSONAndOptionalJSON(t *testing.T) {
	t.Parallel()
	if got := string(mustJSON(nil)); got != "[]" {
		t.Fatalf("mustJSON(nil) = %q", got)
	}
	if got := string(mustJSON([]string{"a"})); got != `["a"]` {
		t.Fatalf("mustJSON slice = %q", got)
	}
	// json.Marshal fails for channels; mustJSON falls back to [].
	ch := make(chan int)
	if got := string(mustJSON(ch)); got != "[]" {
		t.Fatalf("mustJSON(chan) = %q", got)
	}
	if got := mustOptionalJSON(nil); got != nil {
		t.Fatalf("mustOptionalJSON(nil) = %q", got)
	}
	if got := string(mustOptionalJSON(map[string]int{"n": 1})); got != `{"n":1}` {
		t.Fatalf("mustOptionalJSON map = %q", got)
	}
	if got := mustOptionalJSON(ch); got != nil {
		t.Fatalf("mustOptionalJSON(chan) = %q", got)
	}
}

func TestNormalizeUiPathAndDeclLocation(t *testing.T) {
	t.Parallel()
	if got := normalizeUiPath(""); got != "" {
		t.Fatalf("empty = %q", got)
	}
	if got := normalizeUiPath("users"); got != "/users" {
		t.Fatalf("prefix = %q", got)
	}
	if got := normalizeUiPath("/users/"); got != "/users" {
		t.Fatalf("trim slash = %q", got)
	}
	if got := normalizeUiPath("/"); got != "/" {
		t.Fatalf("root = %q", got)
	}
	path, line, col := declLocation(nil)
	if path != "" || line != 0 || col != 0 {
		t.Fatalf("nil decl = %q %d %d", path, line, col)
	}
	path, line, col = declLocation(&parser.UiResourceDecl{SourcePath: " web/x.ts ", SourceLine: 3, SourceColumn: 4})
	if path != "web/x.ts" || line != 3 || col != 4 {
		t.Fatalf("decl = %q %d %d", path, line, col)
	}
}

func TestEqualTrimmedStringSlicesAndNames(t *testing.T) {
	t.Parallel()
	if !equalTrimmedStringSlices([]string{" a ", "b"}, []string{"a", " b "}) {
		t.Fatal("expected trimmed equal")
	}
	if equalTrimmedStringSlices([]string{"a"}, []string{"a", "b"}) {
		t.Fatal("length mismatch should differ")
	}
	if equalTrimmedStringSlices([]string{"a"}, []string{"b"}) {
		t.Fatal("value mismatch should differ")
	}
	if got := normalizeTemplateComponentName("  Choy-App_Shell "); got != "choyappshell" {
		t.Fatalf("normalize name = %q", got)
	}
	if got := normalizeTemplateComponentName("   "); got != "" {
		t.Fatalf("blank name = %q", got)
	}
	if got := resolveModuleApplication(nil); got != "" {
		t.Fatalf("nil module = %q", got)
	}
	if got := resolveModuleApplication(&meta.Module{ApplicationStr: " auth "}); got != "auth" {
		t.Fatalf("module app = %q want auth", got)
	}
}

func TestValidateOverrideCompatibility(t *testing.T) {
	t.Parallel()
	if err := validateOverrideCompatibility("x", nil, &parser.UiResourceDecl{Type: "route"}); err != nil {
		t.Fatalf("nil prev: %v", err)
	}
	prev := &parser.UiResourceDecl{Type: "route"}
	next := &parser.UiResourceDecl{Type: "menu"}
	if err := validateOverrideCompatibility("x", prev, next); err == nil || !strings.Contains(err.Error(), "cannot change type") {
		t.Fatalf("type change err = %v", err)
	}
	if err := validateOverrideCompatibility("x", prev, &parser.UiResourceDecl{Type: "route"}); err != nil {
		t.Fatalf("same type: %v", err)
	}
}
