// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package extract

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/internal/parser/tsgoctx"
	"golang.org/x/net/html"
)

func findFirstCallExpr(source *tsast.SourceFile) *tsast.Node {
	if source == nil {
		return nil
	}
	var found *tsast.Node
	var walk func(*tsast.Node)
	walk = func(node *tsast.Node) {
		if node == nil || found != nil {
			return
		}
		if node.Kind == tsast.KindCallExpression {
			found = node
			return
		}
		node.ForEachChild(func(child *tsast.Node) bool {
			walk(child)
			return false
		})
	}
	for _, stmt := range source.Statements.Nodes {
		walk(stmt)
	}
	return found
}

func TestCollectScriptParseErrorAndWalkGuards(t *testing.T) {
	t.Parallel()
	prev := collectScriptParseFn
	t.Cleanup(func() { collectScriptParseFn = prev })
	collectScriptParseFn = func(map[string]string, string, string, bool) (*tsgoctx.ParseCtx, error) {
		return nil, errors.New("parse boom")
	}
	terms, issues := CollectScript(CollectOptions{ModuleName: "m", RelPath: "broken.ts"}, "const x = 1")
	if len(terms) != 0 {
		t.Fatalf("terms=%#v", terms)
	}
	if len(issues) != 1 || issues[0].Code != "parse_error" {
		t.Fatalf("issues=%#v", issues)
	}

	ctxWalk, err := tsgoctx.Parse(nil, "walk.ts", `_t('ok')`)
	if err != nil {
		t.Fatal(err)
	}
	c := &scriptCollector{
		opts:                   CollectOptions{ModuleName: "m", RelPath: "walk.ts"},
		ctx:                    ctxWalk,
		translateIdents:        map[string]bool{},
		referenceIdents:        map[string]bool{},
		translateDefaultScopes: map[string]string{},
	}
	c.walk(nil, "")
	callNode := findFirstCallExpr(ctxWalk.Source)
	if callNode == nil {
		t.Fatal("missing call expression")
	}
	prevAs := asCallExpressionFn
	asCallExpressionFn = func(*tsast.Node) *tsast.CallExpression { return nil }
	c.handleCall(callNode, "")
	if c.tryRegisterCreateTranslate(callNode, nil) {
		t.Fatal("nil call expr should not register")
	}
	asCallExpressionFn = prevAs
}

func TestObjectLiteralAndBindingPatternSeamGuards(t *testing.T) {
	t.Parallel()
	if asCallExpressionFn(nil) != nil {
		t.Fatal("nil as call")
	}
	col := &scriptCollector{ctx: &tsgoctx.ParseCtx{}}
	if col.isTranslateCallee(nil) || col.isTranslateCallee(&tsast.Node{Kind: tsast.KindPropertyAccessExpression}) {
		t.Fatal("non-translate callee")
	}

	prevProps := objectLiteralPropertyNodesFn
	prevBind := bindingPatternElementsNodesFn
	t.Cleanup(func() {
		objectLiteralPropertyNodesFn = prevProps
		bindingPatternElementsNodesFn = prevBind
	})
	objectLiteralPropertyNodesFn = func(*tsast.ObjectLiteralExpression) []*tsast.Node {
		return []*tsast.Node{nil, {Kind: tsast.KindShorthandPropertyAssignment}}
	}
	bindingPatternElementsNodesFn = func(*tsast.BindingPattern) []*tsast.Node {
		return []*tsast.Node{nil, {Kind: tsast.KindOmittedExpression}}
	}
	ctx, err := tsgoctx.Parse(nil, "seam.ts", `const { _t } = createTranslate('m')
defineModelActions('m', { entityTitle: _t('E') })
`)
	if err != nil {
		t.Fatal(err)
	}
	c := &scriptCollector{
		opts:                   CollectOptions{ModuleName: "m", RelPath: "seam.ts"},
		ctx:                    ctx,
		translateIdents:        map[string]bool{"_t": true},
		referenceIdents:        map[string]bool{},
		translateDefaultScopes: map[string]string{},
	}
	registerTranslateBindings(map[string]bool{}, map[string]bool{}, map[string]string{}, "", ctx,
		ctx.Source.Statements.Nodes[0].AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].Name())
	for _, stmt := range ctx.Source.Statements.Nodes {
		c.walk(stmt, "")
	}
}

func TestRegisterTranslateBindingsAndLiteralGuards(t *testing.T) {
	t.Parallel()
	idents := map[string]bool{}
	ref := map[string]bool{}
	scopes := map[string]string{}
	registerTranslateBindings(idents, ref, scopes, "factory", nil, nil)
	registerTranslateBindings(idents, ref, scopes, "", nil, &tsast.Node{Kind: tsast.KindIdentifier})

	ctx, err := tsgoctx.Parse(nil, "bind.ts", `const { _t: alias, _lt } = createTranslate('m', { scope: 's' })`)
	if err != nil {
		t.Fatal(err)
	}
	var nameNode *tsast.Node
	for _, stmt := range ctx.Source.Statements.Nodes {
		if stmt.Kind != tsast.KindVariableStatement {
			continue
		}
		list := stmt.AsVariableStatement().DeclarationList.AsVariableDeclarationList()
		nameNode = list.Declarations.Nodes[0].Name()
	}
	registerTranslateBindings(idents, ref, scopes, "s", ctx, nameNode)
	if !idents["alias"] || !ref["_lt"] || scopes["alias"] != "s" {
		t.Fatalf("bindings = idents%#v ref%#v scopes%#v", idents, ref, scopes)
	}

	ctx2, err := tsgoctx.Parse(nil, "bad.ts", `const v = "\u";`)
	if err != nil {
		t.Fatal(err)
	}
	lit := ctx2.Source.Statements.Nodes[0].AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].Initializer()
	if _, ok := stringLiteralValue(ctx2, lit); ok {
		t.Fatal("invalid literal should fail")
	}
}

func TestIsTranslateCalleeRejectsMemberAccess(t *testing.T) {
	t.Parallel()
	src := `const o = { _t: (s: string) => s }; o._t('Nope')`
	ctx, err := tsgoctx.Parse(nil, "member.ts", src)
	if err != nil {
		t.Fatal(err)
	}
	c := &scriptCollector{
		opts:                   CollectOptions{ModuleName: "m", RelPath: "member.ts"},
		ctx:                    ctx,
		translateIdents:        map[string]bool{},
		referenceIdents:        map[string]bool{},
		translateDefaultScopes: map[string]string{},
	}
	for _, stmt := range ctx.Source.Statements.Nodes {
		c.walk(stmt, "")
	}
	for _, term := range c.terms {
		if term.Src == "Nope" {
			t.Fatalf("member callee should not extract: %#v", c.terms)
		}
	}
}

func TestParseReferenceAndTranslateOptionsGuards(t *testing.T) {
	t.Parallel()
	if _, ok := parseReferenceScope(nil, nil); ok {
		t.Fatal("nil node")
	}
	ctx, _ := tsgoctx.Parse(nil, "x.ts", `const o = { scope: 1, path: 'p', location: 'l' }`)
	obj := ctx.Source.Statements.Nodes[0].AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].Initializer()
	if _, ok := parseReferenceScope(ctx, obj); ok {
		t.Fatal("non-literal scope field")
	}
	if scope, kind := parseTranslateOptions(nil, nil); scope != "" || kind != KindLiteral {
		t.Fatalf("nil options = %q %q", scope, kind)
	}
	if scope := parseCreateTranslateOptions(nil, nil); scope != "" {
		t.Fatalf("nil create options = %q", scope)
	}
}

func TestPropertyAssignmentSeamGuards(t *testing.T) {
	t.Parallel()
	ctx, err := tsgoctx.Parse(nil, "opts.ts", `const o = { scope: 'a', path: 'p', location: 'l' }`)
	if err != nil {
		t.Fatal(err)
	}
	obj := ctx.Source.Statements.Nodes[0].AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].Initializer()
	prev := objectLiteralPropertyNodesFn
	prevPA := asPropertyAssignmentFn
	t.Cleanup(func() {
		objectLiteralPropertyNodesFn = prev
		asPropertyAssignmentFn = prevPA
	})
	objectLiteralPropertyNodesFn = func(*tsast.ObjectLiteralExpression) []*tsast.Node {
		return []*tsast.Node{{Kind: tsast.KindPropertyAssignment}, {Kind: tsast.KindPropertyAssignment}}
	}
	asPropertyAssignmentFn = func(*tsast.Node) *tsast.PropertyAssignment { return nil }
	parseReferenceScope(ctx, obj)
	parseTranslateOptions(ctx, obj)
	parseCreateTranslateOptions(ctx, obj)
}

func TestModelActionsFallsBackToScopePathWhenEntityScopeEmpty(t *testing.T) {
	t.Parallel()
	src := `const { _t } = createTranslate('auth')
defineModelActions('m', { entityTitle: _t('Lonely') })
`
	terms, _ := CollectScript(CollectOptions{ModuleName: "auth", RelPath: ""}, src)
	found := false
	for _, term := range terms {
		if term.Src == "Create Lonely" && term.Scope == "" {
			found = true
		}
	}
	if !found {
		t.Fatalf("terms=%#v", terms)
	}
}

func TestModelActionsNilBranchesAndDefaultScope(t *testing.T) {
	t.Parallel()
	src := `
defineModelActions('m', { entityTitle: _t('Entity') })
defineModelActions('m', { titles: { bad: 1 }, exclude: [null] })
defineModelActions('m', { titles: { edit: _t('Custom') } })
`
	ctx, err := tsgoctx.Parse(nil, "ma.ts", src)
	if err != nil {
		t.Fatal(err)
	}
	c := &scriptCollector{
		opts:                   CollectOptions{ModuleName: "auth", RelPath: "web/views/List.ts"},
		ctx:                    ctx,
		scopePath:              "web/views/List",
		translateIdents:        map[string]bool{"_t": true},
		referenceIdents:        map[string]bool{},
		translateDefaultScopes: map[string]string{},
	}
	for _, stmt := range ctx.Source.Statements.Nodes {
		c.walk(stmt, "")
	}
	foundCreate := false
	for _, term := range c.terms {
		if term.Src == "Create Entity" {
			foundCreate = true
		}
		if term.Src == "Custom" && term.Scope != "web/views/List" {
			t.Fatalf("custom edit scope = %q", term.Scope)
		}
	}
	if !foundCreate {
		t.Fatalf("terms=%#v", c.terms)
	}
}

func TestTemplateRegexShortMatchIndices(t *testing.T) {
	t.Parallel()
	prev := templateRegexSubmatchIndicesFn
	t.Cleanup(func() { templateRegexSubmatchIndicesFn = prev })
	templateRegexSubmatchIndicesFn = func(_ *regexp.Regexp, _ string) [][]int {
		return [][]int{{0, 1}, {0, 1, 2}, {0, 1, 2, 3, 4}}
	}
	terms, issues := collectTemplateRegex(CollectOptions{ModuleName: "m", RelPath: "a.vue"}, "{{ _t('X') }}", "")
	if len(terms) != 0 || len(issues) != 0 {
		t.Fatalf("short indices ignored: terms=%#v issues=%#v", terms, issues)
	}
}

func TestCollectVueSplitAndRenderFallbackSeams(t *testing.T) {
	t.Parallel()
	prevParse := parseVueSfcForExtractFn
	prevRender := renderVueTemplateFn
	t.Cleanup(func() {
		parseVueSfcForExtractFn = prevParse
		renderVueTemplateFn = prevRender
	})
	parseVueSfcForExtractFn = func(io.Reader) ([]*html.Node, *html.Node, []*html.Node, error) {
		return []*html.Node{nil}, &html.Node{Type: html.ElementNode, Data: "template"}, nil, nil
	}
	renderVueTemplateFn = func(*html.Node) (string, error) {
		return "", errors.New("render boom")
	}
	terms, issues := CollectVue(CollectOptions{ModuleName: "m", RelPath: "x.vue"}, "<template>t</template>")
	if len(issues) != 0 || len(terms) != 0 {
		t.Fatalf("nil script skipped: terms=%#v issues=%#v", terms, issues)
	}

	parseVueSfcForExtractFn = func(io.Reader) ([]*html.Node, *html.Node, []*html.Node, error) {
		return nil, nil, nil, errors.New("vue parse boom")
	}
	_, issues = CollectVue(CollectOptions{ModuleName: "m", RelPath: "x.vue"}, "bad")
	if len(issues) != 1 || issues[0].Code != "vue_parse_error" {
		t.Fatalf("issues=%#v", issues)
	}
}

func TestExtractModuleRelAndWritePotSeams(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "a.ts"), []byte(`export const x = _t('Hi')`), 0o644); err != nil {
		t.Fatal(err)
	}
	prevRel := extractRelPathFn
	prevPot := writePotFn
	t.Cleanup(func() {
		extractRelPathFn = prevRel
		writePotFn = prevPot
	})
	extractRelPathFn = func(_, _ string) (string, error) {
		return "", errors.New("rel boom")
	}
	if _, err := ExtractModule(root, "app", nil, false); err == nil || !strings.Contains(err.Error(), "rel boom") {
		t.Fatalf("rel err = %v", err)
	}

	extractRelPathFn = filepath.Rel
	writePotFn = func(io.Writer, string, []PotEntry) error {
		return errors.New("pot boom")
	}
	if _, err := ExtractModule(root, "app", nil, true); err == nil || !strings.Contains(err.Error(), "pot boom") {
		t.Fatalf("pot err = %v", err)
	}
}

func TestASTSeamNilGuardBranches(t *testing.T) {
	t.Parallel()
	if bindingPatternElementsNodesFn(nil) != nil {
		t.Fatal("nil binding pattern")
	}
	if bindingPatternElementsNodesFn(&tsast.BindingPattern{}) != nil {
		t.Fatal("nil binding elements")
	}
	if objectLiteralPropertyNodesFn(nil) != nil {
		t.Fatal("nil object literal")
	}
	if asObjectLiteralExpressionFn(&tsast.Node{Kind: tsast.KindIdentifier}) != nil {
		t.Fatal("non-object literal")
	}
	if asPropertyAssignmentFn(&tsast.Node{Kind: tsast.KindIdentifier}) != nil {
		t.Fatal("non property assignment")
	}
	if arrayLiteralExpressionFromNodeFn(nil) != nil {
		t.Fatal("nil array literal node")
	}
}

func TestRegisterTranslateBindingsEmptyObjectPattern(t *testing.T) {
	t.Parallel()
	ctx, err := tsgoctx.Parse(nil, "empty.ts", `const {} = createTranslate('m')`)
	if err != nil {
		t.Fatal(err)
	}
	nameNode := ctx.Source.Statements.Nodes[0].AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].Name()
	registerTranslateBindings(map[string]bool{}, map[string]bool{}, map[string]string{}, "", ctx, nameNode)
}

func TestParseOptionsEmptyObjectLiteral(t *testing.T) {
	t.Parallel()
	ctx, err := tsgoctx.Parse(nil, "empty-opt.ts", `const o = {}`)
	if err != nil {
		t.Fatal(err)
	}
	obj := ctx.Source.Statements.Nodes[0].AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].Initializer()
	if scope, ok := parseReferenceScope(ctx, obj); ok || scope != "" {
		t.Fatalf("empty reference scope = %q %v", scope, ok)
	}
	if scope, kind := parseTranslateOptions(ctx, obj); scope != "" || kind != KindLiteral {
		t.Fatalf("empty translate options = %q %q", scope, kind)
	}
	if scope := parseCreateTranslateOptions(ctx, obj); scope != "" {
		t.Fatalf("empty create options = %q", scope)
	}
}

func TestOptionWalkSkipsNonPropertyAssignmentProps(t *testing.T) {
	ctx, err := tsgoctx.Parse(nil, "opts.ts", `const o = { scope: 'a', path: 'p', location: 'l' }`)
	if err != nil {
		t.Fatal(err)
	}
	obj := ctx.Source.Statements.Nodes[0].AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].Initializer()
	prev := objectLiteralPropertyNodesFn
	t.Cleanup(func() { objectLiteralPropertyNodesFn = prev })
	objectLiteralPropertyNodesFn = func(*tsast.ObjectLiteralExpression) []*tsast.Node {
		return []*tsast.Node{nil, {Kind: tsast.KindShorthandPropertyAssignment}}
	}
	parseReferenceScope(ctx, obj)
	parseTranslateOptions(ctx, obj)
	parseCreateTranslateOptions(ctx, obj)
}

func TestCollectModelActionsResidualBranches(t *testing.T) {
	ctx, err := tsgoctx.Parse(nil, "ma.ts", `defineModelActions('m', {
  entityTitle: _t('Ent'),
  titles: {},
  exclude: ['create'],
})`)
	if err != nil {
		t.Fatal(err)
	}
	c := &scriptCollector{
		opts:                   CollectOptions{ModuleName: "m", RelPath: "ma.ts"},
		ctx:                    ctx,
		translateIdents:        map[string]bool{"_t": true},
		referenceIdents:        map[string]bool{},
		translateDefaultScopes: map[string]string{},
	}
	call := findFirstCallExpr(ctx.Source)
	c.collectModelActionsTerms(call, asCallExpressionFn(call))

	prevProps := objectLiteralPropertyNodesFn
	prevPA := asPropertyAssignmentFn
	prevArr := arrayLiteralExpressionFromNodeFn
	t.Cleanup(func() {
		objectLiteralPropertyNodesFn = prevProps
		asPropertyAssignmentFn = prevPA
		arrayLiteralExpressionFromNodeFn = prevArr
	})
	objectLiteralPropertyNodesFn = func(obj *tsast.ObjectLiteralExpression) []*tsast.Node {
		return append([]*tsast.Node{nil, {Kind: tsast.KindShorthandPropertyAssignment}}, prevProps(obj)...)
	}
	asPropertyAssignmentFn = func(prop *tsast.Node) *tsast.PropertyAssignment {
		if prop != nil && prop.Kind == tsast.KindPropertyAssignment {
			if pa := prevPA(prop); pa != nil && pa.Name() != nil {
				if strings.TrimSpace(ctx.NodeText(pa.Name())) == "entityTitle" {
					return nil
				}
			}
		}
		return prevPA(prop)
	}
	c.collectModelActionsTerms(call, asCallExpressionFn(call))

	arrayLiteralExpressionFromNodeFn = func(*tsast.Node) *tsast.ArrayLiteralExpression { return nil }
	c.collectModelActionsTerms(call, asCallExpressionFn(call))
}

func TestCollectModelActionsTitlePropertyGuards(t *testing.T) {
	ctx, err := tsgoctx.Parse(nil, "titles.ts", `defineModelActions('m', { entityTitle: _t('E'), titles: { create: _t('Only'), edit: 'plain' } })`)
	if err != nil {
		t.Fatal(err)
	}
	c := &scriptCollector{
		opts:                   CollectOptions{ModuleName: "m", RelPath: "titles.ts"},
		ctx:                    ctx,
		translateIdents:        map[string]bool{"_t": true},
		referenceIdents:        map[string]bool{},
		translateDefaultScopes: map[string]string{},
	}
	call := findFirstCallExpr(ctx.Source)
	prevPA := asPropertyAssignmentFn
	t.Cleanup(func() { asPropertyAssignmentFn = prevPA })
	asPropertyAssignmentFn = func(prop *tsast.Node) *tsast.PropertyAssignment {
		if prop != nil && prop.Kind == tsast.KindPropertyAssignment {
			if pa := prevPA(prop); pa != nil && pa.Name() != nil {
				if strings.TrimSpace(ctx.NodeText(pa.Name())) == "create" {
					return nil
				}
			}
		}
		return prevPA(prop)
	}
	c.collectModelActionsTerms(call, asCallExpressionFn(call))
}

func TestParseCreateTranslateOptionsSkipsNonStringValues(t *testing.T) {
	t.Parallel()
	ctx, err := tsgoctx.Parse(nil, "cto.ts", `const x = createTranslate('m', { scope: 1, path: 'p', location: 'l', other: true })`)
	if err != nil {
		t.Fatal(err)
	}
	obj := ctx.Source.Statements.Nodes[0].AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].Initializer().AsCallExpression().Arguments.Nodes[1]
	if scope := parseCreateTranslateOptions(ctx, obj); scope != "p@l" {
		t.Fatalf("scope = %q", scope)
	}
}

func TestCollectScriptBadStringLiteralFromParser(t *testing.T) {
	t.Parallel()
	ctx, err := tsgoctx.Parse(nil, "q.ts", `const s = "'";`)
	if err != nil {
		t.Fatal(err)
	}
	lit := ctx.Source.Statements.Nodes[0].AsVariableStatement().DeclarationList.AsVariableDeclarationList().Declarations.Nodes[0].Initializer()
	text := strings.TrimSpace(ctx.NodeText(lit))
	if _, err := parser.ParseJSStringLiteral(text); err == nil {
		t.Skip("parser accepts literal; skip unparseable branch")
	}
	if _, ok := stringLiteralValue(ctx, lit); ok {
		t.Fatal("expected parse failure")
	}
}
