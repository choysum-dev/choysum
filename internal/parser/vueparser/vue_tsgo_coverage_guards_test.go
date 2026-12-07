// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"path/filepath"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
)

func TestIsDefineComponentCallWithOptions_NonVueNamespace(t *testing.T) {
	t.Parallel()
	content := `
import * as NotVue from './notvue'
export default NotVue.defineComponent({ name: 'X' })
`
	ctx, err := parseTSGoCtx(map[string]string{}, filepath.Join(t.TempDir(), "notvue.ts"), content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	expr := call.AsCallExpression().Expression
	if isDefineComponentCallWithOptions(ctx, expr, true) {
		t.Fatal("non-vue namespace should be rejected")
	}
}
