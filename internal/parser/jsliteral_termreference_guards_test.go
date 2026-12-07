// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import "testing"

func TestUnquoteJSTemplateLiteral_NewlinesAndReturns(t *testing.T) {
	t.Parallel()
	got, err := ParseJSStringLiteral("`a\nb\r`")
	if err != nil || got != "a\nb\r" {
		t.Fatalf("template newlines = %q err=%v", got, err)
	}
}

func TestParseFactoryStringOption_InvalidLiteral(t *testing.T) {
	t.Parallel()
	if lit := parseFactoryStringOption(`scope: bad-token`, referenceScopePattern); lit != "" {
		t.Fatalf("invalid literal = %q", lit)
	}
}

func TestParseTranslateBindings_SkipsShortMatchIndex(t *testing.T) {
	t.Parallel()
	bindings := ParseTranslateBindings("const {} = createTranslate('auth')")
	if len(bindings) != 0 {
		t.Fatalf("bindings = %#v", bindings)
	}
}

func TestParseTermReferenceCall_FallsBackToOwnerModule(t *testing.T) {
	t.Parallel()
	ref, ok := ParseTermReferenceCall(`_lt('Hi')`, "auth", TranslateBinding{
		DefaultScope:    "web/page",
		ReferenceOutput: true,
	})
	if !ok || ref == nil || ref.Module != "auth" {
		t.Fatalf("ref = %#v ok=%v", ref, ok)
	}
}

func TestParseResourceTitleExpr_BackslashEscapedString(t *testing.T) {
	t.Parallel()
	title, _, ok := ParseResourceTitleExpr(`"a\"b"`, "auth", nil)
	if !ok || title != `a"b` {
		t.Fatalf("title = %q ok=%v", title, ok)
	}
}
