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

	// Nested array + non-literal element + object element via real parse.
	path := "/virtual/modules/auth/service/tests/literal_h4.ts"
	content := `const flags = [1, {deep: 'v'}, [2, 3], User.create()];`
	_, parseCtx := mustParseTSGoCtx(t, path, content)
	var arrayNode = parseCtx.source.Statements.Nodes[0].AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].AsVariableDeclaration().Initializer
	got, err := p.tsgoConvertArrayLiteralToArray(parseCtx, arrayNode)
	if err != nil {
		t.Fatalf("nested array convert: %v", err)
	}
	if len(got) != 4 {
		t.Fatalf("got len=%d %#v", len(got), got)
	}
	nested, ok := got[2].([]interface{})
	if !ok || len(nested) != 2 {
		t.Fatalf("nested = %#v", got[2])
	}
	if _, isMap := got[1].(map[string]interface{}); !isMap {
		t.Fatalf("object element = %#v", got[1])
	}
	if _, isStr := got[3].(string); !isStr {
		t.Fatalf("non-literal element should be node text string, got %#v", got[3])
	}
}
