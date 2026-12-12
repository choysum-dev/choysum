// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"database/sql"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/antchfx/htmlquery"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/parser"
	defaultparser "github.com/choysum-dev/choysum/internal/parser/vueparser"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"golang.org/x/net/html"
)

func TestGetScriptNodeExtendsRewriteResidualPaths(t *testing.T) {
	ts := newTestScope()
	b := &WebModuleBuilder{runtimeScope: ts}
	p := defaultparser.NewVueParser(ts, &meta.Module{Name: "test", Path: "/virtual/modules/test"})

	t.Run("spec-only fallback and nil import", func(t *testing.T) {
		childSFC := `<template><div/></template>
<script lang="ts" _name="Child">
import { defineComponent } from 'vue';
import ParentView from './Parent.vue';
export default defineComponent({ name: 'Child', extends: ParentView });
</script>`
		childParsed, err := p.Parse(map[string]string{}, "/virtual/modules/test/web/Child.vue", childSFC)
		if err != nil {
			t.Fatal(err)
		}
		childParsed.VueComponent.RawExtends = "./Parent.vue"
		childParsed.VueComponent.Extends = "/virtual/modules/test/web/ParentResolved.vue"
		childParsed.VueExtendsProperty = &parser.PropertyNode{ValueText: "ParentView"}
		childParsed.Imports = map[string]*parser.Import{
			"ParentView": {
				ModuleSpecPath: "./Parent.vue",
				ModuleSpecText: "'./Parent.vue'",
				Text:           "",
			},
			"nilRef": nil,
		}
		node, err := b.getScriptNode(childParsed, nil)
		if err != nil {
			t.Fatalf("getScriptNode: %v", err)
		}
		if !strings.Contains(htmlquery.InnerText(node), "/virtual/modules/test/web/ParentResolved.vue") {
			t.Fatalf("expected spec-only rewrite, got:\n%s", htmlquery.InnerText(node))
		}
	})

	t.Run("extendsRef from text space trim and import map rewrite", func(t *testing.T) {
		childSFC := `<template><div/></template>
<script lang="ts" _name="Child">
import { defineComponent } from 'vue';
import ParentView from './Parent.vue';
export default defineComponent({ name: 'Child', extends: ParentView });
</script>`
		childParsed, err := p.Parse(map[string]string{}, "/virtual/modules/test/web/Child2.vue", childSFC)
		if err != nil {
			t.Fatal(err)
		}
		childParsed.VueComponent.RawExtends = "./missing.vue"
		childParsed.VueComponent.Extends = "/virtual/modules/test/web/NewParent.vue"
		childParsed.VueExtendsProperty = &parser.PropertyNode{
			ValueText: "",
			Text:      "ParentView.setup extra",
		}
		childParsed.Imports = map[string]*parser.Import{
			"ParentView": {
				ModuleSpecPath: "./missing.vue",
				ModuleSpecText: "'./Parent.vue'",
				Text:           "import ParentView from './Parent.vue';",
			},
		}
		node, err := b.getScriptNode(childParsed, nil)
		if err != nil {
			t.Fatalf("getScriptNode: %v", err)
		}
		if !strings.Contains(htmlquery.InnerText(node), "/virtual/modules/test/web/NewParent.vue") {
			t.Fatalf("expected extendsRef rewrite, got:\n%s", htmlquery.InnerText(node))
		}
	})

	t.Run("regex import fallback", func(t *testing.T) {
		childSFC := `<template><div/></template>
<script lang="ts" _name="Child">
import { defineComponent } from 'vue';
import ParentView from './Parent.vue';
export default defineComponent({ name: 'Child', extends: ParentView });
</script>`
		childParsed, err := p.Parse(map[string]string{}, "/virtual/modules/test/web/Child3.vue", childSFC)
		if err != nil {
			t.Fatal(err)
		}
		childParsed.VueComponent.RawExtends = "./missing-raw.vue"
		childParsed.VueComponent.Extends = "/virtual/modules/test/web/RegexParent.vue"
		childParsed.VueExtendsProperty = &parser.PropertyNode{ValueText: "ParentView"}
		childParsed.Imports = map[string]*parser.Import{
			"ParentView": {
				ModuleSpecPath: "./missing-raw.vue",
				ModuleSpecText: "'./wrong.vue'",
				Text:           "import ParentView from './wrong.vue';",
			},
		}
		node, err := b.getScriptNode(childParsed, nil)
		if err != nil {
			t.Fatalf("getScriptNode: %v", err)
		}
		content := htmlquery.InnerText(node)
		if !strings.Contains(content, "/virtual/modules/test/web/RegexParent.vue") {
			t.Fatalf("expected regex fallback rewrite, got:\n%s", content)
		}
	})

	t.Run("multiline from canonicalization", func(t *testing.T) {
		childSFC := `<template><div/></template>
<script lang="ts" _name="Child">
import { defineComponent } from 'vue';
import ParentView from
  './Parent.vue';
export default defineComponent({ name: 'Child', extends: ParentView });
</script>`
		childParsed, err := p.Parse(map[string]string{}, "/virtual/modules/test/web/Child4.vue", childSFC)
		if err != nil {
			t.Fatal(err)
		}
		childParsed.VueComponent.RawExtends = childParsed.VueComponent.Extends
		childParsed.VueComponent.Extends = "/virtual/modules/test/web/MultiParent.vue"
		for _, imp := range childParsed.Imports {
			if imp != nil && imp.ReferenceIdent == "ParentView" {
				imp.ModuleSpecPath = childParsed.VueComponent.RawExtends
				imp.Text = "import ParentView from\n  './Parent.vue';"
				imp.ModuleSpecText = "'./Parent.vue'"
			}
		}
		node, err := b.getScriptNode(childParsed, nil)
		if err != nil {
			t.Fatalf("getScriptNode: %v", err)
		}
		if !strings.Contains(htmlquery.InnerText(node), "/virtual/modules/test/web/MultiParent.vue") {
			t.Fatalf("expected multiline rewrite, got:\n%s", htmlquery.InnerText(node))
		}
	})
}

func TestGetScriptNodeCoreWebFallbackNilProperty(t *testing.T) {
	ts := newTestScope()
	b := &WebModuleBuilder{
		runtimeScope:   ts,
		runtimeOptions: runtimeOptions{modulesPath: "/virtual/modules"},
	}
	p := defaultparser.NewVueParser(ts, &meta.Module{Name: "test", Path: "/virtual/modules/test"})
	parsed, err := p.Parse(map[string]string{}, "/virtual/modules/test/web/C.vue", `<template><motion.div/></template>
<script lang="ts" _name="C">
import { defineComponent } from 'vue';
import Xpath from '/virtual/modules/core/web/component/index';
export default defineComponent({ name: 'C', components: { Xpath } });
</script>`)
	if err != nil {
		t.Fatal(err)
	}
	parentParsed, err := p.Parse(map[string]string{}, "/virtual/modules/test/web/P.vue", `<template><div><Icon/></div></template>
<script lang="ts" _name="P">
import { defineComponent } from 'vue';
import Icon from './Icon.vue';
export default defineComponent({ name: 'P', components: { Icon } });
</script>`)
	if err != nil {
		t.Fatal(err)
	}
	parsed.VueComponentsPropertys = []*parser.PropertyNode{
		nil,
		{
			ModuleSpecPath: "/virtual/modules/core/web/component/index",
			ReferenceIdent: "default",
			ValueText:      "Xpath",
			Start:          1,
			End:            2,
		},
	}
	if _, err := b.getScriptNode(parsed, parentParsed); err != nil {
		t.Fatal(err)
	}
}

func TestGetScriptNodeHookedTemplateImportAndAppendErrors(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScope()
	b := &WebModuleBuilder{runtimeScope: ts}
	xpathModuleSpec, xpathReferenceIdent := meta.XpathComponentModuleSpec(ts)
	p := defaultparser.NewVueParser(ts, &meta.Module{Name: "t", Path: "/virtual/modules/t"})
	parsed, err := p.Parse(map[string]string{}, "/virtual/modules/t/C.vue", `<template><motion.div/></template>
<script lang="ts" _name="C">
import { defineComponent } from 'vue';
import Xpath from '`+xpathModuleSpec+`';
export default defineComponent({ name: 'C', components: { Xpath } });
</script>`)
	if err != nil {
		t.Fatal(err)
	}
	parsed.VueComponentsPropertys = []*parser.PropertyNode{{
		ModuleSpecPath: xpathModuleSpec, ReferenceIdent: xpathReferenceIdent, ValueText: "Xpath", Start: 1, End: 2,
	}}
	parentParsed, err := p.Parse(map[string]string{}, "/virtual/modules/t/P.vue", `<template><div><Tag/></div></template>
<script lang="ts" _name="P">
import { defineComponent } from 'vue';
import Tag from './Tag.vue';
export default defineComponent({ name: 'P', components: { Tag } });
</script>`)
	if err != nil {
		t.Fatal(err)
	}

	webGetTemplateImportComponentsFn = func(*WebModuleBuilder, *parser.ParserResult) (map[string]*parser.Import, error) {
		return nil, errors.New("template imports hook")
	}
	if _, err := b.getScriptNode(parsed, parentParsed); err == nil || !strings.Contains(err.Error(), "Error getting template imports") {
		t.Fatalf("template hook err = %v", err)
	}

	webGetTemplateImportComponentsFn = func(b *WebModuleBuilder, extendsResult *parser.ParserResult) (map[string]*parser.Import, error) {
		return b.getTemplateImportComponents(extendsResult)
	}
	webAppendNewImportsFn = func(*WebModuleBuilder, string, map[string]*parser.Import, map[string]*parser.Import) (string, error) {
		return "", errors.New("append imports hook")
	}
	if _, err := b.getScriptNode(parsed, parentParsed); err == nil || !strings.Contains(err.Error(), "append imports hook") {
		t.Fatalf("append hook err = %v", err)
	}
}

func TestUpdateComponentWrapsGetScriptNodeError(t *testing.T) {
	restoreWebCoverageHooks(t)
	webGetTemplateImportComponentsFn = func(*WebModuleBuilder, *parser.ParserResult) (map[string]*parser.Import, error) {
		return nil, errors.New("forced script")
	}
	root := t.TempDir()
	ts := newTestScopeWithDB(t).(*testScope)
	ts.cfg.ModulesPath = root
	if err := ts.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatal(err)
	}
	mod := &meta.Module{Name: "test", Path: root}
	realParser := defaultparser.NewVueParser(ts, mod)
	b := &WebModuleBuilder{runtimeScope: ts, module: mod, parser: realParser}
	childPath := filepath.Join(root, "Child.vue")
	parentPath := filepath.Join(root, "Parent.vue")
	parentSFC := `<template><div><Icon/></div></template><script lang="ts" _name="Parent">import { defineComponent } from 'vue'; import Icon from './Icon.vue'; export default defineComponent({ name: 'Parent', components: { Icon } });</script>`
	childSFC := `<template><motion.div/></template><script lang="ts" _name="Child">import { defineComponent } from 'vue'; import Parent from './Parent.vue'; import Xpath from '/virtual/modules/core/web/component/xpath.vue'; export default defineComponent({ name: 'Child', extends: Parent, components: { Xpath } });</script>`
	for path, content := range map[string]string{parentPath: parentSFC, childPath: childSFC} {
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	childParsed, err := realParser.Parse(map[string]string{}, childPath, childSFC)
	if err != nil {
		t.Fatal(err)
	}
	err = b.updateComponent(withParserResults(&module.BuildResult{}, childParsed), map[string]string{}, childPath)
	if err == nil || !strings.Contains(err.Error(), "Error getting script node") {
		t.Fatalf("wrap err = %v", err)
	}
}

func TestPersistModuleUiResourcesResidualBranches(t *testing.T) {
	t.Run("nil entries and empty names in upsert loop", func(t *testing.T) {
		ts := newTestScopeWithDB(t).(*testScope)
		if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
			t.Fatal(err)
		}
		b := &WebModuleBuilder{runtimeScope: ts}
		if err := b.persistModuleUiResources("mod_nil", []*meta.UiResource{
			nil,
			{Name: "auth.menu.ok", Type: meta.UiResourceTypeMenu},
			{Name: "   ", Type: meta.UiResourceTypeMenu},
		}, nil, nil); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("find after upsert skips invalid rows", func(t *testing.T) {
		ts := newTestScopeWithDB(t).(*testScope)
		if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
			t.Fatal(err)
		}
		moduleID := "mod_rows"
		if err := ts.db.Create(&meta.UiResource{
			BaseModel: meta.BaseModel{Id: sql.NullString{String: "row_ok", Valid: true}},
			Name:      "auth.menu.ok", Type: meta.UiResourceTypeMenu, ModuleId: sql.NullString{String: moduleID, Valid: true},
		}).Error; err != nil {
			t.Fatal(err)
		}
		b := &WebModuleBuilder{runtimeScope: ts}
		if err := b.persistModuleUiResources(moduleID, []*meta.UiResource{
			nil,
			{Name: "   ", Type: meta.UiResourceTypeMenu},
			{Name: "auth.menu.ok", Type: meta.UiResourceTypeMenu},
		}, nil, nil); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("parent cycle returns error", func(t *testing.T) {
		ts := newTestScopeWithDB(t).(*testScope)
		if err := ts.db.AutoMigrate(&meta.UiResource{}); err != nil {
			t.Fatal(err)
		}
		b := &WebModuleBuilder{runtimeScope: ts}
		moduleID := "mod_cycle"
		resources := []*meta.UiResource{
			{Name: "auth.menu.a", Type: meta.UiResourceTypeMenu, ParentResourceName: "auth.menu.b"},
			{Name: "auth.menu.b", Type: meta.UiResourceTypeMenu, ParentResourceName: "auth.menu.a"},
		}
		if err := b.persistModuleUiResources(moduleID, resources, nil, nil); err == nil || !strings.Contains(err.Error(), "parent cycle") {
			t.Fatalf("cycle err = %v", err)
		}
	})

	t.Run("updates error", func(t *testing.T) {
		ts := newTestScopeWithDB(t).(*testScope)
		if err := ts.db.AutoMigrate(&meta.UiResource{}); err != nil {
			t.Fatal(err)
		}
		b := &WebModuleBuilder{runtimeScope: ts}
		moduleID := "mod_update_err"
		if err := ts.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_ui_resource_parent_update
			BEFORE UPDATE OF parent_path ON meta_ui_resource
			BEGIN
				SELECT RAISE(ABORT, 'blocked parent update');
			END`).Error; err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = ts.db.Exec(`DROP TRIGGER IF EXISTS block_ui_resource_parent_update`) })
		if err := b.persistModuleUiResources(moduleID, []*meta.UiResource{
			{Name: "auth.menu.root", Type: meta.UiResourceTypeMenu, UiPath: "/r"},
		}, nil, nil); err == nil {
			t.Fatal("expected parent_path update error")
		}
	})

	t.Run("find names error", func(t *testing.T) {
		ts := newTestScopeWithDB(t).(*testScope)
		if err := ts.db.AutoMigrate(&meta.UiResource{}); err != nil {
			t.Fatal(err)
		}
		b := &WebModuleBuilder{runtimeScope: ts}
		sqlDB, err := ts.db.DB()
		if err != nil {
			t.Fatal(err)
		}
		sqlDB.Close()
		err = b.persistModuleUiResources("mod_find_err", []*meta.UiResource{
			{Name: "auth.menu.one", Type: meta.UiResourceTypeMenu},
		}, nil, nil)
		if err == nil {
			t.Fatal("expected find error")
		}
	})

	t.Run("empty names find error", func(t *testing.T) {
		ts := newTestScopeWithDB(t).(*testScope)
		if err := ts.db.AutoMigrate(&meta.UiResource{}); err != nil {
			t.Fatal(err)
		}
		b := &WebModuleBuilder{runtimeScope: ts}
		if err := ts.db.Create(&meta.UiResource{
			BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_x", Valid: true}},
			Name:      "auth.menu.x", ModuleId: sql.NullString{String: "mod_empty_find", Valid: true},
		}).Error; err != nil {
			t.Fatal(err)
		}
		sqlDB, err := ts.db.DB()
		if err != nil {
			t.Fatal(err)
		}
		sqlDB.Close()
		if err := b.persistModuleUiResources("mod_empty_find", []*meta.UiResource{{Name: "   "}}, nil, nil); err == nil {
			t.Fatal("expected empty-names find error")
		}
	})

	t.Run("replace relations error via hook", func(t *testing.T) {
		ts := newTestScopeWithDB(t).(*testScope)
		if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}); err != nil {
			t.Fatal(err)
		}
		b := &WebModuleBuilder{runtimeScope: ts}
		moduleID := "mod_rel_hook"
		prev := deleteMenuRoutesForRouteIDsFn
		deleteMenuRoutesForRouteIDsFn = func(*scope.Session, []string) error {
			return errors.New("menu route hook")
		}
		t.Cleanup(func() { deleteMenuRoutesForRouteIDsFn = prev })
		if err := b.persistModuleUiResources(moduleID, []*meta.UiResource{
			{Name: "auth.menu.one", Type: meta.UiResourceTypeMenu, UiPath: "/x"},
			{Name: "auth.route.one", Type: meta.UiResourceTypeRoute, UiPath: "/x"},
		}, []uiResourceMenuRouteRef{{MenuName: "auth.menu.one", RouteName: "auth.route.one"}}, nil); err == nil {
			t.Fatal("expected replace relations error")
		}
	})

	t.Run("module rows find error after successful upsert", func(t *testing.T) {
		ts := newTestScopeWithDB(t).(*testScope)
		if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
			t.Fatal(err)
		}
		b := &WebModuleBuilder{runtimeScope: ts}
		moduleID := "mod_module_rows_err"
		resources := []*meta.UiResource{{Name: "auth.menu.z", Type: meta.UiResourceTypeMenu}}
		if err := b.persistModuleUiResources(moduleID, resources, nil, nil); err != nil {
			t.Fatal(err)
		}
		sqlDB, err := ts.db.DB()
		if err != nil {
			t.Fatal(err)
		}
		sqlDB.Close()
		if err := b.persistModuleUiResources(moduleID, resources, nil, nil); err == nil {
			t.Fatal("expected module rows find error")
		}
	})
}

func TestReplaceUiResourceRelationsResidualBranches(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	for _, row := range []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_1", Valid: true}}, Name: "auth.menu.one", Type: meta.UiResourceTypeMenu},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "route_1", Valid: true}}, Name: "auth.route.one", Type: meta.UiResourceTypeRoute},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "action_1", Valid: true}}, Name: "auth.action.one", Type: meta.UiResourceTypeAction},
		{BaseModel: meta.BaseModel{Id: sql.NullString{Valid: false}}, Name: "auth.menu.blank"},
		{Name: "   ", Type: meta.UiResourceTypeMenu},
	} {
		if err := ts.db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}

	sqlDB, err := ts.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.Close()
	err = b.replaceUiResourceRelations([]string{"menu_1", "route_1", "action_1"}, []uiResourceMenuRouteRef{
		{MenuName: "", RouteName: "auth.route.one"},
		{MenuName: "auth.menu.one", RouteName: ""},
		{MenuName: "auth.menu.one", RouteName: "auth.route.one"},
		{MenuName: "auth.menu.one", RouteName: "auth.route.one"},
	}, []uiResourceRouteActionRef{
		{RouteName: "", ActionName: "auth.action.one"},
		{RouteName: "auth.route.one", ActionName: ""},
		{RouteName: "auth.route.one", ActionName: "auth.action.one"},
		{RouteName: "auth.route.one", ActionName: "auth.action.one"},
	})
	if err == nil {
		t.Fatal("expected find error from closed db")
	}

	ts = newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatal(err)
	}
	b = &WebModuleBuilder{runtimeScope: ts}
	rows := []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_a", Valid: true}}, Name: "auth.menu.a", Type: meta.UiResourceTypeMenu},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_b", Valid: true}}, Name: "auth.menu.b", Type: meta.UiResourceTypeMenu},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "route_shared", Valid: true}}, Name: "auth.route.shared", Type: meta.UiResourceTypeRoute},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "action_x", Valid: true}}, Name: "auth.action.x", Type: meta.UiResourceTypeAction},
	}
	for _, row := range rows {
		if err := ts.db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := b.replaceUiResourceRelations(collectUiResourceIDs(rows), []uiResourceMenuRouteRef{
		{MenuName: "auth.menu.a", RouteName: "auth.route.shared"},
		{MenuName: "auth.menu.b", RouteName: "auth.route.shared"},
		{MenuName: "auth.menu.a", RouteName: "auth.route.shared"},
	}, []uiResourceRouteActionRef{
		{RouteName: "auth.route.shared", ActionName: "auth.action.x"},
		{RouteName: "auth.route.shared", ActionName: "auth.action.x"},
	}); err != nil {
		t.Fatal(err)
	}
}

func TestValidateUiResourceDependenciesResidual(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Model{}, &meta.Service{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	if err := ts.db.Create(&meta.Model{
		BaseModel:   meta.BaseModel{Id: sql.NullString{String: "model_auth_user", Valid: true}},
		Application: "auth",
		Name:        "User",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := b.validateUiResourceDependencies([]*meta.UiResource{
		nil,
		{Name: "auth.route.a", Requires: []byte(`["rpc:/auth.User/*"]`)},
	}); err != nil {
		t.Fatalf("wildcard should pass, got %v", err)
	}

	sqlDB, err := ts.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.Close()
	if err := b.validateUiResourceDependencies([]*meta.UiResource{
		{Name: "auth.route.a", Requires: []byte(`["rpc:/auth.User/List"]`)},
	}); err == nil {
		t.Fatal("expected model query error")
	}
}

func TestTemplateImportTagTargetsEmpty(t *testing.T) {
	t.Parallel()
	doc := &html.Node{Type: html.ElementNode, Data: "div"}
	if templateUsesImportAsTag(doc, "---") {
		t.Fatal("expected empty target set")
	}
}

func TestReplaceXPathComponentsDefaultSymbolFallback(t *testing.T) {
	b := &WebModuleBuilder{runtimeScope: newTestScope()}
	script := "export default { components: { Xpath } }"
	out, err := b.replaceXPathComponents(script, &parser.PropertyNode{
		Name: "", ValueText: "", Text: "", Start: -1, End: -1,
	}, map[string]*parser.Import{"Extra": {}}, map[string]*parser.Import{})
	if err != nil || !strings.Contains(out, "components:") {
		t.Fatalf("out=%q err=%v", out, err)
	}
}

func TestRenderComponentWithoutRawScriptUsesSetupBranch(t *testing.T) {
	b := &WebModuleBuilder{}
	root := &html.Node{Type: html.ElementNode, Data: "html"}
	rawScript := &html.Node{Type: html.ElementNode, Data: "script"}
	scriptSetup := &html.Node{Type: html.ElementNode, Data: "script", Attr: []html.Attribute{{Key: "setup", Val: ""}}}
	root.AppendChild(rawScript)
	root.AppendChild(scriptSetup)
	result := &parser.ParserResult{
		RawScriptNode:      rawScript,
		ScriptNode:         &html.Node{Type: html.ElementNode, Data: "script"},
		RawScriptSetupNode: scriptSetup,
	}
	restoreWebCoverageHooks(t)
	webRenderVueSfcFromHtmlNodeFn = func(*html.Node) (string, error) { return "ok", nil }
	got, err := b.renderComponent(result)
	if err != nil || got != "ok" {
		t.Fatalf("render = %q err=%v", got, err)
	}
}

func TestGetStyleNodesSkipsEmptyContent(t *testing.T) {
	b := &WebModuleBuilder{}
	emptyStyle := &html.Node{Type: html.ElementNode, Data: "style"}
	childParsed := &parser.ParserResult{
		VueComponent:  &meta.Component{Name: "Child"},
		RawStyleNodes: []*html.Node{emptyStyle},
	}
	parentParsed := &parser.ParserResult{VueComponent: &meta.Component{Name: "Parent"}}
	nodes, err := b.getStyleNodes(childParsed, parentParsed)
	if err != nil || len(nodes) != 1 {
		t.Fatalf("nodes=%#v err=%v", nodes, err)
	}
}

func TestGetStyleNodesRewriteNoPathMatch(t *testing.T) {
	b := &WebModuleBuilder{}
	style := &html.Node{Type: html.ElementNode, Data: "style"}
	style.AppendChild(&html.Node{Type: html.TextNode, Data: "@charset \"UTF-8\";"})
	child := &parser.ParserResult{
		VueComponent:  &meta.Component{Name: "Child", Extends: "/virtual/modules/test/web/Parent.vue"},
		Path:          "/virtual/modules/test/web/Child.vue",
		RawStyleNodes: []*html.Node{style},
	}
	parentStyle := &html.Node{Type: html.ElementNode, Data: "style"}
	parentStyle.AppendChild(&html.Node{Type: html.TextNode, Data: "plain {}"})
	parent := &parser.ParserResult{
		VueComponent:  &meta.Component{Name: "Parent"},
		Path:          "/virtual/modules/test/web/Parent.vue",
		RawStyleNodes: []*html.Node{parentStyle},
	}
	if _, err := b.getStyleNodes(child, parent); err != nil {
		t.Fatalf("getStyleNodes err = %v", err)
	}
}

func TestEntryPointImportsResidualContinues(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
		t.Fatal(err)
	}
	modulesDir := ts.cfg.ModulesPath
	dupPath := "@/dup/web/index"
	for _, m := range []*meta.Module{
		{Name: "web", Status: meta.Installed, WebEntryPoint: "./web/index.ts"},
		{Name: "dup", Status: meta.Installed, WebEntryPoint: "./web/index.ts"},
		{Name: "blank", Status: meta.Installed, WebEntryPoint: "   "},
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
	if len(imports) != 1 || imports[0] != dupPath {
		t.Fatalf("imports = %#v", imports)
	}

	sqlDB, err := ts.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.Close()
	if got := b.entryPointImports(); len(got) != 0 {
		t.Fatalf("applications lookup error imports = %#v", got)
	}
}

func TestBuildUiResourcesNormalizeUiPathContinue(t *testing.T) {
	t.Parallel()
	mod := &meta.Module{Name: "web"}
	decls := &collectedUiDecls{
		orderedIDs: []string{"web.route.home", "web.menu.home"},
		declByID: map[string]*parser.UiResourceDecl{
			"web.route.home": {ID: "web.route.home", Type: parser.UiResourceTypeRoute, Title: "Home", Path: "///"},
			"web.menu.home":  {ID: "web.menu.home", Type: parser.UiResourceTypeMenu, Title: "Home", Path: "///"},
		},
	}
	if _, _, err := buildUiResources(mod, decls); err != nil {
		t.Fatalf("expected blank normalized paths to continue, err=%v", err)
	}
}

func TestBuildUiResourceRelationsSeenMenuRouteContinue(t *testing.T) {
	t.Parallel()
	decls := &collectedUiDecls{
		orderedIDs: []string{"web.menu.a", "web.menu.a", "web.route.shared", "web.route.routeOnly"},
		declByID: map[string]*parser.UiResourceDecl{
			"web.menu.a":          {ID: "web.menu.a", Type: parser.UiResourceTypeMenu},
			"web.route.shared":    {ID: "web.route.shared", Type: parser.UiResourceTypeRoute},
			"web.route.routeOnly": {ID: "web.route.routeOnly", Type: parser.UiResourceTypeRoute},
		},
	}
	resources := []*meta.UiResource{
		{Name: "web.menu.a", Type: meta.UiResourceTypeMenu, UiPath: "/shared"},
		{Name: "web.route.shared", Type: meta.UiResourceTypeRoute, UiPath: "/shared"},
		nil,
		{Name: "web.route.routeOnly", Type: meta.UiResourceTypeRoute, UiPath: "/only"},
	}
	refs, actions, err := buildUiResourceRelations(decls, resources)
	if err != nil || len(refs) != 1 || len(actions) != 0 {
		t.Fatalf("refs=%#v actions=%#v err=%v", refs, actions, err)
	}
}

func TestValidateSkipsNormalizeEmptyPath(t *testing.T) {
	t.Parallel()
	b := &WebModuleBuilder{}
	buildResult := withParserResults(&module.BuildResult{},
		&parser.ParserResult{VueComponent: &meta.Component{Name: "EmptyNorm", Path: "/dev/null/../"}},
	)
	if err := b.validate(buildResult); err != nil {
		t.Fatalf("validate err = %v", err)
	}
}

func TestReparseXPathComponentsNilPropertyNode(t *testing.T) {
	b := &WebModuleBuilder{
		runtimeScope:   newTestScope(),
		module:         &meta.Module{Name: "web", Path: "/virtual/modules/web"},
		runtimeOptions: runtimeOptions{modulesPath: t.TempDir()},
	}
	if err := os.MkdirAll(filepath.Join(b.runtimeOptions.modulesPath, ".choysum_internal"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(b.runtimeOptions.modulesPath, "tsconfig.json"), []byte(`{"compilerOptions":{"paths":{}}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	script := "import { defineComponent } from 'vue';\nexport default defineComponent({ components: { Xpath } });\n"
	node, err := b.reparseXPathComponentsPropertyNode(script, "")
	if err != nil || node == nil {
		t.Fatalf("node=%#v err=%v", node, err)
	}
}

func TestParentIDFromPathMissingSelfSegment(t *testing.T) {
	t.Parallel()
	if got := parentIDFromPath("other/segment/", "self"); got != "segment" {
		t.Fatalf("parentIDFromPath = %q", got)
	}
}

func TestPersistModuleComponentsNilAndCreateError(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	if err := b.persistModuleComponents("   ", []*meta.Component{{Name: "X"}}); err != nil {
		t.Fatal(err)
	}
	if err := b.persistModuleComponents("mod_c", []*meta.Component{
		nil,
		{Name: "A", Path: "   "},
		{Name: "B", Path: "/virtual/modules/web/B.vue"},
		{Name: "B", Path: "/virtual/modules/web/B.vue"},
	}); err != nil {
		t.Fatal(err)
	}
	if err := ts.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_component_insert
		BEFORE INSERT ON meta_component
		BEGIN
			SELECT RAISE(ABORT, 'blocked component insert');
		END`).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ts.db.Exec(`DROP TRIGGER IF EXISTS block_component_insert`) })
	if err := b.persistModuleComponents("mod_c2", []*meta.Component{{Name: "C", Path: "/virtual/modules/web/C.vue"}}); err == nil {
		t.Fatal("expected component insert error")
	}
}

func TestPersistCreateComponentsError(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Module{}, &meta.Component{}, &meta.UiResource{}); err != nil {
		t.Fatal(err)
	}
	if err := ts.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_ui_upsert
		BEFORE INSERT ON meta_ui_resource
		BEGIN
			SELECT RAISE(ABORT, 'blocked ui insert');
		END`).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ts.db.Exec(`DROP TRIGGER IF EXISTS block_ui_upsert`) })
	mod := &meta.Module{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "mod_p", Valid: true}},
		Name:      "auth", Path: t.TempDir(),
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	buildResult := withParserResults(&module.BuildResult{Module: mod},
		&parser.ParserResult{
			UiResourceDecls: []*parser.UiResourceDecl{{ID: "auth.route.x", Type: parser.UiResourceTypeRoute, Title: "X", Path: "/x"}},
			VueComponent:    &meta.Component{Name: "View", Path: filepath.Join(mod.Path, "web", "View.vue")},
		},
	)
	if err := b.persist(buildResult); err == nil || !strings.Contains(err.Error(), "error persisting module UI resources") {
		t.Fatalf("persist err = %v", err)
	}
}

func TestPersistUiResourceDefaultRolesResidual(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	mustExec(t, ts.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := ts.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatal(err)
	}
	mustExec(t, ts.db, `INSERT INTO auth_role (id, code) VALUES ('role_viewer', 'viewer')`)
	b := &WebModuleBuilder{runtimeScope: ts}
	if err := b.persistUiResourceDefaultRoles([]*meta.UiResource{nil, {Name: "x"}}); err != nil {
		t.Fatal(err)
	}

	if err := ts.db.Exec(`DROP TABLE auth_role`).Error; err != nil {
		t.Fatal(err)
	}
	if err := ts.db.Exec(`CREATE TABLE auth_role (id TEXT PRIMARY KEY)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := b.persistUiResourceDefaultRoles([]*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "auth.route.x", DefaultRoles: []byte(`["viewer"]`)},
	}); err == nil {
		t.Fatal("expected default roles lookup error")
	}
}

func TestBuildUiResourceParentCycleDetected(t *testing.T) {
	t.Parallel()
	_, err := buildUiResourceParentPathByName(
		map[string]string{"a": "id_a", "b": "id_b"},
		map[string]string{"a": "b", "b": "a"},
	)
	if err == nil || !strings.Contains(err.Error(), "parent cycle") {
		t.Fatalf("err = %v", err)
	}
}

func TestGetScriptNodeExtendsRefFromTextOnlyAndNilImport(t *testing.T) {
	ts := newTestScope()
	b := &WebModuleBuilder{runtimeScope: ts}
	p := defaultparser.NewVueParser(ts, &meta.Module{Name: "test", Path: "/virtual/modules/test"})
	childSFC := `<template><div/></template>
<script lang="ts" _name="Child">
import { defineComponent } from 'vue';
import ParentView from './Parent.vue';
export default defineComponent({ name: 'Child', extends: ParentView });
</script>`
	childParsed, err := p.Parse(map[string]string{}, "/virtual/modules/test/web/Child.vue", childSFC)
	if err != nil {
		t.Fatal(err)
	}
	childParsed.VueComponent.RawExtends = "./raw-miss.vue"
	childParsed.VueComponent.Extends = "/virtual/modules/test/web/Final.vue"
	childParsed.VueExtendsProperty = &parser.PropertyNode{Text: "ParentView.setup token"}
	childParsed.Imports = map[string]*parser.Import{"ParentView": nil}
	if _, err := b.getScriptNode(childParsed, nil); err != nil {
		t.Fatal(err)
	}

	childParsed.VueExtendsProperty = &parser.PropertyNode{Text: "ParentView extra"}
	childParsed.Imports = map[string]*parser.Import{
		"ParentView": {
			ModuleSpecPath: "./raw-other.vue",
			ModuleSpecText: "'./Parent.vue'",
			Text:           "import ParentView from './Parent.vue';",
		},
	}
	node, err := b.getScriptNode(childParsed, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(htmlquery.InnerText(node), "/virtual/modules/test/web/Final.vue") {
		t.Fatalf("got %s", htmlquery.InnerText(node))
	}
}

func TestGetScriptNodeRewriteNilImportAndTextOnlyExtendsRef(t *testing.T) {
	ts := newTestScope()
	b := &WebModuleBuilder{runtimeScope: ts}
	p := defaultparser.NewVueParser(ts, &meta.Module{Name: "test", Path: "/virtual/modules/test"})
	childSFC := `<template><div/></template>
<script lang="ts" _name="Child">
import { defineComponent } from 'vue';
import ParentView from './Parent.vue';
export default defineComponent({ name: 'Child', extends: ParentView });
</script>`
	childParsed, err := p.Parse(map[string]string{}, "/virtual/modules/test/web/Child.vue", childSFC)
	if err != nil {
		t.Fatal(err)
	}
	childParsed.VueComponent.RawExtends = "./missing.vue"
	childParsed.VueComponent.Extends = "/virtual/modules/test/web/New.vue"
	childParsed.VueExtendsProperty = &parser.PropertyNode{Text: "ParentView.setup extra"}
	childParsed.Imports = map[string]*parser.Import{
		"nilRef": nil,
		"ParentView": {
			ModuleSpecPath: "./missing.vue",
			ModuleSpecText: "'./Parent.vue'",
			Text:           "import ParentView from './Parent.vue';",
		},
	}
	if _, err := b.getScriptNode(childParsed, nil); err != nil {
		t.Fatal(err)
	}
}

func TestGetScriptNodeRewriteImportStmtOnlyFromNewline(t *testing.T) {
	ts := newTestScope()
	b := &WebModuleBuilder{runtimeScope: ts}
	p := defaultparser.NewVueParser(ts, &meta.Module{Name: "test", Path: "/virtual/modules/test"})
	childParsed, err := p.Parse(map[string]string{}, "/virtual/modules/test/web/C.vue", `<template><div/></template>
<script lang="ts" _name="C">
import { defineComponent } from 'vue';
import ParentView from './Parent.vue';
export default defineComponent({ name: 'C', extends: ParentView });
</script>`)
	if err != nil {
		t.Fatal(err)
	}
	childParsed.VueComponent.RawExtends = "./Parent.vue"
	childParsed.VueComponent.Extends = "/virtual/modules/test/web/New.vue"
	childParsed.VueExtendsProperty = &parser.PropertyNode{ValueText: "ParentView"}
	childParsed.Imports = map[string]*parser.Import{
		"ParentView": {
			ModuleSpecPath: "./Parent.vue",
			ModuleSpecText: "'./Parent.vue'",
			Text:           "from\n",
		},
	}
	if _, err := b.getScriptNode(childParsed, nil); err != nil {
		t.Fatal(err)
	}
}

func TestGetScriptNodeRewriteImportEmptyTextAndCanonicalFrom(t *testing.T) {
	ts := newTestScope()
	b := &WebModuleBuilder{runtimeScope: ts}
	p := defaultparser.NewVueParser(ts, &meta.Module{Name: "test", Path: "/virtual/modules/test"})
	childParsed, err := p.Parse(map[string]string{}, "/virtual/modules/test/web/C.vue", `<template><div/></template>
<script lang="ts" _name="C">
import { defineComponent } from 'vue';
import ParentView from './Parent.vue';
export default defineComponent({ name: 'C', extends: ParentView });
</script>`)
	if err != nil {
		t.Fatal(err)
	}
	childParsed.VueComponent.RawExtends = "./Parent.vue"
	childParsed.VueComponent.Extends = "/virtual/modules/test/web/New.vue"
	childParsed.VueExtendsProperty = &parser.PropertyNode{ValueText: "ParentView"}
	childParsed.Imports = map[string]*parser.Import{
		"ParentView": {
			ModuleSpecPath: "./Parent.vue",
			ModuleSpecText: "'./Parent.vue'",
			Text:           "",
		},
	}
	node, err := b.getScriptNode(childParsed, nil)
	if err != nil || !strings.Contains(htmlquery.InnerText(node), "New.vue") {
		t.Fatalf("node err=%v content=%s", err, htmlquery.InnerText(node))
	}

	childParsed, err = p.Parse(map[string]string{}, "/virtual/modules/test/web/C2.vue", `<template><div/></template>
<script lang="ts" _name="C2">
import { defineComponent } from 'vue';
import ParentView from
'./Parent.vue';
export default defineComponent({ name: 'C2', extends: ParentView });
</script>`)
	if err != nil {
		t.Fatal(err)
	}
	childParsed.VueComponent.RawExtends = "./Parent.vue"
	childParsed.VueComponent.Extends = "/virtual/modules/test/web/Multi.vue"
	for _, imp := range childParsed.Imports {
		if imp != nil && imp.ReferenceIdent == "ParentView" {
			imp.ModuleSpecPath = "./Parent.vue"
			imp.Text = "import ParentView from\n'./Parent.vue';"
			imp.ModuleSpecText = "'./Parent.vue'"
		}
	}
	if _, err := b.getScriptNode(childParsed, nil); err != nil {
		t.Fatal(err)
	}
}

func TestGetNewExtendsReturnsReachableCandidate(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	oldPath := filepath.Join(root, "Old.vue")
	midPath := filepath.Join(root, "Mid.vue")
	parentPath := filepath.Join(root, "Parent.vue")
	for _, row := range []*meta.Component{
		{Name: "Shared", Path: oldPath, Extends: midPath},
		{Name: "Shared", Path: midPath, Extends: parentPath},
	} {
		if err := ts.db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	childPath := filepath.Join(root, "Child.vue")
	buildResult := withParserResults(&module.BuildResult{},
		&parser.ParserResult{
			Path:         childPath,
			Content:      "ready",
			VueComponent: &meta.Component{Name: "Shared", Path: childPath, Extends: parentPath},
		},
	)
	got, err := b.getNewExtends(buildResult, &meta.Component{Name: "Shared", Path: childPath, Extends: parentPath})
	if err != nil || got == nil || got.Path != midPath {
		t.Fatalf("getNewExtends = %#v err=%v", got, err)
	}
}

func TestUpdateComponentWrapsTemplateAndStyleErrors(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	mod := &meta.Module{Name: "t", Path: root}
	realParser := defaultparser.NewVueParser(ts, mod)
	b := &WebModuleBuilder{runtimeScope: ts, module: mod, parser: realParser}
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
	webGetTemplateNodeFn = func(*WebModuleBuilder, *parser.ParserResult, *parser.ParserResult) (*html.Node, error) {
		return nil, errors.New("template hook")
	}
	err = b.updateComponent(withParserResults(&module.BuildResult{}, childParsed), map[string]string{}, childPath)
	if err == nil || !strings.Contains(err.Error(), "Error getting template node") {
		t.Fatalf("template wrap err=%v", err)
	}
	webGetTemplateNodeFn = func(b *WebModuleBuilder, result *parser.ParserResult, extendsResult *parser.ParserResult) (*html.Node, error) {
		return b.getTemplateNode(result, extendsResult)
	}
	webGetStyleNodesFn = func(*WebModuleBuilder, *parser.ParserResult, *parser.ParserResult) ([]*html.Node, error) {
		return nil, errors.New("style hook")
	}
	err = b.updateComponent(withParserResults(&module.BuildResult{}, childParsed), map[string]string{}, childPath)
	if err == nil || !strings.Contains(err.Error(), "Error getting style nodes") {
		t.Fatalf("style wrap err=%v", err)
	}
}

func TestValidateSkipsWhenNormalizedPathEmpty(t *testing.T) {
	t.Parallel()
	b := &WebModuleBuilder{}
	err := b.validate(withParserResults(&module.BuildResult{},
		&parser.ParserResult{VueComponent: &meta.Component{Name: "OnlyDots", Path: "//"}},
	))
	if err != nil {
		t.Fatalf("validate err=%v", err)
	}
}

func TestBuildUiResourcesMenuNormalizeEmptyContinue(t *testing.T) {
	t.Parallel()
	mod := &meta.Module{Name: "web"}
	decls := &collectedUiDecls{
		orderedIDs: []string{"web.route.x", "web.menu.x"},
		declByID: map[string]*parser.UiResourceDecl{
			"web.route.x": {ID: "web.route.x", Type: parser.UiResourceTypeRoute, Title: "R", Path: "/x"},
			"web.menu.x":  {ID: "web.menu.x", Type: parser.UiResourceTypeMenu, Title: "M", Path: "   "},
		},
	}
	resources, _, err := buildUiResources(mod, decls)
	if err != nil || len(resources) != 2 {
		t.Fatalf("resources=%#v err=%v", resources, err)
	}
}

func TestBuildUiResourceRelationsRouteDeclSkipsMissingResource(t *testing.T) {
	t.Parallel()
	decls := &collectedUiDecls{
		orderedIDs: []string{"web.route.a"},
		declByID: map[string]*parser.UiResourceDecl{
			"web.route.a": {ID: "web.route.a", Type: parser.UiResourceTypeRoute, Actions: []string{"act"}},
		},
	}
	_, _, err := buildUiResourceRelations(decls, []*meta.UiResource{
		{Name: "web.route.a", Type: meta.UiResourceTypeMenu, UiPath: "/a"},
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestPersistModuleUiResourcesEmptyNamesFindExistingError(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}); err != nil {
		t.Fatal(err)
	}
	if err := ts.db.Create(&meta.UiResource{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_x", Valid: true}},
		Name:      "auth.menu.x", ModuleId: sql.NullString{String: "mod_x", Valid: true},
	}).Error; err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	sqlDB, err := ts.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.Close()
	if err := b.persistModuleUiResources("mod_x", []*meta.UiResource{nil}, nil, nil); err == nil {
		t.Fatal("expected find existing error")
	}
}

func TestReplaceUiResourceRelationsFindAndContinueBranches(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	seed := []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_a", Valid: true}}, Name: "web.menu.a", Type: meta.UiResourceTypeMenu},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "route_a", Valid: true}}, Name: "web.route.a", Type: meta.UiResourceTypeRoute},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "action_a", Valid: true}}, Name: "web.action.a", Type: meta.UiResourceTypeAction},
	}
	for _, row := range seed {
		if err := ts.db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	ids := collectUiResourceIDs(seed)
	if err := b.replaceUiResourceRelations(ids, []uiResourceMenuRouteRef{
		{MenuName: "web.menu.a", RouteName: "missing.route"},
		{MenuName: "missing.menu", RouteName: "web.route.a"},
		{MenuName: "web.menu.a", RouteName: "web.route.a"},
	}, []uiResourceRouteActionRef{
		{RouteName: "web.route.a", ActionName: "missing.action"},
		{RouteName: "missing.route", ActionName: "web.action.a"},
		{RouteName: "web.menu.a", ActionName: "web.action.a"},
		{RouteName: "web.route.a", ActionName: "web.action.a"},
		{RouteName: "web.route.a", ActionName: "web.action.a"},
	}); err != nil {
		t.Fatal(err)
	}
	sqlDB, err := ts.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.Close()
	if err := b.replaceUiResourceRelations(ids, []uiResourceMenuRouteRef{{MenuName: "web.menu.a", RouteName: "web.route.a"}}, nil); err == nil {
		t.Fatal("expected find error")
	}
}

func TestValidateUiResourceDependenciesServiceBranches(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Model{}, &meta.Service{}); err != nil {
		t.Fatal(err)
	}
	if err := ts.db.Create(&meta.Model{
		BaseModel:   meta.BaseModel{Id: sql.NullString{String: "m1", Valid: true}},
		Application: "auth",
		Name:        "User",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := ts.db.Create(&meta.Service{ModelId: sql.NullString{String: "m1", Valid: true}, Name: "List"}).Error; err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	if err := b.validateUiResourceDependencies([]*meta.UiResource{
		{Name: "auth.route.a", Requires: []byte(`["rpc:/auth.User/List"]`)},
	}); err != nil {
		t.Fatalf("valid requires err=%v", err)
	}
	sqlDB, err := ts.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.Close()
	if err := b.validateUiResourceDependencies([]*meta.UiResource{
		{Name: "auth.route.a", Requires: []byte(`["rpc:/auth.User/List"]`)},
	}); err == nil {
		t.Fatal("expected services query error")
	}
}

func TestReparseXPathComponentsErrorBranches(t *testing.T) {
	b := &WebModuleBuilder{}
	if _, err := b.reparseXPathComponentsPropertyNode("   ", "Xpath"); err == nil {
		t.Fatal("expected empty script error")
	}
	b = &WebModuleBuilder{
		runtimeScope:   newTestScope(),
		module:         &meta.Module{Name: "web", Path: "/virtual/modules/web"},
		runtimeOptions: runtimeOptions{modulesPath: t.TempDir()},
	}
	if err := os.MkdirAll(filepath.Join(b.runtimeOptions.modulesPath, ".choysum_internal"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(b.runtimeOptions.modulesPath, "tsconfig.json"), []byte(`{"compilerOptions":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := b.reparseXPathComponentsPropertyNode("export default { components: { Xpath }", "Missing"); err == nil {
		t.Fatal("expected reparse parse error")
	}
	if _, err := b.reparseXPathComponentsPropertyNode("import { defineComponent } from 'vue';\nexport default defineComponent({ components: { Other } });\n", "Missing"); err == nil {
		t.Fatal("expected symbol not found error")
	}
}

func TestGetStyleNodesURLRewriteWithoutCapture(t *testing.T) {
	b := &WebModuleBuilder{}
	style := &html.Node{Type: html.ElementNode, Data: "style"}
	style.AppendChild(&html.Node{Type: html.TextNode, Data: "a { background: url() }"})
	child := &parser.ParserResult{
		VueComponent:  &meta.Component{Name: "Child", Extends: "/virtual/modules/test/web/Parent.vue"},
		Path:          "/virtual/modules/test/web/Child.vue",
		RawStyleNodes: []*html.Node{style},
	}
	parentStyle := &html.Node{Type: html.ElementNode, Data: "style"}
	parentStyle.AppendChild(&html.Node{Type: html.TextNode, Data: "@use 'vars';"})
	parent := &parser.ParserResult{
		Path:          "/virtual/modules/test/web/Parent.vue",
		RawStyleNodes: []*html.Node{parentStyle},
	}
	if _, err := b.getStyleNodes(child, parent); err != nil {
		t.Fatal(err)
	}
}

func TestPersistUiResourceDefaultRolesSkipsBlankRoleCode(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	mustExec(t, ts.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := ts.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	if err := b.persistUiResourceDefaultRoles([]*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "auth.route.x", DefaultRoles: []byte(`["", "  "]`)},
	}); err != nil {
		t.Fatal(err)
	}
}

func TestPersistModuleUiResourcesParentPathFallbackAndSkips(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	moduleID := "mod_skip"
	prev := buildUiResourceParentPathByNameFn
	buildUiResourceParentPathByNameFn = func(map[string]string, map[string]string) (map[string]string, error) {
		return map[string]string{"auth.menu.root": ""}, nil
	}
	t.Cleanup(func() { buildUiResourceParentPathByNameFn = prev })
	if err := b.persistModuleUiResources(moduleID, []*meta.UiResource{
		nil,
		{Name: "   ", Type: meta.UiResourceTypeMenu},
		{Name: "auth.menu.root", Type: meta.UiResourceTypeMenu},
		{Name: "auth.menu.ghost", Type: meta.UiResourceTypeMenu},
	}, nil, nil); err != nil {
		t.Fatal(err)
	}
}

func TestPersistModuleUiResourcesSkipsInvalidRowsFromFind(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatal(err)
	}
	moduleID := "mod_invalid_rows"
	if err := ts.db.Exec(`INSERT INTO meta_ui_resource (id, name, type, module_id) VALUES ('row_blank', '   ', 'menu', ?)`, moduleID).Error; err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	if err := b.persistModuleUiResources(moduleID, []*meta.UiResource{
		{Name: "auth.menu.valid", Type: meta.UiResourceTypeMenu},
	}, nil, nil); err != nil {
		t.Fatal(err)
	}
}

func TestUpdateComponentWrapsGetNewExtendsError(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatal(err)
	}
	sqlDB, err := ts.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.Close()
	root := t.TempDir()
	mod := &meta.Module{Name: "t", Path: root}
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       mod,
		parser:       defaultparser.NewVueParser(ts, mod),
	}
	childPath := filepath.Join(root, "Child.vue")
	childSFC := `<template><div/></template><script lang="ts" _name="Child">import { defineComponent } from 'vue'; import Parent from './Parent.vue'; export default defineComponent({ name: 'Child', extends: Parent });</script>`
	if err := os.WriteFile(childPath, []byte(childSFC), 0o644); err != nil {
		t.Fatal(err)
	}
	childParsed, err := b.parser.Parse(map[string]string{}, childPath, childSFC)
	if err != nil {
		t.Fatal(err)
	}
	err = b.updateComponent(withParserResults(&module.BuildResult{}, childParsed), map[string]string{}, childPath)
	if err == nil || !strings.Contains(err.Error(), "Error getting new extends component") {
		t.Fatalf("wrap err=%v", err)
	}
}

func TestPersistModuleComponentsNilRowInOrderedPaths(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	rows := []*meta.Component{{Name: "A", Path: "/a.vue"}}
	if err := b.persistModuleComponents("mod", rows); err != nil {
		t.Fatal(err)
	}
}
