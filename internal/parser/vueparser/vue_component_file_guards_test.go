// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"path/filepath"
	"strings"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
)

func TestParseVueComponentWithTSGo_EmptyAndNonObjectOptions(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "empty.ts")
	if result, err := parseVueComponentWithTSGo(nil, path, "  \n"); err != nil || result == nil {
		t.Fatalf("empty script = %#v %v", result, err)
	}
	content := `
import { defineComponent } from 'vue'
export default defineComponent(123)
`
	result, err := parseVueComponentWithTSGo(nil, filepath.Join(t.TempDir(), "bad.ts"), content)
	if err != nil || result == nil || len(result.componentPropertys) != 0 {
		t.Fatalf("non-object options = %#v %v", result, err)
	}
}

func TestIsDefineComponentCall_RejectsUnknownImport(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "other.ts")
	content := `
import { ref } from 'vue'
export default ref(0)
`
	ctx, err := parseTSGoCtx(nil, path, content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	expr := call.AsCallExpression().Expression
	if isDefineComponentCall(ctx, expr) || isDefineComponentCallWithOptions(ctx, expr, true) {
		t.Fatal("ref() must not be treated as defineComponent")
	}
}

func TestParseVueExtendsProperty_RejectsNonDefaultReference(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "extends.ts")
	content := `
import { defineComponent } from 'vue'
import { NamedBase } from './base'
export default defineComponent({ extends: NamedBase })
`
	result, err := parseVueComponentWithTSGo(nil, path, content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	if result == nil || result.extendsProperty != nil {
		t.Fatalf("non-default extends should be ignored: %#v", result)
	}
}

func TestVueFileParser_ScriptNameOverrideAndInvalidVue(t *testing.T) {
	t.Parallel()
	runtimeScope := newVueParserTestScope()
	p := NewVueParser(runtimeScope, nil)
	path := "/virtual/modules/auth/web/views/Named.vue"
	content := `<template><div/></template>
<script _name="OverrideName">
import { defineComponent } from 'vue'
export default defineComponent({})
</script>`
	result, err := p.Parse(nil, path, content)
	if err != nil {
		t.Fatalf("parse vue: %v", err)
	}
	if result == nil || result.VueComponent == nil || result.VueComponent.Name != "OverrideName" {
		t.Fatalf("component = %#v", result)
	}

	_, err = p.Parse(nil, "/virtual/modules/auth/web/views/Broken.vue", `<template><div/></template>`)
	if err == nil || !strings.Contains(err.Error(), "script") {
		t.Fatalf("missing script error = %v", err)
	}
}
