// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package extract

import (
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	"github.com/choysum-dev/choysum/internal/parser/tsgoctx"
)

func eachVarInit(ctx *tsgoctx.ParseCtx, visit func(name string, init *tsast.Node)) {
	for _, stmt := range ctx.Source.Statements.Nodes {
		if stmt == nil || stmt.Kind != tsast.KindVariableStatement {
			continue
		}
		vs := stmt.AsVariableStatement()
		if vs == nil || vs.DeclarationList == nil {
			continue
		}
		list := vs.DeclarationList.AsVariableDeclarationList()
		if list == nil {
			continue
		}
		for _, decl := range list.Declarations.Nodes {
			if decl == nil {
				continue
			}
			name := ""
			if decl.Name() != nil {
				name = ctx.NodeText(decl.Name())
			}
			visit(name, decl.Initializer())
		}
	}
}

func TestStringLiteralValueGuards(t *testing.T) {
	t.Parallel()
	if got, ok := stringLiteralValue(nil, nil); ok || got != "" {
		t.Fatalf("nil = %q %v", got, ok)
	}

	ctx, err := tsgoctx.Parse(nil, "helpers.ts", "const n = 1;\nconst s = \"hi\";\nconst t = `ok`;\n")
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	var num, str, tmpl *tsast.Node
	eachVarInit(ctx, func(_ string, init *tsast.Node) {
		if init == nil {
			return
		}
		switch init.Kind {
		case tsast.KindNumericLiteral:
			num = init
		case tsast.KindStringLiteral:
			str = init
		case tsast.KindNoSubstitutionTemplateLiteral:
			tmpl = init
		}
	})
	if num == nil || str == nil || tmpl == nil {
		t.Fatalf("expected literals num=%v str=%v tmpl=%v", num != nil, str != nil, tmpl != nil)
	}
	if got, ok := stringLiteralValue(ctx, num); ok || got != "" {
		t.Fatalf("numeric literal = %q %v", got, ok)
	}
	if got, ok := stringLiteralValue(ctx, str); !ok || got != "hi" {
		t.Fatalf("string literal = %q %v", got, ok)
	}
	if got, ok := stringLiteralValue(ctx, tmpl); !ok || got != "ok" {
		t.Fatalf("template literal = %q %v", got, ok)
	}
}

func TestIdentifierHelperGuards(t *testing.T) {
	t.Parallel()
	if isIdentifierNamed(nil, nil, "x") {
		t.Fatal("nil ident must be false")
	}
	if bindingIdentName(nil, nil) != "" {
		t.Fatal("nil binding must be empty")
	}

	ctx, err := tsgoctx.Parse(nil, "idents.ts", "const foo = 1;\n")
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	var ident *tsast.Node
	for _, stmt := range ctx.Source.Statements.Nodes {
		if stmt == nil || stmt.Kind != tsast.KindVariableStatement {
			continue
		}
		vs := stmt.AsVariableStatement()
		list := vs.DeclarationList.AsVariableDeclarationList()
		for _, decl := range list.Declarations.Nodes {
			ident = decl.Name()
		}
	}
	if ident == nil {
		t.Fatal("expected identifier")
	}
	if !isIdentifierNamed(ctx, ident, "foo") {
		t.Fatal("expected foo match")
	}
	if isIdentifierNamed(ctx, ident, "bar") {
		t.Fatal("bar must not match")
	}
	if got := bindingIdentName(ctx, ident); got != "foo" {
		t.Fatalf("binding = %q", got)
	}
	if got := bindingIdentName(ctx, ctx.Source.Statements.Nodes[0]); got != "" {
		t.Fatalf("non-ident binding = %q", got)
	}
}

func TestParseReferenceScopeGuards(t *testing.T) {
	t.Parallel()
	if scope, ok := parseReferenceScope(nil, nil); ok || scope != "" {
		t.Fatalf("nil = %q %v", scope, ok)
	}

	ctx, err := tsgoctx.Parse(nil, "ref.ts", `const d = 1;`)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	var nonObj *tsast.Node
	eachVarInit(ctx, func(_ string, init *tsast.Node) { nonObj = init })
	if scope, ok := parseReferenceScope(ctx, nonObj); ok || scope != "" {
		t.Fatalf("non-object = %q %v", scope, ok)
	}
}

func TestTemplateInnerHTMLNil(t *testing.T) {
	t.Parallel()
	if got := templateInnerHTML(nil); got != "" {
		t.Fatalf("nil template = %q", got)
	}
}
