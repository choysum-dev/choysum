// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBeginTypeFetchTransitiveProgress_Guards(t *testing.T) {
	// Not Parallel: redirects process-wide os.Stderr into a temp file.
	update, stop := beginTypeFetchTransitiveProgress(context.Background(), "pkg", 50, true)
	update(10)
	stop()

	update, stop = beginTypeFetchTransitiveProgress(context.Background(), "pkg", 400, false)
	update(10)
	stop()

	stderrPath := filepath.Join(t.TempDir(), "stderr.log")
	stderrFile, err := os.Create(stderrPath)
	if err != nil {
		t.Fatal(err)
	}
	orig := os.Stderr
	os.Stderr = stderrFile
	t.Cleanup(func() {
		os.Stderr = orig
		_ = stderrFile.Close()
	})

	update, stop = beginTypeFetchTransitiveProgress(nil, "   ", 400, true)
	update(0)
	update(200)
	stop()
	if err := stderrFile.Sync(); err != nil {
		t.Fatal(err)
	}
	os.Stderr = orig

	outBytes, err := os.ReadFile(stderrPath)
	if err != nil {
		t.Fatal(err)
	}
	out := string(outBytes)
	if !strings.Contains(out, "unknown") || !strings.Contains(out, "400 transitive") {
		t.Fatalf("expected non-TTY bootstrap progress for empty root, got %q", out)
	}
	if !strings.Contains(out, "transitive progress 200/400") {
		t.Fatalf("expected milestone progress line, got %q", out)
	}
}

func TestEsmTypeURLBarePackageAndBridge_Residuals(t *testing.T) {
	t.Parallel()

	cases := []struct {
		raw  string
		want string
	}{
		{"", ""},
		{"://bad", ""},
		{"file:///tmp/x.d.ts", ""},
		{"https:///pkg@1/index.d.ts", ""},
		{"https://esm.sh/", ""},
		{"https://esm.sh/v135/vue@3.5.0/dist/vue.d.ts", "vue"},
		{"https://esm.sh/v135/@vue/shared@1.0.0/index.d.ts", "@vue/shared"},
		{"https://esm.sh/@scope%2Fpkg@2.0.0/index.d.ts", "@scope/pkg"},
		{"https://esm.sh/pinia@2.1.0/dist/pinia.d.ts", "pinia"},
	}
	for _, tc := range cases {
		if got := esmTypeURLBarePackage(tc.raw); got != tc.want {
			t.Fatalf("esmTypeURLBarePackage(%q)=%q want %q", tc.raw, got, tc.want)
		}
	}

	if got := bridgedBareSpecifierForTypeURL("https://esm.sh/lodash@4/index.d.ts"); got != "" {
		t.Fatalf("non-bridge package = %q", got)
	}
	if got := bridgedBareSpecifierForTypeURL("https://esm.sh/vue@3.5.0/index.d.ts"); got != "vue" {
		t.Fatalf("vue bridge = %q", got)
	}

	src := `declare module "https://esm.sh/vue@3.5.0/dist/vue.d.ts" {}
declare module 'https://esm.sh/lodash@4/index.d.ts' {}
`
	rewritten := rewriteTypeModuleAugmentationSpecifiers(src)
	if !strings.Contains(rewritten, `declare module "vue"`) {
		t.Fatalf("expected vue augmentation bridge, got %q", rewritten)
	}
	if !strings.Contains(rewritten, `declare module 'https://esm.sh/lodash@4/index.d.ts'`) {
		t.Fatalf("lodash should stay absolute, got %q", rewritten)
	}
	if got := rewriteTypeModuleAugmentationSpecifiers("   "); strings.TrimSpace(got) != "" {
		t.Fatalf("blank content = %q", got)
	}
}

func TestLocalCachedTypeSpecifierPackage_Residuals(t *testing.T) {
	t.Parallel()

	assertNo := func(spec string) {
		t.Helper()
		if pkg, ok := localCachedTypeSpecifierPackage(spec); ok {
			t.Fatalf("%q => %q, want reject", spec, pkg)
		}
		if bridgedBareSpecifierForLocalCacheSpecifier(spec) != "" {
			t.Fatalf("bridge should reject %q", spec)
		}
	}
	assertNo("")
	assertNo("plain.d.ts")
	assertNo("nohost_vue@1.d.ts")
	assertNo("esm.sh_vue.d.ts")
	assertNo("esm.sh_")

	pkg, ok := localCachedTypeSpecifierPackage("esm.sh_v12_vue@3.5.0.d.ts")
	if !ok || pkg != "vue" {
		t.Fatalf("build-prefixed vue = (%q,%v)", pkg, ok)
	}
	pkg, ok = localCachedTypeSpecifierPackage("./cdn.example.com_@vue_shared@1.2.3.d.ts")
	if !ok || pkg != "@vue/shared" {
		t.Fatalf("scoped local cache = (%q,%v)", pkg, ok)
	}
	if got := bridgedBareSpecifierForLocalCacheSpecifier("esm.sh_vue@3.5.0.d.ts"); got != "vue" {
		t.Fatalf("vue local bridge = %q", got)
	}
	if got := bridgedBareSpecifierForLocalCacheSpecifier("esm.sh_lodash@4.d.ts"); got != "" {
		t.Fatalf("lodash local bridge = %q", got)
	}

	if got := trimTypeBuildPrefix("v12_rest"); got != "rest" {
		t.Fatalf("trim build = %q", got)
	}
	if got := trimTypeBuildPrefix("vX_rest"); got != "vX_rest" {
		t.Fatalf("non-numeric build kept = %q", got)
	}
	if got := trimTypeBuildPrefix("v12"); got != "v12" {
		t.Fatalf("incomplete build kept = %q", got)
	}
}

func TestParseDTSImportsAndRewriteSpans_Residuals(t *testing.T) {
	t.Parallel()

	content := `
import type { X } from "./x";
import Y = require("./y");
export * from './z';
export { A } from "./a";
type T = import("./dyn").T;
type U = import('https://esm.sh/vue@3').Default;
/// <reference path="./ref.d.ts" />
/// <reference types="node" />
/// <reference path='' />
import "node:fs";
import "./dup";
import "./dup";
`
	got := parseDTSImports(content)
	wantAny := []string{"./x", "./y", "./z", "./a", "./dyn", "https://esm.sh/vue@3", "./ref.d.ts", "node"}
	for _, w := range wantAny {
		found := false
		for _, p := range got {
			if p == w {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("parseDTSImports missing %q in %#v", w, got)
		}
	}
	for _, p := range got {
		if p == "node:fs" {
			t.Fatalf("node: protocol import should be skipped, got %#v", got)
		}
	}

	spans := collectTypeImportRewriteSpans(content)
	values := make([]string, 0, len(spans))
	for _, span := range spans {
		if span.start < 0 || span.end <= span.start || span.end > len(content) {
			t.Fatalf("invalid span offsets %#v", span)
		}
		raw := content[span.start:span.end]
		if !strings.Contains(raw, span.value) {
			t.Fatalf("span value %q not found in slice %q", span.value, raw)
		}
		values = append(values, span.value)
	}
	for _, want := range []string{"./x", "./y", "./z", "./a", "./dyn", "https://esm.sh/vue@3", "./ref.d.ts", "node", "./dup"} {
		found := false
		for _, v := range values {
			if v == want {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("rewrite spans missing %q in %#v", want, values)
		}
	}
	for _, v := range values {
		if v == "" {
			t.Fatalf("empty reference path must not become a rewrite span: %#v", values)
		}
	}
}

func TestEnsureTsconfigCompilerTypeRoots_Residuals(t *testing.T) {
	t.Parallel()

	if err := EnsureTsconfigCompilerTypeRoots("/tmp/unused.json", t.TempDir(), nil); err != nil {
		t.Fatalf("empty links: %v", err)
	}
	if err := EnsureTsconfigCompilerTypeRoots(filepath.Join(t.TempDir(), "tsconfig.json"), "  ", []CompilerTypeRootLink{{TypeName: "vue", CachedPath: "x"}}); err == nil || !strings.Contains(err.Error(), "types dir is empty") {
		t.Fatalf("empty typesDir err = %v", err)
	}

	dir := t.TempDir()
	typesDir := filepath.Join(dir, "types")
	if err := os.MkdirAll(typesDir, 0o755); err != nil {
		t.Fatal(err)
	}
	cached := filepath.Join(typesDir, "esm.sh_vue@3.d.ts")
	if err := os.WriteFile(cached, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	if err := os.WriteFile(tsconfigPath, []byte("{ not-json"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, []CompilerTypeRootLink{{TypeName: "vue", CachedPath: cached}}); err == nil || !strings.Contains(err.Error(), "parse tsconfig") {
		t.Fatalf("invalid json err = %v", err)
	}

	if err := os.WriteFile(tsconfigPath, []byte(`{
  "compilerOptions": {
    "typeRoots": ["other", 1, "./types/typeRoots"]
  }
}
`), 0o644); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(dir, "outside.d.ts")
	if err := os.WriteFile(outside, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	links := []CompilerTypeRootLink{
		{TypeName: "  ", CachedPath: cached},
		{TypeName: "vue", CachedPath: ""},
		{TypeName: "vue", CachedPath: cached},
		{TypeName: "outside", CachedPath: outside},
		{TypeName: "rel", CachedPath: "esm.sh_vue@3.d.ts"},
	}
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, links); err != nil {
		t.Fatalf("EnsureTsconfigCompilerTypeRoots: %v", err)
	}
	if _, err := os.Stat(filepath.Join(typesDir, "typeRoots", "outside", "index.d.ts")); !os.IsNotExist(err) {
		t.Fatalf("outside cache must not create a typeRoots bridge, stat=%v", err)
	}
	bridge := filepath.Join(typesDir, "typeRoots", "vue", "index.d.ts")
	data, err := os.ReadFile(bridge)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `reference path="../../esm.sh_vue@3.d.ts"`) {
		t.Fatalf("bridge should reference cached vue file, got %q", data)
	}
	raw, err := os.ReadFile(tsconfigPath)
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]interface{}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatalf("parse written tsconfig: %v", err)
	}
	compilerOptions, _ := doc["compilerOptions"].(map[string]interface{})
	typeRoots, _ := compilerOptions["typeRoots"].([]interface{})
	count := 0
	for _, item := range typeRoots {
		s, ok := item.(string)
		if !ok {
			continue
		}
		if filepath.ToSlash(filepath.Clean(s)) == filepath.ToSlash(filepath.Clean("./types/typeRoots")) {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("typeRoots entries = %#v, want ./types/typeRoots exactly once", typeRoots)
	}
}

func TestWriteAtomicFile_ParentIsFile(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	parent := filepath.Join(dir, "as-file")
	if err := os.WriteFile(parent, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := writeAtomicFile(filepath.Join(parent, "child.d.ts"), []byte("y"), 0o644); err == nil || !strings.Contains(err.Error(), "create parent dir") {
		t.Fatalf("parent-as-file err = %v", err)
	}
}

func TestNilSessionFetchTypes_EmptyDeps(t *testing.T) {
	t.Parallel()
	moduleDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(moduleDir, "package.json"), []byte(`{"name":"demo","dependencies":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	var s *TypeFetchSession
	results, stats, err := s.FetchTypesForModuleWithStats(context.Background(), nil, "https://esm.sh", t.TempDir(), moduleDir)
	if err != nil {
		t.Fatalf("nil session empty deps: %v", err)
	}
	if len(results) != 0 || stats.DirectTargets != 0 {
		t.Fatalf("results=%v stats=%+v", results, stats)
	}

	s = &TypeFetchSession{}
	results, err = s.FetchTypesForModule(context.Background(), nil, "https://esm.sh", t.TempDir(), moduleDir)
	if err != nil || len(results) != 0 {
		t.Fatalf("nil-state session: results=%v err=%v", results, err)
	}

	moduleDir2 := t.TempDir()
	if err := os.WriteFile(filepath.Join(moduleDir2, "package.json"), []byte(`{
  "name":"demo",
  "dependencies":{
    "local":"workspace:*",
    "star":"*",
    "blank":""
  }
}`), 0o644); err != nil {
		t.Fatal(err)
	}
	results, stats, err = (&TypeFetchSession{}).FetchTypesForModuleWithStats(context.Background(), nil, "https://esm.sh", t.TempDir(), moduleDir2)
	if err != nil {
		t.Fatalf("skipped workspace deps: %v", err)
	}
	if len(results) != 0 || stats.DirectTargets != 0 {
		t.Fatalf("expected no fetch targets, results=%v stats=%+v", results, stats)
	}
}

func TestResolveTypeImport_Residuals(t *testing.T) {
	t.Parallel()
	if _, err := resolveTypeImport("https://esm.sh/pkg@1/index.d.ts", ""); err == nil {
		t.Fatal("empty import should fail")
	}
	if _, err := resolveTypeImport("https://esm.sh/pkg@1/index.d.ts", "lodash"); err == nil || !strings.Contains(err.Error(), "unsupported bare") {
		t.Fatalf("bare import err = %v", err)
	}
	got, err := resolveTypeImport("https://esm.sh/pkg@1/dir/index.d.ts", "../other.d.ts")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got, "/other.d.ts") {
		t.Fatalf("resolved = %q", got)
	}
	got, err = resolveTypeImport("https://esm.sh/pkg@1/index.d.ts", "https://cdn.example/x.d.ts")
	if err != nil || got != "https://cdn.example/x.d.ts" {
		t.Fatalf("absolute = %q err=%v", got, err)
	}
}

func TestHasMissingLocalCachedImports_Residuals(t *testing.T) {
	t.Parallel()
	typesDir := t.TempDir()
	cacheFile := filepath.Join(typesDir, "root.d.ts")
	if err := os.WriteFile(cacheFile, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if hasMissingLocalCachedImports(typesDir, cacheFile, nil) {
		t.Fatal("nil imports should be complete")
	}
	if hasMissingLocalCachedImports(typesDir, cacheFile, []string{"https://esm.sh/x", "lodash"}) {
		t.Fatal("absolute/bare imports should not count as missing local cache files")
	}
	if !hasMissingLocalCachedImports(typesDir, cacheFile, []string{"./relative.d.ts"}) {
		t.Fatal("missing relative .d.ts import should be reported")
	}
	missing := "esm.sh_missing@1.d.ts"
	if !hasMissingLocalCachedImports(typesDir, cacheFile, []string{"./" + missing}) {
		t.Fatal("missing local cache child should be reported")
	}
	if err := os.WriteFile(filepath.Join(typesDir, missing), []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if hasMissingLocalCachedImports(typesDir, cacheFile, []string{"./" + missing}) {
		t.Fatal("present local cache child should be complete")
	}
}

func TestEnsureModulesTsconfig_DirectoryPath(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	if err := ensureModulesTsconfig(dir); err == nil || !strings.Contains(err.Error(), "directory") {
		t.Fatalf("dir path err = %v", err)
	}
	path := filepath.Join(dir, "tsconfig.json")
	if err := ensureModulesTsconfig(path); err != nil {
		t.Fatalf("create: %v", err)
	}
	if err := ensureModulesTsconfig(path); err != nil {
		t.Fatalf("existing: %v", err)
	}
}
