// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"path/filepath"
	"strings"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	"github.com/choysum-dev/choysum/internal/parser"
)

func TestCollectUiResourceDecls_RouteParentMenuFatal(t *testing.T) {
	t.Parallel()
	source := `defineRoute('web.route.bad_parent', { parentMenu: 'web.menu.root', meta: { pageTitle: 'X' } })`
	_, issues := collectUiResourceDecls(filepath.Join(t.TempDir(), "bad_parent.ts"), source)
	if len(issues) != 1 || issues[0].Code != parser.UiResourceIssueCodeParentMenuOnlyForMenu {
		t.Fatalf("issues = %#v", issues)
	}
}

func TestCollectUiResourceDecls_ActionActionsIgnored(t *testing.T) {
	t.Parallel()
	source := `defineAction('web.action.with_actions', { title: 'A', actions: ['web.action.other'] })`
	decls, issues := collectUiResourceDecls(filepath.Join(t.TempDir(), "action_actions.ts"), source)
	if len(issues) != 0 || len(decls) != 1 || decls[0].Title != "A" {
		t.Fatalf("decls=%#v issues=%#v", decls, issues)
	}
}

func TestSplitTopLevelJSList_UnterminatedString(t *testing.T) {
	t.Parallel()
	if _, err := splitTopLevelJSList(`'unterminated, 'b'`); err == nil || !strings.Contains(err.Error(), "unterminated") {
		t.Fatalf("err = %v", err)
	}
}

func TestParseRequireObjectLiteral_DuplicateAndUnknownKeys(t *testing.T) {
	t.Parallel()
	if _, err := parseRequireObjectLiteral(`{ model: 'auth.User', model: 'auth.User' }`); err == nil || !strings.Contains(err.Error(), "duplicate") {
		t.Fatalf("duplicate err = %v", err)
	}
	if _, err := parseRequireObjectLiteral(`{ kind: 'rpc', model: 'auth.User', extra: 'x' }`); err == nil || !strings.Contains(err.Error(), "unknown property") {
		t.Fatalf("unknown key err = %v", err)
	}
}

func TestParseVueComponentWithTSGo_ExportLiteralAndAliasedDefineComponent(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "literal_export.ts")
	if result, err := parseVueComponentWithTSGo(nil, path, "export default 1\n"); err != nil || result == nil {
		t.Fatalf("literal export = %#v %v", result, err)
	}
	aliased := `
import { defineComponent as dc } from 'vue'
export default dc({ name: 'Aliased' })
`
	result, err := parseVueComponentWithTSGo(nil, filepath.Join(t.TempDir(), "aliased.ts"), aliased)
	if err != nil || result == nil || len(result.componentPropertys) != 0 {
		t.Fatalf("aliased defineComponent should not match: %#v %v", result, err)
	}
}

func TestIsDefineComponentCallWithOptions_PropertyAccessGuards(t *testing.T) {
	t.Parallel()
	content := `
import * as Vue from 'vue'
export default Vue.notDefineComponent({})
`
	ctx, err := parseTSGoCtx(nil, filepath.Join(t.TempDir(), "not_dc.ts"), content)
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	call := findFirstNodeInSourceFile(ctx.Source, tsast.KindCallExpression)
	expr := call.AsCallExpression().Expression
	if isDefineComponentCallWithOptions(ctx, expr, true) {
		t.Fatal("notDefineComponent must be rejected")
	}
}
