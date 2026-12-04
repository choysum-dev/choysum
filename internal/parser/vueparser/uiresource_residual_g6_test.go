// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"path/filepath"
	"strings"
	"testing"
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
	if !strings.Contains(got, "auth.User") || !strings.Contains(got, "Search") {
		t.Fatalf("parsed require = %q", got)
	}
}

func TestCollectUiResourceDecls_NonObjectRequireMeta(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "bad_require.ts")
	source := `
defineRoute('web.route.bad_require', {
	path: '/x',
	component: './X.vue',
	meta: { pageTitle: 'X', require: 'not-an-object' },
})
`
	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(decls) == 0 && len(issues) == 0 {
		t.Fatal("expected decl and/or issue for non-object require")
	}
}

func TestLiteralPropertyNameNil(t *testing.T) {
	t.Parallel()
	ctx := &uiParseCtx{}
	if got := ctx.literalPropertyName(nil); got != "" {
		t.Fatalf("nil property = %q", got)
	}
}
