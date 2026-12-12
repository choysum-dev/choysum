// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	tscore "github.com/buke/typescript-go-internal/v7/pkg/core"
)

func TestCollectTypeImportRewriteSpans_MalformedReferencesAndImportType(t *testing.T) {
	content := `/// <reference path="no-closing.d.ts
/// <reference types='missing-end />
import type { X } from 42;
import x = require(1);
type T = import(1);
`
	_ = collectTypeImportRewriteSpans(content)
}

func TestParseDTSImports_MalformedSpecifiers(t *testing.T) {
	got := parseDTSImports(`/// <reference types="node" />
import type { X } from 42;
import x = require(1);
type T = import(99);
`)
	_ = got
}

func TestCollectSourceBareImportSpecifiers_NilWalkNode(t *testing.T) {
	old := typeFetchParseSourceFileFn
	defer func() { typeFetchParseSourceFileFn = old }()
	typeFetchParseSourceFileFn = func(tsast.SourceFileParseOptions, string, tscore.ScriptKind) *tsast.SourceFile {
		return &tsast.SourceFile{Statements: &tsast.NodeList{Nodes: []*tsast.Node{nil}}}
	}
	got := collectSourceBareImportSpecifiers(`import "pkg";`, "file.ts")
	if len(got) != 0 {
		t.Fatalf("nil AST node walk = %#v", got)
	}
}

func TestEsmTypeURLBarePackage_SecondSegmentUnescapeFallback(t *testing.T) {
	old := esmTypeURLPathSegmentsFn
	defer func() { esmTypeURLPathSegmentsFn = old }()
	esmTypeURLPathSegmentsFn = func(string) []string { return []string{"@scope", "%zz@1.0.0"} }
	_ = esmTypeURLBarePackage("https://esm.sh/x")
}
