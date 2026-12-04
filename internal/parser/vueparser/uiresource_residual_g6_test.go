// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestRecommendedSegmentAndQuotedStringResiduals(t *testing.T) {
	t.Parallel()
	if recommendedSegment("") {
		t.Fatal("empty segment must be false")
	}
	if recommendedSegment("9bad") || recommendedSegment("HasCaps") || !recommendedSegment("ok_name") {
		t.Fatal("recommendedSegment table failed")
	}
	if got := parseFirstQuotedString(`title: 'Users'`); got != "Users" {
		t.Fatalf("single-quoted = %q", got)
	}
	if got := parseFirstQuotedString(`no quotes here`); got != "" {
		t.Fatalf("missing quotes = %q", got)
	}
}

func TestParseNumericFromTextResiduals(t *testing.T) {
	t.Parallel()
	if _, ok := parseNumericFromText(""); ok {
		t.Fatal("empty should fail")
	}
	if _, ok := parseNumericFromText("sequence"); ok {
		t.Fatal("missing number should fail")
	}
	if v, ok := parseNumericFromText("sequence: -12"); !ok || v != -12 {
		t.Fatalf("negative = %d ok=%v", v, ok)
	}
}

func TestParseRequireObjectLiteralResiduals(t *testing.T) {
	t.Parallel()
	if _, err := parseRequireObjectLiteral("not-object"); err == nil || !strings.Contains(err.Error(), "non-object") {
		t.Fatalf("non-object err = %v", err)
	}
	if _, err := parseRequireObjectLiteral("{}"); err == nil || !strings.Contains(err.Error(), "empty object") {
		t.Fatalf("empty object err = %v", err)
	}
	got, err := parseRequireObjectLiteral(`{ model: 'auth.User', method: 'Search' }`)
	if err != nil {
		t.Fatalf("valid require: %v", err)
	}
	if got != "rpc:/auth.User/Search" {
		t.Fatalf("parsed require = %q, want rpc:/auth.User/Search", got)
	}
}

func TestCollectUiResourceDecls_NonObjectRequires(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "bad_require.ts")
	source := `
defineRoute('web.route.bad_require', {
	path: '/x',
	component: './X.vue',
	requires: 'not-an-object',
	meta: { pageTitle: 'X' },
})
`
	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(decls) != 1 || decls[0].ID != "web.route.bad_require" {
		t.Fatalf("decls=%#v", decls)
	}
	if len(decls[0].Requires) != 0 {
		t.Fatalf("requires should stay empty on parse failure, got %#v", decls[0].Requires)
	}
	if len(issues) != 1 || issues[0].Code != parser.UiResourceIssueCodeDeclRequiresNotLiteral {
		t.Fatalf("issues=%#v", issues)
	}
	if !strings.Contains(issues[0].Message, "requires must be an object-literal array") {
		t.Fatalf("issue message=%q", issues[0].Message)
	}
}

func TestLiteralPropertyNameNil(t *testing.T) {
	t.Parallel()
	ctx := &uiParseCtx{}
	if got := ctx.literalPropertyName(nil); got != "" {
		t.Fatalf("nil property = %q", got)
	}
}
