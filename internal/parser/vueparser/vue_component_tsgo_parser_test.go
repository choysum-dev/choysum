// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"errors"
	tscore "github.com/buke/typescript-go-internal/v7/pkg/core"

	"path/filepath"
	"strings"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
)

func TestParseVueComponentWithTSGoCollectsExtendsAndComponents(t *testing.T) {
	path := filepath.Join(t.TempDir(), "component.ts")
	content := `
import { defineComponent } from 'vue'
import BaseView from './BaseView.vue'
import ChildView from './ChildView.vue'
import { NamedChild } from './named'

export default defineComponent({
	extends: BaseView,
	components: {
		ChildView,
		AliasChild: NamedChild,
		Ignored: makeChild(),
	},
})
`

	result, err := parseVueComponentWithTSGo(nil, path, content)
	if err != nil {
		t.Fatalf("parseVueComponentWithTSGo() error = %v", err)
	}
	if result.extendsProperty == nil || result.rawExtends == "" {
		t.Fatalf("expected extends property, got %#v", result)
	}
	if result.extendsProperty.ReferenceIdent != "default" || !strings.HasSuffix(result.extendsProperty.ModuleSpecPath, "/BaseView.vue") {
		t.Fatalf("unexpected extends property: %#v", result.extendsProperty)
	}
	if len(result.componentPropertys) != 2 {
		t.Fatalf("component property count = %d, want 2", len(result.componentPropertys))
	}

	var shorthandComponentFound bool
	var namedComponentFound bool
	for _, property := range result.componentPropertys {
		switch {
		case property.ValueText == "ChildView":
			shorthandComponentFound = property.ReferenceIdent == "default" && strings.HasSuffix(property.ModuleSpecPath, "/ChildView.vue")
		case property.Name == "AliasChild":
			namedComponentFound = property.ReferenceIdent == "NamedChild" && strings.HasSuffix(property.ModuleSpecPath, "/named")
		}
	}
	if !shorthandComponentFound || !namedComponentFound {
		t.Fatalf("unexpected component properties: %#v", result.componentPropertys)
	}
}

func TestIsDefineComponentCallWithOptionsSupportsNamespaceImports(t *testing.T) {
	path := filepath.Join(t.TempDir(), "namespace_component.ts")
	content := `
import * as Vue from 'vue'

export default Vue.defineComponent({})
`

	ctx, err := parseTSGoCtx(nil, path, content)
	if err != nil {
		t.Fatalf("parseTSGoCtx() error = %v", err)
	}
	callExprNode := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	if callExprNode == nil {
		t.Fatal("expected call expression node")
	}
	expr := callExprNode.AsCallExpression().Expression
	if isDefineComponentCall(ctx, expr) {
		t.Fatal("isDefineComponentCall() should reject namespace form")
	}
	if !isDefineComponentCallWithOptions(ctx, expr, true) {
		t.Fatal("isDefineComponentCallWithOptions() should accept namespace form when enabled")
	}
}

func TestParseVueComponentWithTSGoSupportsPropertyAccessExtendsAndQuotedNames(t *testing.T) {
	path := filepath.Join(t.TempDir(), "quoted_component.ts")
	content := `
import { defineComponent } from 'vue'
import * as BaseView from './BaseView'
import { NamedChild } from './named'

export default defineComponent({
	extends: BaseView.default,
	components: {
		'QuotedChild': NamedChild,
		Ignored: NamedChild.factory,
	},
})
`

	result, err := parseVueComponentWithTSGo(nil, path, content)
	if err != nil {
		t.Fatalf("parseVueComponentWithTSGo() error = %v", err)
	}
	if result.extendsProperty == nil || result.rawExtends == "" {
		t.Fatalf("expected extends property, got %#v", result)
	}
	if result.extendsProperty.ReferenceIdent != "default" || !strings.HasSuffix(result.extendsProperty.ModuleSpecPath, "/BaseView") {
		t.Fatalf("unexpected property-access extends property: %#v", result.extendsProperty)
	}
	if len(result.componentPropertys) != 1 {
		t.Fatalf("component property count = %d, want 1", len(result.componentPropertys))
	}
	component := result.componentPropertys[0]
	if component.Name != "QuotedChild" || component.ReferenceIdent != "NamedChild" || !strings.HasSuffix(component.ModuleSpecPath, "/named") {
		t.Fatalf("unexpected quoted-name component property: %#v", component)
	}
}

func TestTSGoPropertyNameEmptyTextFallsBackToNodeText(t *testing.T) {
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "empty_name.ts"), "export default {}\n")
	if err != nil {
		t.Fatalf("parseTSGoCtx: %v", err)
	}
	factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	if got := tsgoPropertyName(ctx, factory.NewIdentifier("")); got != "" {
		t.Fatalf("tsgoPropertyName(empty ident) = %q, want empty", got)
	}
	if got := tsgoPropertyName(nil, factory.NewIdentifier("x")); got != "" {
		t.Fatalf("tsgoPropertyName(nil ctx) = %q, want empty", got)
	}
}

func TestParseVueComponentWithTSGo_ParseErrorAndNilStatement(t *testing.T) {
	prev := parseTSGoCtxWithKindForVueParserFn
	t.Cleanup(func() { parseTSGoCtxWithKindForVueParserFn = prev })
	parseTSGoCtxWithKindForVueParserFn = func(map[string]string, string, string, tscore.ScriptKind, bool) (*tsParseCtx, error) {
		return nil, errors.New("ts parse failed")
	}
	_, err := parseVueComponentWithTSGo(nil, "/virtual/x.ts", "export default 1\n")
	if err == nil || !strings.Contains(err.Error(), "ts parse failed") {
		t.Fatalf("err = %v", err)
	}
	parseTSGoCtxWithKindForVueParserFn = prev

	content := `
import { defineComponent } from 'vue'
export default defineComponent({ name: 'NilStmt' })
`
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "nil_stmt.ts"), content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	st := ctx.Source.Statements.Nodes
	ctx.Source.Statements.Nodes = append([]*tsast.Node{nil}, st...)
	t.Cleanup(func() { ctx.Source.Statements.Nodes = st })
	if result, err := parseVueComponentWithTSGo(nil, filepath.Join(t.TempDir(), "dc.ts"), content); err != nil || result == nil {
		t.Fatalf("parseVueComponentWithTSGo = %#v %v", result, err)
	}
}

func TestIsDefineComponentCallWithOptions_ImportGuards(t *testing.T) {
	content := `
import { ref as defineComponent } from 'vue'
import * as Vue from 'vue'
const x = defineComponent({})
const y = Vue.missing({})
`
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "imports.ts"), content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	for _, stmt := range ctx.Source.Statements.Nodes {
		if stmt == nil || stmt.Kind != tsast.KindVariableStatement {
			continue
		}
		for _, decl := range stmt.AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes {
			init := decl.AsVariableDeclaration().Initializer
			if init == nil || init.Kind != tsast.KindCallExpression {
				continue
			}
			expr := init.AsCallExpression().Expression
			if isDefineComponentCallWithOptions(ctx, expr, true) {
				t.Fatalf("unexpected defineComponent match for %#v", expr)
			}
		}
	}
}

func TestParseVueComponentsProperties_ShorthandFallback(t *testing.T) {
	content := `
import { defineComponent } from 'vue'
import Child from './Child.vue'
export default defineComponent({
	components: { Child },
})
`
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "shorthand.ts"), content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	options := call.AsCallExpression().Arguments.Nodes[0]
	for _, prop := range options.AsObjectLiteralExpression().Properties.Nodes {
		if prop.Kind == tsast.KindPropertyAssignment && tsgoPropertyName(ctx, prop.AsPropertyAssignment().Name()) == "components" {
			props := parseVueComponentsProperties(ctx, prop.AsPropertyAssignment().Initializer)
			if len(props) != 1 {
				t.Fatalf("components = %#v", props)
			}
			return
		}
	}
	t.Fatal("components property missing")
}

func TestTsgoPropertyName_QuotedLiteralKey(t *testing.T) {
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "quoted.ts"), "export default { '\"name\"': 1 }\n")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	obj := ctx.Source.Statements.Nodes[0].AsExportAssignment().Expression.AsObjectLiteralExpression()
	nameNode := obj.Properties.Nodes[0].AsPropertyAssignment().Name()
	if got := tsgoPropertyName(ctx, nameNode); got == "" {
		t.Fatalf("quoted name = %q", got)
	}
}

func TestParseVueComponentWithTSGo_ResidualBranches(t *testing.T) {
	content := `
import { defineComponent } from 'vue'
export default defineComponent({
	extends: './Base.vue',
	components: { Alias: Broken() },
})
`
	path := filepath.Join(t.TempDir(), "residual.ts")
	if _, err := parseVueComponentWithTSGo(nil, path, content); err != nil {
		t.Fatalf("parseVueComponentWithTSGo: %v", err)
	}
	ctx, err := parseTSGoCtx(nil, path, content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	props := call.AsCallExpression().Arguments.Nodes[0].AsObjectLiteralExpression().Properties
	orig := props.Nodes
	props.Nodes = append([]*tsast.Node{nil}, orig...)
	t.Cleanup(func() { props.Nodes = orig })
	if _, err := parseVueComponentWithTSGo(nil, path, content); err != nil {
		t.Fatalf("parse with nil property: %v", err)
	}

	noImport := `export default defineComponent({ name: 'NoImport' })`
	if result, err := parseVueComponentWithTSGo(nil, filepath.Join(t.TempDir(), "no_import.ts"), noImport); err != nil || result == nil || len(result.componentPropertys) != 0 {
		t.Fatalf("no import = %#v %v", result, err)
	}

	nsWrong := `
import * as V from 'vue'
export default V.missing({ name: 'Bad' })
`
	ctx2, err2 := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "ns_wrong.ts"), nsWrong)
	if err2 != nil {
		t.Fatalf("parse: %v", err2)
	}
	wrongCall := findFirstNodeInSourceFile(ctx2.Source, tsast.KindCallExpression)
	expr := wrongCall.AsCallExpression().Expression
	if isDefineComponentCallWithOptions(ctx2, expr, true) {
		t.Fatal("V.missing should not match defineComponent")
	}
}

func TestParseVueComponentsProperties_ShorthandNodeTextFallback(t *testing.T) {
	content := `
import { defineComponent } from 'vue'
import Child from './Child.vue'
export default defineComponent({ components: { Child } })
`
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "shorthand_fb.ts"), content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	for _, prop := range call.AsCallExpression().Arguments.Nodes[0].AsObjectLiteralExpression().Properties.Nodes {
		if prop.Kind != tsast.KindPropertyAssignment {
			continue
		}
		if tsgoPropertyName(ctx, prop.AsPropertyAssignment().Name()) == "components" {
			props := parseVueComponentsProperties(ctx, prop.AsPropertyAssignment().Initializer)
			if len(props) != 1 || props[0].ReferenceIdent == "" {
				t.Fatalf("props = %#v", props)
			}
			return
		}
	}
	t.Fatal("components missing")
}

func TestIsDefineComponentCallWithOptions_AllRejectionPaths(t *testing.T) {
	cases := []string{
		`import { ref } from 'vue'; export default ref({})`,
		`import * as V from 'vue'; export default V.ref({})`,
		`import * as V from 'vue'; export default V['defineComponent']({})`,
	}
	for i, content := range cases {
		ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "dc_case.ts"), content)
		if err != nil {
			t.Fatalf("case %d parse: %v", i, err)
		}
		call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
		if isDefineComponentCallWithOptions(ctx, call.AsCallExpression().Expression, true) {
			t.Fatalf("case %d should not match", i)
		}
	}
}

func TestParseVueExtendsProperty_StringLiteralValue(t *testing.T) {
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "ext_str.ts"), `
import { defineComponent } from 'vue'
export default defineComponent({ extends: './Base.vue' })
`)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	for _, prop := range call.AsCallExpression().Arguments.Nodes[0].AsObjectLiteralExpression().Properties.Nodes {
		pa := prop.AsPropertyAssignment()
		if tsgoPropertyName(ctx, pa.Name()) != "extends" {
			continue
		}
		if p, raw := parseVueExtendsProperty(ctx, prop, pa.Initializer); p != nil || raw != "" {
			t.Fatalf("string extends ignored: %#v %q", p, raw)
		}
		return
	}
	t.Fatal("extends missing")
}
