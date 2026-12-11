// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package tsgoctx

import (
	"errors"
	"path/filepath"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	tscore "github.com/buke/typescript-go-internal/v7/pkg/core"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestParseWithKindAbsPathError(t *testing.T) {
	prev := absPathForParseFn
	t.Cleanup(func() { absPathForParseFn = prev })
	absPathForParseFn = func(string) (string, error) {
		return "", errors.New("abs boom")
	}
	if _, err := ParseWithKind(nil, "relative.ts", "export {}\n", 0, false); err == nil {
		t.Fatal("expected abs error")
	}
}

func TestParseWithKindSkipsNilStatements(t *testing.T) {
	prev := topLevelStatementsForParseFn
	t.Cleanup(func() { topLevelStatementsForParseFn = prev })
	topLevelStatementsForParseFn = func(source *tsast.SourceFile) []*tsast.Node {
		nodes := append([]*tsast.Node{nil}, source.Statements.Nodes...)
		return append(nodes, nil)
	}
	ctx, err := Parse(nil, filepath.Join(t.TempDir(), "nil_stmt.ts"), "export const n = 1\n")
	if err != nil || ctx == nil {
		t.Fatalf("parse: %v ctx=%v", err, ctx)
	}
}

func TestNodeTextOutOfRangeViaHook(t *testing.T) {
	ctx, err := Parse(nil, filepath.Join(t.TempDir(), "oob.ts"), "const x = 1\n")
	if err != nil {
		t.Fatal(err)
	}
	prev := nodeTextFromOffsetsFn
	t.Cleanup(func() { nodeTextFromOffsetsFn = prev })
	nodeTextFromOffsetsFn = func(c *ParseCtx, start, end int) string {
		return prev(c, -1, 1)
	}
	stmt := ctx.Source.Statements.Nodes[0]
	if got := ctx.NodeText(stmt); got != "" {
		t.Fatalf("oob = %q", got)
	}
}

func TestParseImportExportHolePaths(t *testing.T) {
	ctx, err := Parse(nil, filepath.Join(t.TempDir(), "holes.ts"), `
import Valid from ""
import {} from './peer'
import { Valid as V } from './peer'
export { } from './peer'
export { Exported } from './peer'
`)
	if err != nil {
		t.Fatal(err)
	}
	if len(ctx.Imports) == 0 || ctx.Imports["V"] == nil {
		t.Fatalf("imports = %#v", ctx.Imports)
	}
	if ctx.Exports["Exported"] == nil {
		t.Fatalf("exports = %#v", ctx.Exports)
	}
}

func TestHasModifierNilNode(t *testing.T) {
	if HasModifier(nil, tsast.KindExportKeyword) {
		t.Fatal("nil node")
	}
}

func TestMergeExportsWildcardAppend(t *testing.T) {
	dst := map[string]*parser.Export{
		"*": {Wildcard: []*parser.Export{{ReferenceIdent: "a"}}},
	}
	src := map[string]*parser.Export{
		"*":     {Wildcard: []*parser.Export{{ReferenceIdent: "b"}}},
		"named": {ReferenceIdent: "named"},
	}
	MergeExports(dst, src)
	if len(dst["*"].Wildcard) != 2 {
		t.Fatalf("wildcard = %#v", dst["*"].Wildcard)
	}
	MergeExports(nil, src)
	MergeExports(dst, nil)
}

func TestImportExportNamedElementHolePaths(t *testing.T) {
	ctx, err := Parse(nil, filepath.Join(t.TempDir(), "named_holes.ts"), `
import { Renamed as Local } from './peer'
export { Out as Published } from './peer'
`)
	if err != nil {
		t.Fatal(err)
	}
	prevImport := importNamedElementsForParse
	prevExport := exportNamedElementsForParse
	t.Cleanup(func() {
		importNamedElementsForParse = prevImport
		exportNamedElementsForParse = prevExport
	})
	importNamedElementsForParse = func(elements []*tsast.Node) []*tsast.Node {
		return append([]*tsast.Node{nil}, elements...)
	}
	exportNamedElementsForParse = func(elements []*tsast.Node) []*tsast.Node {
		return append([]*tsast.Node{nil}, elements...)
	}
	ctx2, err := Parse(nil, filepath.Join(t.TempDir(), "named_holes2.ts"), `
import { Renamed as Local } from './peer'
export { Out as Published } from './peer'
`)
	if err != nil || ctx2.Imports["Local"] == nil || ctx2.Exports["Published"] == nil {
		t.Fatalf("reparse imports=%#v exports=%#v err=%v", ctx2.Imports, ctx2.Exports, err)
	}
	_ = ctx
}

func TestImportExportSkipEmptyLocalNames(t *testing.T) {
	prevImport := importSpecifierLocalNameFn
	prevExport := exportSpecifierLocalNameFn
	t.Cleanup(func() {
		importSpecifierLocalNameFn = prevImport
		exportSpecifierLocalNameFn = prevExport
	})
	importSpecifierLocalNameFn = func(spec tsast.ImportSpecifier) string {
		if spec.PropertyName != nil && spec.PropertyName.Text() == "Skip" {
			return ""
		}
		return spec.Name().Text()
	}
	exportSpecifierLocalNameFn = func(spec tsast.ExportSpecifier) string {
		if spec.PropertyName != nil && spec.PropertyName.Text() == "Skip" {
			return ""
		}
		return spec.Name().Text()
	}
	ctx, err := Parse(nil, filepath.Join(t.TempDir(), "skip_empty.ts"), `
import { Skip as Local, Keep as Kept } from './peer'
export { Skip as Out, Keep as KeptOut } from './peer'
`)
	if err != nil {
		t.Fatal(err)
	}
	if ctx.Imports["Local"] != nil || ctx.Exports["Out"] != nil {
		t.Fatalf("empty locals must be skipped imports=%#v exports=%#v", ctx.Imports, ctx.Exports)
	}
	if ctx.Imports["Kept"] == nil || ctx.Exports["KeptOut"] == nil {
		t.Fatalf("kept bindings missing imports=%#v exports=%#v", ctx.Imports, ctx.Exports)
	}
}

func TestImportExportRenamedFromPaths(t *testing.T) {
	ctx, err := Parse(nil, filepath.Join(t.TempDir(), "renamed.ts"), `
import { Remote as Local } from './peer'
export { Remote as Published } from './peer'
`)
	if err != nil {
		t.Fatal(err)
	}
	if imp := ctx.Imports["Local"]; imp == nil || imp.ReferenceIdent != "Remote" {
		t.Fatalf("import = %#v", ctx.Imports["Local"])
	}
	if exp := ctx.Exports["Published"]; exp == nil || exp.ReferenceIdent != "Remote" {
		t.Fatalf("export = %#v", ctx.Exports["Published"])
	}
}

func TestParseWithKindForcedJSKind(t *testing.T) {
	ctx, err := ParseWithKind(nil, filepath.Join(t.TempDir(), "forced.js"), "const n = 1\n", tscore.ScriptKindJS, true)
	if err != nil || ctx.Source.ScriptKind != tscore.ScriptKindJS {
		t.Fatalf("forced kind: %v %#v", err, ctx)
	}
}
