// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"strings"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
)

func TestTsgoParseClassNode_ByExplicitClassName(t *testing.T) {
	t.Parallel()
	p := &TsParser{
		Path: "/virtual/modules/test/service/named.ts",
		Content: "import Base from './base'\n" +
			"export class NamedOnly extends Base {}\n" +
			"export default class DefaultOne {}\n",
		PathAlias: map[string]string{},
	}
	class, err := p.tsgoParseClassNode("NamedOnly")
	if err != nil {
		t.Fatalf("tsgoParseClassNode: %v", err)
	}
	if class == nil || class.Name != "NamedOnly" {
		t.Fatalf("class = %#v", class)
	}
}

func TestTsgoFindClassNode_ExportAssignmentRef(t *testing.T) {
	t.Parallel()
	_, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/assign.ts",
		"class Hidden {}\nexport default Hidden;\n")
	p := &TsParser{Path: ctx.path, ImportsMap: ctx.imports, ExportsMap: ctx.exports}
	if got := p.tsgoFindClassNode(ctx, "Hidden"); got == nil {
		t.Fatal("expected Hidden class by name")
	}
	if got := p.tsgoFindClassNode(nil, "Hidden"); got != nil {
		t.Fatal("nil ctx should return nil class node")
	}
}

func TestTsgoParseExtends_NonIdentifierExpression(t *testing.T) {
	t.Parallel()
	_, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/mixin.ts",
		"const Mixin = class {}\nexport default class User extends (Mixin as any) {}\n")
	p := &TsParser{Path: ctx.path, ImportsMap: ctx.imports, ExportsMap: ctx.exports}
	classNode := p.tsgoFindClassNode(ctx, "")
	ext, err := p.tsgoParseExtends(ctx, classNode)
	if err != nil {
		t.Fatalf("tsgoParseExtends: %v", err)
	}
	if ext == nil || ext.ReferenceIdent == "" {
		t.Fatalf("extends = %#v", ext)
	}
	if !strings.HasSuffix(ext.ModuleSpecPath, "/mixin") {
		t.Fatalf("module spec = %q", ext.ModuleSpecPath)
	}
}

func TestTsgoParseDecorator_LiteralArrayAndIdentifierArgs(t *testing.T) {
	t.Parallel()
	content := `
import { Simple } from './decorators'
import { Flag } from './flag'
const helper = 'h'
@Simple(42, true, helper, ['a', { n: 1 }], Flag)
export default class Box {}
`
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/box.ts", content)
	classNode := p.tsgoFindClassNode(ctx, "")
	if classNode == nil || len(classNode.Decorators()) != 1 {
		t.Fatal("expected decorated class")
	}
	dec, err := p.tsgoParseDecorator(ctx, classNode.Decorators()[0])
	if err != nil || dec == nil || len(dec.Arguments) < 5 {
		t.Fatalf("decorator = %#v err=%v", dec, err)
	}
	if dec.Arguments[0].Type != "Literal" || dec.Arguments[1].Type != "Literal" {
		t.Fatalf("literal args = %#v", dec.Arguments[:2])
	}
	if dec.Arguments[2].ReferenceIdent != "helper" || dec.Arguments[4].ReferenceIdent != "Flag" {
		t.Fatalf("identifier args = %#v", dec.Arguments)
	}
}

func TestTsgoConvertObjectLiteral_NestedAndShorthand(t *testing.T) {
	t.Parallel()
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/obj.ts",
		"const o = { nested: { a: 1 }, tail: run(), shorthand }\nconst shorthand = 's'\n")
	varNode := findFirstStatementByKind(ctx, tsast.KindVariableStatement)
	decl := varNode.AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].AsVariableDeclaration()
	got, err := p.tsgoConvertObjectLiteralToMap(ctx, decl.Initializer)
	if err != nil {
		t.Fatalf("convert: %v", err)
	}
	nested, ok := got["nested"].(map[string]interface{})
	if !ok || nested["a"] != float64(1) {
		t.Fatalf("nested = %#v", got["nested"])
	}
	if got["shorthand"] != "shorthand" {
		t.Fatalf("shorthand = %#v", got["shorthand"])
	}
	if text, ok := got["tail"].(string); !ok || !strings.Contains(text, "run()") {
		t.Fatalf("tail = %#v", got["tail"])
	}
}

func TestTsgoParseMemberGuards_NilInputs(t *testing.T) {
	t.Parallel()
	p := &TsParser{}
	if v, err := p.tsgoParseMemberVar(nil, nil); err != nil || v != nil {
		t.Fatalf("nil member var = %#v %v", v, err)
	}
	if m, err := p.tsgoParseMemberMethod(nil, nil); err != nil || m != nil {
		t.Fatalf("nil member method = %#v %v", m, err)
	}
	if e, err := p.tsgoParseExtends(nil, nil); err != nil || e != nil {
		t.Fatalf("nil extends = %#v %v", e, err)
	}
	if c, err := p.tsgoParseClassNode(""); err == nil || c != nil {
		t.Fatalf("empty parser class = %#v %v", c, err)
	}
}

func TestTsgoParseMemberMethod_ProtectedVisibility(t *testing.T) {
	t.Parallel()
	content := `
export default class Svc {
  protected sync(): void {}
}
`
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/svc.ts", content)
	classNode := p.tsgoFindClassNode(ctx, "")
	method := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "sync")
	got, err := p.tsgoParseMemberMethod(ctx, method)
	if err != nil || got == nil || got.AccessibilityModifier != "protected" {
		t.Fatalf("protected method = %#v %v", got, err)
	}
	if m, err := p.tsgoParseMemberMethod(ctx, nil); err != nil || m != nil {
		t.Fatalf("nil method = %#v %v", m, err)
	}
}

func TestTsgoParseClassNode_SkipsNilMembers(t *testing.T) {
	// Not parallel: temporarily mutates class Members.Nodes on the parsed AST.
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/members.ts",
		"export default class M { value: number }\n")
	classNode := p.tsgoFindClassNode(ctx, "")
	members := classNode.AsClassDeclaration().Members
	orig := members.Nodes
	members.Nodes = append([]*tsast.Node{nil}, orig...)
	t.Cleanup(func() { members.Nodes = orig })
	p.ImportsMap = ctx.imports
	p.ExportsMap = ctx.exports
	class, err := p.tsgoParseClassNode("")
	if err != nil || class == nil || len(class.MemberVars) != 1 {
		t.Fatalf("class = %#v err=%v", class, err)
	}
}
