// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"path/filepath"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
)

func TestIsDefineComponentCall_Guards(t *testing.T) {
	t.Parallel()
	if isDefineComponentCall(nil, nil) || isDefineComponentCallWithOptions(nil, nil, true) {
		t.Fatal("nil ctx/expr")
	}
}

func TestParseVueComponentWithTSGo_NonExportAssignmentAndBadCall(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "plain.ts")
	result, err := parseVueComponentWithTSGo(nil, path, "const c = 1\n")
	if err != nil || result == nil {
		t.Fatalf("plain ts = %#v %v", result, err)
	}

	content := `
import { defineComponent } from 'vue'
const inner = defineComponent({ name: 'Inner' })
export default inner
`
	result, err = parseVueComponentWithTSGo(nil, filepath.Join(t.TempDir(), "indirect.ts"), content)
	if err != nil || result == nil || len(result.componentPropertys) != 0 {
		t.Fatalf("indirect export = %#v %v", result, err)
	}

	bad := `
import { defineComponent } from 'vue'
export default defineComponent()
`
	result, err = parseVueComponentWithTSGo(nil, filepath.Join(t.TempDir(), "noargs.ts"), bad)
	if err != nil || result == nil || len(result.componentPropertys) != 0 {
		t.Fatalf("noargs = %#v %v", result, err)
	}
}

func TestParseVueComponentsProperties_SkipsInvalidEntries(t *testing.T) {
	t.Parallel()
	content := `
import { defineComponent } from 'vue'
import Child from './Child.vue'
import Factory from './Factory'
export default defineComponent({
	components: {
		Child,
		Factory: Factory.build(),
	},
})
`
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "components.ts"), content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	options := call.AsCallExpression().Arguments.Nodes[0]
	for _, prop := range options.AsObjectLiteralExpression().Properties.Nodes {
		if prop != nil && prop.Kind == tsast.KindPropertyAssignment {
			if tsgoPropertyName(ctx, prop.AsPropertyAssignment().Name()) == "components" {
				props := parseVueComponentsProperties(ctx, prop.AsPropertyAssignment().Initializer)
				if len(props) != 1 {
					t.Fatalf("expected only static Child component, got %#v", props)
				}
				return
			}
		}
	}
	t.Fatal("components property not found")
}

func TestParseVueExtendsProperty_NilNodes(t *testing.T) {
	t.Parallel()
	if p, raw := parseVueExtendsProperty(nil, nil, nil); p != nil || raw != "" {
		t.Fatalf("nil extends = %#v %q", p, raw)
	}
}

func TestBuildTSGoPropertyNode_Guards(t *testing.T) {
	t.Parallel()
	if got := buildTSGoPropertyNode(nil, nil, "", ""); got != nil {
		t.Fatalf("nil build = %#v", got)
	}
	if got := tsgoPropertyName(nil, nil); got != "" {
		t.Fatalf("nil property name = %q", got)
	}
	if text, _, _, _, _ := tsgoExtractPropertyStableInfo(nil, nil); text != "" {
		t.Fatal("nil stable info")
	}
}
