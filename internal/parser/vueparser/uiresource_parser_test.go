// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"errors"
	"os"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	tscore "github.com/buke/typescript-go-internal/v7/pkg/core"
	tsparser "github.com/buke/typescript-go-internal/v7/pkg/parser"
	tspath "github.com/buke/typescript-go-internal/v7/pkg/tspath"
	"github.com/choysum-dev/choysum/internal/parser"
	"path/filepath"
	"strings"
	"testing"
)

func TestCollectUiResourceDeclsParsesRoutesMenusActionsAndModelActions(t *testing.T) {
	sourcePath := filepath.Join(t.TempDir(), "ui_resources.ts")
	source := `
defineRoute('auth.route.user_list', {
	sequence: 7,
	requires: [{ model: 'auth.User', method: 'Browse' }],
	actions: ['auth.action.user_create'],
	path: '/users',
	defaultRoles: ['admin', "manager"],
	override: true,
	meta: { pageTitle: 'Users', requiresAuth: true, pageKind: 'collection', model: 'auth.User' },
})

defineMenu('auth.menu.management', {
	title: 'Management',
	parentMenu: 'auth.menu.root',
})

defineAction('Auth.Action.BadCase', {
	title: 'Legacy Action',
	parentMenu: 'auth.menu.root',
})

defineRoute('auth.route.public_page', {
	actions: ['auth.action.should_fail'],
	meta: { requiresAuth: false },
})

defineModelActions('auth.User', {
	entityTitle: 'User',
	titles: { create: 'Create User', edit: 'Edit User' },
	exclude: ['delete', 'copy'],
})
`

	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(decls) != 6 {
		t.Fatalf("collectUiResourceDecls() decl count = %d, want 6", len(decls))
	}

	declByID := make(map[string]*parser.UiResourceDecl, len(decls))
	for _, decl := range decls {
		declByID[decl.ID] = decl
	}

	route := declByID["auth.route.user_list"]
	if route == nil {
		t.Fatalf("expected route declaration, got %#v", declByID)
	}
	if route.Type != parser.UiResourceTypeRoute || route.Title != "Users" || route.Sequence != 7 {
		t.Fatalf("unexpected route declaration: %#v", route)
	}
	if len(route.Requires) != 1 || route.Requires[0] != "rpc:/auth.User/Browse" {
		t.Fatalf("unexpected route requires: %#v", route.Requires)
	}
	if len(route.Actions) != 1 || route.Actions[0] != "auth.action.user_create" {
		t.Fatalf("unexpected route actions: %#v", route.Actions)
	}
	if route.Path != "/users" || !route.Override {
		t.Fatalf("unexpected route path/override: %#v", route)
	}
	if route.PageKind != "collection" || route.Model != "auth.User" {
		t.Fatalf("unexpected route pageKind/model: %#v", route)
	}
	if len(route.DefaultRoles) != 2 || route.DefaultRoles[0] != "admin" || route.DefaultRoles[1] != "manager" {
		t.Fatalf("unexpected route default roles: %#v", route.DefaultRoles)
	}

	menu := declByID["auth.menu.management"]
	if menu == nil || menu.Type != parser.UiResourceTypeMenu || menu.ParentMenu != "auth.menu.root" {
		t.Fatalf("unexpected menu declaration: %#v", menu)
	}

	action := declByID["Auth.Action.BadCase"]
	if action == nil || action.Type != parser.UiResourceTypeAction || action.Title != "Legacy Action" {
		t.Fatalf("unexpected action declaration: %#v", action)
	}

	createAction := declByID["auth.action.user_create"]
	if createAction == nil || createAction.Title != "Create User" {
		t.Fatalf("unexpected create model action: %#v", createAction)
	}
	if len(createAction.Requires) != 1 || createAction.Requires[0] != "rpc:/auth.User/Create" {
		t.Fatalf("unexpected create model action requires: %#v", createAction.Requires)
	}

	editAction := declByID["auth.action.user_edit"]
	if editAction == nil || editAction.Title != "Edit User" {
		t.Fatalf("unexpected edit model action: %#v", editAction)
	}
	if len(editAction.Requires) != 1 || editAction.Requires[0] != "rpc:/auth.User/UpdateById" {
		t.Fatalf("unexpected edit model action requires: %#v", editAction.Requires)
	}
	if declByID["auth.action.user_delete"] != nil || declByID["auth.action.user_copy"] != nil {
		t.Fatalf("exclude should skip delete/copy model actions: %#v", declByID)
	}
	restoreAction := declByID["auth.action.user_restore"]
	if restoreAction == nil || restoreAction.Title != "Restore User" {
		t.Fatalf("unexpected restore model action: %#v", restoreAction)
	}
	if len(restoreAction.Requires) != 2 || restoreAction.Requires[0] != "rpc:/auth.User/Restore" || restoreAction.Requires[1] != "rpc:/auth.User/RestoreById" {
		t.Fatalf("unexpected restore model action requires: %#v", restoreAction.Requires)
	}

	issueCodes := make(map[parser.UiResourceIssueCode]int, len(issues))
	for _, issue := range issues {
		issueCodes[issue.Code]++
	}
	if issueCodes[parser.UiResourceIssueCodeDeclIDNamingSuggested] != 1 {
		t.Fatalf("expected naming warning, got %#v", issues)
	}
	if issueCodes[parser.UiResourceIssueCodeParentMenuOnlyForMenu] != 1 {
		t.Fatalf("expected parentMenu fatal issue, got %#v", issues)
	}
	if issueCodes[parser.UiResourceIssueCodePublicRouteHasActions] != 1 {
		t.Fatalf("expected public route fatal issue, got %#v", issues)
	}
}

func TestCollectUiResourceDeclsParsesModelActionEntityTitleTermReference(t *testing.T) {
	sourcePath := filepath.Join("modules", "base", "web", "views", "CountryListView.vue")
	source := `
import { createTranslate } from '@/web/web/i18n';
import { defineModelActions } from '@/core/web/resource';

const { _lt } = createTranslate('base', { scope: 'web/views/CountryListView' });
const countryActions = defineModelActions('base.Country', { entityTitle: _lt('Country') });
`

	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(issues) > 0 {
		t.Fatalf("collectUiResourceDecls() issues = %#v", issues)
	}

	declByID := make(map[string]*parser.UiResourceDecl, len(decls))
	for _, decl := range decls {
		declByID[decl.ID] = decl
	}

	createAction := declByID["base.action.country_create"]
	if createAction == nil {
		t.Fatalf("expected create action decl, got %#v", declByID)
	}
	if createAction.Title != "Create Country" {
		t.Fatalf("unexpected synthesized title: %q", createAction.Title)
	}
	if createAction.TitleText == nil || createAction.TitleText.Src != "Create Country" {
		t.Fatalf("unexpected titleText: %#v", createAction.TitleText)
	}
	if createAction.TitleText.Module != "base" || createAction.TitleText.Scope != "web/views/CountryListView" {
		t.Fatalf("unexpected titleText metadata: %#v", createAction.TitleText)
	}
}

func TestCollectUiResourceDeclsMetaResourceContractOverridesLegacyFields(t *testing.T) {
	sourcePath := filepath.Join(t.TempDir(), "ui_resources_meta_contract.ts")
	source := `
defineRoute('auth.route.user_list', {
	title: 'Legacy Users',
	sequence: 7,
	requires: [{ model: 'auth.User', method: 'Browse' }],
	defaultRoles: ['legacy.user'],
	actions: ['auth.action.legacy'],
	path: '/legacy/users',
	meta: {
		pageTitle: 'Users',
		resource: {
			title: 'Contract Users',
			sequence: 30,
			requires: [{ model: 'auth.User' }, { model: 'auth.User' }, { model: 'auth.User', method: 'Browse' }],
			defaultRoles: ['base.user', ' base.user ', 'admin'],
			actions: ['auth.action.user_export', ' auth.action.user_export '],
			path: '/auth/users',
			override: true,
		},
	},
})

defineMenu('auth.menu.user_list', {
	title: 'Legacy Menu',
	meta: {
		resource: {
			title: 'Users Menu',
			path: '/auth/users',
			parentMenu: 'auth.menu.root',
			defaultRoles: ['base.user', 'base.user'],
			requires: [{ model: 'auth.User' }, { model: 'auth.User' }],
		},
	},
})
`

	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(issues) != 0 {
		t.Fatalf("collectUiResourceDecls() issues = %#v", issues)
	}
	if len(decls) != 2 {
		t.Fatalf("collectUiResourceDecls() decl count = %d, want 2", len(decls))
	}

	declByID := make(map[string]*parser.UiResourceDecl, len(decls))
	for _, decl := range decls {
		declByID[decl.ID] = decl
	}

	route := declByID["auth.route.user_list"]
	if route == nil {
		t.Fatalf("expected route declaration, got %#v", declByID)
	}
	if route.Title != "Contract Users" || route.Sequence != 30 || route.Path != "/auth/users" || !route.Override {
		t.Fatalf("unexpected route contract projection: %#v", route)
	}
	if !equalTrimmedStringsForTest(route.Requires, []string{"rpc:/auth.User/*", "rpc:/auth.User/Browse"}) {
		t.Fatalf("unexpected route requires: %#v", route.Requires)
	}
	if !equalTrimmedStringsForTest(route.DefaultRoles, []string{"base.user", "admin"}) {
		t.Fatalf("unexpected route defaultRoles: %#v", route.DefaultRoles)
	}
	if !equalTrimmedStringsForTest(route.Actions, []string{"auth.action.user_export"}) {
		t.Fatalf("unexpected route actions: %#v", route.Actions)
	}

	menu := declByID["auth.menu.user_list"]
	if menu == nil {
		t.Fatalf("expected menu declaration, got %#v", declByID)
	}
	if menu.Title != "Users Menu" || menu.Path != "/auth/users" || menu.ParentMenu != "auth.menu.root" {
		t.Fatalf("unexpected menu contract projection: %#v", menu)
	}
	if !equalTrimmedStringsForTest(menu.DefaultRoles, []string{"base.user"}) {
		t.Fatalf("unexpected menu defaultRoles: %#v", menu.DefaultRoles)
	}
	if !equalTrimmedStringsForTest(menu.Requires, []string{"rpc:/auth.User/*"}) {
		t.Fatalf("unexpected menu requires: %#v", menu.Requires)
	}
}

func TestCollectUiResourceDeclsReportsLiteralValidationIssues(t *testing.T) {
	sourcePath := filepath.Join(t.TempDir(), "invalid_ui_resources.ts")
	source := `
const dynamicAction = 'auth.action.dynamic'
const someModel = 'auth.User'
const roleList = ['admin']
const entityTitle = 'User'
const modelRef = 'auth.User'

defineRoute('auth.route.invalid', {
	sequence: -3,
	actions: ['auth.action.good', dynamicAction],
	requires: [{ model: someModel }],
	defaultRoles: roleList,
	meta: { pageTitle: 'Fallback title' },
})

defineModelActions(modelRef, {})
defineModelActions('authonly', {})
defineModelActions('.User', {})
defineModelActions('auth.User', {
	entityTitle: entityTitle,
	titles: ['bad'],
})
`

	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(decls) != 6 {
		t.Fatalf("collectUiResourceDecls() decl count = %d, want 6", len(decls))
	}

	var invalidRoute *parser.UiResourceDecl
	for _, decl := range decls {
		if decl.ID == "auth.route.invalid" {
			invalidRoute = decl
			break
		}
	}
	if invalidRoute == nil {
		t.Fatalf("expected invalid route declaration, got %#v", decls)
	}
	if invalidRoute.Sequence != -3 || invalidRoute.Title != "Fallback title" {
		t.Fatalf("unexpected invalid route fields: %#v", invalidRoute)
	}

	issueCodes := make(map[parser.UiResourceIssueCode]int, len(issues))
	for _, issue := range issues {
		issueCodes[issue.Code]++
	}
	if issueCodes[parser.UiResourceIssueCodeRouteActionEntryNotLiteral] != 1 {
		t.Fatalf("expected route action entry fatal issue, got %#v", issues)
	}
	if issueCodes[parser.UiResourceIssueCodeDeclRequiresNotLiteral] != 1 {
		t.Fatalf("expected requires fatal issue, got %#v", issues)
	}
	if issueCodes[parser.UiResourceIssueCodeDeclDefaultRolesNotLiteral] != 1 {
		t.Fatalf("expected defaultRoles fatal issue, got %#v", issues)
	}
	if issueCodes[parser.UiResourceIssueCodeModelIDNotLiteral] != 1 {
		t.Fatalf("expected model id literal issue, got %#v", issues)
	}
	if issueCodes[parser.UiResourceIssueCodeModelIDInvalidFormat] != 1 {
		t.Fatalf("expected model id format issue, got %#v", issues)
	}
	if issueCodes[parser.UiResourceIssueCodeModelIDEmptySegment] != 1 {
		t.Fatalf("expected model id empty segment issue, got %#v", issues)
	}
	if issueCodes[parser.UiResourceIssueCodeModelActionEntityTitleNotLiteral] != 1 {
		t.Fatalf("expected entityTitle literal issue, got %#v", issues)
	}
	if issueCodes[parser.UiResourceIssueCodeModelActionTitlesInvalid] != 1 {
		t.Fatalf("expected titles invalid issue, got %#v", issues)
	}
}

func TestUiResourceHelperFunctions(t *testing.T) {
	if titles, _, err := parseStrictModelActionTitlesProperty(`titles: { create: 'Create', edit: "Edit" }`, "base", nil); err != nil || titles["create"] != "Create" || titles["edit"] != "Edit" {
		t.Fatalf("parseStrictModelActionTitlesProperty() = %#v, %v", titles, err)
	}
	if _, _, err := parseStrictModelActionTitlesProperty(`titles: { create: foo }`, "base", nil); err == nil {
		t.Fatal("expected parseStrictModelActionTitlesProperty() to reject non-literal value")
	}

	if values, err := parseStrictStringArrayProperty(`actions: ['a', "b"]`); err != nil || len(values) != 2 || values[0] != "a" || values[1] != "b" {
		t.Fatalf("parseStrictStringArrayProperty() = %#v, %v", values, err)
	}
	if values, err := parseStrictStringArrayProperty(`actions: ['a', ' a ', 'b', '']`); err != nil || len(values) != 2 || values[0] != "a" || values[1] != "b" {
		t.Fatalf("parseStrictStringArrayProperty() normalized = %#v, %v", values, err)
	}
	if _, err := parseStrictStringArrayProperty(`actions: ['a', dynamicAction]`); err == nil {
		t.Fatal("expected parseStrictStringArrayProperty() to reject dynamic entries")
	}

	if requires, err := parseStrictRequiresProperty(`requires: [{ model: 'auth.User' }, { model: 'auth.User', method: 'Browse' }]`); err != nil || len(requires) != 2 || requires[0] != "rpc:/auth.User/*" || requires[1] != "rpc:/auth.User/Browse" {
		t.Fatalf("parseStrictRequiresProperty() = %#v, %v", requires, err)
	}
	if requires, err := parseStrictRequiresProperty(`requires: [{ model: 'auth.User' }, { model: 'auth.User' }, { model: 'auth.User', method: 'Browse' }]`); err != nil || len(requires) != 2 || requires[0] != "rpc:/auth.User/*" || requires[1] != "rpc:/auth.User/Browse" {
		t.Fatalf("parseStrictRequiresProperty() dedupe = %#v, %v", requires, err)
	}
	if _, err := parseStrictRequiresProperty(`requires: [{ model: ref }]`); err == nil {
		t.Fatal("expected parseStrictRequiresProperty() to reject non-literal model")
	}

	parts, err := splitTopLevelJSList(`{ model: 'auth.User', method: 'Browse' }, ['x', 'y'], 'tail'`)
	if err != nil || len(parts) != 3 {
		t.Fatalf("splitTopLevelJSList() = %#v, %v", parts, err)
	}
	if _, err := splitTopLevelJSList(`'unterminated`); err == nil {
		t.Fatal("expected splitTopLevelJSList() to reject unterminated strings")
	}

	if got := parseFirstQuotedString(`title: "Users"`); got != "Users" {
		t.Fatalf("parseFirstQuotedString() = %q", got)
	}
	quoted := parseQuotedStrings(`['alpha', "beta"]`)
	if len(quoted) != 2 || quoted[0] != "alpha" || quoted[1] != "beta" {
		t.Fatalf("parseQuotedStrings() = %#v", quoted)
	}
	if value, ok := parseNumericFromText(`sequence: -12`); !ok || value != -12 {
		t.Fatalf("parseNumericFromText() = %d, %v", value, ok)
	}
	if value, err := parseJSStringLiteral(`'line\nfeed'`); err != nil || value != "line\nfeed" {
		t.Fatalf("parseJSStringLiteral() = %q, %v", value, err)
	}
	if got := parseNamedQuotedString(`meta: { pageTitle: 'Users' }`, "pageTitle"); got != "Users" {
		t.Fatalf("parseNamedQuotedString() = %q", got)
	}

	if got := resolveModelActionTitle("delete", "User", map[string]string{}); got != "Delete User" {
		t.Fatalf("resolveModelActionTitle() = %q", got)
	}
	if got := resolveModelActionTitle("edit", "User", map[string]string{"edit": "Edit User"}); got != "Edit User" {
		t.Fatalf("resolveModelActionTitle() override = %q", got)
	}
	if requires := requiresForModelAction("auth", "User", "copy"); requires != nil {
		t.Fatalf("requiresForModelAction(copy) = %#v, want nil", requires)
	}
	if requires := requiresForModelAction("auth", "User", "create"); len(requires) != 1 || requires[0] != "rpc:/auth.User/Create" {
		t.Fatalf("requiresForModelAction(create) = %#v", requires)
	}
	if requires := requiresForModelAction("auth", "User", "edit"); len(requires) != 1 || requires[0] != "rpc:/auth.User/UpdateById" {
		t.Fatalf("requiresForModelAction(edit) = %#v", requires)
	}
	if requires := requiresForModelAction("auth", "User", "delete"); len(requires) != 2 || requires[0] != "rpc:/auth.User/Delete" || requires[1] != "rpc:/auth.User/DeleteById" {
		t.Fatalf("requiresForModelAction(delete) = %#v", requires)
	}
	if requires := requiresForModelAction("auth", "User", "restore"); len(requires) != 2 || requires[0] != "rpc:/auth.User/Restore" || requires[1] != "rpc:/auth.User/RestoreById" {
		t.Fatalf("requiresForModelAction(restore) = %#v", requires)
	}

	if got := uiTypeByFactory("defineMenu"); got != parser.UiResourceTypeMenu {
		t.Fatalf("uiTypeByFactory() = %q", got)
	}
	if !recommendedSegment("user_list") || recommendedSegment("UserList") {
		t.Fatalf("recommendedSegment() returned unexpected values")
	}
	if issue := buildUiResourceIDNamingIssue("defineRoute", "auth.route.user_list", "ui.ts", 1, 1); issue != nil {
		t.Fatalf("expected recommended route id to have no warning, got %#v", issue)
	}
	if issue := buildUiResourceIDNamingIssue("defineAction", "Auth.Action.BadCase", "ui.ts", 2, 3); issue == nil || issue.Code != parser.UiResourceIssueCodeDeclIDNamingSuggested {
		t.Fatalf("expected naming warning, got %#v", issue)
	}

	if line, column := lineColumnForOffset("a\nxyz", 4); line != 2 || column != 3 {
		t.Fatalf("lineColumnForOffset() = %d:%d, want 2:3", line, column)
	}
	if !isASCIISpace('\n') || isASCIISpace('x') {
		t.Fatalf("isASCIISpace() returned unexpected values")
	}
}

func equalTrimmedStringsForTest(a []string, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if strings.TrimSpace(a[i]) != strings.TrimSpace(b[i]) {
			return false
		}
	}
	return true
}

func TestUiParseCtxNodeHelpers(t *testing.T) {
	source := `
const literalID = 'auth.route.sample'
const shorthand = 'ignored'
const direct = {
	"title": 'Hello',
	shorthand,
	exclude: ['edit', 'delete'],
}
const wrapped = ({ path: '/users' })
const ignored = helper({ title: 'Ignored' })
`

	ctx := newUIParseCtxForTest(t, source)
	stringNode := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindStringLiteral)
	if got := ctx.parseStringLiteral(stringNode); got != "auth.route.sample" {
		t.Fatalf("parseStringLiteral() = %q", got)
	}

	objectLiterals := findNodesInSourceFileByKind(ctx.sourceFile, tsast.KindObjectLiteralExpression)
	if len(objectLiterals) < 3 {
		t.Fatalf("expected at least 3 object literals, got %d", len(objectLiterals))
	}
	directObject := objectLiterals[0]
	wrappedObject := objectLiterals[1]

	var titleProperty *tsast.Node
	var shorthandProperty *tsast.Node
	for _, property := range directObject.AsObjectLiteralExpression().Properties.Nodes {
		switch ctx.literalPropertyName(property) {
		case "title":
			titleProperty = property
		case "shorthand":
			shorthandProperty = property
		}
	}
	if titleProperty == nil || shorthandProperty == nil {
		t.Fatalf("expected title and shorthand properties, got %#v", directObject.AsObjectLiteralExpression().Properties.Nodes)
	}
	if got := ctx.literalPropertyName(titleProperty); got != "title" {
		t.Fatalf("literalPropertyName(title) = %q", got)
	}
	if got := ctx.literalPropertyName(shorthandProperty); got != "shorthand" {
		t.Fatalf("literalPropertyName(shorthand) = %q", got)
	}
	if excludes := ctx.parseExcludeMap(directObject); !excludes["edit"] || !excludes["delete"] {
		t.Fatalf("parseExcludeMap() = %#v", excludes)
	}
	if got := ctx.nodeText(titleProperty); got == "" {
		t.Fatal("nodeText() returned empty text for title property")
	}

	if got := ctx.toObjectLiteral(directObject); got != directObject {
		t.Fatalf("toObjectLiteral(direct) = %#v, want same node", got)
	}
	if got := ctx.toObjectLiteral(wrappedObject.Parent); got != wrappedObject {
		t.Fatalf("toObjectLiteral(wrapped parent) = %#v, want wrapped object", got)
	}
	callNode := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	if got := ctx.toObjectLiteral(callNode); got != nil {
		t.Fatalf("toObjectLiteral(call) = %#v, want nil", got)
	}
	if ctx.nodeText(&tsast.Node{}) != "" {
		t.Fatal("nodeText() should return empty for invalid positions")
	}
	if line, column := lineColumnForOffset(source, -1); line != 1 || column != 1 {
		t.Fatalf("lineColumnForOffset(-1) = %d:%d", line, column)
	}
}

func newUIParseCtxForTest(t *testing.T, source string) *uiParseCtx {
	t.Helper()
	path := filepath.Join(t.TempDir(), "sample.ts")
	rooted := tspath.RootedFilePathFromAbsolute(path)
	sourceFile := tsparser.ParseSourceFile(tsast.SourceFileParseOptions{
		FileName: rooted,
		PathKey:  tspath.CaseSensitive.PathKey(rooted.AsPath()),
	}, source, tscore.ScriptKindTS)
	return &uiParseCtx{
		sourcePath: path,
		source:     source,
		sourceFile: sourceFile,
	}
}

func findFirstNodeInSourceFile(sourceFile *tsast.SourceFile, kind tsast.Kind) *tsast.Node {
	for _, stmt := range sourceFile.Statements.Nodes {
		if found := findFirstNodeByKind(stmt, kind); found != nil {
			return found
		}
	}
	return nil
}

func findNodesInSourceFileByKind(sourceFile *tsast.SourceFile, kind tsast.Kind) []*tsast.Node {
	result := make([]*tsast.Node, 0)
	for _, stmt := range sourceFile.Statements.Nodes {
		appendNodesByKind(stmt, kind, &result)
	}
	return result
}

func findFirstNodeByKind(node *tsast.Node, kind tsast.Kind) *tsast.Node {
	if node == nil {
		return nil
	}
	if node.Kind == kind {
		return node
	}
	var found *tsast.Node
	node.ForEachChild(func(child *tsast.Node) bool {
		found = findFirstNodeByKind(child, kind)
		return found != nil
	})
	return found
}

func appendNodesByKind(node *tsast.Node, kind tsast.Kind, result *[]*tsast.Node) {
	if node == nil {
		return
	}
	if node.Kind == kind {
		*result = append(*result, node)
	}
	node.ForEachChild(func(child *tsast.Node) bool {
		appendNodesByKind(child, kind, result)
		return false
	})
}

func TestParseRequireObjectLiteral_Residuals(t *testing.T) {
	t.Parallel()

	got, err := parseRequireObjectLiteral(`{ model: 'auth.User' }`)
	if err != nil {
		t.Fatalf("default method: %v", err)
	}
	if got != "rpc:/auth.User/*" {
		t.Fatalf("default method = %q", got)
	}

	got, err = parseRequireObjectLiteral(`{ kind: 'rpc', model: "base.Partner", method: "Browse" }`)
	if err != nil {
		t.Fatalf("kind+method: %v", err)
	}
	if got != "rpc:/base.Partner/Browse" {
		t.Fatalf("kind+method = %q", got)
	}

	cases := []struct {
		in   string
		want string
	}{
		{`{ model: 'auth.User', model: 'dup' }`, "duplicate property"},
		{`{ unknown: 'x', model: 'auth.User' }`, "unknown property"},
		{`{ model: auth.User }`, "string literal"},
		{`{ kind: 'http', model: 'auth.User' }`, `must be "rpc"`},
		{`{ kind: '', model: 'auth.User' }`, "must not be empty"},
		{`{ method: 'Browse' }`, "missing required property"},
		{`{ model: 'auth.User', method: '' }`, "must not be empty"},
		{`{ "model": "auth.User", method: "Search" }`, ""},
		{`{ model: 'auth.User',`, "non-object"},
	}
	for _, tc := range cases {
		got, err := parseRequireObjectLiteral(tc.in)
		if tc.want == "" {
			if err != nil || got != "rpc:/auth.User/Search" {
				t.Fatalf("quoted key in=%q got=%q err=%v", tc.in, got, err)
			}
			continue
		}
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("in=%q err=%v want substring %q", tc.in, err, tc.want)
		}
	}
}

func TestSplitTopLevelJSList_TrailingCommaResidual(t *testing.T) {
	t.Parallel()
	items, err := splitTopLevelJSList(`'a', 'b',`)
	if err != nil {
		t.Fatalf("trailing comma should be accepted: %v", err)
	}
	if len(items) != 2 || items[0] != `'a'` || items[1] != `'b'` {
		t.Fatalf("items = %#v", items)
	}
	if _, err := splitTopLevelJSList(`'unterminated`); err == nil || !strings.Contains(err.Error(), "unterminated") {
		t.Fatalf("unterminated err = %v", err)
	}
}

func TestParseNamedQuotedStringAndASCIISpace_Residuals(t *testing.T) {
	t.Parallel()
	if got := parseNamedQuotedString(`pageTitle: "Home"`, "pageTitle"); got != "Home" {
		t.Fatalf("named = %q", got)
	}
	if got := parseNamedQuotedString(`title : 'X'`, "missing"); got != "" {
		t.Fatalf("missing name = %q", got)
	}
	if !isASCIISpace(' ') || !isASCIISpace('\t') || isASCIISpace('a') {
		t.Fatal("isASCIISpace table failed")
	}
}

func TestCollectUiResourceDecls_Residuals(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "routes.ts")
	source := `
defineRoute('web.route.authed', {
	path: '/authed',
	component: './Authed.vue',
	requires: [
		{ model: 'auth.User', method: 'Browse' },
		{ kind: 'rpc', model: 'base.Partner' },
	],
	meta: { pageTitle: 'Authed' },
})

defineMenu('web.menu.broken', {
	name: 'Broken',
	requires: [{ model: auth.User }],
})

defineAction('web.action.ok', {
	name: 'Ok',
	requires: [{ model: 'auth.User', method: 'Create' }],
})
`
	decls, issues := collectUiResourceDecls(sourcePath, source)
	byID := map[string]*parser.UiResourceDecl{}
	for _, d := range decls {
		byID[d.ID] = d
	}
	route, ok := byID["web.route.authed"]
	if !ok {
		t.Fatalf("missing route decl in %#v", decls)
	}
	if route.Title != "Authed" {
		t.Fatalf("route title = %q", route.Title)
	}
	if len(route.Requires) != 2 {
		t.Fatalf("route requires = %#v", route.Requires)
	}
	if route.Requires[0] != "rpc:/auth.User/Browse" || route.Requires[1] != "rpc:/base.Partner/*" {
		t.Fatalf("route requires values = %#v", route.Requires)
	}
	action, ok := byID["web.action.ok"]
	if !ok {
		t.Fatalf("missing action decl in %#v", decls)
	}
	if len(action.Requires) != 1 || action.Requires[0] != "rpc:/auth.User/Create" {
		t.Fatalf("action requires = %#v", action.Requires)
	}
	menu, ok := byID["web.menu.broken"]
	if !ok {
		t.Fatalf("missing broken menu decl in %#v", decls)
	}
	if len(menu.Requires) != 0 {
		t.Fatalf("malformed menu require must not be retained, got %#v", menu.Requires)
	}
	foundBrokenRequireIssue := false
	for _, issue := range issues {
		if issue.Code == parser.UiResourceIssueCodeDeclRequiresNotLiteral && issue.ResourceID == "web.menu.broken" {
			foundBrokenRequireIssue = true
			break
		}
	}
	if !foundBrokenRequireIssue {
		t.Fatalf("expected DeclRequiresNotLiteral on web.menu.broken, got %#v", issues)
	}
}

func TestParseVueComponentWithTSGo_Residuals(t *testing.T) {
	t.Parallel()
	path := filepath.Join(t.TempDir(), "empty.ts")
	result, err := parseVueComponentWithTSGo(nil, path, "export const x = 1\n")
	if err != nil {
		t.Fatalf("no defineComponent should not error: %v", err)
	}
	if result == nil || result.extendsProperty != nil || len(result.componentPropertys) != 0 {
		t.Fatalf("empty component result = %#v", result)
	}

	path = filepath.Join(t.TempDir(), "props_only.ts")
	content := `
import { defineComponent } from 'vue'
export default defineComponent({
  name: 'PropsOnly',
  props: {
    title: { type: String, required: true },
  },
})
`
	result, err = parseVueComponentWithTSGo(nil, path, content)
	if err != nil {
		t.Fatalf("props-only: %v", err)
	}
	if result == nil || result.extendsProperty != nil {
		t.Fatalf("props-only should have no extends, got %#v", result)
	}
}

func TestRecommendedSegmentAndQuotedStringResiduals(t *testing.T) {
	t.Parallel()
	if recommendedSegment("") {
		t.Fatal("empty segment must be false")
	}
	if recommendedSegment("9bad") || recommendedSegment("HasCaps") || !recommendedSegment("ok_name") {
		t.Fatal("recommendedSegment table failed")
	}
	if got := parseFirstQuotedString(`title: 'Users'`); got != "Users" {
		t.Fatalf("single-quoted = %q", got)
	}
	if got := parseFirstQuotedString(`no quotes here`); got != "" {
		t.Fatalf("missing quotes = %q", got)
	}
}

func TestParseNumericFromTextResiduals(t *testing.T) {
	t.Parallel()
	if _, ok := parseNumericFromText(""); ok {
		t.Fatal("empty should fail")
	}
	if _, ok := parseNumericFromText("sequence"); ok {
		t.Fatal("missing number should fail")
	}
	if v, ok := parseNumericFromText("sequence: -12"); !ok || v != -12 {
		t.Fatalf("negative = %d ok=%v", v, ok)
	}
}

func TestParseRequireObjectLiteralResiduals(t *testing.T) {
	t.Parallel()
	if _, err := parseRequireObjectLiteral("not-object"); err == nil || !strings.Contains(err.Error(), "non-object") {
		t.Fatalf("non-object err = %v", err)
	}
	if _, err := parseRequireObjectLiteral("{}"); err == nil || !strings.Contains(err.Error(), "empty object") {
		t.Fatalf("empty object err = %v", err)
	}
	got, err := parseRequireObjectLiteral(`{ model: 'auth.User', method: 'Search' }`)
	if err != nil {
		t.Fatalf("valid require: %v", err)
	}
	if got != "rpc:/auth.User/Search" {
		t.Fatalf("parsed require = %q, want rpc:/auth.User/Search", got)
	}
}

func TestCollectUiResourceDecls_NonObjectRequires(t *testing.T) {
	t.Parallel()
	sourcePath := filepath.Join(t.TempDir(), "bad_require.ts")
	source := `
defineRoute('web.route.bad_require', {
	path: '/x',
	component: './X.vue',
	requires: 'not-an-object',
	meta: { pageTitle: 'X' },
})
`
	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(decls) != 1 || decls[0].ID != "web.route.bad_require" {
		t.Fatalf("decls=%#v", decls)
	}
	if len(decls[0].Requires) != 0 {
		t.Fatalf("requires should stay empty on parse failure, got %#v", decls[0].Requires)
	}
	if len(issues) != 1 || issues[0].Code != parser.UiResourceIssueCodeDeclRequiresNotLiteral {
		t.Fatalf("issues=%#v", issues)
	}
	if !strings.Contains(issues[0].Message, "requires must be an object-literal array") {
		t.Fatalf("issue message=%q", issues[0].Message)
	}
}

func TestLiteralPropertyNameNil(t *testing.T) {
	t.Parallel()
	ctx := &uiParseCtx{}
	if got := ctx.literalPropertyName(nil); got != "" {
		t.Fatalf("nil property = %q", got)
	}
}

func TestCollectUiResourceDecls_AbsPathAndCallSeams(t *testing.T) {
	prevAbs := uiResourceAbsPathFn
	prevCall := uiResourceCallExpressionFn
	t.Cleanup(func() {
		uiResourceAbsPathFn = prevAbs
		uiResourceCallExpressionFn = prevCall
	})
	uiResourceAbsPathFn = func(string) (string, error) { return "", errors.New("abs failed") }
	if decls, issues := collectUiResourceDecls("rel/routes.ts", "defineRoute('web.route.x', {})\n"); decls != nil || issues != nil {
		t.Fatalf("abs error = decls%#v issues%#v", decls, issues)
	}

	uiResourceAbsPathFn = prevAbs
	uiResourceCallExpressionFn = func(*tsast.Node) *tsast.CallExpression { return nil }
	sourcePath := filepath.Join(t.TempDir(), "nil_call.ts")
	decls, issues := collectUiResourceDecls(sourcePath, "defineRoute('web.route.x', {})\n")
	if len(decls) != 0 || len(issues) != 0 {
		t.Fatalf("nil call expr = decls%#v issues%#v", decls, issues)
	}
}

func TestParseUiResourceCall_FallbackIssuePosition(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.pos', { meta: { pageTitle: 'X' } })`)
	call := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	prev := uiResourceNodeTextFn
	t.Cleanup(func() { uiResourceNodeTextFn = prev })
	uiResourceNodeTextFn = func(c *uiParseCtx, node *tsast.Node) (string, bool) {
		if node != nil && node.Kind == tsast.KindCallExpression {
			return "", true
		}
		return c.source[node.Pos():node.End()], true
	}
	decls, issues, _, recognized := ctx.parseUiResourceCall(call, "")
	if !recognized || len(decls) != 1 || len(issues) != 0 {
		t.Fatalf("decls=%#v issues=%#v recognized=%v", decls, issues, recognized)
	}
}

func TestParseModelActionDisplayOptions_TermReferenceTitles(t *testing.T) {
	source := `
const { _lt: titleLt } = createTranslate('auth', { scope: 'web/page' })
defineModelActions('auth.User', {
	entityTitle: 'User',
	titles: { create: titleLt('Create User') },
})
`
	sourcePath := filepath.Join("modules", "auth", "web", "model_titles.ts")
	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(issues) != 0 || len(decls) == 0 {
		t.Fatalf("decls=%#v issues=%#v", decls, issues)
	}
	var createDecl *parser.UiResourceDecl
	for _, d := range decls {
		if strings.HasSuffix(d.ID, "_create") {
			createDecl = d
			break
		}
	}
	if createDecl == nil || createDecl.TitleText == nil {
		t.Fatalf("create action = %#v", createDecl)
	}
}

func TestFillUiDeclFromOptions_SequencePathAndNonObjectOptions(t *testing.T) {
	sourcePath := filepath.Join(t.TempDir(), "options.ts")
	source := `
defineMenu('web.menu.rich', {
	sequence: 7,
	path: '/users',
	override: true,
	title: 'Rich',
})
defineRoute('web.route.bare', dynamicOptions)
`
	decls, issues := collectUiResourceDecls(sourcePath, source)
	if len(issues) != 0 {
		t.Fatalf("issues = %#v", issues)
	}
	byID := map[string]*parser.UiResourceDecl{}
	for _, d := range decls {
		byID[d.ID] = d
	}
	menu := byID["web.menu.rich"]
	if menu == nil || menu.Sequence != 7 || menu.Path != "/users" || !menu.Override {
		t.Fatalf("menu = %#v", menu)
	}
	if len(decls) < 1 {
		t.Fatalf("decls = %#v", decls)
	}
}

func TestFillUiDeclFromMeta_PlainMetaPageTitle(t *testing.T) {
	source := `defineRoute('web.route.plain', { meta: pageTitleVar, title: 'Primary' })`
	decls, issues := collectUiResourceDecls(filepath.Join(t.TempDir(), "plain_meta.ts"), source)
	if len(issues) != 0 || len(decls) != 1 || decls[0].Title != "Primary" {
		t.Fatalf("decls=%#v issues=%#v", decls, issues)
	}
}

func TestFillUiDeclFromResourceContract_SkipsNonRouteActions(t *testing.T) {
	source := `defineAction('web.action.meta_actions', {
	title: 'Meta',
	meta: { resource: { actions: ['web.action.other'] } },
})`
	decls, issues := collectUiResourceDecls(filepath.Join(t.TempDir(), "action_meta.ts"), source)
	if len(issues) != 0 || len(decls) != 1 || decls[0].Title != "Meta" {
		t.Fatalf("decls=%#v issues=%#v", decls, issues)
	}
}

func TestBuildUiResourceIDNamingIssue_Guards(t *testing.T) {
	if got := buildUiResourceIDNamingIssue("defineRoute", "", "x.ts", 1, 1); got != nil {
		t.Fatalf("empty id = %#v", got)
	}
	if got := buildUiResourceIDNamingIssue("defineModelActions", "auth.action.x", "x.ts", 1, 1); got != nil {
		t.Fatalf("unknown factory = %#v", got)
	}
}

func TestLiteralPropertyName_ComputedAndInvalidLiteral(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `
defineRoute('web.route.keys', {
	[dynamic]: 1,
	title: 'X',
})
`)
	call := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	options := call.AsCallExpression().Arguments.Nodes[1]
	for _, prop := range options.AsObjectLiteralExpression().Properties.Nodes {
		if prop.Kind == tsast.KindComputedPropertyName {
			if got := ctx.literalPropertyName(prop); got != "" {
				t.Fatalf("computed property name = %q", got)
			}
		}
	}
}

func TestParseStrictStringArrayProperty_TrailingCommaOnlyInput(t *testing.T) {
	if _, err := splitTopLevelJSList(""); err == nil || !strings.Contains(err.Error(), "trailing comma") {
		t.Fatalf("empty list err = %v", err)
	}
}

func TestParseStrictRequiresProperty_Guards(t *testing.T) {
	if _, err := parseStrictRequiresProperty("requires: not-an-array"); err == nil {
		t.Fatal("expected non-array error")
	}
	if reqs, err := parseStrictRequiresProperty("requires: []"); err != nil || len(reqs) != 0 {
		t.Fatalf("empty requires = %#v %v", reqs, err)
	}
	if _, err := parseStrictRequiresProperty("requires: ['bad']"); err == nil {
		t.Fatal("expected bad require entry error")
	}
}

func TestNormalizeStringLiterals_AllBlank(t *testing.T) {
	if got := normalizeStringLiterals([]string{"", " ", "\t"}); got != nil {
		t.Fatalf("normalize = %#v", got)
	}
}

func TestPropertyValueNode_NonAssignmentProperty(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.s', { title })`)
	call := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	options := call.AsCallExpression().Arguments.Nodes[1]
	for _, prop := range options.AsObjectLiteralExpression().Properties.Nodes {
		if prop.Kind == tsast.KindShorthandPropertyAssignment {
			if got := ctx.propertyValueNode(prop); got != nil {
				t.Fatalf("shorthand value node = %#v", got)
			}
		}
	}
}

func TestUiParseCtx_NodeTextSeams(t *testing.T) {
	ctx := &uiParseCtx{source: "abc"}
	prev := uiResourceNodeTextFn
	t.Cleanup(func() { uiResourceNodeTextFn = prev })
	uiResourceNodeTextFn = func(*uiParseCtx, *tsast.Node) (string, bool) { return "hooked", true }
	if got := ctx.nodeText(&tsast.Node{}); got != "hooked" {
		t.Fatalf("hooked text = %q", got)
	}
	uiResourceNodeTextFn = nil
	uiCtx := newUIParseCtxForTest(t, `defineRoute('web.route.bad', { title: 'X' })`)
	call := findFirstNodeInSourceFile(uiCtx.sourceFile, tsast.KindCallExpression)
	uiCtx.source = "x"
	if got := uiCtx.nodeText(call); got != "" {
		t.Fatalf("out-of-range nodeText = %q", got)
	}
}

func TestIsRoutePublicByMeta_EmptyText(t *testing.T) {
	ctx := &uiParseCtx{source: "meta: {}"}
	prev := uiResourceNodeTextFn
	t.Cleanup(func() { uiResourceNodeTextFn = prev })
	uiResourceNodeTextFn = func(*uiParseCtx, *tsast.Node) (string, bool) { return "", true }
	node := &tsast.Node{Kind: tsast.KindObjectLiteralExpression}
	if ctx.isRoutePublicByMeta(node) {
		t.Fatal("empty meta text should not be public")
	}
}

func TestToObjectLiteral_AsParentWrapper(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.wrap', ({ meta: { requiresAuth: false } }))`)
	call := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	args := call.AsCallExpression().Arguments.Nodes
	if len(args) < 2 {
		t.Fatal("expected parenthesized options argument")
	}
	if obj := ctx.toObjectLiteral(args[1]); obj == nil || obj.Kind != tsast.KindObjectLiteralExpression {
		t.Fatalf("expected object literal inside parentheses, got %#v", obj)
	}
	if obj := ctx.toObjectLiteral(args[0]); obj != nil {
		t.Fatalf("id argument should not parse as options: %#v", obj)
	}
}

func TestUiResourceParserResidualBranches(t *testing.T) {
	if uiResourceCallExpressionFn(nil) != nil {
		t.Fatal("nil call expression")
	}

	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.meta_plain', { meta: pageTitleOnly, title: 'Keep' })`)
	call := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	options := call.AsCallExpression().Arguments.Nodes[1]
	metaProp := options.AsObjectLiteralExpression().Properties.Nodes[0]
	if issues := ctx.fillUiDeclFromMeta(&parser.UiResourceDecl{ID: "web.route.meta_plain"}, metaProp, "defineRoute", 1, 1); len(issues) != 0 {
		t.Fatalf("meta plain issues = %#v", issues)
	}

	requiresSrc := `requires: [{ model: 'auth.User' },]`
	if _, err := parseStrictRequiresProperty(requiresSrc); err != nil {
		t.Fatalf("trailing require comma = %v", err)
	}
	if _, err := parseStrictStringArrayProperty(`actions: ['web.action.a',]`); err != nil {
		t.Fatalf("trailing action comma = %v", err)
	}

	if v, ok := parseNumericFromText(`sequence: 1`); !ok || v != 1 {
		t.Fatalf("numeric = %d %v", v, ok)
	}
}

func TestCollectUiResourceDecls_WalkNilChild(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.walk', { title: 'X' })`)
	orig := ctx.sourceFile.Statements.Nodes
	ctx.sourceFile.Statements.Nodes = append([]*tsast.Node{nil}, orig...)
	t.Cleanup(func() { ctx.sourceFile.Statements.Nodes = orig })
	if decls, issues := ctx.collectUiResourceDecls(); len(decls) != 1 || len(issues) != 0 {
		t.Fatalf("decls=%#v issues=%#v", decls, issues)
	}
}

func TestLiteralPropertyName_ComputedAndSpread(t *testing.T) {
	uiCtx := newUIParseCtxForTest(t, `defineRoute('web.route.fn', { [sym]: 1, title: 'T' })`)
	call := findFirstNodeInSourceFile(uiCtx.sourceFile, tsast.KindCallExpression)
	for _, prop := range call.AsCallExpression().Arguments.Nodes[1].AsObjectLiteralExpression().Properties.Nodes {
		if uiCtx.literalPropertyName(prop) == "title" {
			return
		}
	}
	t.Fatal("title property not found")
}

func TestLiteralPropertyName_AllKindsAndFallback(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.kinds', { title: 'T', short })`)
	call := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	options := call.AsCallExpression().Arguments.Nodes[1]
	for _, prop := range options.AsObjectLiteralExpression().Properties.Nodes {
		switch prop.Kind {
		case tsast.KindShorthandPropertyAssignment:
			prev := uiResourceNodeTextFn
			t.Cleanup(func() { uiResourceNodeTextFn = prev })
			uiResourceNodeTextFn = func(c *uiParseCtx, node *tsast.Node) (string, bool) {
				if node != nil && node.Kind == tsast.KindIdentifier {
					return "   ", true
				}
				return c.source[node.Pos():node.End()], true
			}
			if got := ctx.literalPropertyName(prop); got == "" {
				t.Fatal("expected shorthand fallback to identifier text")
			}
		}
	}
	factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	if got := ctx.literalPropertyName(factory.NewSpreadAssignment(factory.NewIdentifier("spread"))); got != "" {
		t.Fatalf("spread name = %q", got)
	}
}

func TestLiteralPropertyName_NilAndEmptyNameNode(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.nil_name', { title: 'T' })`)
	factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	if got := ctx.literalPropertyName(factory.NewPropertyAssignment(nil, nil, nil, factory.NewIdentifier("x"), nil)); got != "" {
		t.Fatalf("nil name node = %q", got)
	}
	emptyID := factory.NewIdentifier("")
	if got := ctx.literalPropertyName(factory.NewPropertyAssignment(nil, emptyID, nil, factory.NewIdentifier("x"), nil)); got != "" {
		t.Fatalf("empty identifier name = %q", got)
	}
}

func TestFillUiDeclFromMetaAndContract_PlainAndEmptyNames(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.meta_plain', { meta: pageTitleOnly })`)
	call := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	options := call.AsCallExpression().Arguments.Nodes[1]
	metaProp := options.AsObjectLiteralExpression().Properties.Nodes[0]
	decl := &parser.UiResourceDecl{ID: "web.route.meta_plain"}
	prev := uiResourceNodeTextFn
	t.Cleanup(func() { uiResourceNodeTextFn = prev })
	uiResourceNodeTextFn = func(c *uiParseCtx, node *tsast.Node) (string, bool) {
		if node == metaProp {
			return "pageTitle: 'FromPlain'", true
		}
		return c.source[node.Pos():node.End()], true
	}
	if issues := ctx.fillUiDeclFromMeta(decl, metaProp, "defineRoute", 1, 1); len(issues) != 0 || decl.Title != "FromPlain" {
		t.Fatalf("plain meta title=%q issues=%#v", decl.Title, issues)
	}

	metaObjCtx := newUIParseCtxForTest(t, `defineRoute('web.route.meta_obj', {
		meta: { pageTitle: 'InObject', ...metaSpread, resource: resourceOnly },
	})`)
	call2 := findFirstNodeInSourceFile(metaObjCtx.sourceFile, tsast.KindCallExpression)
	metaAssign := call2.AsCallExpression().Arguments.Nodes[1].AsObjectLiteralExpression().Properties.Nodes[0]
	if issues := metaObjCtx.fillUiDeclFromMeta(decl, metaAssign, "defineRoute", 1, 1); len(issues) != 0 {
		t.Fatalf("meta object issues=%#v", issues)
	}

	resourceCtx := newUIParseCtxForTest(t, `defineRoute('web.route.res', {
		meta: { resource: { title: 'R', ...resourceSpread } },
	})`)
	call3 := findFirstNodeInSourceFile(resourceCtx.sourceFile, tsast.KindCallExpression)
	meta3 := call3.AsCallExpression().Arguments.Nodes[1].AsObjectLiteralExpression().Properties.Nodes[0]
	decl3 := &parser.UiResourceDecl{ID: "web.route.res"}
	if issues := resourceCtx.fillUiDeclFromMeta(decl3, meta3, "defineRoute", 1, 1); len(issues) != 0 {
		t.Fatalf("resource contract issues=%#v", issues)
	}

	nonObj := newUIParseCtxForTest(t, `defineRoute('web.route.res_nil', { meta: { resource: resourceHandle } })`)
	call4 := findFirstNodeInSourceFile(nonObj.sourceFile, tsast.KindCallExpression)
	meta4 := call4.AsCallExpression().Arguments.Nodes[1].AsObjectLiteralExpression().Properties.Nodes[0]
	if issues := nonObj.fillUiDeclFromMeta(&parser.UiResourceDecl{ID: "web.route.res_nil"}, meta4, "defineRoute", 1, 1); len(issues) != 0 {
		t.Fatalf("non-object resource issues=%#v", issues)
	}
}

func TestParseStrictProperties_EmptyInnerAndListErrors(t *testing.T) {
	actions, err := parseStrictStringArrayProperty("actions: []")
	if err != nil || actions != nil {
		t.Fatalf("empty actions = %#v %v", actions, err)
	}
	if _, err := parseStrictRequiresProperty("requires: [,]"); err == nil {
		t.Fatal("expected malformed requires list error")
	}
	if reqs, err := parseStrictRequiresProperty("requires: [ ]"); err != nil || len(reqs) != 0 {
		t.Fatalf("whitespace requires = %#v %v", reqs, err)
	}
	prev := splitTopLevelJSListFn
	t.Cleanup(func() { splitTopLevelJSListFn = prev })
	splitTopLevelJSListFn = func(string) ([]string, error) { return nil, nil }
	if reqs, err := parseStrictRequiresProperty("requires: [{ model: 'auth.User' }]"); err != nil || reqs != nil {
		t.Fatalf("hooked empty split = %#v %v", reqs, err)
	}
}

func TestParseNumericFromText_AtoiOverflow(t *testing.T) {
	if _, ok := parseNumericFromText("sequence: 922337203685477580730"); ok {
		t.Fatal("expected atoi overflow to fail")
	}
}

func TestToObjectLiteral_ForEachChildSkipsNonObject(t *testing.T) {
	ctx := newUIParseCtxForTest(t, `defineRoute('web.route.spread_wrap', ({ ...extra, title: 'T' }))`)
	call := findFirstNodeInSourceFile(ctx.sourceFile, tsast.KindCallExpression)
	arg := call.AsCallExpression().Arguments.Nodes[1]
	if obj := ctx.toObjectLiteral(arg); obj == nil || obj.Kind != tsast.KindObjectLiteralExpression {
		t.Fatalf("wrapped spread options = %#v", obj)
	}

	prevForEach := uiResourceForEachChildFn
	t.Cleanup(func() { uiResourceForEachChildFn = prevForEach })
	factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	uiResourceForEachChildFn = func(_ *tsast.Node, visit func(child *tsast.Node) bool) {
		visit(factory.NewIdentifier("skip"))
	}
	if obj := ctx.toObjectLiteral(arg); obj != nil {
		t.Fatalf("expected no object literal after skipped children, got %#v", obj)
	}
}

func TestParseModelActionDisplayOptions_SkipsUnnamedProperty(t *testing.T) {
	source := `
defineModelActions('auth.User', {
	entityTitle: 'User',
	...extraDisplay,
})
`
	decls, issues := collectUiResourceDecls(filepath.Join("modules", "auth", "web", "model_skip.ts"), source)
	if len(issues) != 0 || len(decls) == 0 {
		t.Fatalf("decls=%#v issues=%#v", decls, issues)
	}
}

func TestFillUiDeclFromOptions_SkipsUnnamedProperty(t *testing.T) {
	source := `defineMenu('web.menu.skip', { title: 'Menu', ...hiddenMenu })`
	decls, issues := collectUiResourceDecls(filepath.Join(t.TempDir(), "menu_skip.ts"), source)
	if len(issues) != 0 || len(decls) != 1 || decls[0].Title != "Menu" {
		t.Fatalf("decls=%#v issues=%#v", decls, issues)
	}
}

func TestCollectUiResourceDecls_TitleAfterLeadingComment(t *testing.T) {
	source := `
defineMenu('auth.menu.settings_app', {
	// Settings app row is the application id; do not wrap in _lt.
	title: 'auth',
	parentMenu: 'web.menu.settings',
})
`
	decls, issues := collectUiResourceDecls(filepath.Join("modules", "auth", "web", "menu", "menus.ts"), source)
	if len(issues) != 0 || len(decls) != 1 {
		t.Fatalf("decls=%#v issues=%#v", decls, issues)
	}
	if decls[0].Title != "auth" {
		t.Fatalf("commented title = %q, want auth", decls[0].Title)
	}
}

func TestCollectUiResourceDecls_ImportedTitleConst(t *testing.T) {
	dir := t.TempDir()
	titlesPath := filepath.Join(dir, "titles.ts")
	menusPath := filepath.Join(dir, "menus.ts")
	if err := os.WriteFile(titlesPath, []byte(`
import { createTranslate } from '@/web/web/i18n';
const { _lt } = createTranslate('partner', { scope: 'web/menu/menus' });
export const partnerRootMenuTitle = _lt('Partner Management');
export const partnerListMenuTitle = _lt('Partner List');
`), 0o644); err != nil {
		t.Fatal(err)
	}
	source := `
import { partnerListMenuTitle, partnerRootMenuTitle } from './titles';
defineMenu('partner.menu.root', {
  title: partnerRootMenuTitle,
  children: [
    defineMenu('partner.menu.partner_list', {
      title: partnerListMenuTitle,
      path: '/partner/partners',
    }),
  ],
});
`
	if err := os.WriteFile(menusPath, []byte(source), 0o644); err != nil {
		t.Fatal(err)
	}
	decls, issues := collectUiResourceDecls(menusPath, source)
	if len(issues) != 0 {
		t.Fatalf("issues=%#v", issues)
	}
	byID := map[string]*parser.UiResourceDecl{}
	for _, decl := range decls {
		if decl != nil {
			byID[decl.ID] = decl
		}
	}
	root := byID["partner.menu.root"]
	if root == nil || root.Title != "Partner Management" || root.TitleText == nil || root.TitleText.Src != "Partner Management" {
		t.Fatalf("root=%#v", root)
	}
	leaf := byID["partner.menu.partner_list"]
	if leaf == nil || leaf.Title != "Partner List" || leaf.TitleText == nil || leaf.TitleText.Src != "Partner List" {
		t.Fatalf("leaf=%#v", leaf)
	}
}

func TestResolveTitleExprAndTitleIdentHelpers(t *testing.T) {
	ctx := &uiParseCtx{ownerModule: "auth", bindings: parser.ParseTranslateBindings("")}
	if _, _, ok := ctx.resolveTitleExpr(`pageTitle + 1`); ok {
		t.Fatal("non-ident title expr should fail")
	}
	ctx.source = `const KnownTitle = 'Known'`
	if _, _, ok := ctx.resolveTitleExpr("MissingTitle"); ok {
		t.Fatal("unknown ident should fail")
	}
	if title, _, ok := ctx.resolveTitleExpr("KnownTitle,"); !ok || title != "Known" {
		t.Fatalf("local ident title = %q ok=%v", title, ok)
	}

	empty := &uiParseCtx{source: `const LocalTitle = 'Local'`}
	empty.loadTitleIdents()
	if empty.titleIdents["LocalTitle"].title != "Local" {
		t.Fatalf("empty path titles = %#v", empty.titleIdents)
	}
	empty.loadTitleIdents()

	collectTitleIdents(`const X = 'Y'`, "auth", nil, nil)
	into := map[string]parsedTitleIdent{}
	collectTitleIdents("const BadTitle = 123\nconst GoodTitle = 'Good'", "auth", nil, into)
	if into["GoodTitle"].title != "Good" {
		t.Fatalf("collectTitleIdents = %#v", into)
	}
	if _, ok := into["BadTitle"]; ok {
		t.Fatal("unparsable title const must be skipped")
	}

	if local, exported := parseNamedImportSpec(""); local != "" || exported != "" {
		t.Fatalf("empty spec = %q %q", local, exported)
	}
	if local, exported := parseNamedImportSpec("type partnerRootMenuTitle"); local != "" || exported != "" {
		t.Fatalf("type import spec = %q %q", local, exported)
	}
	if local, exported := parseNamedImportSpec("partnerRootMenuTitle as RootTitle"); local != "RootTitle" || exported != "partnerRootMenuTitle" {
		t.Fatalf("alias spec = %q %q", local, exported)
	}
	if local, exported := parseNamedImportSpec("1bad as Title"); local != "" || exported != "" {
		t.Fatalf("invalid ident spec = %q %q", local, exported)
	}

	dir := t.TempDir()
	if got := resolveRelativeModuleFile(dir, ""); got != "" {
		t.Fatalf("empty spec path = %q", got)
	}
	if got := resolveRelativeModuleFile(dir, "./missing"); got != "" {
		t.Fatalf("missing module path = %q", got)
	}
	tsPath := filepath.Join(dir, "titles.ts")
	if err := os.WriteFile(tsPath, []byte("export const A = 'A'\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := resolveRelativeModuleFile(dir, "./titles.ts"); got != tsPath {
		t.Fatalf(".ts suffix path = %q, want %q", got, tsPath)
	}
	if got := resolveRelativeModuleFile(dir, "./titles"); got != tsPath {
		t.Fatalf("unsuffixed path = %q, want %q", got, tsPath)
	}
	jsPath := filepath.Join(dir, "legacy.js")
	if err := os.WriteFile(jsPath, []byte("export const B = 'B'\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := resolveRelativeModuleFile(dir, "./legacy.js"); got != jsPath {
		t.Fatalf(".js suffix path = %q, want %q", got, jsPath)
	}
}

func TestLoadTitleIdentsImportResolution(t *testing.T) {
	dir := t.TempDir()
	titlesPath := filepath.Join(dir, "titles.ts")
	if err := os.WriteFile(titlesPath, []byte(`
import { createTranslate } from '@/web/web/i18n';
const { _lt } = createTranslate('partner', { scope: 'web/menu/menus' });
export const partnerRootMenuTitle = _lt('Partner Management');
`), 0o644); err != nil {
		t.Fatal(err)
	}

	relDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(relDir, "titles.ts"), []byte("export const RelTitle = 'Relative'\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(relDir, "menus.ts"), []byte("import { RelTitle } from './titles'\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Chdir(relDir)
	relCtx := &uiParseCtx{
		sourcePath:  "menus.ts",
		source:      "import { RelTitle } from './titles'\n",
		ownerModule: "web",
	}
	relCtx.loadTitleIdents()
	if relCtx.titleIdents["RelTitle"].title != "Relative" {
		t.Fatalf("relative path import = %#v", relCtx.titleIdents)
	}

	missing := &uiParseCtx{
		sourcePath: filepath.Join(dir, "menus.ts"),
		source:     "import { GhostTitle } from './missing'\n",
	}
	missing.loadTitleIdents()
	if _, ok := missing.titleIdents["GhostTitle"]; ok {
		t.Fatal("missing import file must not seed titles")
	}

	locked := filepath.Join(dir, "locked.ts")
	if err := os.WriteFile(locked, []byte("export const LockedTitle = 'Locked'\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(locked, 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(locked, 0o644) })
	unread := &uiParseCtx{
		sourcePath: filepath.Join(dir, "menus.ts"),
		source:     "import { LockedTitle } from './locked'\n",
	}
	unread.loadTitleIdents()
	if _, ok := unread.titleIdents["LockedTitle"]; ok {
		t.Fatal("unreadable import must not seed titles")
	}

	alias := &uiParseCtx{
		sourcePath:  filepath.Join("modules", "partner", "web", "menus.ts"),
		source:      "import { partnerRootMenuTitle as RootTitle, type SkipTitle, } from './titles'\n",
		ownerModule: "partner",
	}
	// Rewrite import to the temp titles file next to an absolute menus path.
	alias.sourcePath = filepath.Join(dir, "menus.ts")
	alias.loadTitleIdents()
	if alias.titleIdents["RootTitle"].title != "Partner Management" {
		t.Fatalf("alias import = %#v", alias.titleIdents)
	}
	if _, ok := alias.titleIdents["SkipTitle"]; ok {
		t.Fatal("type import must be skipped")
	}

	fallbackOwner := &uiParseCtx{
		sourcePath:  filepath.Join(dir, "menus.ts"),
		source:      "import { partnerRootMenuTitle } from './titles'\n",
		ownerModule: "partner",
	}
	fallbackOwner.loadTitleIdents()
	if fallbackOwner.titleIdents["partnerRootMenuTitle"].title != "Partner Management" {
		t.Fatalf("owner fallback from ctx = %#v", fallbackOwner.titleIdents)
	}

	fallbackBindings := &uiParseCtx{
		sourcePath: filepath.Join(dir, "menus.ts"),
		source:     "import { partnerRootMenuTitle } from './titles'\n",
	}
	fallbackBindings.loadTitleIdents()
	if fallbackBindings.titleIdents["partnerRootMenuTitle"].title != "Partner Management" {
		t.Fatalf("owner fallback from imported bindings = %#v", fallbackBindings.titleIdents)
	}

	prevAbs := uiResourceAbsPathFn
	t.Cleanup(func() { uiResourceAbsPathFn = prevAbs })
	uiResourceAbsPathFn = func(string) (string, error) { return "", os.ErrInvalid }
	absFail := &uiParseCtx{
		sourcePath: "rel/menus.ts",
		source:     "import { RelTitle } from './titles'\n",
	}
	absFail.loadTitleIdents()
}
