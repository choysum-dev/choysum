// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"path/filepath"
	"strings"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
)

func TestParseTSGoImportExportCtx_RejectsEmptyInput(t *testing.T) {
	t.Parallel()
	p := &TsParser{Path: " ", Content: "\n"}
	if _, err := p.parseTSGoImportExportCtx(); err == nil || !strings.Contains(err.Error(), "empty") {
		t.Fatalf("empty input = %v", err)
	}
}

func TestParseImportAndExport_PropagateParseErrors(t *testing.T) {
	t.Parallel()
	p := &TsParser{Path: "", Content: "export const x = 1\n"}
	if err := p.ParseImport(nil); err == nil {
		t.Fatal("ParseImport expected error")
	}
	if err := p.ParseExport(nil); err == nil {
		t.Fatal("ParseExport expected error")
	}
}

func TestParseTSGoImportExportCtx_ResolvesRelativeModulePath(t *testing.T) {
	t.Parallel()
	rel := filepath.Join("internal", "parser", "rel_import.ts")
	_, ctx := mustParseTSGoCtx(t, rel, "import { x } from './peer'\n")
	if !filepath.IsAbs(ctx.path) {
		t.Fatalf("expected absolute normalized path, got %q", ctx.path)
	}
	if ctx.imports["x"] == nil {
		t.Fatalf("imports = %#v", ctx.imports)
	}
}

func TestParseImport_EmptyModuleSpecifierAndNamedExportEdges(t *testing.T) {
	t.Parallel()
	path := "/virtual/modules/test/service/edges.ts"
	content := `
import { } from './empty_named'
import { Renamed as Local } from './named'
export { Local as Out }
export { default as Wrapper } from './wrap'
export * from './wild_a'
export * from './wild_b'
`
	_, ctx := mustParseTSGoCtx(t, path, content)
	if ctx.imports["Local"] == nil || ctx.imports["Local"].ReferenceIdent != "Renamed" {
		t.Fatalf("Local import = %#v", ctx.imports["Local"])
	}
	if ctx.exports["Out"] == nil || ctx.exports["Out"].ReferenceIdent != "Renamed" {
		t.Fatalf("Out export = %#v", ctx.exports["Out"])
	}
	if ctx.exports["Wrapper"] == nil || ctx.exports["Wrapper"].ReferenceIdent != "default" {
		t.Fatalf("Wrapper export = %#v", ctx.exports["Wrapper"])
	}
	wild := ctx.exports["*"]
	if wild == nil || len(wild.Wildcard) != 2 {
		t.Fatalf("wildcard exports = %#v", wild)
	}
}

func TestTsgoIsLiteralNodeAndPropertyNameGuards(t *testing.T) {
	t.Parallel()
	if tsgoIsLiteralNode(nil) {
		t.Fatal("nil literal")
	}
	_, ctx := mustParseTSGoCtx(t, "/virtual/x.ts", "const o = { 'quoted': 1 }\n")
	varStmt := findFirstStatementByKind(ctx, tsast.KindVariableStatement)
	decl := varStmt.AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].AsVariableDeclaration()
	obj := decl.Initializer
	prop := obj.AsObjectLiteralExpression().Properties.Nodes[0].AsPropertyAssignment()
	if got := tsgoPropertyName(ctx, prop.Name()); got != "quoted" {
		t.Fatalf("quoted key = %q", got)
	}
}

func TestParseImport_SkipsNilImportSpecifiers(t *testing.T) {
	t.Parallel()
	_, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/import_holes.ts", "import { kept as Kept } from './peer'\n")
	for _, stmt := range ctx.source.Statements.Nodes {
		if stmt != nil && stmt.Kind == tsast.KindImportDeclaration {
			named := stmt.AsImportDeclaration().ImportClause.AsImportClause().NamedBindings.AsNamedImports()
			orig := named.Elements.Nodes
			named.Elements.Nodes = append([]*tsast.Node{nil}, orig...)
			t.Cleanup(func() { named.Elements.Nodes = orig })
			ctx.parseImport(stmt)
			break
		}
	}
	if ctx.imports["Kept"] == nil {
		t.Fatalf("imports = %#v", ctx.imports)
	}
}

func TestTsgoCollectReferenceIdents_EmptyIdentifier(t *testing.T) {
	t.Parallel()
	factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	emptyIdent := factory.NewIdentifier("")
	if got := tsgoCollectReferenceIdents(emptyIdent); got != nil {
		t.Fatalf("empty ident = %#v", got)
	}
	if got := tsgoCollectReferenceIdents(factory.NewNumericLiteral("1", tsast.TokenFlagsNone)); got != nil {
		t.Fatalf("non-ref expr = %#v", got)
	}
}
