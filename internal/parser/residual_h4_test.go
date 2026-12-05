// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"testing"
)

func TestCleanVuePath_Residuals(t *testing.T) {
	t.Parallel()
	if got := cleanVuePath(""); got != "" {
		t.Fatalf("empty = %q", got)
	}
	if got := cleanVuePath("/app/X.vue"); got != "/app/X.vue" {
		t.Fatalf("no query = %q", got)
	}
	if got := cleanVuePath("/app/X.vue?vue&type=script"); got != "/app/X.vue" {
		t.Fatalf("strip query = %q", got)
	}
}

func TestConvertReferenceWithModuleSpec_Residuals(t *testing.T) {
	t.Parallel()
	c := &tsgoImportExportCtx{
		path: "/virtual/modules/auth/service/model.ts",
		imports: map[string]*Import{
			"User": {ReferenceIdent: "User", ModuleSpecPath: "/virtual/modules/auth/service/user.ts"},
			"ns":   {ReferenceIdent: "*", ModuleSpecPath: "/virtual/modules/auth/service/ns.ts"},
		},
		exports: map[string]*Export{
			"default": {ReferenceIdent: "DefaultThing", ModuleSpecPath: "/virtual/modules/auth/service/default.ts"},
		},
	}

	mod, ref := c.convertReferenceWithModuleSpec("User")
	if mod != "/virtual/modules/auth/service/user.ts" || ref != "User" {
		t.Fatalf("named import = %q %q", mod, ref)
	}
	mod, ref = c.convertReferenceWithModuleSpec("ns")
	if mod != "/virtual/modules/auth/service/ns.ts" || ref != "" {
		t.Fatalf("star import = %q %q", mod, ref)
	}
	mod, ref = c.convertReferenceWithModuleSpec("DefaultThing")
	if mod != "/virtual/modules/auth/service/default.ts" || ref != "default" {
		t.Fatalf("default export = %q %q", mod, ref)
	}
	mod, ref = c.convertReferenceWithModuleSpec("Local")
	wantMod := c.currentModuleSpecPath()
	if mod != wantMod || ref != "Local" {
		t.Fatalf("local fallback = %q %q, want %q Local", mod, ref, wantMod)
	}
}

func TestTsgoConvertLiterals_Residuals(t *testing.T) {
	t.Parallel()
	p := &TsParser{}
	ctx := &tsgoImportExportCtx{path: "/virtual/x.ts"}

	arr, err := p.tsgoConvertArrayLiteralToArray(ctx, nil)
	if err != nil || len(arr) != 0 {
		t.Fatalf("nil array = %#v %v", arr, err)
	}
	obj, err := p.tsgoConvertObjectLiteralToMap(ctx, nil)
	if err != nil || len(obj) != 0 {
		t.Fatalf("nil object = %#v %v", obj, err)
	}

	// Real parse supplies KindArrayLiteralExpression nodes for nested/non-literal cases.
	path := "/virtual/modules/auth/service/tests/literal_h4.ts"
	content := `const flags = [1,{deep:'v'},[2,3],User.create()];`
	_, parseCtx := mustParseTSGoCtx(t, path, content)
	if len(parseCtx.source.Statements.Nodes) != 1 {
		t.Fatalf("expected 1 statement, got %d", len(parseCtx.source.Statements.Nodes))
	}
	stmt := parseCtx.source.Statements.Nodes[0].AsVariableStatement()
	if stmt == nil || stmt.DeclarationList == nil {
		t.Fatal("expected variable statement")
	}
	declList := stmt.DeclarationList.AsVariableDeclarationList()
	if declList == nil || len(declList.Declarations.Nodes) != 1 {
		t.Fatal("expected one variable declaration")
	}
	decl := declList.Declarations.Nodes[0].AsVariableDeclaration()
	if decl == nil || decl.Initializer == nil {
		t.Fatal("expected initializer")
	}
	got, err := p.tsgoConvertArrayLiteralToArray(parseCtx, decl.Initializer)
	if err != nil {
		t.Fatalf("nested array convert: %v", err)
	}
	if len(got) != 4 {
		t.Fatalf("got len=%d %#v", len(got), got)
	}
	nested, ok := got[2].([]interface{})
	if !ok || len(nested) != 2 || nested[0] != float64(2) || nested[1] != float64(3) {
		t.Fatalf("nested = %#v, want [2 3]", got[2])
	}
	objEl, isMap := got[1].(map[string]interface{})
	if !isMap || objEl["deep"] != "v" {
		t.Fatalf("object element = %#v", got[1])
	}
	if text, _ := got[3].(string); text != "User.create()" {
		t.Fatalf("non-literal element = %#v, want User.create()", got[3])
	}
}
