// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/evanw/esbuild/pkg/api"
)

func TestParseTsconfigPathAliasAndSkip_I4Residuals(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	if err := os.WriteFile(tsconfigPath, []byte(`{
  "compilerOptions": {
    "paths": {
      "@/*": ["./src/*"],
      "vue": ["https://esm.sh/vue@3/dist/vue.d.ts"],
      "pinia": ["../types/pinia.d.mts"],
      "empty": [],
      "bad": [1],
      "#core": ["./core/index.ts"]
    }
  }
}`), 0o644); err != nil {
		t.Fatal(err)
	}

	aliases, err := ParseTsconfigPathAlias(&api.BuildOptions{Tsconfig: tsconfigPath})
	if err != nil {
		t.Fatalf("ParseTsconfigPathAlias: %v", err)
	}
	badPath := filepath.Join(dir, "bad.json")
	if err := os.WriteFile(badPath, []byte(`{not json`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := ParseTsconfigPathAlias(&api.BuildOptions{Tsconfig: badPath}); err == nil {
		t.Fatal("malformed tsconfig should error")
	}
	if _, ok := aliases["vue"]; ok {
		t.Fatalf("type-only .d.ts alias must be skipped: %#v", aliases)
	}
	if _, ok := aliases["pinia"]; ok {
		t.Fatalf("type-only .d.mts alias must be skipped: %#v", aliases)
	}
	if _, ok := aliases["empty"]; ok {
		t.Fatalf("empty path entry leaked: %#v", aliases)
	}
	if _, ok := aliases["bad"]; ok {
		t.Fatalf("non-string path entry leaked: %#v", aliases)
	}
	if got := aliases["#core"]; !strings.HasSuffix(got, filepath.Join("core", "index.ts")) {
		t.Fatalf("#core = %q", got)
	}
	if got := aliases["@/*"]; !strings.Contains(got, "src") {
		t.Fatalf("@/* = %q", got)
	}

	if !shouldSkipTypeOnlyAlias("x", "foo.d.cts?raw") {
		t.Fatal("expected .d.cts skip")
	}
	if shouldSkipTypeOnlyAlias("@/*", "src/*.d.ts") {
		t.Fatal("wildcard aliases must not be skipped")
	}
	if shouldSkipTypeOnlyAlias("", "x.d.ts") || shouldSkipTypeOnlyAlias("x", "") {
		t.Fatal("empty alias/target should not skip")
	}

	resolved := ApplyPathAlias(map[string]string{
		"@/*":   "/workspace/src/*",
		"#core": "/workspace/core/index.ts",
		"@":     "/workspace/modules",
	}, "@/views/home.ts")
	if resolved != "/workspace/src/views/home.ts" {
		t.Fatalf("wildcard apply = %q", resolved)
	}
	if got := ApplyPathAlias(map[string]string{"@": "/workspace/modules"}, "@/a/b.ts"); got != filepath.Join("/workspace/modules", "a/b.ts") {
		t.Fatalf("@ compat = %q", got)
	}
}

func TestParseTranslateAndTitle_I4Residuals(t *testing.T) {
	t.Parallel()

	bindings := ParseTranslateBindings(`
const { _t: t, _lt: lt } = createTranslate('auth', {
  path: 'web/page',
  location: 'title',
});
const broken = createTranslate('auth'
`)
	if len(bindings) != 2 {
		t.Fatalf("bindings = %#v", bindings)
	}
	lt := bindings["lt"]
	if !lt.ReferenceOutput || lt.Module != "auth" || lt.DefaultScope != "web/page@title" {
		t.Fatalf("lt binding = %#v", lt)
	}
	if bindings["t"].ReferenceOutput {
		t.Fatalf("_t alias must not be reference output: %#v", bindings["t"])
	}

	ref, ok := ParseTermReferenceCall(`lt('Hello', { scope: 'override' })`, "auth", lt)
	if !ok || ref == nil || ref.Src != "Hello" || ref.Scope != "override" {
		t.Fatalf("alias call = %#v ok=%v", ref, ok)
	}
	title, titleText, ok := ParseResourceTitleExpr(`lt('Menu')`, "auth", bindings)
	if !ok || title != "Menu" || titleText == nil || titleText.Scope != "web/page@title" {
		t.Fatalf("title expr = %q %#v ok=%v", title, titleText, ok)
	}
	if _, _, ok := ParseResourceTitleExpr(`unknown('x')`, "auth", bindings); ok {
		t.Fatal("unknown callee must fail")
	}

	clone := CloneTermReferenceWithSrc(ref, "  Cloned  ")
	if clone == nil || clone.Src != "Cloned" || clone.Scope != ref.Scope {
		t.Fatalf("clone = %#v", clone)
	}
	if CloneTermReferenceWithSrc(nil, "x") != nil || CloneTermReferenceWithSrc(ref, "  ") != nil {
		t.Fatal("clone guards failed")
	}
}

func TestParseJSStringLiteral_I4Residuals(t *testing.T) {
	t.Parallel()
	if _, err := ParseJSStringLiteral("x"); err == nil {
		t.Fatal("short text should fail")
	}
	got, err := ParseJSStringLiteral("`line\\\ncont\\`ok`")
	if err != nil {
		t.Fatalf("template: %v", err)
	}
	if got != "linecont`ok" {
		t.Fatalf("template = %q", got)
	}
	got, err = ParseJSStringLiteral(`'it\'s'`)
	if err != nil || got != "it's" {
		t.Fatalf("single quote escape = %q err=%v", got, err)
	}
}

func TestParseClassNode_DecoratorAndMembers_I4Residuals(t *testing.T) {
	t.Parallel()
	content := `
import Base from './base'
import { Model, Field } from './decorators'
const helper = 'x'
@Model(['a', 1], helper, Base)
export default class Item extends Base {
  @Field({ required: true })
  private value: number
  protected async run(arg: string): Promise<number> { return 1 }
  public sync(): void {}
}
`
	p := &TsParser{
		Path:      "/virtual/modules/test/service/item.ts",
		Content:   content,
		PathAlias: map[string]string{},
	}
	class, err := p.ParseClassNode(nil, nil)
	if err != nil {
		t.Fatalf("ParseClassNode: %v", err)
	}
	if class == nil || class.Name != "Item" {
		t.Fatalf("class = %#v", class)
	}
	if class.Extends == nil || class.Extends.ReferenceIdent == "" || class.Extends.ModuleSpecPath == "" {
		t.Fatalf("extends = %#v", class.Extends)
	}
	if !strings.HasSuffix(class.Extends.ModuleSpecPath, "/base") {
		t.Fatalf("extends module = %q", class.Extends.ModuleSpecPath)
	}
	if len(class.Decorators) != 1 || class.Decorators[0].Name != "Model" {
		t.Fatalf("decorators = %#v", class.Decorators)
	}
	if len(class.Decorators[0].Arguments) != 3 {
		t.Fatalf("decorator args = %#v", class.Decorators[0].Arguments)
	}
	if class.Decorators[0].Arguments[0].Type != "ArrayLiteral" {
		t.Fatalf("array arg type = %#v", class.Decorators[0].Arguments[0])
	}
	if len(class.MemberVars) != 1 || class.MemberVars[0].Name != "value" || class.MemberVars[0].AccessibilityModifier != "private" {
		t.Fatalf("member vars = %#v", class.MemberVars)
	}
	byMethod := map[string]*MemberMethod{}
	for _, m := range class.MemberMethods {
		byMethod[m.Name] = m
	}
	if run := byMethod["run"]; run == nil || run.AccessibilityModifier != "protected" || !run.IsAsync {
		t.Fatalf("run method = %#v", run)
	}
	if sync := byMethod["sync"]; sync == nil || sync.AccessibilityModifier != "public" {
		t.Fatalf("sync method = %#v", sync)
	}

	empty := &TsParser{Path: "/virtual/empty.ts", Content: "const x = 1\n", PathAlias: map[string]string{}}
	noClass, err := empty.ParseClassNode(nil, nil)
	if err != nil {
		t.Fatalf("no-class ParseClassNode err = %v", err)
	}
	if noClass != nil {
		t.Fatalf("content without class should return nil, got %#v", noClass)
	}

	dec, err := p.tsgoParseDecorator(nil, nil)
	if err != nil || dec != nil {
		t.Fatalf("nil decorator guards = %#v %v", dec, err)
	}
}

func TestParseBalancedCallArguments_I4Residuals(t *testing.T) {
	t.Parallel()
	if _, ok := parseBalancedCallArguments("no-paren", 0); ok {
		t.Fatal("expected reject")
	}
	src := `createTranslate('auth', { scope: 'a(b)c' })`
	idx := strings.Index(src, "(")
	args, ok := parseBalancedCallArguments(src, idx)
	wantArgs := `'auth', { scope: 'a(b)c' }`
	if !ok || args != wantArgs {
		t.Fatalf("balanced args = %q ok=%v want %q", args, ok, wantArgs)
	}
	if _, ok := parseBalancedCallArguments(`createTranslate('auth'`, idx); ok {
		t.Fatal("unterminated call should fail")
	}
}

func TestFindVueChildrenWithSameName_I4Residuals(t *testing.T) {
	t.Parallel()
	if got := findVueChildrenWithSameName(nil, "X"); len(got) != 0 {
		t.Fatalf("nil = %#v", got)
	}
}
