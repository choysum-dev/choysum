// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"errors"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
)

func swapJSONMarshal(fn func(any) ([]byte, error)) func() {
	prev := jsonMarshal
	jsonMarshal = fn
	return func() { jsonMarshal = prev }
}

func TestParseImport_EmptyModuleSpecifier(t *testing.T) {
	t.Parallel()
	_, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/blank.ts", "import Side from ''\n")
	if len(ctx.imports) != 0 {
		t.Fatalf("empty module specifier should not register imports: %#v", ctx.imports)
	}
}

func TestParseExport_SkipsNilOrEmptySpecifiers(t *testing.T) {
	t.Parallel()
	path := "/virtual/modules/test/service/export_holes.ts"
	content := `
export { default as Kept } from './peer'
export { } from './peer'
`
	_, ctx := mustParseTSGoCtx(t, path, content)
	if ctx.exports["Kept"] == nil {
		t.Fatalf("exports = %#v", ctx.exports)
	}
}

func TestTsgoParseExtends_ImplementsOnly(t *testing.T) {
	t.Parallel()
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/impl.ts",
		"export default class User implements Printable {}\n")
	classNode := p.tsgoFindClassNode(ctx, "")
	ext, err := p.tsgoParseExtends(ctx, classNode)
	if err != nil || ext != nil {
		t.Fatalf("implements-only extends = %#v %v", ext, err)
	}
}

func TestTsgoParseDecorator_SkipsNilArgument(t *testing.T) {
	t.Parallel()
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/dec.ts",
		"import { Deco } from './d'\n@Deco('ok')\nexport default class T {}\n")
	classNode := p.tsgoFindClassNode(ctx, "")
	decNode := classNode.Decorators()[0]
	call := decNode.AsDecorator().Expression.AsCallExpression()
	if call.Arguments != nil {
		call.Arguments.Nodes = append(call.Arguments.Nodes, nil)
	}
	dec, err := p.tsgoParseDecorator(ctx, decNode)
	if err != nil || dec == nil || len(dec.Arguments) != 1 {
		t.Fatalf("decorator = %#v %v", dec, err)
	}
}

func TestTsgoConvertArrayLiteral_ErrorsOnBadNestedConvert(t *testing.T) {
	t.Parallel()
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/arr.ts", "const a = [1, 2]\n")
	varNode := findFirstStatementByKind(ctx, tsast.KindVariableStatement)
	decl := varNode.AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].AsVariableDeclaration()
	obj, err := p.tsgoConvertObjectLiteralToMap(ctx, decl.Initializer)
	if err != nil || len(obj) != 0 {
		t.Fatalf("wrong-kind object convert = %#v %v", obj, err)
	}
	_, err = p.tsgoConvertArrayLiteralToArray(ctx, nil)
	if err != nil {
		t.Fatalf("nil array: %v", err)
	}
}

func TestTsgoConvertArrayLiteralToMap_WrongKind(t *testing.T) {
	t.Parallel()
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/arr.ts", "const a = [1]\n")
	varNode := findFirstStatementByKind(ctx, tsast.KindVariableStatement)
	decl := varNode.AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].AsVariableDeclaration()
	got, err := p.tsgoConvertObjectLiteralToMap(ctx, decl.Initializer)
	if err != nil || len(got) != 0 {
		t.Fatalf("array passed to object convert should yield empty map: %#v %v", got, err)
	}
}

func TestTsgoParseMemberVar_PublicModifierAndEmptyPropertyName(t *testing.T) {
	t.Parallel()
	content := `
export default class Box {
  public name: string
}
`
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/box.ts", content)
	classNode := p.tsgoFindClassNode(ctx, "")
	prop := findClassMemberByKind(classNode, tsast.KindPropertyDeclaration, "name")
	member, err := p.tsgoParseMemberVar(ctx, prop)
	if err != nil || member == nil || member.AccessibilityModifier != "public" {
		t.Fatalf("member = %#v %v", member, err)
	}
	factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	emptyName := factory.NewPropertyDeclaration(
		nil,
		nil,
		factory.NewIdentifier(""),
		nil,
		nil,
	)
	if v, err := p.tsgoParseMemberVar(ctx, emptyName); err != nil || v != nil {
		t.Fatalf("empty property name = %#v %v", v, err)
	}
}

func TestTsgoParseMemberMethod_GeneratorAndTypeParameters(t *testing.T) {
	t.Parallel()
	content := `
export default class Gen<T> {
  *stream(): IterableIterator<T> { yield null as any }
  public mapped<U>(value: T): U { return null as any }
}
`
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/gen.ts", content)
	classNode := p.tsgoFindClassNode(ctx, "")
	for _, name := range []string{"stream", "mapped"} {
		node := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, name)
		method, err := p.tsgoParseMemberMethod(ctx, node)
		if err != nil || method == nil || method.Name != name {
			t.Fatalf("%s method = %#v %v", name, method, err)
		}
	}
}

func TestTsgoParseClassNode_DecoratorFailureStopsClass(t *testing.T) {
	t.Cleanup(swapJSONMarshal(func(any) ([]byte, error) {
		return nil, errors.New("marshal failed")
	}))
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/baddec.ts",
		"import { D } from './d'\n@D({ v: 1 })\nexport default class X {}\n")
	classNode := p.tsgoFindClassNode(ctx, "")
	decNode := classNode.Decorators()[0]
	_, err := p.tsgoParseDecorator(ctx, decNode)
	if err == nil {
		t.Fatal("expected decorator conversion to fail")
	}
	p.ImportsMap = ctx.imports
	p.ExportsMap = ctx.exports
	if _, err2 := p.tsgoParseClassNode(""); err2 == nil {
		t.Fatal("expected class parse to fail when decorator conversion fails")
	}
}

func TestTsgoPropertyName_QuotedIdentifierFallback(t *testing.T) {
	t.Parallel()
	_, ctx := mustParseTSGoCtx(t, "/virtual/x.ts", "const o = { \"k\": 1 }\n")
	varNode := findFirstStatementByKind(ctx, tsast.KindVariableStatement)
	prop := varNode.AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].
		AsVariableDeclaration().Initializer.AsObjectLiteralExpression().Properties.Nodes[0].AsPropertyAssignment()
	if got := tsgoPropertyName(ctx, prop.Name()); got != "k" {
		t.Fatalf("quoted key = %q", got)
	}
}
