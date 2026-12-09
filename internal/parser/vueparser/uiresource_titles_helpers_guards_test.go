// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"path/filepath"
	"strings"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestParseStrictModelActionTitlesProperty_MissingValueAndQuotedKeys(t *testing.T) {
	t.Parallel()
	if _, _, err := parseStrictModelActionTitlesProperty(`titles`, "auth", nil); err == nil || !strings.Contains(err.Error(), "value is missing") {
		t.Fatalf("missing value err = %v", err)
	}
	if _, _, err := parseStrictModelActionTitlesProperty(`titles: { create }`, "auth", nil); err == nil || !strings.Contains(err.Error(), "non-literal field") {
		t.Fatalf("shorthand field err = %v", err)
	}
	if _, _, err := parseStrictModelActionTitlesProperty(`titles: { create: 'unterminated }`, "auth", nil); err == nil || !strings.Contains(err.Error(), "unterminated") {
		t.Fatalf("unterminated titles err = %v", err)
	}
	if _, _, err := parseStrictModelActionTitlesProperty(`titles: { "\x": 'A' }`, "auth", nil); err == nil || !strings.Contains(err.Error(), "invalid quoted property name") {
		t.Fatalf("invalid quoted key err = %v", err)
	}

	titles, titleTexts, err := parseStrictModelActionTitlesProperty(`titles: { "create": 'Create User' }`, "auth", nil)
	if err != nil || titles["create"] != "Create User" || titleTexts["create"] != nil {
		t.Fatalf("quoted create key = %#v %#v %v", titles, titleTexts, err)
	}
}

func TestResolveModelActionTitleParts_OverrideWithTermReference(t *testing.T) {
	t.Parallel()
	term := &meta.TermReference{Module: "auth", Src: "User"}
	title, titleText := resolveModelActionTitleParts(
		"create",
		"Fallback",
		nil,
		map[string]string{"create": "Create User"},
		map[string]*meta.TermReference{"create": term},
	)
	if title != "Create User" || titleText != term {
		t.Fatalf("override with term = %q %#v", title, titleText)
	}
	title, titleText = resolveModelActionTitleParts(
		"create",
		"Fallback",
		nil,
		map[string]string{"create": "Create User"},
		nil,
	)
	if title != "Create User" || titleText != nil {
		t.Fatalf("override without term = %q %#v", title, titleText)
	}
}

func TestUiResourceHelperGuards_LiteralNameAndNodeText(t *testing.T) {
	t.Parallel()
	ctx := &uiParseCtx{source: "abc"}
	if got := ctx.literalPropertyName(nil); got != "" {
		t.Fatalf("nil property name = %q", got)
	}
	if got := ctx.parseStringLiteral(nil); got != "" {
		t.Fatalf("nil string literal = %q", got)
	}
	if got := ctx.propertyValueNode(nil); got != nil {
		t.Fatalf("nil property value = %#v", got)
	}
	if got := ctx.nodeText(nil); got != "" {
		t.Fatalf("nil nodeText = %q", got)
	}
	if got := ctx.isRoutePublicByMeta(nil); got {
		t.Fatal("nil options should not be public")
	}
	if got := ctx.toObjectLiteral(nil); got != nil {
		t.Fatalf("nil toObjectLiteral = %#v", got)
	}
	if v, ok := parseNumericFromText(""); ok || v != 0 {
		t.Fatalf("empty numeric = %d %v", v, ok)
	}
	if v, ok := parseNumericFromText("no digits"); ok || v != 0 {
		t.Fatalf("no digits = %d %v", v, ok)
	}
	if got := parseQuotedStrings(""); got != nil {
		t.Fatalf("empty quoted = %#v", got)
	}
	if got := normalizeStringLiterals(nil); got != nil {
		t.Fatalf("nil normalize = %#v", got)
	}
	if got := normalizeStringLiterals([]string{"", "a", "a", "b"}); len(got) != 2 || got[0] != "a" || got[1] != "b" {
		t.Fatalf("normalize = %#v", got)
	}
}

func TestParseRequireObjectLiteral_QuotedKeyAndSplitErrors(t *testing.T) {
	t.Parallel()
	got, err := parseRequireObjectLiteral(`{ "model": 'auth.User' }`)
	if err != nil || got != "rpc:/auth.User/*" {
		t.Fatalf("quoted model key = %q %v", got, err)
	}
	if _, err := parseRequireObjectLiteral(`{ model: 'unterminated }`); err == nil || !strings.Contains(err.Error(), "unterminated") {
		t.Fatalf("unterminated require err = %v", err)
	}
	if _, err := parseRequireObjectLiteral(`{ "": 'auth.User' }`); err == nil || !strings.Contains(err.Error(), "empty property name") {
		t.Fatalf("empty key err = %v", err)
	}
	if _, err := parseRequireObjectLiteral(`{ "\x": 'auth.User' }`); err == nil || !strings.Contains(err.Error(), "invalid quoted property name") {
		t.Fatalf("invalid quoted require key err = %v", err)
	}
	if _, err := parseRequireObjectLiteral(`{ model }`); err == nil || !strings.Contains(err.Error(), "non-literal field") {
		t.Fatalf("shorthand require field err = %v", err)
	}
}

func TestCollectUiResourceDecls_RelativePathAndPublicMeta(t *testing.T) {
	// Uses t.Chdir — keep serial.
	dir := t.TempDir()
	source := `defineRoute('web.route.public', { meta: { pageTitle: 'Public', requiresAuth: false } })`
	decls, issues := collectUiResourceDecls(filepath.Join(dir, "public_route.ts"), source)
	if len(issues) != 0 || len(decls) != 0 {
		t.Fatalf("public route without actions should drop decl: decls=%#v issues=%#v", decls, issues)
	}

	t.Chdir(dir)
	decls, issues = collectUiResourceDecls("public_route.ts", source)
	if len(issues) != 0 || len(decls) != 0 {
		t.Fatalf("relative public route = decls=%#v issues=%#v", decls, issues)
	}
}

func TestParseVueComponentWithTSGo_NamespaceDefineComponentAndComponents(t *testing.T) {
	t.Parallel()
	content := `
import * as Vue from 'vue'
import Child from './Child.vue'
import Other from './Other.vue'
export default Vue.defineComponent({
	extends: Other,
	components: {
		Child,
		Alias: Other,
		Factory: Other.factory(),
	},
})
`
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "ns.ts"), content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	expr := call.AsCallExpression().Expression
	if !isDefineComponentCallWithOptions(ctx, expr, true) {
		t.Fatal("Vue.defineComponent should match with allowNamespace")
	}
	if isDefineComponentCallWithOptions(ctx, expr, false) {
		t.Fatal("namespace call should not match when allowNamespace=false")
	}

	result, err := parseVueComponentWithTSGo(nil, filepath.Join(t.TempDir(), "ns_comp.ts"), content)
	if err != nil {
		t.Fatalf("parseVueComponentWithTSGo: %v", err)
	}
	// parseVueComponentWithTSGo uses isDefineComponentCall (allowNamespace=false),
	// so namespace form yields an empty result — keep that contract covered.
	if result == nil || result.extendsProperty != nil || len(result.componentPropertys) != 0 {
		t.Fatalf("namespace defineComponent via parse path = %#v", result)
	}

	named := `
import { defineComponent } from 'vue'
import Child from './Child.vue'
import Other from './Other.vue'
export default defineComponent({
	extends: Other.default,
	components: {
		Child,
		Alias: Other,
		Factory: Other.factory(),
	},
})
`
	result, err = parseVueComponentWithTSGo(nil, filepath.Join(t.TempDir(), "named_comp.ts"), named)
	if err != nil || result == nil || result.extendsProperty == nil {
		t.Fatalf("named defineComponent extends = %#v %v", result, err)
	}
	if len(result.componentPropertys) != 2 {
		t.Fatalf("expected Child + Alias components, got %#v", result.componentPropertys)
	}
}

func TestParseVueExtendsProperty_NonDefaultIdentifier(t *testing.T) {
	t.Parallel()
	content := `
import { defineComponent } from 'vue'
import { Base } from './Base.vue'
export default defineComponent({
	extends: Base,
})
`
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "extends.ts"), content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	options := call.AsCallExpression().Arguments.Nodes[0]
	for _, prop := range options.AsObjectLiteralExpression().Properties.Nodes {
		if prop == nil || prop.Kind != tsast.KindPropertyAssignment {
			continue
		}
		pa := prop.AsPropertyAssignment()
		if tsgoPropertyName(ctx, pa.Name()) != "extends" {
			continue
		}
		if p, raw := parseVueExtendsProperty(ctx, prop, pa.Initializer); p != nil || raw != "" {
			t.Fatalf("non-default extends should be ignored: %#v %q", p, raw)
		}
		return
	}
	t.Fatal("extends property not found")
}

func TestLiteralPropertyName_QuotedAndShorthand(t *testing.T) {
	t.Parallel()
	content := `
defineRoute('web.route.x', {
	"meta": { pageTitle: 'X' },
	title,
})
`
	ctx := newUIParseCtxForTest(t, content)
	call := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	options := call.AsCallExpression().Arguments.Nodes[1]
	names := []string{}
	for _, prop := range options.AsObjectLiteralExpression().Properties.Nodes {
		names = append(names, ctx.literalPropertyName(prop))
	}
	if len(names) < 2 || names[0] != "meta" || names[1] != "title" {
		t.Fatalf("literal names = %#v", names)
	}
	if ctx.propertyValueNode(options.AsObjectLiteralExpression().Properties.Nodes[0]) == nil {
		t.Fatal("expected property value node for meta")
	}
	if ctx.isRoutePublicByMeta(options) {
		t.Fatal("route without requiresAuth:false should not be public")
	}
	pubCtx := newUIParseCtxForTest(t, `defineRoute('web.route.p', { meta: { requiresAuth: false, pageTitle: 'P' } })`)
	pubCall := findFirstNodeInSourceFile(pubCtx.sourceFile, tsast.KindCallExpression)
	if !pubCtx.isRoutePublicByMeta(pubCall.AsCallExpression().Arguments.Nodes[1]) {
		t.Fatal("requiresAuth:false should mark route public")
	}
}
