// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"database/sql"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestCollectUiResourceIDs(t *testing.T) {
	t.Parallel()
	got := collectUiResourceIDs([]*meta.UiResource{
		nil,
		{Name: "no-id"},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "  ", Valid: true}}},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "a", Valid: true}}},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "a", Valid: true}}},
		{BaseModel: meta.BaseModel{Id: sql.NullString{String: "b", Valid: true}}},
	})
	if len(got) != 2 || got[0] != "a" || got[1] != "b" {
		t.Fatalf("collectUiResourceIDs = %#v", got)
	}
}

func TestParseJSONStrings(t *testing.T) {
	t.Parallel()
	if got := parseJSONStrings(nil); got != nil {
		t.Fatalf("nil = %#v", got)
	}
	if got := parseJSONStrings([]byte(`not-json`)); got != nil {
		t.Fatalf("invalid json = %#v", got)
	}
	got := parseJSONStrings([]byte(`[" a ", "", "b"]`))
	if len(got) != 2 || got[0] != "a" || got[1] != "b" {
		t.Fatalf("parseJSONStrings = %#v", got)
	}
}

func TestCollectFinalUiResourceDecls_EmptyAndNil(t *testing.T) {
	t.Parallel()
	decls, err := collectFinalUiResourceDecls(nil)
	if err != nil || decls == nil || len(decls.orderedIDs) != 0 {
		t.Fatalf("empty results = %#v err=%v", decls, err)
	}
	decls, err = collectFinalUiResourceDecls([]*parser.ParserResult{nil, {UiResourceDecls: []*parser.UiResourceDecl{nil, {ID: "  "}}}})
	if err != nil || len(decls.orderedIDs) != 0 {
		t.Fatalf("nil/blank decls = %#v err=%v", decls, err)
	}
}

func TestExtractUiResources_NilModule(t *testing.T) {
	t.Parallel()
	resources, warnings, err := extractUiResources(nil, []*parser.ParserResult{{}})
	if err != nil || resources != nil || warnings != nil {
		t.Fatalf("nil module = (%v,%v,%v)", resources, warnings, err)
	}
	resources, warnings, err = extractUiResources(&meta.Module{Name: "web"}, nil)
	if err != nil || resources != nil || warnings != nil {
		t.Fatalf("empty parseResults = (%v,%v,%v)", resources, warnings, err)
	}
}

func TestBuildUiResources_NilGuards(t *testing.T) {
	t.Parallel()
	resources, warnings, err := buildUiResources(nil, &collectedUiDecls{})
	if err != nil || resources != nil || warnings != nil {
		t.Fatalf("nil module = (%v,%v,%v)", resources, warnings, err)
	}
	resources, warnings, err = buildUiResources(&meta.Module{Name: "web"}, nil)
	if err != nil || resources != nil || warnings != nil {
		t.Fatalf("nil decls = (%v,%v,%v)", resources, warnings, err)
	}
	resources, warnings, err = buildUiResources(&meta.Module{Name: "web"}, &collectedUiDecls{
		orderedIDs: nil,
		declByID:   map[string]*parser.UiResourceDecl{},
		warnings:   []uiResourceValidationWarning{{code: "x"}},
	})
	if err != nil || resources != nil || len(warnings) != 1 {
		t.Fatalf("empty orderedIDs = (%v,%v,%v)", resources, warnings, err)
	}
}

func TestParentIDFromPath_BlankSegments(t *testing.T) {
	t.Parallel()
	if got := parentIDFromPath("   ", "self"); got != "" {
		t.Fatalf("blank path = %q", got)
	}
	if got := parentIDFromPath("///", "self"); got != "" {
		t.Fatalf("slash-only = %q", got)
	}
	if got := parentIDFromPath("auth.menu.root/self", "self"); got != "auth.menu.root" {
		t.Fatalf("parent before self = %q", got)
	}
	if got := parentIDFromPath("self", "self"); got != "" {
		t.Fatalf("self-only = %q", got)
	}
}
