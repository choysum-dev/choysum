// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

// Hook-mutating tests in this file run serially (no t.Parallel).

import (
	"path/filepath"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	"github.com/choysum-dev/choysum/internal/parser"
)

func TestLiteralPropertyName_AllKindsAndFallback(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.kinds', { title: 'T', short })`)
	call := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	options := call.AsCallExpression().Arguments.Nodes[1]
	for _, prop := range options.AsObjectLiteralExpression().Properties.Nodes {
		switch prop.Kind {
		case tsast.KindShorthandPropertyAssignment:
			prev := uiResourceNodeTextFn
			t.Cleanup(func() { uiResourceNodeTextFn = prev })
			uiResourceNodeTextFn = func(c *uiParseCtx, node *tsast.Node) (string, bool) {
				if node != nil && node.Kind == tsast.KindIdentifier {
					return "   ", true
				}
				return c.source[node.Pos():node.End()], true
			}
			if got := ctx.literalPropertyName(prop); got == "" {
				t.Fatal("expected shorthand fallback to identifier text")
			}
		}
	}
	factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	if got := ctx.literalPropertyName(factory.NewSpreadAssignment(factory.NewIdentifier("spread"))); got != "" {
		t.Fatalf("spread name = %q", got)
	}
}

func TestLiteralPropertyName_NilAndEmptyNameNode(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.nil_name', { title: 'T' })`)
	factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	if got := ctx.literalPropertyName(factory.NewPropertyAssignment(nil, nil, nil, factory.NewIdentifier("x"), nil)); got != "" {
		t.Fatalf("nil name node = %q", got)
	}
	emptyID := factory.NewIdentifier("")
	if got := ctx.literalPropertyName(factory.NewPropertyAssignment(nil, emptyID, nil, factory.NewIdentifier("x"), nil)); got != "" {
		t.Fatalf("empty identifier name = %q", got)
	}
}

func TestFillUiDeclFromMetaAndContract_PlainAndEmptyNames(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.meta_plain', { meta: pageTitleOnly })`)
	call := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	options := call.AsCallExpression().Arguments.Nodes[1]
	metaProp := options.AsObjectLiteralExpression().Properties.Nodes[0]
	decl := &parser.UiResourceDecl{ID: "web.route.meta_plain"}
	prev := uiResourceNodeTextFn
	t.Cleanup(func() { uiResourceNodeTextFn = prev })
	uiResourceNodeTextFn = func(c *uiParseCtx, node *tsast.Node) (string, bool) {
		if node == metaProp {
			return "pageTitle: 'FromPlain'", true
		}
		return c.source[node.Pos():node.End()], true
	}
	if issues := ctx.fillUiDeclFromMeta(decl, metaProp, "defineRoute", 1, 1); len(issues) != 0 || decl.Title != "FromPlain" {
		t.Fatalf("plain meta title=%q issues=%#v", decl.Title, issues)
	}

	metaObjCtx := newUIParseCtxForTest(t, `defineRoute('web.route.meta_obj', {
		meta: { pageTitle: 'InObject', ...metaSpread, resource: resourceOnly },
	})`)
	call2 := findFirstNodeInSourceFile(metaObjCtx.sourceFile, tsast.KindCallExpression)
	metaAssign := call2.AsCallExpression().Arguments.Nodes[1].AsObjectLiteralExpression().Properties.Nodes[0]
	if issues := metaObjCtx.fillUiDeclFromMeta(decl, metaAssign, "defineRoute", 1, 1); len(issues) != 0 {
		t.Fatalf("meta object issues=%#v", issues)
	}

	resourceCtx := newUIParseCtxForTest(t, `defineRoute('web.route.res', {
		meta: { resource: { title: 'R', ...resourceSpread } },
	})`)
	call3 := findFirstNodeInSourceFile(resourceCtx.sourceFile, tsast.KindCallExpression)
	meta3 := call3.AsCallExpression().Arguments.Nodes[1].AsObjectLiteralExpression().Properties.Nodes[0]
	decl3 := &parser.UiResourceDecl{ID: "web.route.res"}
	if issues := resourceCtx.fillUiDeclFromMeta(decl3, meta3, "defineRoute", 1, 1); len(issues) != 0 {
		t.Fatalf("resource contract issues=%#v", issues)
	}

	nonObj := newUIParseCtxForTest(t, `defineRoute('web.route.res_nil', { meta: { resource: resourceHandle } })`)
	call4 := findFirstNodeInSourceFile(nonObj.sourceFile, tsast.KindCallExpression)
	meta4 := call4.AsCallExpression().Arguments.Nodes[1].AsObjectLiteralExpression().Properties.Nodes[0]
	if issues := nonObj.fillUiDeclFromMeta(&parser.UiResourceDecl{ID: "web.route.res_nil"}, meta4, "defineRoute", 1, 1); len(issues) != 0 {
		t.Fatalf("non-object resource issues=%#v", issues)
	}
}

func TestParseStrictProperties_EmptyInnerAndListErrors(t *testing.T) {
	actions, err := parseStrictStringArrayProperty("actions: []")
	if err != nil || actions != nil {
		t.Fatalf("empty actions = %#v %v", actions, err)
	}
	if _, err := parseStrictRequiresProperty("requires: [,]"); err == nil {
		t.Fatal("expected malformed requires list error")
	}
	if reqs, err := parseStrictRequiresProperty("requires: [ ]"); err != nil || len(reqs) != 0 {
		t.Fatalf("whitespace requires = %#v %v", reqs, err)
	}
	prev := splitTopLevelJSListFn
	t.Cleanup(func() { splitTopLevelJSListFn = prev })
	splitTopLevelJSListFn = func(string) ([]string, error) { return nil, nil }
	if reqs, err := parseStrictRequiresProperty("requires: [{ model: 'auth.User' }]"); err != nil || reqs != nil {
		t.Fatalf("hooked empty split = %#v %v", reqs, err)
	}
}

func TestParseNumericFromText_AtoiOverflow(t *testing.T) {
	if _, ok := parseNumericFromText("sequence: 922337203685477580730"); ok {
		t.Fatal("expected atoi overflow to fail")
	}
}

func TestToObjectLiteral_ForEachChildSkipsNonObject(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.spread_wrap', ({ ...extra, title: 'T' }))`)
	call := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	arg := call.AsCallExpression().Arguments.Nodes[1]
	if obj := ctx.toObjectLiteral(arg); obj == nil || obj.Kind != tsast.KindObjectLiteralExpression {
		t.Fatalf("wrapped spread options = %#v", obj)
	}

	prevForEach := uiResourceForEachChildFn
	t.Cleanup(func() { uiResourceForEachChildFn = prevForEach })
	factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	uiResourceForEachChildFn = func(_ *tsast.Node, visit func(child *tsast.Node) bool) {
		visit(factory.NewIdentifier("skip"))
	}
	if obj := ctx.toObjectLiteral(arg); obj != nil {
		t.Fatalf("expected no object literal after skipped children, got %#v", obj)
	}
}

func TestParseModelActionDisplayOptions_SkipsUnnamedProperty(t *testing.T) {
	source := `
defineModelActions('auth.User', {
	entityTitle: 'User',
	...extraDisplay,
})
`
	decls, issues := collectUiResourceDecls(filepath.Join("modules", "auth", "web", "model_skip.ts"), source)
	if len(issues) != 0 || len(decls) == 0 {
		t.Fatalf("decls=%#v issues=%#v", decls, issues)
	}
}

func TestFillUiDeclFromOptions_SkipsUnnamedProperty(t *testing.T) {
	source := `defineMenu('web.menu.skip', { title: 'Menu', ...hiddenMenu })`
	decls, issues := collectUiResourceDecls(filepath.Join(t.TempDir(), "menu_skip.ts"), source)
	if len(issues) != 0 || len(decls) != 1 || decls[0].Title != "Menu" {
		t.Fatalf("decls=%#v issues=%#v", decls, issues)
	}
}