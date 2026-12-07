// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/evanw/esbuild/pkg/api"
)

func TestParseTsconfigPathAlias_FromFileAndInvalidJSON(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "tsconfig.json")
	if err := os.WriteFile(cfgPath, []byte(`{"compilerOptions":{"paths":{"@/*":["src/*"],"types":["./pkg/foo.d.cts"]}}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	aliases, err := ParseTsconfigPathAlias(&api.BuildOptions{Tsconfig: cfgPath})
	if err != nil {
		t.Fatalf("parse file: %v", err)
	}
	if aliases["@/*"] != filepath.Join(dir, "src/*") {
		t.Fatalf("aliases = %#v", aliases)
	}
	if _, ok := aliases["types"]; ok {
		t.Fatal("expected .d.cts type-only alias to be skipped")
	}
	if _, err := ParseTsconfigPathAlias(&api.BuildOptions{Tsconfig: filepath.Join(dir, "missing.json")}); err == nil {
		t.Fatal("missing tsconfig should fail")
	}
}

func TestParseTsconfigPathAlias_RawWithoutWorkingDirUsesExecutableDir(t *testing.T) {
	t.Parallel()
	aliases, err := ParseTsconfigPathAlias(&api.BuildOptions{
		TsconfigRaw: `{"compilerOptions":{"paths":{"@app/*":["app/*"]}}}`,
	})
	if err != nil {
		t.Fatalf("raw without AbsWorkingDir: %v", err)
	}
	if len(aliases) != 1 || !strings.Contains(aliases["@app/*"], "app") {
		t.Fatalf("aliases = %#v", aliases)
	}
}

func TestShouldSkipTypeOnlyAlias_DottedTypeArtifacts(t *testing.T) {
	t.Parallel()
	if !shouldSkipTypeOnlyAlias("vue", "./types/esm.sh_vue.d.ts.extra") {
		t.Fatal("expected .d.ts. fragment target to be skipped")
	}
	if shouldSkipTypeOnlyAlias("", "./x.d.ts") {
		t.Fatal("empty alias must not skip")
	}
}

func TestParseJSStringLiteral_TemplateCRLFAndUnquoteFailure(t *testing.T) {
	t.Parallel()
	got, err := ParseJSStringLiteral("`line\\\r\nbreak`")
	if err != nil || got != "linebreak" {
		t.Fatalf("template line continuation = %q err=%v", got, err)
	}
	if _, err := ParseJSStringLiteral(`'bad\z'`); err == nil {
		t.Fatal("expected unquote failure")
	}
}

func TestParseTranslateBindings_SkipsMalformedCreateTranslate(t *testing.T) {
	t.Parallel()
	bindings := ParseTranslateBindings(`
const { _lt } = createTranslate(moduleVar)
const { _lt: ok } = createTranslate('', { scope: 'x' })
`)
	if _, ok := bindings["ok"]; ok {
		t.Fatalf("empty module should be skipped, got %#v", bindings)
	}
	if len(bindings) != 0 {
		t.Fatalf("bindings = %#v", bindings)
	}
}

func TestParseTermReferenceCall_RequiresScopeAndOwner(t *testing.T) {
	t.Parallel()
	binding := TranslateBinding{Module: "auth", DefaultScope: "", ReferenceOutput: true}
	if _, ok := ParseTermReferenceCall(`_lt('Hello')`, "auth", binding); ok {
		t.Fatal("empty scope should fail")
	}
	if _, ok := ParseTermReferenceCall(`_lt('Hello')`, "", binding); ok {
		t.Fatal("empty owner should fail")
	}
	ref, ok := ParseTermReferenceCall(`_lt('Hi', { path: 'p', location: 'l' })`, "auth", TranslateBinding{Module: "auth", ReferenceOutput: true})
	if !ok || ref.Scope != "p@l" {
		t.Fatalf("path override = %#v ok=%v", ref, ok)
	}
}

func TestParseResourceTitleExpr_UnknownBindingAndString(t *testing.T) {
	t.Parallel()
	title, ref, ok := ParseResourceTitleExpr(`'Plain'`, "auth", nil)
	if !ok || title != "Plain" || ref != nil {
		t.Fatalf("plain = %q %#v ok=%v", title, ref, ok)
	}
	if _, _, ok := ParseResourceTitleExpr(`missing('x')`, "auth", map[string]TranslateBinding{}); ok {
		t.Fatal("unknown binding")
	}
	base := meta.NewTermReference("auth", "web/page", "Hello", "literal")
	if clone := CloneTermReferenceWithSrc(&base, ""); clone != nil {
		t.Fatalf("clone empty src = %#v", clone)
	}
}

func TestParseBalancedCallArguments_EscapeInsideQuotes(t *testing.T) {
	t.Parallel()
	src := `createTranslate("a\"b", { scope: 'c' })`
	idx := strings.Index(src, "(")
	args, ok := parseBalancedCallArguments(src, idx)
	if !ok || !strings.Contains(args, `a\"b`) {
		t.Fatalf("args = %q ok=%v", args, ok)
	}
}
