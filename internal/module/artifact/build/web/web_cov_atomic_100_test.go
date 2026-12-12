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

	modulegenerator "github.com/choysum-dev/choysum/internal/module/artifact/generate"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/parser"
	defaultparser "github.com/choysum-dev/choysum/internal/parser/vueparser"
	"github.com/choysum-dev/choysum/pkg/meta"
	"golang.org/x/net/html"
)

func TestUpdateComponentAppliesGetNewExtendsPath(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	root := t.TempDir()
	mod := &meta.Module{Name: "t", Path: root}
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       mod,
		parser:       defaultparser.NewVueParser(ts, mod),
	}
	childPath := filepath.Join(root, "Child.vue")
	parentPath := filepath.Join(root, "Parent.vue")
	resolvedPath := filepath.Join(root, "Resolved.vue")
	childSFC := `<template><div/></template><script lang="ts" _name="Child">import { defineComponent } from 'vue'; import Parent from './Parent.vue'; export default defineComponent({ name: 'Child', extends: Parent });</script>`
	parentSFC := `<template><div/></template><script lang="ts" _name="Parent">import { defineComponent } from 'vue'; export default defineComponent({ name: 'Parent' });</script>`
	resolvedSFC := `<template><div/></template><script lang="ts" _name="Resolved">import { defineComponent } from 'vue'; export default defineComponent({ name: 'Resolved' });</script>`
	for p, content := range map[string]string{childPath: childSFC, parentPath: parentSFC, resolvedPath: resolvedSFC} {
		if err := os.WriteFile(p, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	webGetNewExtendsFn = func(*WebModuleBuilder, *module.BuildResult, *meta.Component) (*meta.Component, error) {
		return &meta.Component{Path: resolvedPath}, nil
	}
	buildResult := &module.BuildResult{}
	if err := b.updateComponent(buildResult, map[string]string{}, childPath); err != nil {
		t.Fatal(err)
	}
	for _, r := range module.ParserResults(buildResult) {
		if r.Path == childPath && r.VueComponent != nil && r.VueComponent.Extends != resolvedPath {
			t.Fatalf("extends = %q want %q", r.VueComponent.Extends, resolvedPath)
		}
	}
}

func TestGetNewExtendsSkipsInMemoryPathAlreadyKnown(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Component{}); err != nil {
		t.Fatal(err)
	}
	basePath := "/base.vue"
	if err := ts.db.Create(&meta.Component{Name: "DemoView", Path: basePath}).Error; err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	buildResult := withParserResults(&module.BuildResult{},
		&parser.ParserResult{
			Path:         basePath,
			Content:      "cached",
			VueComponent: &meta.Component{Name: "DemoView", Path: basePath},
		},
		&parser.ParserResult{
			Path:         "/mid.vue",
			Content:      "cached-mid",
			VueComponent: &meta.Component{Name: "DemoView", Path: "/mid.vue", Extends: basePath},
		},
	)
	got, err := b.getNewExtends(buildResult, &meta.Component{Name: "DemoView", Path: "/child.vue", Extends: basePath})
	if err != nil || got == nil || got.Path != "/mid.vue" {
		t.Fatalf("getNewExtends = %#v err=%v", got, err)
	}
}

func TestReplaceUiResourceRelationsHookedFindSkips(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	findUiResourcesByIDsForRelationsFn = func(*WebModuleBuilder, []string) ([]*meta.UiResource, error) {
		return []*meta.UiResource{
			nil,
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "blank_name", Valid: true}}, Name: "   "},
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_a", Valid: true}}, Name: "web.menu.a", Type: meta.UiResourceTypeMenu},
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "route_a", Valid: true}}, Name: "web.route.a", Type: meta.UiResourceTypeRoute},
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "action_a", Valid: true}}, Name: "web.action.a", Type: meta.UiResourceTypeAction},
		}, nil
	}
	if err := b.replaceUiResourceRelations([]string{"menu_a", "route_a"}, []uiResourceMenuRouteRef{
		{MenuName: "", RouteName: "web.route.a"},
		{MenuName: "web.menu.a", RouteName: ""},
		{MenuName: "web.menu.a", RouteName: "missing.route"},
		{MenuName: "web.menu.a", RouteName: "web.route.a"},
		{MenuName: "web.menu.a", RouteName: "web.route.a"},
	}, []uiResourceRouteActionRef{
		{RouteName: "", ActionName: "web.action.a"},
		{RouteName: "web.route.a", ActionName: ""},
		{RouteName: "missing.route", ActionName: "web.action.a"},
		{RouteName: "web.menu.a", ActionName: "web.action.a"},
		{RouteName: "web.route.a", ActionName: "web.action.a"},
		{RouteName: "web.route.a", ActionName: "web.action.a"},
	}); err != nil {
		t.Fatal(err)
	}
}

func TestReplaceUiResourceRelationsCreateErrors(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatal(err)
	}
	for _, row := range []*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_a", Valid: true}}, Name: "web.menu.a", Type: meta.UiResourceTypeMenu},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "route_a", Valid: true}}, Name: "web.route.a", Type: meta.UiResourceTypeRoute},
	} {
		if err := ts.db.Create(row).Error; err != nil {
			t.Fatal(err)
		}
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	ids := []string{"menu_a", "route_a"}

	if err := ts.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_menu_route_insert
		BEFORE INSERT ON meta_ui_resource_menu_route
		BEGIN SELECT RAISE(ABORT, 'blocked menu route'); END`).Error; err != nil {
		t.Fatal(err)
	}
	err := b.replaceUiResourceRelations(ids, []uiResourceMenuRouteRef{{MenuName: "web.menu.a", RouteName: "web.route.a"}}, nil)
	if err == nil || !strings.Contains(err.Error(), "blocked menu route") {
		t.Fatalf("menu route create err = %v", err)
	}

	if err := ts.db.Exec(`DROP TRIGGER IF EXISTS block_menu_route_insert`).Error; err != nil {
		t.Fatal(err)
	}
	if err := ts.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_route_action_insert
		BEFORE INSERT ON meta_ui_resource_route_action
		BEGIN SELECT RAISE(ABORT, 'blocked route action'); END`).Error; err != nil {
		t.Fatal(err)
	}
	if err := ts.db.Create(&meta.UiResource{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: "action_a", Valid: true}},
		Name:      "web.action.a", Type: meta.UiResourceTypeAction,
	}).Error; err != nil {
		t.Fatal(err)
	}
	ids = append(ids, "action_a")
	err = b.replaceUiResourceRelations(ids, nil, []uiResourceRouteActionRef{
		{RouteName: "web.route.a", ActionName: "web.action.a"},
	})
	if err == nil || !strings.Contains(err.Error(), "blocked route action") {
		t.Fatalf("route action create err = %v", err)
	}
}

func TestValidateUiResourceDependenciesHookedModelServiceSkips(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	b := &WebModuleBuilder{runtimeScope: ts}
	findGlobalMetaModelsForUiDepsFn = func(*WebModuleBuilder) ([]*meta.Model, error) {
		return []*meta.Model{
			nil,
			{BaseModel: meta.BaseModel{Id: sql.NullString{Valid: false}}, Application: "auth", Name: "User"},
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "m_blank", Valid: true}}, Application: " ", Name: " "},
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "m1", Valid: true}}, Application: "auth", Name: "User"},
		}, nil
	}
	findMetaServicesForUiDepsFn = func(*WebModuleBuilder, []string) ([]*meta.Service, error) {
		return []*meta.Service{
			nil,
			{ModelId: sql.NullString{}, Name: "List"},
			{ModelId: sql.NullString{String: "missing", Valid: true}, Name: "List"},
			{ModelId: sql.NullString{String: "m1", Valid: true}, Name: " "},
			{ModelId: sql.NullString{String: "m1", Valid: true}, Name: "List"},
		}, nil
	}
	if err := b.validateUiResourceDependencies([]*meta.UiResource{
		{Name: "auth.route.a", Requires: []byte(`["rpc:/auth.User/List"]`)},
	}); err != nil {
		t.Fatalf("validate err=%v", err)
	}
}

func TestReparseXPathNilComponentPropertyAndParseError(t *testing.T) {
	restoreWebCoverageHooks(t)
	b := &WebModuleBuilder{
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

	webReparseXPathScriptFn = func(*WebModuleBuilder, map[string]string, string, string) (*parser.ParserResult, error) {
		return nil, errors.New("forced reparse failure")
	}
	if _, err := b.reparseXPathComponentsPropertyNode("export default {}", "Xpath"); err == nil {
		t.Fatal("expected forced reparse failure")
	}

	webReparseXPathScriptFn = func(*WebModuleBuilder, map[string]string, string, string) (*parser.ParserResult, error) {
		return &parser.ParserResult{
			VueComponentsPropertys: []*parser.PropertyNode{nil, {Name: "Other", ValueText: "Other"}},
		}, nil
	}
	if _, err := b.reparseXPathComponentsPropertyNode("export default {}", "Missing"); err == nil {
		t.Fatal("expected symbol not found after hooked reparse")
	}
}

func TestGetStyleNodesMergeSkipsEmptyAndBareURL(t *testing.T) {
	b := &WebModuleBuilder{}
	emptyStyle := &html.Node{Type: html.ElementNode, Data: "style"}
	parentStyle := &html.Node{Type: html.ElementNode, Data: "style"}
	parentStyle.AppendChild(&html.Node{Type: html.TextNode, Data: ".x { color: red; }"})
	urlStyle := &html.Node{Type: html.ElementNode, Data: "style"}
	urlStyle.AppendChild(&html.Node{Type: html.TextNode, Data: "body { background: url() }"})
	child := &parser.ParserResult{
		VueComponent:  &meta.Component{Name: "Child", Extends: "/virtual/modules/test/web/Parent.vue"},
		Path:          "/virtual/modules/test/web/Child.vue",
		RawStyleNodes: []*html.Node{emptyStyle, urlStyle},
	}
	parent := &parser.ParserResult{
		Path:          "/virtual/modules/test/web/Parent.vue",
		RawStyleNodes: []*html.Node{parentStyle},
	}
	if _, err := b.getStyleNodes(child, parent); err != nil {
		t.Fatal(err)
	}
}

func TestEntryPointImportsEmptyDuplicateAndWorkspaceSkip(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Module{}, &meta.Application{}); err != nil {
		t.Fatal(err)
	}
	modulesDir := ts.cfg.ModulesPath
	dupRel := "./web/index.ts"
	for _, m := range []*meta.Module{
		{Name: "web", Status: meta.Installed, WebEntryPoint: dupRel},
		{Name: "dup", Status: meta.Installed, WebEntryPoint: dupRel},
		{Name: "dup2", Status: meta.Installed, WebEntryPoint: dupRel},
		{Name: "empty", Status: meta.Installed, WebEntryPoint: ""},
	} {
		if err := ts.db.Create(m).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := ts.db.Create(&meta.Application{Name: "badapp"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := ts.db.Create(&meta.Application{Name: "goodapp"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := ts.db.Create(&meta.Application{Name: "goodapp2"}).Error; err != nil {
		t.Fatal(err)
	}
	defaultWorkspaceTargets := webWorkspaceGeneratedAPITargetsFn
	_, goodWebDir, _, err := defaultWorkspaceTargets(modulesDir, "goodapp", runtimeOptionsFromScope(ts).defaultChoysumPath)
	if err != nil {
		t.Fatal(err)
	}
	goodStore := filepath.Join(goodWebDir, "stores", "index.ts")
	if err := os.MkdirAll(filepath.Dir(goodStore), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(goodStore, []byte("export {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	webWorkspaceGeneratedAPITargetsFn = func(modulesPath, appName, defaultChoysumPath string) (string, string, string, error) {
		if appName == "badapp" {
			return "", "", "", errors.New("workspace targets failed")
		}
		if appName == "goodapp2" {
			return defaultWorkspaceTargets(modulesPath, "goodapp", defaultChoysumPath)
		}
		return defaultWorkspaceTargets(modulesPath, appName, defaultChoysumPath)
	}

	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       &meta.Module{Name: "web", Path: filepath.Join(modulesDir, "web")},
		runtimeOptions: runtimeOptionsFromScope(ts),
	}
	got := b.entryPointImports()
	dupImport := "@/dup/web/index"
	seenDup := 0
	seenStore := 0
	for _, imp := range got {
		if imp == dupImport {
			seenDup++
		}
		if strings.Contains(imp, "goodapp") && strings.Contains(imp, "stores/index.ts") {
			seenStore++
		}
	}
	if seenDup != 1 {
		t.Fatalf("expected one dup import, got %#v", got)
	}
	if seenStore != 1 {
		t.Fatalf("expected one store import, got %#v", got)
	}

	importsAgain := b.entryPointImports()
	storeImports := 0
	for _, imp := range importsAgain {
		if strings.Contains(imp, "goodapp") && strings.Contains(imp, "stores/index.ts") {
			storeImports++
		}
	}
	if storeImports != 1 {
		t.Fatalf("expected duplicate store import suppression, got %#v", importsAgain)
	}
	_ = modulegenerator.WorkspaceGeneratedAPITargets
}

func TestPersistModuleUiResourcesHookedFindSkips(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	moduleID := "mod_hooks"
	findModuleUiResourcesByNamesFn = func(*WebModuleBuilder, string, []string) ([]*meta.UiResource, error) {
		return []*meta.UiResource{
			nil,
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "blank_name", Valid: true}}, Name: "   "},
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_ok", Valid: true}}, Name: "auth.menu.ok", Type: meta.UiResourceTypeMenu},
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "route_ok", Valid: true}}, Name: "auth.route.ok", Type: meta.UiResourceTypeRoute},
		}, nil
	}
	findModuleUiResourcesByModuleFn = func(*WebModuleBuilder, string) ([]*meta.UiResource, error) {
		return []*meta.UiResource{
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_ok", Valid: true}}, Name: "auth.menu.ok", Type: meta.UiResourceTypeMenu},
		}, nil
	}
	resources := []*meta.UiResource{
		nil,
		{Name: "auth.menu.ghost", Type: meta.UiResourceTypeMenu},
		{Name: "auth.menu.ok", Type: meta.UiResourceTypeMenu},
		{Name: "auth.route.ok", Type: meta.UiResourceTypeRoute, UiPath: "/ok"},
	}
	if err := b.persistModuleUiResources(moduleID, resources, nil, nil); err != nil {
		t.Fatal(err)
	}
}

func TestPersistUiResourceDefaultRolesNilSessionAndBlankRole(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	mustExec(t, ts.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := ts.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	if err := b.persistUiResourceDefaultRoles([]*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "auth.route.x", DefaultRoles: []byte(`["", " "]`)},
	}); err != nil {
		t.Fatal(err)
	}
	b = &WebModuleBuilder{runtimeScope: &testScope{cfg: ts.cfg}}
	if err := b.persistUiResourceDefaultRoles([]*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "auth.route.x", DefaultRoles: []byte(`["viewer"]`)},
	}); err != nil {
		t.Fatal(err)
	}
}

func TestBuildUiResourceRelationsMenuWhitespacePath(t *testing.T) {
	t.Parallel()
	decls := &collectedUiDecls{
		orderedIDs: []string{"web.menu.x"},
		declByID: map[string]*parser.UiResourceDecl{
			"web.menu.x": {ID: "web.menu.x", Type: parser.UiResourceTypeMenu},
		},
	}
	_, _, err := buildUiResourceRelations(decls, []*meta.UiResource{
		{Name: "web.menu.x", Type: meta.UiResourceTypeMenu, UiPath: "   "},
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestReplaceUiResourceRelationsFindError(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	findUiResourcesByIDsForRelationsFn = func(*WebModuleBuilder, []string) ([]*meta.UiResource, error) {
		return nil, errors.New("find relations failed")
	}
	if err := b.replaceUiResourceRelations([]string{"x"}, []uiResourceMenuRouteRef{{MenuName: "a", RouteName: "b"}}, nil); err == nil {
		t.Fatal("expected find error")
	}
}

func TestCoverageHookDefaultFindErrors(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.Model{}, &meta.Service{}); err != nil {
		t.Fatal(err)
	}
	sqlDB, err := ts.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.Close()
	b := &WebModuleBuilder{runtimeScope: ts}
	if _, err := findUiResourcesByIDsForRelationsFn(b, []string{"x"}); err == nil {
		t.Fatal("expected relations find error")
	}
	if _, err := findGlobalMetaModelsForUiDepsFn(b); err == nil {
		t.Fatal("expected models find error")
	}
	if _, err := findMetaServicesForUiDepsFn(b, []string{"m1"}); err == nil {
		t.Fatal("expected services find error")
	}
	if _, err := findModuleUiResourcesByNamesFn(b, "mod", []string{"a"}); err == nil {
		t.Fatal("expected ui names find error")
	}
	if _, err := findModuleUiResourcesByModuleFn(b, "mod"); err == nil {
		t.Fatal("expected ui module find error")
	}
	if _, err := findInstalledApplicationsForEntryImportsFn(b); err == nil {
		t.Fatal("expected applications find error")
	}
}

func TestPersistModuleUiResourcesRealFindSkipsAndErrors(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.UiResource{}, &meta.UiResourceMenuRoute{}, &meta.UiResourceRouteAction{}); err != nil {
		t.Fatal(err)
	}
	b := &WebModuleBuilder{runtimeScope: ts}
	moduleID := "mod_real"
	findModuleUiResourcesByNamesFn = func(*WebModuleBuilder, string, []string) ([]*meta.UiResource, error) {
		return []*meta.UiResource{
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_ok", Valid: true}}, Name: "   "},
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "menu_ok", Valid: true}}, Name: "auth.menu.ok", Type: meta.UiResourceTypeMenu},
		}, nil
	}
	findModuleUiResourcesByModuleFn = func(*WebModuleBuilder, string) ([]*meta.UiResource, error) {
		return nil, errors.New("module rows failed")
	}
	if err := b.persistModuleUiResources(moduleID, []*meta.UiResource{
		{Name: "auth.menu.ok", Type: meta.UiResourceTypeMenu},
	}, nil, nil); err == nil || !strings.Contains(err.Error(), "module rows failed") {
		t.Fatalf("persist err=%v", err)
	}
	findModuleUiResourcesByNamesFn = func(*WebModuleBuilder, string, []string) ([]*meta.UiResource, error) {
		return nil, errors.New("names find failed")
	}
	if err := b.persistModuleUiResources(moduleID, []*meta.UiResource{
		{Name: "auth.menu.ok", Type: meta.UiResourceTypeMenu},
	}, nil, nil); err == nil || !strings.Contains(err.Error(), "names find failed") {
		t.Fatalf("names find err=%v", err)
	}
}

func TestPersistUiResourceDefaultRolesSkipsBlankBeforeLookup(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	mustExec(t, ts.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := ts.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatal(err)
	}
	mustExec(t, ts.db, `INSERT INTO auth_role (id, code) VALUES ('role_viewer', 'viewer')`)
	b := &WebModuleBuilder{runtimeScope: ts}
	if err := b.persistUiResourceDefaultRoles([]*meta.UiResource{
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}}, Name: "auth.route.x", DefaultRoles: []byte(`["", "viewer"]`)},
	}); err != nil {
		t.Fatal(err)
	}
}

func TestEntryPointImportsSkipsDuplicateModulePaths(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	modulesDir := t.TempDir()
	ts.cfg.ModulesPath = modulesDir
	sharedEntry := filepath.Join(modulesDir, "partner", "web", "main.ts")
	if err := os.MkdirAll(filepath.Dir(sharedEntry), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(sharedEntry, []byte("export {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"web", "a", "b"} {
		if err := ts.db.Create(&meta.Module{Name: name, Status: meta.Installed, WebEntryPoint: sharedEntry}).Error; err != nil {
			t.Fatal(err)
		}
	}
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       &meta.Module{Name: "web", Path: filepath.Join(modulesDir, "web")},
		runtimeOptions: runtimeOptions{modulesPath: modulesDir},
	}
	imports := b.entryPointImports()
	if len(imports) != 1 {
		t.Fatalf("imports = %#v", imports)
	}
}

func TestEntryPointImportsApplicationsLookupError(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := ts.db.Create(&meta.Module{Name: "partner", Status: meta.Installed, WebEntryPoint: "./web/index.ts"}).Error; err != nil {
		t.Fatal(err)
	}
	findInstalledApplicationsForEntryImportsFn = func(*WebModuleBuilder) ([]*meta.Application, error) {
		return nil, errors.New("applications failed")
	}
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       &meta.Module{Name: "web", Path: filepath.Join(ts.cfg.ModulesPath, "web")},
	}
	got := b.entryPointImports()
	if len(got) != 1 || got[0] != "@/partner/web/index" {
		t.Fatalf("imports = %#v", got)
	}
}

func TestGetStyleNodesURLMatchWithoutCapturedPath(t *testing.T) {
	b := &WebModuleBuilder{}
	style := &html.Node{Type: html.ElementNode, Data: "style", Attr: []html.Attribute{{Key: "scoped", Val: ""}}}
	style.AppendChild(&html.Node{Type: html.TextNode, Data: `@use "vars"; .x { mask: url() }`})
	child := &parser.ParserResult{
		VueComponent:  &meta.Component{Name: "Child", Extends: "/p/Parent.vue"},
		Path:          "/p/Child.vue",
		RawStyleNodes: []*html.Node{style},
	}
	parentStyle := &html.Node{Type: html.ElementNode, Data: "style", Attr: []html.Attribute{{Key: "scoped", Val: ""}}}
	parentStyle.AppendChild(&html.Node{Type: html.TextNode, Data: `body { background: url('') }`})
	parent := &parser.ParserResult{
		Path:          "/p/Parent.vue",
		RawStyleNodes: []*html.Node{parentStyle},
	}
	if _, err := b.getStyleNodes(child, parent); err != nil {
		t.Fatal(err)
	}
}

func TestValidateUiResourceDependenciesFindErrors(t *testing.T) {
	restoreWebCoverageHooks(t)
	ts := newTestScopeWithDB(t).(*testScope)
	b := &WebModuleBuilder{runtimeScope: ts}
	findGlobalMetaModelsForUiDepsFn = func(*WebModuleBuilder) ([]*meta.Model, error) {
		return nil, errors.New("models failed")
	}
	if err := b.validateUiResourceDependencies([]*meta.UiResource{
		{Name: "auth.route.a", Requires: []byte(`["rpc:/auth.User/List"]`)},
	}); err == nil {
		t.Fatal("expected models error")
	}
	findMetaServicesForUiDepsFn = func(*WebModuleBuilder, []string) ([]*meta.Service, error) {
		return nil, errors.New("services failed")
	}
	findGlobalMetaModelsForUiDepsFn = func(*WebModuleBuilder) ([]*meta.Model, error) {
		return []*meta.Model{
			{BaseModel: meta.BaseModel{Id: sql.NullString{String: "m1", Valid: true}}, Application: "auth", Name: "User"},
		}, nil
	}
	if err := b.validateUiResourceDependencies([]*meta.UiResource{
		{Name: "auth.route.a", Requires: []byte(`["rpc:/auth.User/List"]`)},
	}); err == nil {
		t.Fatal("expected services error")
	}
}