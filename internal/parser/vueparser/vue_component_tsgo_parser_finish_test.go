// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"path/filepath"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
)

func TestParseVueComponentWithTSGo_SpreadAndNonAssignmentOption(t *testing.T) {
	content := `
import { defineComponent } from 'vue'
import Extra from './Extra'
export default defineComponent({ ...Extra, name: 'WithSpread' })
`
	result, err := parseVueComponentWithTSGo(nil, filepath.Join(t.TempDir(), "spread_opts.ts"), content)
	if err != nil || result == nil {
		t.Fatalf("parse = %#v %v", result, err)
	}
}

func TestIsDefineComponentCallWithOptions_NilPropertyAccessReceiver(t *testing.T) {
	factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "nil_pa.ts"), "import * as V from 'vue'\n")
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	nilExpr := factory.NewPropertyAccessExpression(nil, nil, factory.NewIdentifier("defineComponent"), tsast.NodeFlagsNone)
	if isDefineComponentCallWithOptions(ctx, nilExpr, true) {
		t.Fatal("nil property access expression should not match")
	}
	nilName := factory.NewPropertyAccessExpression(factory.NewIdentifier("V"), nil, nil, tsast.NodeFlagsNone)
	if isDefineComponentCallWithOptions(ctx, nilName, true) {
		t.Fatal("nil property access name should not match")
	}
}

func TestIsDefineComponentCallWithOptions_NestedNamespaceAndMissingImport(t *testing.T) {
	nested := `
import * as V from 'vue'
export default V.nested.defineComponent({ name: 'Nested' })
`
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "nested_ns.ts"), nested)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	expr := call.AsCallExpression().Expression
	if isDefineComponentCallWithOptions(ctx, expr, true) {
		t.Fatal("nested namespace defineComponent should not match")
	}

	missing := `export default Vue.defineComponent({ name: 'NoVueImport' })`
	ctx2, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "missing_import.ts"), missing)
	if err != nil {
		t.Fatalf("parse2: %v", err)
	}
	call2 := findFirstNodeInSourceFile(ctx2.Source, tsast.KindCallExpression)
	if isDefineComponentCallWithOptions(ctx2, call2.AsCallExpression().Expression, true) {
		t.Fatal("missing vue import should not match namespace defineComponent")
	}

	nsOK := `
import * as V from 'vue'
export default V.defineComponent({ name: 'NsOK' })
`
	ctx3, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "ns_ok.ts"), nsOK)
	if err != nil {
		t.Fatalf("parse3: %v", err)
	}
	call3 := findFirstNodeInSourceFile(ctx3.Source, tsast.KindCallExpression)
	if !isDefineComponentCallWithOptions(ctx3, call3.AsCallExpression().Expression, true) {
		t.Fatal("V.defineComponent should match")
	}
}

func TestParseVueComponentsProperties_ResidualPropertyKinds(t *testing.T) {
	content := `
import { defineComponent } from 'vue'
import Child from './Child.vue'
export default defineComponent({
	components: {
		Child,
		Broken: broken(),
		...spreadComponents,
		'': broken(),
	},
})
`
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "components_residual.ts"), content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	for _, prop := range call.AsCallExpression().Arguments.Nodes[0].AsObjectLiteralExpression().Properties.Nodes {
		if prop.Kind == tsast.KindPropertyAssignment && tsgoPropertyName(ctx, prop.AsPropertyAssignment().Name()) == "components" {
			initializer := prop.AsPropertyAssignment().Initializer
			if len(parseVueComponentsProperties(ctx, nil)) != 0 {
				t.Fatal("nil components value should return empty")
			}
			props := initializer.AsObjectLiteralExpression().Properties
			orig := props.Nodes
			props.Nodes = append([]*tsast.Node{nil}, orig...)
			t.Cleanup(func() { props.Nodes = orig })
			got := parseVueComponentsProperties(ctx, initializer)
			if len(got) != 1 {
				t.Fatalf("components props = %#v", got)
			}
			return
		}
	}
	t.Fatal("components property missing")
}

func TestParseVueComponentsProperties_SkipsEmptyReferenceText(t *testing.T) {
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "empty_ref.ts"), `
import { defineComponent } from 'vue'
export default defineComponent({ components: { Child } })
`)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	for _, prop := range call.AsCallExpression().Arguments.Nodes[0].AsObjectLiteralExpression().Properties.Nodes {
		if prop.Kind != tsast.KindPropertyAssignment || tsgoPropertyName(ctx, prop.AsPropertyAssignment().Name()) != "components" {
			continue
		}
		factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
		emptyShorthand := factory.NewShorthandPropertyAssignment(nil, factory.NewIdentifier(""), nil, nil, nil, nil)
		obj := prop.AsPropertyAssignment().Initializer.AsObjectLiteralExpression()
		orig := obj.Properties.Nodes
		obj.Properties.Nodes = append([]*tsast.Node{emptyShorthand}, orig...)
		t.Cleanup(func() { obj.Properties.Nodes = orig })
		if len(parseVueComponentsProperties(ctx, prop.AsPropertyAssignment().Initializer)) != 1 {
			t.Fatalf("expected only non-empty Child reference")
		}
		return
	}
	t.Fatal("components missing")
}