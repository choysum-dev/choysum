// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"path/filepath"
	"strings"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestCollectUiResourceDecls_NilSourceFileGuard(t *testing.T) {
	t.Parallel()
	ctx := &uiParseCtx{}
	if decls, issues := ctx.collectUiResourceDecls(); decls != nil || issues != nil {
		t.Fatalf("nil sourceFile = decls%#v issues%#v", decls, issues)
	}
}

func TestCollectUiResourceDecls_NonLiteralRouteID(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "bad_id.ts")
	source := `defineRoute(dynamicId, { meta: { pageTitle: 'X' } })`
	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(decls) != 0 {
		t.Fatalf("decls = %#v", decls)
	}
	if len(issues) != 1 || issues[0].Code != parser.UiResourceIssueCodeDeclIDNotLiteral {
		t.Fatalf("issues = %#v", issues)
	}
}

func TestCollectUiResourceDecls_InheritedParentMenu(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "nested_menu.ts")
	source := `
defineMenu('auth.menu.root', {
	title: 'Root',
	decorator: defineMenu('auth.menu.child', { title: 'Child' }),
})
`
	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(issues) != 0 {
		t.Fatalf("issues = %#v", issues)
	}
	byID := map[string]*parser.UiResourceDecl{}
	for _, d := range decls {
		byID[d.ID] = d
	}
	child := byID["auth.menu.child"]
	if child == nil || child.ParentMenu != "auth.menu.root" {
		t.Fatalf("child menu = %#v", child)
	}
}

func TestCollectUiResourceDecls_MetaFallbackPageTitle(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "meta_fallback.ts")
	source := `
defineRoute('web.route.meta_fallback', {
	meta: pageTitleVar,
})
`
	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(issues) != 0 {
		t.Fatalf("issues = %#v", issues)
	}
	if len(decls) != 1 || decls[0].Title != "" {
		t.Fatalf("decls = %#v", decls)
	}
}

func TestCollectUiResourceDecls_ResourceContractFatals(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "resource_errors.ts")
	source := `
defineRoute('web.route.bad', {
	meta: {
		resource: {
			requires: [{ model: broken }],
			actions: [dynamic],
			defaultRoles: [roles],
			parentMenu: 'web.menu.root',
		},
	},
})
defineMenu('web.menu.bad', {
	meta: {
		resource: {
			defaultRoles: [broken],
		},
	},
})
`
	_, issues := collectUiResourceDecls(sourcePath, source)
	codes := map[parser.UiResourceIssueCode]int{}
	for _, issue := range issues {
		codes[issue.Code]++
	}
	if codes[parser.UiResourceIssueCodeDeclRequiresNotLiteral] < 1 {
		t.Fatalf("requires fatal missing: %#v", issues)
	}
	if codes[parser.UiResourceIssueCodeRouteActionEntryNotLiteral] < 1 {
		t.Fatalf("actions fatal missing: %#v", issues)
	}
	if codes[parser.UiResourceIssueCodeDeclDefaultRolesNotLiteral] < 1 {
		t.Fatalf("defaultRoles fatal missing: %#v", issues)
	}
	if codes[parser.UiResourceIssueCodeParentMenuOnlyForMenu] < 1 {
		t.Fatalf("parentMenu fatal missing: %#v", issues)
	}
}

func TestParseStrictModelActionTitlesProperty_ErrorPaths(t *testing.T) {
	t.Parallel()
	cases := []struct {
		in   string
		frag string
	}{
		{`titles: 1`, "non-object"},
		{`titles: { }`, ""},
		{`titles: { bad: 'x' }`, "unsupported action key"},
		{`titles: { create: 'A', create: 'B' }`, "duplicate"},
		{`titles: { create: bad }`, "must be a string literal"},
	}
	for _, tc := range cases {
		_, _, err := parseStrictModelActionTitlesProperty(tc.in, "auth", nil)
		if tc.frag == "" {
			if err != nil {
				t.Fatalf("%q: empty object should succeed, got %v", tc.in, err)
			}
			continue
		}
		if err == nil || !strings.Contains(err.Error(), tc.frag) {
			t.Fatalf("%q err = %v want fragment %q", tc.in, err, tc.frag)
		}
	}
}

func TestParseStrictModelActionTitlesProperty_TermReferenceTitles(t *testing.T) {
	t.Parallel()
	bindings := parser.ParseTranslateBindings(`
const { _lt } = createTranslate('auth', { scope: 'web/page' });
`)
	titles, titleTexts, err := parseStrictModelActionTitlesProperty(
		`titles: { create: _lt('User') }`,
		"auth",
		bindings,
	)
	if err != nil || titles["create"] != "User" || titleTexts["create"] == nil {
		t.Fatalf("titles = %#v texts = %#v err=%v", titles, titleTexts, err)
	}
}

func TestResolveModelActionTitleParts_UnknownOp(t *testing.T) {
	t.Parallel()
	if title, ref := resolveModelActionTitleParts("unknown", "User", nil, nil, nil); title != "" || ref != nil {
		t.Fatalf("unknown op = %q %#v", title, ref)
	}
	if req := requiresForModelAction("auth", "User", "copy"); req != nil {
		t.Fatalf("copy should have no rpc requires in this helper: %#v", req)
	}
}

func TestUiParseCtx_NilFieldGuards(t *testing.T) {
	t.Parallel()
	ctx := &uiParseCtx{}
	if ctx.fillUiDeclFromOptions(nil, nil, "", 0, 0) != nil {
		t.Fatal("fillUiDeclFromOptions nil decl")
	}
	if ctx.fillUiDeclFromMeta(nil, nil, "", 0, 0) != nil {
		t.Fatal("fillUiDeclFromMeta nil decl")
	}
	if ctx.fillUiDeclFromResourceContract(nil, nil, "", 0, 0) != nil {
		t.Fatal("fillUiDeclFromResourceContract nil decl")
	}
	if ctx.parseExcludeMap(nil) == nil || len(ctx.parseExcludeMap(nil)) != 0 {
		t.Fatal("parseExcludeMap nil options")
	}
	if ctx.literalPropertyName(nil) != "" {
		t.Fatal("literalPropertyName nil")
	}
	if ctx.propertyValueNode(nil) != nil {
		t.Fatal("propertyValueNode nil")
	}
}

func TestParseExcludeMap_FromOptionsNode(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "exclude.ts")
	source := `defineModelActions('auth.User', { entityTitle: 'User', exclude: ['delete', 'copy'] })`
	ctx := newUIParseCtxForTest(t, source)
	var excludes map[string]bool
	for _, obj := range findNodesInSourceFileByKind(ctx.sourceFile, tsast.KindObjectLiteralExpression) {
		if m := ctx.parseExcludeMap(obj); m["delete"] && m["copy"] {
			excludes = m
			break
		}
	}
	if excludes == nil {
		t.Fatal("parseExcludeMap did not surface delete and copy excludes")
	}
	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(issues) != 0 {
		t.Fatalf("issues = %#v", issues)
	}
	if len(decls) == 0 {
		t.Fatal("expected model action decls")
	}
	declByID := make(map[string]*parser.UiResourceDecl, len(decls))
	for _, decl := range decls {
		declByID[decl.ID] = decl
	}
	if declByID["auth.action.user_delete"] != nil || declByID["auth.action.user_copy"] != nil {
		t.Fatalf("exclude should skip delete/copy actions: %#v", declByID)
	}
}
