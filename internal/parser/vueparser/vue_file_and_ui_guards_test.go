// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestVueFileParser_SetupNameOverride(t *testing.T) {
	t.Parallel()
	runtimeScope := newVueParserTestScope()
	p := NewVueParser(runtimeScope, nil)
	path := "/virtual/modules/auth/web/views/SetupNamed.vue"
	content := `<template><div/></template>
<script setup lang="ts" _name="SetupOverride">
import { ref } from 'vue'
const n = ref(1)
</script>`
	result, err := p.Parse(nil, path, content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if result == nil || result.VueComponent == nil || result.VueComponent.Name != "SetupOverride" {
		t.Fatalf("component = %#v", result)
	}
}

func TestCollectUiResourceDecls_RelativeSourcePath(t *testing.T) {
	t.Parallel()
	rel := filepath.Join("modules", "web", "routes.ts")
	decls, issues := collectUiResourceDecls(rel, "const x = 1\n")
	if len(issues) != 0 || len(decls) != 0 {
		t.Fatalf("relative path decls=%#v issues=%#v", decls, issues)
	}
}

func TestParseModelActionDisplayOptions_NilObject(t *testing.T) {
	t.Parallel()
	ctx := &uiParseCtx{sourcePath: "x.ts"}
	title, ref, titles, texts, issues := ctx.parseModelActionDisplayOptions(nil, 1, 1)
	if title != "" || ref != nil || len(titles) != 0 || len(texts) != 0 || len(issues) != 0 {
		t.Fatalf("nil options = %q %#v %#v %#v %#v", title, ref, titles, texts, issues)
	}
}

func TestFillUiDeclFromMeta_FallbackPlainMeta(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "plain_meta.ts")
	source := `
defineRoute('web.route.plain_meta', {
	meta: { pageTitle: 'FromMetaText' },
})
`
	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(issues) != 0 || len(decls) != 1 || decls[0].Title != "FromMetaText" {
		t.Fatalf("decls=%#v issues=%#v", decls, issues)
	}
}

func TestFillUiDeclFromOptions_LiteralTitle(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "title_lit.ts")
	source := `defineAction('auth.action.lit_title', { title: 'Users' })`
	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(issues) != 0 || len(decls) != 1 || decls[0].Title != "Users" {
		t.Fatalf("decls=%#v issues=%#v", decls, issues)
	}
}

func TestParseStrictModelActionTitles_SplitFieldError(t *testing.T) {
	t.Parallel()
	if _, _, err := parseStrictModelActionTitlesProperty(`titles: { create }`, "auth", nil); err == nil || !strings.Contains(err.Error(), "non-literal field") {
		t.Fatalf("err = %v", err)
	}
}

func TestResolveModelActionTitleParts_OverrideWithoutText(t *testing.T) {
	t.Parallel()
	title, ref := resolveModelActionTitleParts("edit", "User", nil, map[string]string{"edit": "Custom"}, nil)
	if title != "Custom" || ref != nil {
		t.Fatalf("override = %q %#v", title, ref)
	}
}

func TestBuildUiResourceIDNamingIssue_ShortSegment(t *testing.T) {
	t.Parallel()
	issue := buildUiResourceIDNamingIssue("defineRoute", "a.b", "x.ts", 1, 1)
	if issue == nil || issue.Code != parser.UiResourceIssueCodeDeclIDNamingSuggested {
		t.Fatalf("issue = %#v", issue)
	}
}

func TestParseStrictStringArrayAndRequires_MissingValues(t *testing.T) {
	t.Parallel()
	if _, err := parseStrictStringArrayProperty("actions:"); err == nil {
		t.Fatal("missing actions value")
	}
	if _, err := parseStrictRequiresProperty("requires:"); err == nil {
		t.Fatal("missing requires value")
	}
}

func TestLineColumnForOffset_OutOfRange(t *testing.T) {
	t.Parallel()
	line, col := lineColumnForOffset("abc", 2)
	if line != 1 || col != 3 {
		t.Fatalf("offset 2 = %d,%d want 1,3", line, col)
	}
	line, col = lineColumnForOffset("abc", 99)
	if line != 1 || col != 4 {
		t.Fatalf("offset 99 = %d,%d want clamped end 1,4", line, col)
	}
	line, col = lineColumnForOffset("abc", -1)
	if line != 1 || col != 1 {
		t.Fatalf("offset -1 = %d,%d want 1,1", line, col)
	}
}

func TestToObjectLiteralAndRoutePublicGuards(t *testing.T) {
	t.Parallel()
	ctx := &uiParseCtx{source: "x"}
	if ctx.toObjectLiteral(nil) != nil {
		t.Fatal("nil toObjectLiteral")
	}
	if ctx.isRoutePublicByMeta(nil) {
		t.Fatal("nil isRoutePublicByMeta")
	}
	if ctx.nodeText(nil) != "" {
		t.Fatal("nil nodeText")
	}
}
