// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestCollectUiResourceDecls_EmptyAndUnrecognized(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "empty.ts")

	decls, issues := collectUiResourceDecls(sourcePath, "")
	if len(decls) != 0 || len(issues) != 0 {
		t.Fatalf("empty source: decls=%d issues=%d", len(decls), len(issues))
	}

	decls, issues = collectUiResourceDecls(sourcePath, `
const x = 1
unknownCall('a', {})
`)
	if len(decls) != 0 || len(issues) != 0 {
		t.Fatalf("unrecognized call: decls=%#v issues=%#v", decls, issues)
	}
	decls, issues = collectUiResourceDecls(sourcePath, `
defineRoute()
`)
	// defineRoute() with zero args is recognized but emits neither decls nor issues.
	if len(decls) != 0 || len(issues) != 0 {
		t.Fatalf("empty-arg defineRoute: decls=%#v issues=%#v", decls, issues)
	}
}

func TestCollectUiResourceDecls_PublicRouteDropsDeclAndFlagsActions(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "public_route.ts")
	source := `
defineRoute('web.route.public', {
	path: '/p',
	component: './P.vue',
	actions: ['web.action.x'],
	meta: { requiresAuth: false, pageTitle: 'Public' },
})
defineRoute('web.route.authed', {
	path: '/q',
	component: './Q.vue',
	meta: { pageTitle: 'Authed' },
})
defineMenu('web.menu.root', {
	title: 'Root',
	sequence: 12,
})
`
	decls, issues := collectUiResourceDecls(sourcePath, source)

	issueCodes := map[parser.UiResourceIssueCode]int{}
	for _, issue := range issues {
		issueCodes[issue.Code]++
	}
	if len(issues) != 1 || issueCodes[parser.UiResourceIssueCodePublicRouteHasActions] != 1 {
		t.Fatalf("expected only public-route-has-actions, got %#v", issues)
	}

	byID := map[string]*parser.UiResourceDecl{}
	for _, d := range decls {
		byID[d.ID] = d
	}
	if _, ok := byID["web.route.public"]; ok {
		t.Fatalf("public route with requiresAuth:false should not emit a decl: %#v", decls)
	}
	if byID["web.route.authed"] == nil || byID["web.route.authed"].Title != "Authed" {
		t.Fatalf("authed route = %#v", byID["web.route.authed"])
	}
	menu := byID["web.menu.root"]
	if menu == nil || menu.Sequence != 12 {
		t.Fatalf("menu sequence = %#v", menu)
	}
}

func TestParseBooleanPropertyAndHelpers(t *testing.T) {
	t.Parallel()
	if !parseBooleanProperty("public: true", false) {
		t.Fatal("true")
	}
	if parseBooleanProperty("public: false", true) {
		t.Fatal("false")
	}
	if !parseBooleanProperty("public: maybe", true) {
		t.Fatal("fallback true")
	}
	if parseBooleanProperty("no-colon", false) {
		t.Fatal("missing colon fallback false")
	}
	if got := parsePropertyValueExpr("a: 1"); got != "1" {
		t.Fatalf("parsePropertyValueExpr = %q", got)
	}
	if got := parsePropertyValueExpr("nocolon"); got != "" {
		t.Fatalf("expected empty, got %q", got)
	}
	if got := normalizeStringLiterals([]string{"", " a ", "a", "b", "  "}); len(got) != 2 || got[0] != "a" || got[1] != "b" {
		t.Fatalf("normalize = %#v", got)
	}
	if got := normalizeStringLiterals(nil); got != nil {
		t.Fatalf("nil in = %#v", got)
	}
	if v, ok := parseNumericFromText(""); ok || v != 0 {
		t.Fatalf("empty numeric = %d,%v", v, ok)
	}
	if v, ok := parseNumericFromText("sequence: -3"); !ok || v != -3 {
		t.Fatalf("negative = %d,%v", v, ok)
	}
	if _, ok := parseNumericFromText("sequence: nope"); ok {
		t.Fatal("non-numeric should fail")
	}
}

func TestSplitTopLevelJSList_Errors(t *testing.T) {
	t.Parallel()
	if _, err := splitTopLevelJSList("{"); err == nil {
		t.Fatal("unmatched brace")
	}
	if _, err := splitTopLevelJSList("["); err == nil {
		t.Fatal("unmatched bracket")
	}
	if _, err := splitTopLevelJSList("}"); err == nil {
		t.Fatal("closing brace")
	}
	if _, err := splitTopLevelJSList("]"); err == nil {
		t.Fatal("closing bracket")
	}
	if _, err := splitTopLevelJSList("a,,b"); err == nil {
		t.Fatal("empty entry")
	}
	items, err := splitTopLevelJSList(`'a', "b", {x:1}`)
	if err != nil || len(items) != 3 {
		t.Fatalf("items=%#v err=%v", items, err)
	}
}

func TestParseNamedQuotedStringAndNodeTextNil(t *testing.T) {
	t.Parallel()
	if got := parseNamedQuotedString(`pageTitle: 'Hello'`, "pageTitle"); got != "Hello" {
		t.Fatalf("got %q", got)
	}
	if got := parseNamedQuotedString(`pageTitle: "Hello"`, "pageTitle"); got != "Hello" {
		t.Fatalf("got %q", got)
	}
	if got := parseNamedQuotedString(`other: 'x'`, "pageTitle"); got != "" {
		t.Fatalf("missing name = %q", got)
	}
	ctx := &uiParseCtx{source: "abc"}
	if got := ctx.nodeText(nil); got != "" {
		t.Fatalf("nil nodeText = %q", got)
	}
	if ctx.propertyValueNode(nil) != nil {
		t.Fatal("nil propertyValueNode")
	}
	if ctx.toObjectLiteral(nil) != nil {
		t.Fatal("nil toObjectLiteral")
	}
	if ctx.isRoutePublicByMeta(nil) {
		t.Fatal("nil isRoutePublicByMeta")
	}
}
