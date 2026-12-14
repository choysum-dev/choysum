// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"encoding/json"
	"errors"
	"strings"

	"context"
	"path/filepath"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
)

func mustParseTSGoCtx(t *testing.T, path string, content string) (*TsParser, *tsgoImportExportCtx) {
	t.Helper()
	parser := &TsParser{Path: path, Content: content, PathAlias: map[string]string{"@/*": "/virtual/modules/test/*"}}
	ctx, err := parser.parseTSGoImportExportCtx()
	if err != nil {
		t.Fatalf("parseTSGoImportExportCtx() error = %v", err)
	}
	parser.ImportsMap = ctx.imports
	parser.ExportsMap = ctx.exports
	return parser, ctx
}

func findFirstStatementByKind(ctx *tsgoImportExportCtx, kind tsast.Kind) *tsast.Node {
	if ctx == nil || ctx.source == nil {
		return nil
	}
	for _, stmt := range ctx.source.Statements.Nodes {
		if stmt != nil && stmt.Kind == kind {
			return stmt
		}
	}
	return nil
}

func findClassMemberByKind(classNode *tsast.Node, kind tsast.Kind, name string) *tsast.Node {
	if classNode == nil || classNode.Kind != tsast.KindClassDeclaration {
		return nil
	}
	classDecl := classNode.AsClassDeclaration()
	if classDecl.Members == nil {
		return nil
	}
	for _, member := range classDecl.Members.Nodes {
		if member == nil || member.Kind != kind {
			continue
		}
		if name == "" {
			return member
		}
		if got := tsgoPropertyName(nil, member.Name()); got == name {
			return member
		}
		if member.Name() != nil && member.Name().Text() == name {
			return member
		}
	}
	return nil
}

func TestParseClassNode_ResolvesExtendsWithoutPreparse(t *testing.T) {
	p := &TsParser{
		Path:      "/virtual/modules/test/service/user.ts",
		Content:   "import BaseModel from './base';\nexport default class User extends BaseModel {}\n",
		PathAlias: map[string]string{},
	}

	class, err := p.ParseClassNode(nil, nil)
	if err != nil {
		t.Fatalf("parse class failed: %v", err)
	}
	if class == nil {
		t.Fatalf("expected class")
	}
	if class.Name != "User" {
		t.Fatalf("unexpected class name: %s", class.Name)
	}
	if class.Extends == nil {
		t.Fatalf("expected extends info")
	}
	if class.Extends.ReferenceIdent != "default" {
		t.Fatalf("expected extends reference default, got %s", class.Extends.ReferenceIdent)
	}
	if class.Extends.ModuleSpecPath != "/virtual/modules/test/service/base" {
		t.Fatalf("unexpected extends module spec path: %s", class.Extends.ModuleSpecPath)
	}
}

func TestParseClassNode_DefaultExportAssignmentClass(t *testing.T) {
	p := &TsParser{
		Path: "/virtual/modules/test/service/user_assignment.ts",
		Content: "import BaseModel from './base';\n" +
			"class User extends BaseModel {}\n" +
			"export default User;\n",
		PathAlias: map[string]string{},
	}

	class, err := p.ParseClassNode(nil, nil)
	if err != nil {
		t.Fatalf("parse class failed: %v", err)
	}
	if class == nil {
		t.Fatalf("expected class")
	}
	if class.Name != "User" {
		t.Fatalf("unexpected class name: %s", class.Name)
	}
	if class.Extends == nil {
		t.Fatalf("expected extends info")
	}
	if class.Extends.ReferenceIdent != "default" {
		t.Fatalf("expected extends reference default, got %s", class.Extends.ReferenceIdent)
	}
}

func TestParseClassNode_NonDefaultExportClassReturnsNil(t *testing.T) {
	p := &TsParser{
		Path:      "/virtual/modules/test/service/compiler.ts",
		Content:   "import { PostgresQueryCompiler } from 'kysely';\nexport class ChoysumPostgresQueryCompiler extends PostgresQueryCompiler {}\n",
		PathAlias: map[string]string{},
	}

	class, err := p.ParseClassNode(nil, nil)
	if err != nil {
		t.Fatalf("parse class failed: %v", err)
	}
	if class != nil {
		t.Fatalf("expected nil class for non-default export, got %+v", class)
	}
}

func TestConvertReferenceWithModuleSpec_FallbackUsesTrimSuffix(t *testing.T) {
	p := &TsParser{
		Path:       "/virtual/modules/test/service/stats.ts",
		ImportsMap: map[string]*Import{},
		ExportsMap: map[string]*Export{},
	}

	moduleSpec, referenceIdent := p.ConvertReferenceWithModuleSpec("UnknownRef")
	if moduleSpec != "/virtual/modules/test/service/stats" {
		t.Fatalf("unexpected fallback module spec path: %s", moduleSpec)
	}
	if referenceIdent != "UnknownRef" {
		t.Fatalf("unexpected fallback reference ident: %s", referenceIdent)
	}
}

func TestConvertReferenceWithModuleSpec_DefaultExportAlias(t *testing.T) {
	p := &TsParser{
		Path:       "/virtual/modules/test/service/user.ts",
		ImportsMap: map[string]*Import{},
		ExportsMap: map[string]*Export{
			"default": {
				ReferenceIdent: "User",
				ModuleSpecPath: "/virtual/modules/test/service/user",
			},
		},
	}

	moduleSpec, referenceIdent := p.ConvertReferenceWithModuleSpec("User")
	if moduleSpec != "/virtual/modules/test/service/user" {
		t.Fatalf("unexpected module spec path: %s", moduleSpec)
	}
	if referenceIdent != "default" {
		t.Fatalf("expected default reference ident, got %s", referenceIdent)
	}
}

func TestParseTSTreeAndTSGoHelperFunctions(t *testing.T) {
	relPath := filepath.Join("internal", "parser", "sample.ts")
	tree, err := ParseTSTree(context.Background(), relPath, "export const named = 1\n")
	if err != nil {
		t.Fatalf("ParseTSTree() error = %v", err)
	}
	if tree == nil || tree.Text() == "" {
		t.Fatalf("expected parsed tree with source text, got %#v", tree)
	}

	parser, ctx := mustParseTSGoCtx(t, relPath, "export const named = 1\nexport default class User {}\n")
	if got := ctx.currentModuleSpecPath(); filepath.Base(got) != "sample" {
		t.Fatalf("currentModuleSpecPath() = %q, want basename sample", got)
	}
	if got := (&tsgoImportExportCtx{path: "/tmp/sample.vue"}).currentModuleSpecPath(); got != "/tmp/sample.vue" {
		t.Fatalf("currentModuleSpecPath(non-ts) = %q, want /tmp/sample.vue", got)
	}
	if got := ctx.resolveModuleSpec("@/shared/types.ts"); got != "/virtual/modules/test/shared/types" {
		t.Fatalf("resolveModuleSpec(alias) = %q", got)
	}
	if got := ctx.nodeText(nil); got != "" {
		t.Fatalf("nodeText(nil) = %q, want empty", got)
	}
	if line, col := ctx.lineColumn(0); line != 1 || col != 1 {
		t.Fatalf("lineColumn(0) = (%d,%d), want (1,1)", line, col)
	}

	varStmt := findFirstStatementByKind(ctx, tsast.KindVariableStatement)
	if varStmt == nil {
		t.Fatal("expected variable statement")
	}
	if got := ctx.nodeText(varStmt); got == "" {
		t.Fatal("expected nodeText(variable) to be non-empty")
	}
	if got := tsgoExportDeclarationName(varStmt); got != "named" {
		t.Fatalf("tsgoExportDeclarationName(variable) = %q, want named", got)
	}
	if !tsgoHasModifier(varStmt, tsast.KindExportKeyword) {
		t.Fatal("expected export modifier on variable statement")
	}
	if tsgoHasModifier(nil, tsast.KindExportKeyword) {
		t.Fatal("expected nil node to have no modifiers")
	}

	classStmt := findFirstStatementByKind(ctx, tsast.KindClassDeclaration)
	if classStmt == nil {
		t.Fatal("expected class declaration")
	}
	if !tsgoIsExportDefaultDeclaration(classStmt) {
		t.Fatal("expected class declaration to be export default")
	}
	if !tsgoIsExportDeclaration(classStmt) {
		t.Fatal("expected class declaration to be export declaration")
	}
	if got := tsgoExportDeclarationName(classStmt); got != "User" {
		t.Fatalf("tsgoExportDeclarationName(class) = %q, want User", got)
	}

	text, start, end, line, column := tsgoNodeStableInfo(ctx, classStmt)
	if text == "" || start >= end || line == 0 || column == 0 {
		t.Fatalf("unexpected stable info: text=%q start=%d end=%d line=%d column=%d", text, start, end, line, column)
	}
	if text, start, end, line, column := tsgoNodeStableInfo(nil, nil); text != "" || start != 0 || end != 0 || line != 0 || column != 0 {
		t.Fatalf("expected zero stable info for nil input, got %q %d %d %d %d", text, start, end, line, column)
	}

	decls := varStmt.AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes
	if len(decls) == 0 || decls[0] == nil {
		t.Fatal("expected variable declaration")
	}
	nameNode := decls[0].AsVariableDeclaration().Name()
	if got := tsgoPropertyName(ctx, nameNode); got != "named" {
		t.Fatalf("tsgoPropertyName(identifier) = %q, want named", got)
	}
	if got := tsgoPropertyName(nil, nameNode); got != "" {
		t.Fatalf("tsgoPropertyName(nil ctx) = %q, want empty", got)
	}
	// Empty Text() falls back to nodeText (may also be empty).
	emptyFactory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	if got := tsgoPropertyName(ctx, emptyFactory.NewIdentifier("")); got != "" {
		t.Fatalf("tsgoPropertyName(empty ident) = %q, want empty", got)
	}

	defaultModule, defaultRef := parser.ConvertReferenceWithModuleSpec("User")
	if filepath.Base(defaultModule) != "sample" || defaultRef != "default" {
		t.Fatalf("ConvertReferenceWithModuleSpec(default alias) = (%q,%q)", defaultModule, defaultRef)
	}
}

func TestTSGoExportDeclarationNamesDestructuring(t *testing.T) {
	content := `
export const [useSidebar, provideSidebarContext] = [null, null]
export const { useCommand, provideCommandContext } = { useCommand: null, provideCommandContext: null }
export const [keep, , also] = [1, 2, 3]
export const { nested: { deep } } = { nested: { deep: 1 } }
export function namedFn() {}
export {}
`
	_, ctx := mustParseTSGoCtx(t, "/virtual/modules/web/web/components/vendor/ui/sidebar/utils.ts", content)
	for _, name := range []string{
		"useSidebar", "provideSidebarContext", "useCommand", "provideCommandContext",
		"keep", "also", "deep", "namedFn",
	} {
		if ctx.exports[name] == nil {
			t.Fatalf("expected export %q in %#v", name, ctx.exports)
		}
	}
	if got := tsgoExportDeclarationName(nil); got != "" {
		t.Fatalf("tsgoExportDeclarationName(nil) = %q", got)
	}
	if got := tsgoExportDeclarationNames(nil); got != nil {
		t.Fatalf("tsgoExportDeclarationNames(nil) = %#v", got)
	}

	var exportEmpty *tsast.Node
	var exportFn *tsast.Node
	var exportArrayHole *tsast.Node
	var exportNested *tsast.Node
	for _, stmt := range ctx.source.Statements.Nodes {
		if stmt == nil {
			continue
		}
		switch stmt.Kind {
		case tsast.KindExportDeclaration:
			exportEmpty = stmt
		case tsast.KindFunctionDeclaration:
			if tsgoHasModifier(stmt, tsast.KindExportKeyword) {
				exportFn = stmt
			}
		case tsast.KindVariableStatement:
			names := tsgoExportDeclarationNames(stmt)
			if len(names) == 2 && names[0] == "keep" && names[1] == "also" {
				exportArrayHole = stmt
			}
			if len(names) == 1 && names[0] == "deep" {
				exportNested = stmt
			}
		}
	}
	if exportEmpty == nil || exportFn == nil || exportArrayHole == nil || exportNested == nil {
		t.Fatalf("missing fixture statements")
	}
	if got := tsgoExportDeclarationNames(exportEmpty); got != nil {
		t.Fatalf("tsgoExportDeclarationNames(export {}) = %#v", got)
	}
	if got := tsgoExportDeclarationName(exportFn); got != "namedFn" {
		t.Fatalf("tsgoExportDeclarationName(function) = %q", got)
	}
	if got := tsgoBindingNameIdents(nil); got != nil {
		t.Fatalf("tsgoBindingNameIdents(nil) = %#v", got)
	}
	if got := tsgoBindingNameIdents(exportFn); got != nil {
		t.Fatalf("tsgoBindingNameIdents(non-binding) = %#v", got)
	}
	if got := tsgoExportDeclarationNames(exportArrayHole); len(got) != 2 {
		t.Fatalf("array holes = %#v", got)
	}
	if got := tsgoExportDeclarationNames(exportNested); len(got) != 1 || got[0] != "deep" {
		t.Fatalf("nested = %#v", got)
	}
	factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	if got := tsgoBindingNameIdents(factory.NewIdentifier("")); got != nil {
		t.Fatalf("tsgoBindingNameIdents(empty ident) = %#v", got)
	}
	if got := tsgoBindingNameIdents(factory.NewBindingPattern(tsast.KindObjectBindingPattern, nil)); got != nil {
		t.Fatalf("tsgoBindingNameIdents(nil elements) = %#v", got)
	}
	withHole := factory.NewBindingPattern(tsast.KindArrayBindingPattern, &tsast.NodeList{
		Nodes: []*tsast.Node{
			nil,
			factory.NewOmittedExpression(),
			factory.NewBindingElement(nil, nil, factory.NewIdentifier("kept"), nil),
		},
	})
	if got := tsgoBindingNameIdents(withHole); len(got) != 1 || got[0] != "kept" {
		t.Fatalf("tsgoBindingNameIdents(nil+omitted+kept) = %#v", got)
	}
	varList := exportArrayHole.AsVariableStatement().DeclarationList.AsVariableDeclarationList()
	orig := varList.Declarations.Nodes
	varList.Declarations.Nodes = append([]*tsast.Node{nil}, orig...)
	if got := tsgoExportDeclarationNames(exportArrayHole); len(got) != 2 {
		t.Fatalf("tsgoExportDeclarationNames(with nil decl) = %#v", got)
	}
	varList.Declarations.Nodes = orig
}

func TestTSGoParseDecoratorObjectAndClassMembers(t *testing.T) {
	content := "import BaseModel from './base'\n" +
		"import * as decorators from '@/decorators'\n" +
		"import { Field, Column } from './field'\n" +
		"const alias = 'runtime'\n" +
		"@decorators.Model({ table: 'users', flags: [1, true, null, { deep: 'v' }], alias })\n" +
		"export default abstract class User extends decorators.Entity {\n" +
		"  @Field({ label: 'Name', tags: ['a', 2] })\n" +
		"  readonly name: string\n" +
		"  @Column()\n" +
		"  #meta: { enabled: true }\n" +
		"  values: number[]\n" +
		"  async save<T extends BaseModel>(this: User, payload: T): Promise<void> { return }\n" +
		"  syncMethod(): void {}\n" +
		"}\n"

	parser, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/user.ts", content)
	classNode := parser.tsgoFindClassNode(ctx, "")
	if classNode == nil {
		t.Fatal("expected class node")
	}

	if got := tsgoNodeTypeName(nil); got != "" {
		t.Fatalf("tsgoNodeTypeName(nil) = %q, want empty", got)
	}
	if got := tsgoNodeTypeName(classNode); got == "" {
		t.Fatal("expected class node type name to be non-empty")
	}

	decoratorNode := classNode.Decorators()[0]
	decorator, err := parser.tsgoParseDecorator(ctx, decoratorNode)
	if err != nil {
		t.Fatalf("tsgoParseDecorator() error = %v", err)
	}
	if decorator == nil || decorator.Name != "Model" || decorator.ReferenceIdent != "" {
		t.Fatalf("unexpected class decorator: %#v", decorator)
	}
	if decorator.ModuleSpecPath != "/virtual/modules/test/decorators" {
		t.Fatalf("unexpected decorator module path: %q", decorator.ModuleSpecPath)
	}
	if len(decorator.Arguments) != 1 {
		t.Fatalf("expected one decorator argument, got %#v", decorator.Arguments)
	}
	if decorator.Arguments[0].Type != "ObjectLiteral" || len(decorator.Arguments[0].ObjectProperties) != 2 {
		t.Fatalf("unexpected decorator argument payload: %#v", decorator.Arguments[0])
	}

	classInfo, err := parser.ParseClassNode(nil, nil)
	if err != nil {
		t.Fatalf("ParseClassNode() error = %v", err)
	}
	if classInfo == nil || classInfo.Name != "User" || !classInfo.Abstract {
		t.Fatalf("unexpected class info: %#v", classInfo)
	}
	if classInfo.Extends == nil || classInfo.Extends.Name != "Entity" || classInfo.Extends.ReferenceIdent != "Entity" || classInfo.Extends.ModuleSpecPath != "/virtual/modules/test/decorators" {
		t.Fatalf("unexpected extends info: %#v", classInfo.Extends)
	}
	if len(classInfo.Decorators) != 1 || len(classInfo.MemberVars) != 3 || len(classInfo.MemberMethods) != 2 {
		t.Fatalf("unexpected class members: decorators=%d vars=%d methods=%d", len(classInfo.Decorators), len(classInfo.MemberVars), len(classInfo.MemberMethods))
	}

	var nameVar, metaVar, valuesVar *MemberVar
	for _, memberVar := range classInfo.MemberVars {
		switch memberVar.Name {
		case "name":
			nameVar = memberVar
		case "#meta":
			metaVar = memberVar
		case "values":
			valuesVar = memberVar
		}
	}
	if nameVar == nil || !nameVar.IsReadonly || nameVar.AccessibilityModifier != "public" || nameVar.TypeAnnotation != "string" {
		t.Fatalf("unexpected name var: %#v", nameVar)
	}
	if len(nameVar.Decorators) != 1 || nameVar.Decorators[0].Name != "Field" || nameVar.Decorators[0].ModuleSpecPath != "/virtual/modules/test/service/field" {
		t.Fatalf("unexpected name var decorators: %#v", nameVar.Decorators)
	}
	if metaVar == nil || metaVar.AccessibilityModifier != "private" || metaVar.TypeAnnotation != "jsonobject" || metaVar.TsTypeReference != "jsonobject" {
		t.Fatalf("unexpected private meta var: %#v", metaVar)
	}
	if valuesVar == nil || valuesVar.TypeAnnotation != "number[]" || valuesVar.TsTypeReference != "number" {
		t.Fatalf("unexpected values var: %#v", valuesVar)
	}

	method := classInfo.MemberMethods[0]
	if method.Name != "save" || method.AccessibilityModifier != "public" || method.TypeAnnotation != "Promise<void>" {
		t.Fatalf("unexpected async method: %#v", method)
	}
	if len(method.Parameters) != 2 || method.Parameters[0].Name != "this" || method.Parameters[1].Name != "payload" {
		t.Fatalf("unexpected method parameters: %#v", method.Parameters)
	}
	if len(method.TypeParameters) != 1 || method.TypeParameters[0].Name != "T" || method.TypeParameters[0].ReferenceIdent != "default" || method.TypeParameters[0].ModuleSpecPath != "/virtual/modules/test/service/base" {
		t.Fatalf("unexpected type parameters: %#v", method.TypeParameters)
	}

	metaNode := findClassMemberByKind(classNode, tsast.KindPropertyDeclaration, "#meta")
	if metaNode == nil {
		t.Fatal("expected #meta property node")
	}
	metaMember, err := parser.tsgoParseMemberVar(ctx, metaNode)
	if err != nil {
		t.Fatalf("tsgoParseMemberVar(#meta) error = %v", err)
	}
	if metaMember == nil || metaMember.Name != "#meta" {
		t.Fatalf("unexpected parsed meta member: %#v", metaMember)
	}

	saveNode := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "save")
	if saveNode == nil {
		t.Fatal("expected save method node")
	}
	parsedMethod, err := parser.tsgoParseMemberMethod(ctx, saveNode)
	if err != nil {
		t.Fatalf("tsgoParseMemberMethod(save) error = %v", err)
	}
	if parsedMethod == nil || parsedMethod.Name != "save" {
		t.Fatalf("unexpected parsed method: %#v", parsedMethod)
	}
	if syncNode := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "syncMethod"); syncNode != nil {
		parsedSync, err := parser.tsgoParseMemberMethod(ctx, syncNode)
		if err != nil {
			t.Fatalf("tsgoParseMemberMethod(syncMethod) error = %v", err)
		}
		if parsedSync == nil || parsedSync.Name != "syncMethod" {
			t.Fatalf("expected sync method to be parsed, got %#v", parsedSync)
		}
	}

	if ids := tsgoCollectReferenceIdents(classNode.AsClassDeclaration().HeritageClauses.Nodes[0].AsHeritageClause().Types.Nodes[0].AsExpressionWithTypeArguments().Expression); len(ids) != 2 || ids[0] != "decorators" || ids[1] != "Entity" {
		t.Fatalf("unexpected reference idents: %#v", ids)
	}
	if ids := tsgoCollectReferenceIdents(nil); ids != nil {
		t.Fatalf("expected nil reference idents, got %#v", ids)
	}

	objectNode := decoratorNode.AsDecorator().Expression.AsCallExpression().Arguments.Nodes[0]
	convertedMap, err := parser.tsgoConvertObjectLiteralToMap(ctx, objectNode)
	if err != nil {
		t.Fatalf("tsgoConvertObjectLiteralToMap() error = %v", err)
	}
	if convertedMap["table"] != "users" || convertedMap["alias"] != "alias" {
		t.Fatalf("unexpected converted object literal: %#v", convertedMap)
	}
	flags, ok := convertedMap["flags"].([]interface{})
	if !ok || len(flags) != 4 {
		t.Fatalf("unexpected converted flags: %#v", convertedMap["flags"])
	}
	deep, ok := flags[3].(map[string]interface{})
	if !ok || deep["deep"] != "v" {
		t.Fatalf("unexpected nested object literal: %#v", flags[3])
	}
	properties := parser.tsgoExtractObjectProperties(ctx, objectNode)
	if len(properties) != 2 || properties[0].Name != "table" || properties[1].ValueKind != "ArrayLiteral" {
		t.Fatalf("unexpected extracted object properties: %#v", properties)
	}

	if got, err := parser.tsgoConvertLiteralToInterface(ctx, objectNode.AsObjectLiteralExpression().Properties.Nodes[0].AsPropertyAssignment().Initializer); err != nil || got != "users" {
		t.Fatalf("tsgoConvertLiteralToInterface() = %#v, %v", got, err)
	}
	arrayNode := objectNode.AsObjectLiteralExpression().Properties.Nodes[1].AsPropertyAssignment().Initializer
	if got, err := parser.tsgoConvertArrayLiteralToArray(ctx, arrayNode); err != nil || len(got) != 4 {
		t.Fatalf("tsgoConvertArrayLiteralToArray() = %#v, %v", got, err)
	}

	if got := tsgoNodeTypeName(objectNode); got != "ObjectLiteral" {
		t.Fatalf("tsgoNodeTypeName(object) = %q, want ObjectLiteral", got)
	}
	if got := tsgoNodeTypeName(arrayNode); got != "ArrayLiteral" {
		t.Fatalf("tsgoNodeTypeName(array) = %q, want ArrayLiteral", got)
	}
	if got := tsgoNodeTypeName(objectNode.AsObjectLiteralExpression().Properties.Nodes[2].AsShorthandPropertyAssignment().Name()); got != "IdentExpr" {
		t.Fatalf("tsgoNodeTypeName(identifier) = %q, want IdentExpr", got)
	}
	if !tsgoIsLiteralNode(objectNode.AsObjectLiteralExpression().Properties.Nodes[0].AsPropertyAssignment().Initializer) {
		t.Fatal("expected string literal to be detected as literal")
	}
	if tsgoIsLiteralNode(objectNode) {
		t.Fatal("did not expect object literal to be treated as literal")
	}
}

func TestParseTSGoImportExportCtx_AbsPathErrorOnRelativePath(t *testing.T) {
	t.Parallel()
	prev := filepathAbsForParseTSTreeFn
	t.Cleanup(func() { filepathAbsForParseTSTreeFn = prev })
	filepathAbsForParseTSTreeFn = func(string) (string, error) {
		return "", errors.New("abs failed")
	}
	p := &TsParser{Path: "rel/module.ts", Content: "export const x = 1\n"}
	if _, err := p.parseTSGoImportExportCtx(); err == nil || !strings.Contains(err.Error(), "abs failed") {
		t.Fatalf("err = %v", err)
	}
}

func TestParseTSGoImportExportCtx_SkipsNilTopLevelStatements(t *testing.T) {
	_, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/stmts.ts", "import { a } from './a'\nexport { a }\n")
	orig := ctx.source.Statements.Nodes
	ctx.source.Statements.Nodes = append([]*tsast.Node{nil, nil}, orig...)
	t.Cleanup(func() { ctx.source.Statements.Nodes = orig })
	if len(ctx.imports) == 0 || len(ctx.exports) == 0 {
		t.Fatalf("imports=%#v exports=%#v", ctx.imports, ctx.exports)
	}
}

func TestParseImport_SkipsEmptyBindingLocalName(t *testing.T) {
	_, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/import_name.ts", "import { kept } from './peer'\n")
	for _, stmt := range ctx.source.Statements.Nodes {
		if stmt == nil || stmt.Kind != tsast.KindImportDeclaration {
			continue
		}
		named := stmt.AsImportDeclaration().ImportClause.AsImportClause().NamedBindings.AsNamedImports()
		factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
		emptySpec := factory.NewImportSpecifier(false, nil, factory.NewIdentifier(""))
		orig := named.Elements.Nodes
		named.Elements.Nodes = append([]*tsast.Node{emptySpec}, orig...)
		t.Cleanup(func() { named.Elements.Nodes = orig })
		ctx.parseImport(stmt)
		break
	}
	if ctx.imports["kept"] == nil {
		t.Fatalf("imports = %#v", ctx.imports)
	}
}

func TestTsgoPropertyName_TrimsQuotedFallbackText(t *testing.T) {
	t.Parallel()
	_, ctx := mustParseTSGoCtx(t, "/virtual/x.ts", "const o = { '\"wrapped\"': 1 }\n")
	varNode := findFirstStatementByKind(ctx, tsast.KindVariableStatement)
	prop := varNode.AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].
		AsVariableDeclaration().Initializer.AsObjectLiteralExpression().Properties.Nodes[0].AsPropertyAssignment()
	if got := tsgoPropertyName(ctx, prop.Name()); got == "" {
		t.Fatalf("property name = %q", got)
	}
}

func TestTsgoExtractObjectProperties_WrongKindNode(t *testing.T) {
	t.Parallel()
	p := &TsParser{}
	if got := p.tsgoExtractObjectProperties(nil, nil); len(got) != 0 {
		t.Fatalf("nil object = %#v", got)
	}
}

func TestTsgoConvertAndDecoratorInjectedErrors(t *testing.T) {
	prevInject := injectTsgoConvertErr
	prevMarshal := jsonMarshalForASTFn
	t.Cleanup(func() {
		injectTsgoConvertErr = prevInject
		jsonMarshalForASTFn = prevMarshal
	})
	injectTsgoConvertErr = errors.New("convert failed")
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/inject.ts", "const o = { a: 1, b: [{ c: 1 }] }\n")
	varNode := findFirstStatementByKind(ctx, tsast.KindVariableStatement)
	init := varNode.AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].AsVariableDeclaration().Initializer
	if _, err := p.tsgoConvertObjectLiteralToMap(ctx, init); err == nil {
		t.Fatal("expected nested object convert error")
	}
	injectTsgoConvertErr = nil

	content := `
import { Deco } from './decorators'
@Deco({ nested: { a: 1 } })
export default class Box {}
`
	p, ctx = mustParseTSGoCtx(t, "/virtual/modules/test/service/dec_err.ts", content)
	classNode := p.tsgoFindClassNode(ctx, "")
	injectTsgoConvertErr = errors.New("convert failed")
	if _, err := p.tsgoParseDecorator(ctx, classNode.Decorators()[0]); err == nil {
		t.Fatal("expected decorator convert error")
	}
	injectTsgoConvertErr = nil

	jsonMarshalForASTFn = func(any) ([]byte, error) { return nil, errors.New("marshal failed") }
	if _, err := p.tsgoParseDecorator(ctx, classNode.Decorators()[0]); err == nil {
		t.Fatal("expected marshal error")
	}
}

func TestTsgoParseDecorator_NamespaceCalleeAndCallArgument(t *testing.T) {
	t.Parallel()
	content := `
import * as deco from './decorators'
@deco.Simple(compute())
export default class Widget {}
`
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/ns_dec.ts", content)
	classNode := p.tsgoFindClassNode(ctx, "")
	dec, err := p.tsgoParseDecorator(ctx, classNode.Decorators()[0])
	if err != nil || dec == nil || dec.ModuleSpecPath == "" {
		t.Fatalf("decorator = %#v err=%v", dec, err)
	}
	if len(dec.Arguments) != 1 || !strings.Contains(dec.Arguments[0].Value, "compute") {
		t.Fatalf("call argument = %#v", dec.Arguments)
	}
}

func TestTsgoParseExtends_SkipsNilHeritageNodes(t *testing.T) {
	t.Parallel()
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/heritage.ts", "export default class X extends Base {}\n")
	classNode := p.tsgoFindClassNode(ctx, "")
	heritage := classNode.AsClassDeclaration().HeritageClauses
	orig := heritage.Nodes
	heritage.Nodes = append([]*tsast.Node{nil}, orig...)
	t.Cleanup(func() { heritage.Nodes = orig })
	ext, err := p.tsgoParseExtends(ctx, classNode)
	if err != nil || ext == nil || ext.Name != "Base" {
		t.Fatalf("extends = %#v %v", ext, err)
	}
}

func TestTsgoParseMemberVar_DecoratorErrorAndPrivateModifier(t *testing.T) {
	prev := injectTsgoConvertErr
	t.Cleanup(func() { injectTsgoConvertErr = prev })
	injectTsgoConvertErr = errors.New("decorator convert failed")
	content := `
import { Deco } from './d'
export default class Svc {
	@Deco({ nested: { a: 1 } })
	private secret: string
}
`
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/priv_var.ts", content)
	classNode := p.tsgoFindClassNode(ctx, "")
	prop := findClassMemberByKind(classNode, tsast.KindPropertyDeclaration, "secret")
	if _, err := p.tsgoParseMemberVar(ctx, prop); err == nil {
		t.Fatal("expected decorator error")
	}
	injectTsgoConvertErr = nil
	member, err := p.tsgoParseMemberVar(ctx, prop)
	if err != nil || member == nil || member.AccessibilityModifier != "private" {
		t.Fatalf("private member = %#v %v", member, err)
	}
}

func TestTsgoParseMemberMethod_VisibilityAndConstructorSkip(t *testing.T) {
	t.Parallel()
	content := `
export default class Svc {
  private hidden(): void {}
  protected guarded(): void {}
  constructor() {}
}
`
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/method_vis.ts", content)
	classNode := p.tsgoFindClassNode(ctx, "")
	if ctor := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "constructor"); ctor != nil {
		if m, err := p.tsgoParseMemberMethod(ctx, ctor); err != nil || m != nil {
			t.Fatalf("constructor = %#v %v", m, err)
		}
	}
	hidden := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "hidden")
	got, err := p.tsgoParseMemberMethod(ctx, hidden)
	if err != nil || got == nil || got.AccessibilityModifier != "private" {
		t.Fatalf("hidden = %#v %v", got, err)
	}
	guarded := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "guarded")
	got, err = p.tsgoParseMemberMethod(ctx, guarded)
	if err != nil || got == nil || got.AccessibilityModifier != "protected" {
		t.Fatalf("guarded = %#v %v", got, err)
	}
}

func TestTsgoParseMemberMethod_DecoratorErrorAndNilTypeParameter(t *testing.T) {
	prev := injectTsgoConvertErr
	t.Cleanup(func() { injectTsgoConvertErr = prev })
	content := `
import { Deco } from './d'
export default class Svc {
	@Deco({ nested: { a: 1 } })
	run<T>(value: T): void {}
}
`
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/method_dec.ts", content)
	classNode := p.tsgoFindClassNode(ctx, "")
	method := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "run")
	decl := method.AsMethodDeclaration()
	if decl.TypeParameters != nil {
		orig := decl.TypeParameters.Nodes
		decl.TypeParameters.Nodes = append([]*tsast.Node{nil}, orig...)
		t.Cleanup(func() { decl.TypeParameters.Nodes = orig })
	}
	injectTsgoConvertErr = errors.New("decorator convert failed")
	if _, err := p.tsgoParseMemberMethod(ctx, method); err == nil {
		t.Fatal("expected decorator error on method")
	}
}

func TestTsgoFindClassNode_SkipsNilClassStatement(t *testing.T) {
	t.Parallel()
	_, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/classes.ts", "export default class Only {}\n")
	orig := ctx.source.Statements.Nodes
	ctx.source.Statements.Nodes = append([]*tsast.Node{nil}, orig...)
	t.Cleanup(func() { ctx.source.Statements.Nodes = orig })
	p := &TsParser{Path: ctx.path, ImportsMap: ctx.imports, ExportsMap: ctx.exports}
	if got := p.tsgoFindClassNode(ctx, ""); got == nil {
		t.Fatal("expected default export class")
	}
}

func TestTsgoParseClassNode_PropagatesMemberAndDecoratorErrors(t *testing.T) {
	prev := injectTsgoConvertErr
	t.Cleanup(func() { injectTsgoConvertErr = prev })
	content := `
import { Deco } from './d'
@Deco({ outer: { a: 1 } })
export default class Broken {
  @Deco({ inner: { b: 1 } })
  broken(): void {}
}
`
	p := &TsParser{
		Path:    "/virtual/modules/test/service/broken.ts",
		Content: content,
	}
	injectTsgoConvertErr = errors.New("convert failed")
	if _, err := p.tsgoParseClassNode(""); err == nil {
		t.Fatal("expected class parse error")
	}
}

func TestTsgoParseMemberVar_ProtectedModifier(t *testing.T) {
	t.Parallel()
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/protected.ts", "export default class S { protected count: number }\n")
	classNode := p.tsgoFindClassNode(ctx, "")
	prop := findClassMemberByKind(classNode, tsast.KindPropertyDeclaration, "count")
	member, err := p.tsgoParseMemberVar(ctx, prop)
	if err != nil || member == nil || member.AccessibilityModifier != "protected" {
		t.Fatalf("member = %#v %v", member, err)
	}
}

func TestTsgoParseMemberMethod_DecoratedAndPrivateName(t *testing.T) {
	t.Parallel()
	content := `
import { Deco } from './d'
export default class S {
	@Deco('x')
	run(): void {}
	#hidden(): void {}
}
`
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/method_dec_ok.ts", content)
	classNode := p.tsgoFindClassNode(ctx, "")
	run := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "run")
	method, err := p.tsgoParseMemberMethod(ctx, run)
	if err != nil || method == nil || len(method.Decorators) != 1 {
		t.Fatalf("decorated method = %#v %v", method, err)
	}
	if hid := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "#hidden"); hid != nil {
		if m, err := p.tsgoParseMemberMethod(ctx, hid); err != nil || m == nil || m.AccessibilityModifier != "private" {
			t.Fatalf("hidden method = %#v %v", m, err)
		}
	}
}

func TestTsgoParseMemberMethod_SkipsNilParameter(t *testing.T) {
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/param_nil.ts", "export default class S { go(x: string): void {} }\n")
	classNode := p.tsgoFindClassNode(ctx, "")
	method := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "go")
	decl := method.AsMethodDeclaration()
	if decl.Parameters != nil {
		orig := decl.Parameters.Nodes
		decl.Parameters.Nodes = append([]*tsast.Node{nil}, orig...)
		t.Cleanup(func() { decl.Parameters.Nodes = orig })
	}
	if m, err := p.tsgoParseMemberMethod(ctx, method); err != nil || m == nil || len(m.Parameters) != 1 {
		t.Fatalf("method = %#v %v", m, err)
	}
}

func TestTsgoParseExtends_SkipsNilHeritageType(t *testing.T) {
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/ext.ts", "export default class X extends Base {}\n")
	classNode := p.tsgoFindClassNode(ctx, "")
	heritage := classNode.AsClassDeclaration().HeritageClauses.Nodes[0].AsHeritageClause()
	orig := heritage.Types.Nodes
	heritage.Types.Nodes = []*tsast.Node{nil}
	t.Cleanup(func() { heritage.Types.Nodes = orig })
	if ext, err := p.tsgoParseExtends(ctx, classNode); err != nil || ext != nil {
		t.Fatalf("extends = %#v %v", ext, err)
	}
}

func TestTsgoParseClassNode_PropagatesMemberErrorsOnDecoratedField(t *testing.T) {
	prev := injectTsgoConvertErr
	t.Cleanup(func() { injectTsgoConvertErr = prev })
	content := `
import { Deco } from './d'
export default class Broken {
	@Deco({ nested: { a: 1 } })
	bad: string
}
`
	p := &TsParser{Path: "/virtual/modules/test/service/field_dec.ts", Content: content}
	injectTsgoConvertErr = errors.New("convert failed")
	if _, err := p.tsgoParseClassNode(""); err == nil {
		t.Fatal("expected member var decorator error")
	}
}

func TestNestedLiteralConvertInjectBranches(t *testing.T) {
	prev := injectTsgoConvertErr
	t.Cleanup(func() { injectTsgoConvertErr = prev })

	cases := []struct {
		src  string
		kind string
	}{
		{"const v = [[1]]\n", "nested array"},
		{"const v = [{a: 1}]\n", "object element"},
		{"const v = [1]\n", "literal element"},
	}
	for _, tc := range cases {
		injectTsgoConvertErr = errors.New("nested convert failed")
		p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/nested.ts", tc.src)
		varNode := findFirstStatementByKind(ctx, tsast.KindVariableStatement)
		init := varNode.AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].AsVariableDeclaration().Initializer
		if _, err := p.tsgoConvertArrayLiteralToArray(ctx, init); err == nil {
			t.Fatalf("%s: expected nested convert failure", tc.kind)
		}
	}
}

func TestTsgoParseDecorator_JsonMarshalAndSpreadArg(t *testing.T) {
	prev := jsonMarshalForASTFn
	t.Cleanup(func() { jsonMarshalForASTFn = prev })
	calls := 0
	jsonMarshalForASTFn = func(v any) ([]byte, error) {
		calls++
		if calls >= 2 {
			return nil, errors.New("marshal failed")
		}
		return json.Marshal(v)
	}
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/dec_marshal.ts",
		"import { Deco } from './d'\n@Deco(1, { a: 1 })\nexport default class X {}\n")
	classNode := p.tsgoFindClassNode(ctx, "")
	if _, err := p.tsgoParseDecorator(ctx, classNode.Decorators()[0]); err == nil {
		t.Fatal("expected second marshal failure")
	}

	jsonMarshalForASTFn = json.Marshal
	p, ctx = mustParseTSGoCtx(t, "/virtual/modules/test/service/dec_spread.ts",
		"import { Deco } from './d'\n@Deco(...spread())\nexport default class Y {}\n")
	classNode = p.tsgoFindClassNode(ctx, "")
	dec, err := p.tsgoParseDecorator(ctx, classNode.Decorators()[0])
	if err != nil || dec == nil || len(dec.Arguments) == 0 {
		t.Fatalf("spread decorator = %#v %v", dec, err)
	}
}

func TestTsgoParseMemberMethod_ProtectedAndHashPrivate(t *testing.T) {
	t.Parallel()
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/method_hash.ts", `
export default class S {
  protected pub(): void {}
  #secret(): void {}
}
`)
	classNode := p.tsgoFindClassNode(ctx, "")
	if prot := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "pub"); prot != nil {
		got, err := p.tsgoParseMemberMethod(ctx, prot)
		if err != nil || got == nil || got.AccessibilityModifier != "protected" {
			t.Fatalf("protected = %#v %v", got, err)
		}
	}
	if hid := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "#secret"); hid != nil {
		got, err := p.tsgoParseMemberMethod(ctx, hid)
		if err != nil || got == nil || got.AccessibilityModifier != "private" {
			t.Fatalf("hash private = %#v %v", got, err)
		}
	}
}

func TestTsgoParseClassNode_AllMemberFailurePaths(t *testing.T) {
	prev := injectTsgoConvertErr
	t.Cleanup(func() { injectTsgoConvertErr = prev })
	injectTsgoConvertErr = errors.New("convert failed")
	p := &TsParser{
		Path: "/virtual/modules/test/service/class_fail.ts",
		Content: `
import { Deco } from './d'
export default class Bad {
  @Deco({ nested: { a: 1 } })
  field: string
  @Deco({ nested: { b: 1 } })
  run(): void {}
}
`,
	}
	if _, err := p.tsgoParseClassNode(""); err == nil {
		t.Fatal("expected class parse failure")
	}
}

func TestParseTSGoImportExportCtx_NilStatements(t *testing.T) {
	prev := tsgoImportExportTopLevelStatementsFn
	t.Cleanup(func() { tsgoImportExportTopLevelStatementsFn = prev })
	p := &TsParser{Path: "/virtual/modules/test/service/nil_stmt.ts", Content: "import { a } from './a'\nexport { a }\n"}
	ctx, err := p.parseTSGoImportExportCtx()
	if err != nil {
		t.Fatalf("parse: %v", err)
	}
	orig := append([]*tsast.Node{}, ctx.source.Statements.Nodes...)
	tsgoImportExportTopLevelStatementsFn = func(source *tsast.SourceFile) []*tsast.Node {
		return append([]*tsast.Node{nil, nil}, orig...)
	}
	if ctx2, err := p.parseTSGoImportExportCtx(); err != nil {
		t.Fatalf("reparse: %v", err)
	} else if ctx2.imports["a"] == nil || ctx2.exports["a"] == nil {
		t.Fatalf("imports=%#v exports=%#v", ctx2.imports, ctx2.exports)
	}
}

func TestParseExport_SkipsEmptyExportName(t *testing.T) {
	_, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/export_empty.ts", "export { kept } from './peer'\n")
	for _, stmt := range ctx.source.Statements.Nodes {
		if stmt == nil || stmt.Kind != tsast.KindExportDeclaration {
			continue
		}
		named := stmt.AsExportDeclaration().ExportClause.AsNamedExports()
		factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
		empty := factory.NewExportSpecifier(false, nil, factory.NewIdentifier(""))
		orig := named.Elements.Nodes
		named.Elements.Nodes = append([]*tsast.Node{empty}, orig...)
		t.Cleanup(func() { named.Elements.Nodes = orig })
		ctx.parseExport(stmt)
		break
	}
	if ctx.exports["kept"] == nil {
		t.Fatalf("exports = %#v", ctx.exports)
	}
}

func TestTsgoConvertObjectLiteralToMap_SkipsNilAndPropagatesArrayError(t *testing.T) {
	prev := injectTsgoConvertErr
	t.Cleanup(func() { injectTsgoConvertErr = prev })
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/obj_map.ts", "const o = { '': 1, arr: [{ a: 1 }] }\n")
	varNode := findFirstStatementByKind(ctx, tsast.KindVariableStatement)
	init := varNode.AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].AsVariableDeclaration().Initializer
	props := init.AsObjectLiteralExpression().Properties
	orig := props.Nodes
	props.Nodes = append([]*tsast.Node{nil}, orig...)
	t.Cleanup(func() { props.Nodes = orig })
	if m, err := p.tsgoConvertObjectLiteralToMap(ctx, init); err != nil || len(m) == 0 {
		t.Fatalf("map = %#v %v", m, err)
	}
	injectTsgoConvertErr = errors.New("array convert failed")
	if _, err := p.tsgoConvertObjectLiteralToMap(ctx, init); err == nil {
		t.Fatal("expected nested array convert error")
	}
}

func TestTsgoParseDecorator_LiteralAndArrayFailureBranches(t *testing.T) {
	prevInject := injectTsgoConvertErr
	prevMarshal := jsonMarshalForASTFn
	t.Cleanup(func() {
		injectTsgoConvertErr = prevInject
		jsonMarshalForASTFn = prevMarshal
	})
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/dec_literal.ts",
		"import { Deco } from './d'\n@Deco('x')\nexport default class X {}\n")
	literalDec := p.tsgoFindClassNode(ctx, "").Decorators()[0]
	injectTsgoConvertErr = errors.New("literal failed")
	if _, err := p.tsgoParseDecorator(ctx, literalDec); err == nil {
		t.Fatal("expected literal convert failure")
	}

	p, ctx = mustParseTSGoCtx(t, "/virtual/modules/test/service/dec_array.ts",
		"import { Deco } from './d'\n@Deco([{ a: 1 }])\nexport default class Y {}\n")
	arrayDec := p.tsgoFindClassNode(ctx, "").Decorators()[0]
	injectTsgoConvertErr = errors.New("array failed")
	if _, err := p.tsgoParseDecorator(ctx, arrayDec); err == nil {
		t.Fatal("expected array convert failure")
	}

	injectTsgoConvertErr = nil
	jsonMarshalForASTFn = func(any) ([]byte, error) { return nil, errors.New("marshal failed") }
	if _, err := p.tsgoParseDecorator(ctx, arrayDec); err == nil {
		t.Fatal("expected marshal failure on array decorator arg")
	}
	pLit, ctxLit := mustParseTSGoCtx(t, "/virtual/modules/test/service/dec_literal_marshal.ts",
		"import { Deco } from './d'\n@Deco('x')\nexport default class X {}\n")
	literalDec = pLit.tsgoFindClassNode(ctxLit, "").Decorators()[0]
	if _, err := pLit.tsgoParseDecorator(ctxLit, literalDec); err == nil {
		t.Fatal("expected marshal failure on literal decorator arg")
	}
}

func TestTsgoParseMemberMethod_SkipsEmptyNameAndNilTypeParameter(t *testing.T) {
	p, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/method_edges.ts", "export default class S { go<T>(): void {} }\n")
	classNode := p.tsgoFindClassNode(ctx, "")
	method := findClassMemberByKind(classNode, tsast.KindMethodDeclaration, "go")
	decl := method.AsMethodDeclaration()
	if decl.TypeParameters != nil {
		orig := decl.TypeParameters.Nodes
		decl.TypeParameters.Nodes = append([]*tsast.Node{nil}, orig...)
		t.Cleanup(func() { decl.TypeParameters.Nodes = orig })
	}
	if m, err := p.tsgoParseMemberMethod(ctx, method); err != nil || m == nil || m.Name != "go" {
		t.Fatalf("method = %#v %v", m, err)
	}
	factory := tsast.NewNodeFactory(tsast.NodeFactoryHooks{})
	emptyName := factory.NewMethodDeclaration(nil, nil, factory.NewIdentifier(""), nil, nil, nil, nil, nil, nil)
	if m, err := p.tsgoParseMemberMethod(ctx, emptyName); err != nil || m != nil {
		t.Fatalf("empty name = %#v %v", m, err)
	}
}

func TestTsgoParseClassNode_ExtendsNilMemberAndMethodDecoratorError(t *testing.T) {
	prevExtends := injectTsgoExtendsErr
	prevInject := injectTsgoConvertErr
	t.Cleanup(func() {
		injectTsgoExtendsErr = prevExtends
		injectTsgoConvertErr = prevInject
	})
	content := `
import { Deco } from './d'
export default class S {
  @Deco({ inner: { a: 1 } })
  run(): void {}
}
`
	p := &TsParser{Path: "/virtual/modules/test/service/class_edges.ts", Content: content}
	injectTsgoExtendsErr = errors.New("extends failed")
	if _, err := p.tsgoParseClassNode(""); err == nil {
		t.Fatal("expected extends error")
	}
	injectTsgoExtendsErr = nil
	prevHook := tsgoAfterParseSourceHookFn
	t.Cleanup(func() { tsgoAfterParseSourceHookFn = prevHook })
	tsgoAfterParseSourceHookFn = func(source *tsast.SourceFile) {
		for _, stmt := range source.Statements.Nodes {
			if stmt == nil || stmt.Kind != tsast.KindClassDeclaration {
				continue
			}
			members := stmt.AsClassDeclaration().Members
			if members == nil {
				continue
			}
			members.Nodes = append([]*tsast.Node{nil}, members.Nodes...)
		}
	}
	nilMemberParser := &TsParser{
		Path:    "/virtual/modules/test/service/class_nil_member.ts",
		Content: "export default class S { ok(): void {} }\n",
	}
	if _, err := nilMemberParser.tsgoParseClassNode(""); err != nil {
		t.Fatalf("nil member: %v", err)
	}
	tsgoAfterParseSourceHookFn = prevHook
	injectTsgoConvertErr = errors.New("method decorator failed")
	p.Content = content
	if _, err := p.tsgoParseClassNode(""); err == nil {
		t.Fatal("expected method decorator error in class parse")
	}
}
