// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestHintForParserIssueCode_I8(t *testing.T) {
	t.Parallel()
	cases := []parser.UiResourceIssueCode{
		parser.UiResourceIssueCodeDeclIDNotLiteral,
		parser.UiResourceIssueCodeDeclRequiresNotLiteral,
		parser.UiResourceIssueCodeDeclDefaultRolesNotLiteral,
		parser.UiResourceIssueCodeDeclIDNamingSuggested,
		parser.UiResourceIssueCodeModelIDNotLiteral,
		parser.UiResourceIssueCodeModelIDInvalidFormat,
		parser.UiResourceIssueCodeModelIDEmptySegment,
		parser.UiResourceIssueCodeRouteActionsNotLiteral,
		parser.UiResourceIssueCodeRouteActionEntryNotLiteral,
		parser.UiResourceIssueCodePublicRouteHasActions,
		parser.UiResourceIssueCodeParentMenuOnlyForMenu,
	}
	for _, code := range cases {
		hint := hintForParserIssueCode(code)
		if strings.TrimSpace(hint) == "" {
			t.Fatalf("expected hint for %v", code)
		}
	}
	if got := hintForParserIssueCode(parser.UiResourceIssueCode("unknown")); got != "" {
		t.Fatalf("unknown code hint = %q", got)
	}
}

func TestMustJSONAndOptionalJSON_I8(t *testing.T) {
	t.Parallel()
	if got := string(mustJSON(nil)); got != "[]" {
		t.Fatalf("mustJSON(nil) = %q", got)
	}
	if got := string(mustJSON([]string{"a"})); !strings.Contains(got, `"a"`) {
		t.Fatalf("mustJSON slice = %q", got)
	}
	// json.Marshal fails for channels; mustJSON falls back to [].
	ch := make(chan int)
	if got := string(mustJSON(ch)); got != "[]" {
		t.Fatalf("mustJSON(chan) = %q", got)
	}
	if got := mustOptionalJSON(nil); got != nil {
		t.Fatalf("mustOptionalJSON(nil) = %q", got)
	}
	if got := mustOptionalJSON(map[string]int{"n": 1}); !strings.Contains(string(got), `"n"`) {
		t.Fatalf("mustOptionalJSON map = %q", got)
	}
	if got := mustOptionalJSON(ch); got != nil {
		t.Fatalf("mustOptionalJSON(chan) = %q", got)
	}
}

func TestNormalizeUiPathAndDeclLocation_I8(t *testing.T) {
	t.Parallel()
	if got := normalizeUiPath(""); got != "" {
		t.Fatalf("empty = %q", got)
	}
	if got := normalizeUiPath("users"); got != "/users" {
		t.Fatalf("prefix = %q", got)
	}
	if got := normalizeUiPath("/users/"); got != "/users" {
		t.Fatalf("trim slash = %q", got)
	}
	if got := normalizeUiPath("/"); got != "/" {
		t.Fatalf("root = %q", got)
	}
	path, line, col := declLocation(nil)
	if path != "" || line != 0 || col != 0 {
		t.Fatalf("nil decl = %q %d %d", path, line, col)
	}
	path, line, col = declLocation(&parser.UiResourceDecl{SourcePath: " web/x.ts ", SourceLine: 3, SourceColumn: 4})
	if path != "web/x.ts" || line != 3 || col != 4 {
		t.Fatalf("decl = %q %d %d", path, line, col)
	}
}

func TestEqualTrimmedStringSlicesAndNames_I8(t *testing.T) {
	t.Parallel()
	if !equalTrimmedStringSlices([]string{" a ", "b"}, []string{"a", " b "}) {
		t.Fatal("expected trimmed equal")
	}
	if equalTrimmedStringSlices([]string{"a"}, []string{"a", "b"}) {
		t.Fatal("length mismatch should differ")
	}
	if equalTrimmedStringSlices([]string{"a"}, []string{"b"}) {
		t.Fatal("value mismatch should differ")
	}
	if got := normalizeTemplateComponentName("  Choy-App_Shell "); got != "choyappshell" {
		t.Fatalf("normalize name = %q", got)
	}
	if got := normalizeTemplateComponentName("   "); got != "" {
		t.Fatalf("blank name = %q", got)
	}
	if got := resolveModuleApplication(nil); got != "" {
		t.Fatalf("nil module = %q", got)
	}
	if got := resolveModuleApplication(&meta.Module{ApplicationStr: " auth "}); strings.TrimSpace(got) == "" {
		t.Fatalf("module app = %q", got)
	}
}

func TestValidateOverrideCompatibility_I8(t *testing.T) {
	t.Parallel()
	if err := validateOverrideCompatibility("x", nil, &parser.UiResourceDecl{Type: "route"}); err != nil {
		t.Fatalf("nil prev: %v", err)
	}
	prev := &parser.UiResourceDecl{Type: "route"}
	next := &parser.UiResourceDecl{Type: "menu"}
	if err := validateOverrideCompatibility("x", prev, next); err == nil || !strings.Contains(err.Error(), "cannot change type") {
		t.Fatalf("type change err = %v", err)
	}
	if err := validateOverrideCompatibility("x", prev, &parser.UiResourceDecl{Type: "route"}); err != nil {
		t.Fatalf("same type: %v", err)
	}
}
