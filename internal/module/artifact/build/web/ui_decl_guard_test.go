// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"database/sql"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestEquivalentUiDeclRejectsMismatches(t *testing.T) {
	base := parser.UiResourceDecl{
		ID:           "menu.main",
		Type:         parser.UiResourceType("menu"),
		Title:        "Main",
		Sequence:     1,
		ParentMenu:   "root",
		Path:         "/main",
		Requires:     []string{"auth"},
		Actions:      []string{"open"},
		DefaultRoles: []string{"user"},
	}
	if equivalentUiDecl(nil, &base) || equivalentUiDecl(&base, nil) {
		t.Fatal("nil decls compared equal")
	}
	mismatches := []parser.UiResourceDecl{
		func() parser.UiResourceDecl { d := base; d.ID = "other"; return d }(),
		func() parser.UiResourceDecl { d := base; d.Type = "route"; return d }(),
		func() parser.UiResourceDecl { d := base; d.Title = "Other"; return d }(),
		func() parser.UiResourceDecl { d := base; d.Sequence = 2; return d }(),
		func() parser.UiResourceDecl { d := base; d.ParentMenu = "other"; return d }(),
		func() parser.UiResourceDecl { d := base; d.Path = "/other"; return d }(),
		func() parser.UiResourceDecl { d := base; d.Requires = []string{"base"}; return d }(),
		func() parser.UiResourceDecl { d := base; d.Actions = []string{"close"}; return d }(),
		func() parser.UiResourceDecl { d := base; d.DefaultRoles = []string{"admin"}; return d }(),
	}
	for i, other := range mismatches {
		if equivalentUiDecl(&base, &other) {
			t.Fatalf("mismatch %d compared equal", i)
		}
	}
	same := base
	if !equivalentUiDecl(&base, &same) {
		t.Fatal("identical decls compared unequal")
	}
	left := base
	right := base
	left.TitleText = &meta.TermReference{Module: "web", Src: "main", Kind: "term"}
	right.TitleText = &meta.TermReference{Module: "base", Src: "other", Kind: "view"}
	if equivalentUiDecl(&left, &right) {
		t.Fatal("incompatible title texts compared equal")
	}
}

func TestTitleTextDedupeAllowsOnePlainSide(t *testing.T) {
	ref := &meta.TermReference{Module: "web", Src: "main", Kind: "term"}
	if !compatibleTitleTextsForDedupe(nil, ref) || !compatibleTitleTextsForDedupe(ref, nil) {
		t.Fatal("plain title text side was not compatible")
	}
	if equalTermReferenceJSON(nil, ref) || equalTermReferenceJSON(ref, nil) {
		t.Fatal("one-sided term reference compared equal")
	}
	if !equalTermReferenceJSON(nil, nil) {
		t.Fatal("two nil term references compared unequal")
	}
}

func TestResolveModuleApplicationFallbacks(t *testing.T) {
	if resolveModuleApplication(nil) != "" {
		t.Fatal("nil module returned an application")
	}
	fromAppID := &meta.Module{Application: &meta.Application{BaseModel: meta.BaseModel{Id: sql.NullString{String: "app-id", Valid: true}}}}
	if got := resolveModuleApplication(fromAppID); got != "app-id" {
		t.Fatalf("application id = %q", got)
	}
	// "web" is the global SPA alias and intentionally resolves to no application id.
	webAlias := &meta.Module{ApplicationStr: "web"}
	if got := resolveModuleApplication(webAlias); got != "" {
		t.Fatalf("web alias = %q", got)
	}
	fromName := &meta.Module{Application: &meta.Application{Name: "base"}}
	if got := resolveModuleApplication(fromName); got != "base" {
		t.Fatalf("application name = %q", got)
	}
	if got := resolveModuleApplication(&meta.Module{}); got != "" {
		t.Fatalf("empty module = %q", got)
	}
}

func TestFormatUiIssueNil(t *testing.T) {
	if got := formatUiIssue(nil); got != "" {
		t.Fatalf("nil issue = %q", got)
	}
}
