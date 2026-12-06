// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/evanw/esbuild/pkg/api"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTsParserParseImportAndExport(t *testing.T) {
	parser := &TsParser{
		Path: "/virtual/modules/test/service/user.ts",
		Content: "import BaseModel from './base';\n" +
			"import * as helpers from '@/shared/helpers';\n" +
			"import { Named as Alias, Inline } from './named';\n" +
			"const Local = helpers.Factory;\n" +
			"export { Alias as ExportedAlias };\n" +
			"export { default as SharedDefault } from '@/shared/defaults';\n" +
			"export * from './wild';\n" +
			"export default Local;\n",
		PathAlias: map[string]string{
			"@/*": "/virtual/modules/test/*",
		},
	}

	if err := parser.ParseImport(nil); err != nil {
		t.Fatalf("ParseImport() error = %v", err)
	}
	if got := parser.ImportsMap["BaseModel"]; got == nil || got.ReferenceIdent != "default" || got.ModuleSpecPath != "/virtual/modules/test/service/base" {
		t.Fatalf("unexpected default import: %#v", got)
	}
	if got := parser.ImportsMap["helpers"]; got == nil || got.ReferenceIdent != "*" || got.ModuleSpecPath != "/virtual/modules/test/shared/helpers" {
		t.Fatalf("unexpected namespace import: %#v", got)
	}
	if got := parser.ImportsMap["Alias"]; got == nil || got.ReferenceIdent != "Named" || got.ModuleSpecPath != "/virtual/modules/test/service/named" {
		t.Fatalf("unexpected aliased import: %#v", got)
	}
	if got := parser.ImportsMap["Inline"]; got == nil || got.ReferenceIdent != "Inline" {
		t.Fatalf("unexpected named import: %#v", got)
	}

	if err := parser.ParseExport(nil); err != nil {
		t.Fatalf("ParseExport() error = %v", err)
	}
	if got := parser.ExportsMap["ExportedAlias"]; got == nil || got.ReferenceIdent != "Named" || got.ModuleSpecPath != "/virtual/modules/test/service/named" {
		t.Fatalf("unexpected re-exported alias: %#v", got)
	}
	if got := parser.ExportsMap["SharedDefault"]; got == nil || got.ReferenceIdent != "default" || got.ModuleSpecPath != "/virtual/modules/test/shared/defaults" {
		t.Fatalf("unexpected default re-export: %#v", got)
	}
	if got := parser.ExportsMap["default"]; got == nil || got.ReferenceIdent != "Local" || got.ModuleSpecPath != "/virtual/modules/test/service/user" {
		t.Fatalf("unexpected default export assignment: %#v", got)
	}
	if got := parser.ExportsMap["*"]; got == nil || len(got.Wildcard) != 1 || got.Wildcard[0].ModuleSpecPath != "/virtual/modules/test/service/wild" {
		t.Fatalf("unexpected wildcard exports: %#v", got)
	}
}

func TestParseTsconfigPathAlias(t *testing.T) {
	rawOptions := &api.BuildOptions{
		AbsWorkingDir: "/workspace/modules",
		TsconfigRaw:   `{"compilerOptions":{"paths":{"@/*":["src/*"],"~/*":["shared/*"],"vue":["../../.choysum/pkg/types/esm.sh_vue@3.5.35_dist_vue.d.mts.d.ts"]}}}`,
	}
	rawAliases, err := ParseTsconfigPathAlias(rawOptions)
	if err != nil {
		t.Fatalf("ParseTsconfigPathAlias(raw) error = %v", err)
	}
	if rawAliases["@/*"] != "/workspace/modules/src/*" || rawAliases["~/*"] != "/workspace/modules/shared/*" {
		t.Fatalf("unexpected raw aliases: %#v", rawAliases)
	}
	if _, ok := rawAliases["vue"]; ok {
		t.Fatalf("expected type-only bare alias to be filtered, got: %#v", rawAliases)
	}

	if _, err := ParseTsconfigPathAlias(&api.BuildOptions{TsconfigRaw: "{"}); err == nil {
		t.Fatal("expected invalid raw tsconfig to fail")
	}

	tempDir := t.TempDir()
	tsconfigPath := filepath.Join(tempDir, "tsconfig.json")
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{"paths":{"#root/*":["pkg/*"]}}}`), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	fileAliases, err := ParseTsconfigPathAlias(&api.BuildOptions{Tsconfig: tsconfigPath})
	if err != nil {
		t.Fatalf("ParseTsconfigPathAlias(file) error = %v", err)
	}
	if fileAliases["#root/*"] != filepath.Join(tempDir, "pkg/*") {
		t.Fatalf("unexpected file aliases: %#v", fileAliases)
	}
}

func TestApplyPathAlias(t *testing.T) {
	aliases := map[string]string{
		"@/*":     "/workspace/src/*",
		"@":       "/workspace/modules",
		"#core":   "/workspace/core/index.ts",
		"plain/*": "/workspace/plain/*",
	}

	if got := ApplyPathAlias(aliases, "@/views/home.ts"); got != "/workspace/src/views/home.ts" {
		t.Fatalf("unexpected wildcard alias result: %s", got)
	}
	if got := ApplyPathAlias(aliases, "#core"); got != "/workspace/core/index.ts" {
		t.Fatalf("unexpected exact alias result: %s", got)
	}
	if got := ApplyPathAlias(aliases, "#core/sub"); got != "#core/sub" {
		t.Fatalf("exact alias should not match prefix path: %s", got)
	}
	if got := ApplyPathAlias(aliases, "other/module.ts"); got != "other/module.ts" {
		t.Fatalf("unexpected passthrough path: %s", got)
	}
	legacyAliases := map[string]string{"@": "/workspace/modules"}
	if got := ApplyPathAlias(legacyAliases, "@/core/web/component/xpath.vue"); got != "/workspace/modules/core/web/component/xpath.vue" {
		t.Fatalf("unexpected legacy @ alias result: %s", got)
	}
}

func TestShouldSkipTypeOnlyAlias(t *testing.T) {
	if !shouldSkipTypeOnlyAlias("vue", "https://esm.sh/vue@3.5.35/dist/vue.d.mts.d.ts?target=es2020") {
		t.Fatal("expected URL-style .d.mts.d.ts alias target to be skipped")
	}
	if !shouldSkipTypeOnlyAlias("vue", "./types/esm.sh_vue@3.5.35_dist_vue.d.mts.d.ts") {
		t.Fatal("expected forward-slash .d.mts.d.ts alias target to be skipped")
	}
	if !shouldSkipTypeOnlyAlias("vue", `C:\types\esm.sh_vue@3.5.35_dist_vue.d.mts.d.ts`) {
		t.Fatal("expected windows-style .d.mts.d.ts alias target to be skipped")
	}
	if shouldSkipTypeOnlyAlias("@/*", "./types/vue.d.ts") {
		t.Fatal("expected wildcard aliases to remain mappable")
	}
	if shouldSkipTypeOnlyAlias("vue", "./types/vue.mts") {
		t.Fatal("expected non-type-only alias target to remain mappable")
	}
}

func TestFindVueComponentFinalChild(t *testing.T) {
	results := []*ParserResult{
		{
			Path: "/app/base/button.vue",
			VueComponent: &meta.Component{
				Name: "AppButton",
			},
		},
		{
			Path: "/app/theme/button.vue",
			VueComponent: &meta.Component{
				Name:    "AppButton",
				Extends: "/app/base/button.vue",
			},
		},
		{
			Path: "/app/brand/button.vue",
			VueComponent: &meta.Component{
				Name:    "AppButton",
				Extends: "/app/theme/button.vue",
			},
		},
		{
			Path: "/app/page.vue",
			VueComponent: &meta.Component{
				Name:    "PageView",
				Extends: "/app/layout.vue",
			},
		},
	}

	if got := FindVueComponentFinalChild(results, "/app/page.vue?vue&type=script", "/app/base/button.vue?vue&type=script"); got != "/app/brand/button.vue" {
		t.Fatalf("unexpected final child path: %s", got)
	}
	if got := FindVueComponentFinalChild(results, "/app/theme/button.vue", "/app/theme/button.vue"); got != "" {
		t.Fatalf("expected cycle/self import guard to return empty, got %s", got)
	}
	if got := FindVueComponentFinalChild(results, "", "/app/base/button.vue"); got != "" {
		t.Fatalf("expected empty component path to return empty, got %s", got)
	}
	if got := FindVueComponentFinalChild(results, "/app/page.vue", "/missing.vue"); got != "" {
		t.Fatalf("expected missing import component to return empty, got %s", got)
	}
}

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
