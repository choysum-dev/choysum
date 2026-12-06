// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestParseRequireObjectLiteral_I3Residuals(t *testing.T) {
	t.Parallel()

	got, err := parseRequireObjectLiteral(`{ model: 'auth.User' }`)
	if err != nil {
		t.Fatalf("default method: %v", err)
	}
	if got != "rpc:/auth.User/*" {
		t.Fatalf("default method = %q", got)
	}

	got, err = parseRequireObjectLiteral(`{ kind: 'rpc', model: "base.Partner", method: "Browse" }`)
	if err != nil {
		t.Fatalf("kind+method: %v", err)
	}
	if got != "rpc:/base.Partner/Browse" {
		t.Fatalf("kind+method = %q", got)
	}

	cases := []struct {
		in   string
		want string
	}{
		{`{ model: 'auth.User', model: 'dup' }`, "duplicate property"},
		{`{ unknown: 'x', model: 'auth.User' }`, "unknown property"},
		{`{ model: auth.User }`, "string literal"},
		{`{ kind: 'http', model: 'auth.User' }`, `must be "rpc"`},
		{`{ kind: '', model: 'auth.User' }`, "must not be empty"},
		{`{ method: 'Browse' }`, "missing required property"},
		{`{ model: 'auth.User', method: '' }`, "must not be empty"},
		{`{ "model": "auth.User", method: "Search" }`, ""},
		{`{ model: 'auth.User',`, "non-object"},
	}
	for _, tc := range cases {
		got, err := parseRequireObjectLiteral(tc.in)
		if tc.want == "" {
			if err != nil || got != "rpc:/auth.User/Search" {
				t.Fatalf("quoted key in=%q got=%q err=%v", tc.in, got, err)
			}
			continue
		}
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("in=%q err=%v want substring %q", tc.in, err, tc.want)
		}
	}
}

func TestSplitTopLevelJSList_TrailingCommaResidual(t *testing.T) {
	t.Parallel()
	items, err := splitTopLevelJSList(`'a', 'b',`)
	if err != nil {
		t.Fatalf("trailing comma should be accepted: %v", err)
	}
	if len(items) != 2 || items[0] != `'a'` || items[1] != `'b'` {
		t.Fatalf("items = %#v", items)
	}
	if _, err := splitTopLevelJSList(`'unterminated`); err == nil || !strings.Contains(err.Error(), "unterminated") {
		t.Fatalf("unterminated err = %v", err)
	}
}

func TestParseNamedQuotedStringAndASCIISpace_Residuals(t *testing.T) {
	t.Parallel()
	if got := parseNamedQuotedString(`pageTitle: "Home"`, "pageTitle"); got != "Home" {
		t.Fatalf("named = %q", got)
	}
	if got := parseNamedQuotedString(`title : 'X'`, "missing"); got != "" {
		t.Fatalf("missing name = %q", got)
	}
	if !isASCIISpace(' ') || !isASCIISpace('\t') || isASCIISpace('a') {
		t.Fatal("isASCIISpace table failed")
	}
}

func TestCollectUiResourceDecls_I3Residuals(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "routes.ts")
	source := `
defineRoute('web.route.authed', {
	path: '/authed',
	component: './Authed.vue',
	requires: [
		{ model: 'auth.User', method: 'Browse' },
		{ kind: 'rpc', model: 'base.Partner' },
	],
	meta: { pageTitle: 'Authed' },
})

defineMenu('web.menu.broken', {
	name: 'Broken',
	requires: [{ model: auth.User }],
})

defineAction('web.action.ok', {
	name: 'Ok',
	requires: [{ model: 'auth.User', method: 'Create' }],
})
`
	decls, issues := collectUiResourceDecls(sourcePath, source)
	byID := map[string]*parser.UiResourceDecl{}
	for _, d := range decls {
		byID[d.ID] = d
	}
	route, ok := byID["web.route.authed"]
	if !ok {
		t.Fatalf("missing route decl in %#v", decls)
	}
	if route.Title != "Authed" {
		t.Fatalf("route title = %q", route.Title)
	}
	if len(route.Requires) != 2 {
		t.Fatalf("route requires = %#v", route.Requires)
	}
	if route.Requires[0] != "rpc:/auth.User/Browse" || route.Requires[1] != "rpc:/base.Partner/*" {
		t.Fatalf("route requires values = %#v", route.Requires)
	}
	action, ok := byID["web.action.ok"]
	if !ok {
		t.Fatalf("missing action decl in %#v", decls)
	}
	if len(action.Requires) != 1 || action.Requires[0] != "rpc:/auth.User/Create" {
		t.Fatalf("action requires = %#v", action.Requires)
	}
	menu, ok := byID["web.menu.broken"]
	if !ok {
		t.Fatalf("missing broken menu decl in %#v", decls)
	}
	if len(menu.Requires) != 0 {
		t.Fatalf("malformed menu require must not be retained, got %#v", menu.Requires)
	}
	foundBrokenRequireIssue := false
	for _, issue := range issues {
		if issue.Code == parser.UiResourceIssueCodeDeclRequiresNotLiteral && issue.ResourceID == "web.menu.broken" {
			foundBrokenRequireIssue = true
			break
		}
	}
	if !foundBrokenRequireIssue {
		t.Fatalf("expected DeclRequiresNotLiteral on web.menu.broken, got %#v", issues)
	}
}

func TestParseVueComponentWithTSGo_I3Residuals(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "empty.ts")
	result, err := parseVueComponentWithTSGo(nil, path, "export const x = 1\n")
	if err != nil {
		t.Fatalf("no defineComponent should not error: %v", err)
	}
	if result == nil || result.extendsProperty != nil || len(result.componentPropertys) != 0 {
		t.Fatalf("empty component result = %#v", result)
	}

	path = filepath.Join(t.TempDir(), "props_only.ts")
	content := `
import { defineComponent } from 'vue'
export default defineComponent({
  name: 'PropsOnly',
  props: {
    title: { type: String, required: true },
  },
})
`
	result, err = parseVueComponentWithTSGo(nil, path, content)
	if err != nil {
		t.Fatalf("props-only: %v", err)
	}
	if result == nil || result.extendsProperty != nil {
		t.Fatalf("props-only should have no extends, got %#v", result)
	}
}
