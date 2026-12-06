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
	want := map[parser.UiResourceIssueCode]string{
		parser.UiResourceIssueCodeDeclIDNotLiteral:           "use a string literal id in defineRoute/defineMenu/defineAction",
		parser.UiResourceIssueCodeDeclRequiresNotLiteral:     "use a static object array for requires, for example [{ model: 'auth.User' }] or [{ model: 'auth.User', method: 'Browse' }]",
		parser.UiResourceIssueCodeDeclDefaultRolesNotLiteral: "use a static string array for defaultRoles, for example ['base.user']",
		parser.UiResourceIssueCodeDeclIDNamingSuggested:      "prefer [application].[type].[name] with lowercase snake_case segments, for example auth.route.user_list",
		parser.UiResourceIssueCodeModelIDNotLiteral:          "use a literal model id like auth.User in defineModelActions",
		parser.UiResourceIssueCodeModelIDInvalidFormat:       "model id must follow [application].[ModelName], for example auth.User",
		parser.UiResourceIssueCodeModelIDEmptySegment:        "model id must follow [application].[ModelName], for example auth.User",
		parser.UiResourceIssueCodeRouteActionsNotLiteral:     "use a static string array for actions, for example ['auth.action.user_edit']",
		parser.UiResourceIssueCodeRouteActionEntryNotLiteral: "use a static string array for actions, for example ['auth.action.user_edit']",
		parser.UiResourceIssueCodePublicRouteHasActions:      "remove actions from public routes; only authenticated routes can bind ACTION resources",
		parser.UiResourceIssueCodeParentMenuOnlyForMenu:      "keep parentMenu only on defineMenu; use menu path inference and route.actions for other relations",
	}
	for code, expected := range want {
		if got := hintForParserIssueCode(code); got != expected {
			t.Fatalf("%v hint = %q want %q", code, got, expected)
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
	if got := string(mustJSON([]string{"a"})); got != `["a"]` {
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
	if got := string(mustOptionalJSON(map[string]int{"n": 1})); got != `{"n":1}` {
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
	if got := resolveModuleApplication(&meta.Module{ApplicationStr: " auth "}); got != "auth" {
		t.Fatalf("module app = %q want auth", got)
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
