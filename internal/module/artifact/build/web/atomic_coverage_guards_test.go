// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"bytes"
	"context"
	"database/sql"
	"log/slog"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/evanw/esbuild/pkg/api"
)

func TestBindRuntimeStateNilGuards(t *testing.T) {
	t.Parallel()
	restore := (*WebModuleBuilder)(nil).bindRuntimeState(context.Background())
	restore()

	b := &WebModuleBuilder{runtimeScope: newTestScope()}
	restore = b.bindRuntimeState(nil)
	restore()

	nilCtxScope := &nilWithContextScope{testScope: newTestScopeWithDB(t).(*testScope)}
	b = &WebModuleBuilder{runtimeScope: nilCtxScope}
	restore = b.bindRuntimeState(context.Background())
	restore()
}

type nilWithContextScope struct {
	*testScope
}

func (n *nilWithContextScope) WithContext(context.Context) scope.Scope { return nil }

func TestCollectFinalUiResourceDeclsSkipsNilIssueAndMergesTitleText(t *testing.T) {
	t.Parallel()
	base := &parser.UiResourceDecl{ID: "web.menu.main", Type: parser.UiResourceTypeMenu, Title: "Main", Path: "/main"}
	title := &meta.TermReference{Module: "web", Src: "main", Kind: "term"}
	decls, err := collectFinalUiResourceDecls([]*parser.ParserResult{{
		UiResourceDeclIssues: []*parser.UiResourceDeclIssue{nil},
		UiResourceDecls: []*parser.UiResourceDecl{
			base,
			{ID: "web.menu.main", Type: parser.UiResourceTypeMenu, Title: "Main", Path: "/main", TitleText: title},
		},
	}})
	if err != nil || decls.declByID["web.menu.main"].TitleText != title {
		t.Fatalf("decls = %#v err=%v", decls, err)
	}
}

func TestCollectFinalUiResourceDeclsAggregatesFatalIssues(t *testing.T) {
	t.Parallel()
	_, err := collectFinalUiResourceDecls([]*parser.ParserResult{{
		UiResourceDeclIssues: []*parser.UiResourceDeclIssue{{
			Code:     parser.UiResourceIssueCodeDeclIDNotLiteral,
			Severity: parser.UiResourceIssueSeverityFatal,
			Message:  "fatal-a",
		}},
	}})
	if err == nil || !strings.Contains(err.Error(), "fatal-a") {
		t.Fatalf("fatal err = %v", err)
	}
}

func TestBuildUiResourcesNilDeclAndWarningSort(t *testing.T) {
	t.Parallel()
	mod := &meta.Module{Name: "web", BaseModel: meta.BaseModel{Id: sql.NullString{String: "m1", Valid: true}}}
	decls := &collectedUiDecls{
		orderedIDs: []string{"ghost", "web.route.a", "web.menu.a"},
		declByID: map[string]*parser.UiResourceDecl{
			"web.route.a": {ID: "web.route.a", Type: parser.UiResourceTypeRoute, Title: "A", Path: "/a"},
			"web.menu.a":  {ID: "web.menu.a", Type: parser.UiResourceTypeMenu, Title: "A", Path: "/a"},
		},
		warnings: []uiResourceValidationWarning{
			{resourceID: "b", message: "z"},
			{resourceID: "a", message: "b"},
			{resourceID: "a", message: "a"},
		},
	}
	resources, warnings, err := buildUiResources(mod, decls)
	if err != nil || len(resources) != 3 {
		t.Fatalf("resources=%#v warnings=%#v err=%v", resources, warnings, err)
	}
	if resources[0] != nil {
		t.Fatalf("ghost id should produce nil resource slot, got %#v", resources[0])
	}
	if warnings[0].resourceID != "a" || warnings[1].message != "b" {
		t.Fatalf("sorted warnings = %#v", warnings)
	}
}

func TestBuildUiResourcesMenuPathValidationBranches(t *testing.T) {
	t.Parallel()
	mod := &meta.Module{Name: "web"}
	makeDecls := func(menuPath string, routePath string) *collectedUiDecls {
		return &collectedUiDecls{
			orderedIDs: []string{"web.route.home", "web.menu.home"},
			declByID: map[string]*parser.UiResourceDecl{
				"web.route.home": {ID: "web.route.home", Type: parser.UiResourceTypeRoute, Title: "Home", Path: routePath},
				"web.menu.home":  {ID: "web.menu.home", Type: parser.UiResourceTypeMenu, Title: "Home", Path: menuPath},
			},
		}
	}

	decls := makeDecls("https://example.com", "/home")
	if _, _, err := buildUiResources(mod, decls); err != nil {
		t.Fatalf("external menu should pass, got %v", err)
	}

	decls = makeDecls("   ", "/home")
	if _, _, err := buildUiResources(mod, decls); err != nil {
		t.Fatalf("blank menu path should pass, got %v", err)
	}

	decls = &collectedUiDecls{
		orderedIDs: []string{"web.menu.parent", "web.menu.child"},
		declByID: map[string]*parser.UiResourceDecl{
			"web.menu.parent": {ID: "web.menu.parent", Type: parser.UiResourceTypeMenu, Title: "P", Path: "https://example.com/p"},
			"web.menu.child":  {ID: "web.menu.child", Type: parser.UiResourceTypeMenu, Title: "C", Path: "https://example.com/c", ParentMenu: "web.menu.parent"},
		},
	}
	if _, _, err := buildUiResources(mod, decls); err != nil {
		t.Fatalf("parent with external children should pass, err=%v", err)
	}

	decls = makeDecls("/missing", "/home")
	if _, _, err := buildUiResources(mod, decls); err == nil {
		t.Fatal("expected menu path without route error")
	}
}

func TestBuildUiResourceRelationsBranches(t *testing.T) {
	t.Parallel()
	menu := &meta.UiResource{Name: "web.menu.home", Type: meta.UiResourceTypeMenu, UiPath: "/home"}
	route := &meta.UiResource{Name: "web.route.home", Type: meta.UiResourceTypeRoute, UiPath: "/home"}
	decls := &collectedUiDecls{
		orderedIDs: []string{"web.menu.home", "web.route.home"},
		declByID: map[string]*parser.UiResourceDecl{
			"web.menu.home":  {ID: "web.menu.home", Type: parser.UiResourceTypeMenu},
			"web.route.home": {ID: "web.route.home", Type: parser.UiResourceTypeRoute, Actions: []string{"open", "", "open"}},
		},
	}
	refs, actions, err := buildUiResourceRelations(decls, []*meta.UiResource{nil, menu, route})
	if err != nil || len(refs) != 1 || len(actions) != 1 {
		t.Fatalf("refs=%#v actions=%#v err=%v", refs, actions, err)
	}

	ambiguous := &collectedUiDecls{
		orderedIDs: []string{"web.menu.a", "web.route.a", "web.route.b"},
		declByID: map[string]*parser.UiResourceDecl{
			"web.menu.a":  {ID: "web.menu.a", Type: parser.UiResourceTypeMenu},
			"web.route.a": {ID: "web.route.a", Type: parser.UiResourceTypeRoute},
			"web.route.b": {ID: "web.route.b", Type: parser.UiResourceTypeRoute},
		},
	}
	_, _, err = buildUiResourceRelations(ambiguous, []*meta.UiResource{
		{Name: "web.menu.a", Type: meta.UiResourceTypeMenu, UiPath: "/dup"},
		{Name: "web.route.a", Type: meta.UiResourceTypeRoute, UiPath: "/dup"},
		{Name: "web.route.b", Type: meta.UiResourceTypeRoute, UiPath: "/dup"},
	})
	if err == nil || !strings.Contains(err.Error(), "ambiguous") {
		t.Fatalf("ambiguous route err = %v", err)
	}

	continues := &collectedUiDecls{
		orderedIDs: []string{"ghost.menu", "web.menu.ext", "web.menu.noroute", "web.route.home"},
		declByID: map[string]*parser.UiResourceDecl{
			"ghost.menu":       {ID: "ghost.menu", Type: parser.UiResourceTypeMenu},
			"web.menu.ext":     {ID: "web.menu.ext", Type: parser.UiResourceTypeMenu},
			"web.menu.noroute": {ID: "web.menu.noroute", Type: parser.UiResourceTypeMenu},
			"web.route.home":   {ID: "web.route.home", Type: parser.UiResourceTypeRoute, Actions: []string{"", "open", "open"}},
		},
	}
	resources := []*meta.UiResource{
		nil,
		{Name: "web.menu.ext", Type: meta.UiResourceTypeMenu, UiPath: "https://example.com"},
		{Name: "web.menu.noroute", Type: meta.UiResourceTypeMenu, UiPath: "///"},
		{Name: "web.route.home", Type: meta.UiResourceTypeRoute, UiPath: "/home"},
	}
	refs, actions, relErr := buildUiResourceRelations(continues, resources)
	if relErr != nil || len(refs) != 0 || len(actions) != 1 {
		t.Fatalf("continue branches refs=%#v actions=%#v err=%v", refs, actions, relErr)
	}

	duplicateMenus := &collectedUiDecls{
		orderedIDs: []string{"web.menu.a", "web.menu.b", "web.route.shared"},
		declByID: map[string]*parser.UiResourceDecl{
			"web.menu.a":       {ID: "web.menu.a", Type: parser.UiResourceTypeMenu},
			"web.menu.b":       {ID: "web.menu.b", Type: parser.UiResourceTypeMenu},
			"web.route.shared": {ID: "web.route.shared", Type: parser.UiResourceTypeRoute},
		},
	}
	refs, _, err = buildUiResourceRelations(duplicateMenus, []*meta.UiResource{
		{Name: "web.menu.a", Type: meta.UiResourceTypeMenu, UiPath: "/shared"},
		{Name: "web.menu.b", Type: meta.UiResourceTypeMenu, UiPath: "/shared"},
		{Name: "web.route.shared", Type: meta.UiResourceTypeRoute, UiPath: "/shared"},
	})
	if err != nil {
		t.Fatalf("duplicate menu mapping err = %v", err)
	}
	got := make([]string, 0, len(refs))
	for _, rel := range refs {
		if rel.RouteName != "web.route.shared" {
			t.Fatalf("unexpected relation: %#v", rel)
		}
		got = append(got, rel.MenuName)
	}
	sort.Strings(got)
	if len(got) != 2 || got[0] != "web.menu.a" || got[1] != "web.menu.b" {
		t.Fatalf("shared path menus = %#v", got)
	}
}

func TestExtractUiResourceRelationsPropagatesCollectError(t *testing.T) {
	t.Parallel()
	_, _, err := extractUiResourceRelations(nil, []*parser.ParserResult{{
		UiResourceDecls: []*parser.UiResourceDecl{
			{ID: "dup", Type: parser.UiResourceTypeMenu},
			{ID: "dup", Type: parser.UiResourceTypeRoute},
		},
	}})
	if err == nil {
		t.Fatal("expected duplicate override error")
	}
}

func TestBuildOptionsLogsTsconfigAndMarshalFailures(t *testing.T) {
	t.Parallel()
	var logBuf bytes.Buffer
	ts := newTestScopeWithDB(t).(*testScope)
	ts.log = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	b := &WebModuleBuilder{
		runtimeScope:   ts,
		module:         &meta.Module{Name: "web", Path: filepath.Join(t.TempDir(), "web")},
		entryPoint:     filepath.Join(t.TempDir(), "entry.ts"),
		prebuildPlugin: &buildTestPlugin{},
		buildPlugin:    &buildTestPlugin{},
		runtimeOptions: runtimeOptions{
			modulesPath:        filepath.Join(t.TempDir(), "missing-modules"),
			distPath:           t.TempDir(),
			defaultChoysumPath: t.TempDir(),
			frontendEnv:        map[string]any{"bad": make(chan int)},
		},
	}
	if opts := b.buildOptions(false); opts == nil || len(opts.EntryPoints) != 1 {
		t.Fatalf("buildOptions(false) = %#v", opts)
	}
	if opts := b.buildOptions(true); opts == nil || len(opts.Plugins) == 0 {
		t.Fatalf("buildOptions(true) = %#v", opts)
	}
	if !strings.Contains(logBuf.String(), "frontend env marshal failed") {
		t.Fatalf("logs = %q", logBuf.String())
	}
}

func TestPrebuildFirstErrorUsesUnknownWhenTextEmpty(t *testing.T) {
	t.Parallel()
	ts := newTestScopeWithDB(t).(*testScope)
	mod, entry := setupBuildPipelineTestFiles(t, ts, "export const ok = 1\n")
	b := &WebModuleBuilder{
		runtimeScope: ts,
		module:       mod,
		entryPoint:   entry,
		prebuildPlugin: &buildTestPlugin{definePlugins: []api.Plugin{{Name: "empty-error", Setup: func(build api.PluginBuild) {
			build.OnStart(func() (api.OnStartResult, error) { return api.OnStartResult{Errors: []api.Message{{Text: ""}}}, nil })
		}}}},
	}
	if _, err := b.prebuild(); err == nil || !strings.Contains(err.Error(), "Unknown error") {
		t.Fatalf("prebuild err = %v", err)
	}
}
