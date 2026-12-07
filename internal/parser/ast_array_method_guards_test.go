// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
)

func TestTsgoConvertArrayLiteral_SkipsNilElements(t *testing.T) {
	t.Parallel()
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/arr.ts", "const a = [1, 2, 3]\n")
	varNode := findFirstStatementByKind(ctx, tsast.KindVariableStatement)
	decl := varNode.AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].AsVariableDeclaration()
	arr := decl.Initializer.AsArrayLiteralExpression()
	orig := arr.Elements.Nodes
	arr.Elements.Nodes = append([]*tsast.Node{nil}, orig...)
	t.Cleanup(func() { arr.Elements.Nodes = orig })
	got, err := p.tsgoConvertArrayLiteralToArray(ctx, decl.Initializer)
	if err != nil || len(got) != 3 {
		t.Fatalf("array with nil hole = %#v %v", got, err)
	}
}

func TestTsgoParseExport_SkipsNilSpecifiersInNamedExports(t *testing.T) {
	t.Parallel()
	_, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/exp.ts", "export { kept } from './peer'\nimport { kept } from './peer'\n")
	for _, stmt := range ctx.source.Statements.Nodes {
		if stmt != nil && stmt.Kind == tsast.KindExportDeclaration {
			named := stmt.AsExportDeclaration().ExportClause.AsNamedExports()
			orig := named.Elements.Nodes
			named.Elements.Nodes = append([]*tsast.Node{nil}, orig...)
			t.Cleanup(func() { named.Elements.Nodes = orig })
			ctx.parseExport(stmt)
			break
		}
	}
	if ctx.exports["kept"] == nil {
		t.Fatalf("exports = %#v", ctx.exports)
	}
}

func TestParseImport_SkipsEmptyLocalImportName(t *testing.T) {
	t.Parallel()
	_, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/import_empty.ts", "import { kept } from './peer'\n")
	for _, stmt := range ctx.source.Statements.Nodes {
		if stmt != nil && stmt.Kind == tsast.KindImportDeclaration {
			spec := stmt.AsImportDeclaration().ImportClause.AsImportClause().NamedBindings.AsNamedImports().Elements.Nodes[0]
			origName := spec.AsImportSpecifier().PropertyName
			t.Cleanup(func() { spec.AsImportSpecifier().PropertyName = origName })
			spec.AsImportSpecifier().PropertyName = tsast.NewNodeFactory(tsast.NodeFactoryHooks{}).NewIdentifier("")
			ctx.parseImport(stmt)
			break
		}
	}
	if ctx.imports["kept"] == nil {
		t.Fatalf("imports = %#v", ctx.imports)
	}
}
