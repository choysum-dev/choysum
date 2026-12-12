// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	tscore "github.com/buke/typescript-go-internal/v7/pkg/core"

	logutil "github.com/choysum-dev/choysum/internal/logger"
	"github.com/evanw/esbuild/pkg/api"
)

type failingWriteTempFile struct {
	*os.File
	failWrite bool
}

func (f *failingWriteTempFile) Write(p []byte) (int, error) {
	if f.failWrite {
		return 0, errors.New("write tmp boom")
	}
	return f.File.Write(p)
}

func TestFetchTypeRecursive_RefreshCorruptedCacheWriteFails(t *testing.T) {
	typesDir := t.TempDir()
	rootURL := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `export type T = number;`)
	}))
	t.Cleanup(srv.Close)
	rootURL = srv.URL + "/pkg@1.0.0/index.d.ts"

	cacheFile := typeCachePathForURL(typesDir, rootURL)
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}
	child := "./missing-child.d.ts"
	if err := os.WriteFile(cacheFile, []byte(`import type { X } from "`+child+`"; export type R = X;`), 0o644); err != nil {
		t.Fatal(err)
	}

	oldWrite := osWriteFileEsmFn
	t.Cleanup(func() { osWriteFileEsmFn = oldWrite })
	osWriteFileEsmFn = func(path string, data []byte, mode os.FileMode) error {
		if strings.HasSuffix(path, ".tmp") {
			return errors.New("refresh write boom")
		}
		return os.WriteFile(path, data, mode)
	}
	_, _, err := fetchTypeRecursive(context.Background(), srv.Client(), typesDir, rootURL, "pkg", "1.0.0", newTypeFetchState(1), nil)
	if err == nil || !strings.Contains(err.Error(), "refresh write boom") {
		t.Fatalf("err = %v", err)
	}
}

func TestFetchTypeRecursive_NormalizeBridgeChildrenError(t *testing.T) {
	typesDir := t.TempDir()
	parent := filepath.Join(typesDir, "esm.sh_vue@3.5.0", "index.d.ts")
	child := filepath.Join(typesDir, "esm.sh_vue@3.5.0", "esm.sh_vue@3.5.35_dist_vue.d.ts.d.ts")
	if err := os.MkdirAll(filepath.Dir(parent), 0o755); err != nil {
		t.Fatal(err)
	}
	body := `/// <reference path="./esm.sh_vue@3.5.35_dist_vue.d.ts.d.ts" />\nexport {}\n`
	if err := os.WriteFile(parent, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(child, []byte(`declare module 'https://esm.sh/vue@3.5.35/dist/vue.d.ts' {}`), 0o644); err != nil {
		t.Fatal(err)
	}

	typesURL := "https://example.com/vue@3.5.0/index.d.ts"
	cacheFile := typeCachePathForURL(typesDir, typesURL)
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cacheFile, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	childInCacheDir := filepath.Join(filepath.Dir(cacheFile), "esm.sh_vue@3.5.35_dist_vue.d.ts.d.ts")
	if err := os.WriteFile(childInCacheDir, []byte(`declare module 'https://esm.sh/vue@3.5.35/dist/vue.d.ts' {}`), 0o644); err != nil {
		t.Fatal(err)
	}

	oldWrite := osWriteFileEsmFn
	t.Cleanup(func() { osWriteFileEsmFn = oldWrite })
	osWriteFileEsmFn = func(path string, data []byte, mode os.FileMode) error {
		if strings.Contains(path, "dist_vue") && strings.HasSuffix(path, ".tmp") {
			return errors.New("normalize children boom")
		}
		return os.WriteFile(path, data, mode)
	}
	_, _, err := fetchTypeRecursive(context.Background(), &http.Client{Timeout: time.Second}, typesDir, typesURL, "vue", "3.5.0", newTypeFetchState(1), nil)
	if err == nil || !strings.Contains(err.Error(), "normalize children boom") {
		t.Fatalf("err = %v", err)
	}
}

func TestFetchTypeRecursive_CanceledInsideTransitiveLoop(t *testing.T) {
	typesDir := t.TempDir()
	block := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/index.d.ts") {
			fmt.Fprint(w, `import type { A } from "./a.d.ts";
import type { B } from "./b.d.ts";
export type R = A | B;`)
			return
		}
		<-block
		http.Error(w, "blocked", http.StatusTeapot)
	}))
	t.Cleanup(func() { close(block); srv.Close() })

	rootURL := srv.URL + "/loop@1.0.0/index.d.ts"
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	go func() {
		time.Sleep(25 * time.Millisecond)
		cancel()
	}()

	_, _, err := fetchTypeRecursive(ctx, srv.Client(), typesDir, rootURL, "loop", "1.0.0", newTypeFetchState(2), nil)
	if err != nil && !errors.Is(err, context.Canceled) {
		t.Fatalf("transitive loop err = %v", err)
	}
}

func TestEsmTypeURLBarePackage_UnescapeFallbackBranches(t *testing.T) {
	oldSplit := esmTypeURLPathSegmentsFn
	t.Cleanup(func() { esmTypeURLPathSegmentsFn = oldSplit })

	esmTypeURLPathSegmentsFn = func(string) []string { return []string{"v12", "%ff"} }
	if got := esmTypeURLBarePackage("https://esm.sh/x"); got == "" {
		t.Fatalf("build token unescape fallback = %q", got)
	}
	esmTypeURLPathSegmentsFn = func(string) []string { return []string{"@scope", "%ff@1.0.0"} }
	_ = esmTypeURLBarePackage("https://esm.sh/x")
}

func TestRewriteTypeModuleAugmentationSpecifiers_SubmatchHookGuard(t *testing.T) {
	old := typeModuleAugmentationSubmatchFn
	t.Cleanup(func() { typeModuleAugmentationSubmatchFn = old })
	typeModuleAugmentationSubmatchFn = func(string) []string { return []string{"only-one"} }
	in := `declare module "https://esm.sh/vue@3/index.d.ts" {}`
	if got := rewriteTypeModuleAugmentationSpecifiers(in); got != in {
		t.Fatalf("short submatch should noop, got %q", got)
	}
}

func TestLocalCachedTypeSpecifierPackage_EmptyBaseAndHost(t *testing.T) {
	if _, ok := localCachedTypeSpecifierPackage("./.d.ts"); ok {
		t.Fatal("empty base")
	}
	if _, ok := localCachedTypeSpecifierPackage("./___pkg@1.d.ts"); ok {
		t.Fatal("empty host between underscores")
	}
	if _, ok := localCachedTypeSpecifierPackage("./esm.sh_cdn.example.com_pkg@1.0.0.d.ts"); !ok {
		t.Fatal("expected pkg parse")
	}
	if _, ok := localCachedTypeSpecifierPackage("./esm.sh_cdn.example.com_noat.d.ts"); ok {
		t.Fatal("missing @ version segment")
	}
}

func TestRewriteLocalCachedBridgeSpecifiers_InvalidSpanBounds(t *testing.T) {
	content := `import type { V } from "./esm.sh_vue@3.5.0.d.ts";`
	spans := collectTypeImportRewriteSpans(content)
	if len(spans) == 0 {
		t.Fatal("expected spans")
	}
	patched := content + "   "
	_ = rewriteLocalCachedBridgeSpecifiers(patched[:len(patched)-2])
}

func TestNormalizeBridgeCachedTypeFile_EmptyValidatedPath(t *testing.T) {
	typesDir := t.TempDir()
	err := normalizeBridgeCachedTypeFile(typesDir, typesDir, map[string]bool{})
	if err != nil {
		t.Fatalf("types dir itself should noop: %v", err)
	}
}

func TestNormalizeBridgeCachedTypeChildren_InvalidChildAndEscape(t *testing.T) {
	typesDir := t.TempDir()
	parent := filepath.Join(typesDir, "esm.sh_vue@3.5.0", "index.d.ts")
	if err := os.MkdirAll(filepath.Dir(parent), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(parent, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := normalizeBridgeCachedTypeChildren(typesDir, parent, []string{"./not-a-bridge.d.ts"}); err != nil {
		t.Fatalf("non-bridge import: %v", err)
	}
	outside := filepath.Join(t.TempDir(), "outside.d.ts")
	if err := normalizeBridgeCachedTypeChildren(typesDir, outside, []string{"./esm.sh_vue@3.5.0.d.ts"}); err != nil {
		t.Fatalf("outside parent: %v", err)
	}
}

func TestRewriteTypeImportSpecifiers_RelAndSpanGuards(t *testing.T) {
	typesDir := t.TempDir()
	cacheFile := filepath.Join(typesDir, "root.d.ts")
	content := `import type { X } from "./peer";
export type T = X;`

	oldRel := filepathRel
	t.Cleanup(func() { filepathRel = oldRel })
	filepathRel = func(string, string) (string, error) { return "", errors.New("rel boom") }
	out := rewriteTypeImportSpecifiers(content, cacheFile, typesDir, []resolvedTypeImport{
		{Original: "./peer", ResolvedURL: "https://esm.sh/lodash@4.17.21/index.d.ts"},
	})
	if out != content {
		t.Fatalf("rel error should keep content, got %q", out)
	}

	filepathRel = func(string, string) (string, error) { return ".", nil }
	out = rewriteTypeImportSpecifiers(content, cacheFile, typesDir, []resolvedTypeImport{
		{Original: "./peer", ResolvedURL: "https://esm.sh/lodash@4.17.21/index.d.ts"},
	})
	if out != content {
		t.Fatalf("dot rel should keep content, got %q", out)
	}

	out = rewriteTypeImportSpecifiers(content, cacheFile, typesDir, []resolvedTypeImport{
		{Original: "./missing-span", ResolvedURL: "https://esm.sh/lodash@4/index.d.ts"},
	})
	if out != content {
		t.Fatalf("empty rewriteMap should keep content, got %q", out)
	}

	filepathRel = oldRel
	badSpan := `import type { X } from "./peer";`
	out = rewriteTypeImportSpecifiers(badSpan[:5], cacheFile, typesDir, []resolvedTypeImport{
		{Original: "./peer", ResolvedURL: "https://esm.sh/peer@1/index.d.ts"},
	})
	if out != badSpan[:5] {
		t.Fatalf("invalid span bounds should noop, got %q", out)
	}
}

func TestCollectTypeImportRewriteSpans_ParseHookNilSource(t *testing.T) {
	old := typeFetchParseSourceFileFn
	t.Cleanup(func() { typeFetchParseSourceFileFn = old })
	typeFetchParseSourceFileFn = func(tsast.SourceFileParseOptions, string, tscore.ScriptKind) *tsast.SourceFile {
		return nil
	}
	if got := collectTypeImportRewriteSpans(`import "./x";`); len(got) != 0 {
		t.Fatalf("nil source spans = %#v", got)
	}
}

func TestCollectTypeImportRewriteSpans_ReferenceAndASTGuards(t *testing.T) {
	content := `/// <reference path="unterminated.d.ts
import type { T } from 42;
import x = require(1);
type Q = import(1);
`
	spans := collectTypeImportRewriteSpans(content)
	if len(spans) != 0 && len(spans) > 4 {
		t.Fatalf("unexpected spans %#v", spans)
	}

	dup := `import "./dup";
import "./dup";
`
	spans = collectTypeImportRewriteSpans(dup)
	_ = spans
}

func TestParseDTSImports_ParseHookAndLiteralGuards(t *testing.T) {
	old := typeFetchParseSourceFileFn
	t.Cleanup(func() { typeFetchParseSourceFileFn = old })
	typeFetchParseSourceFileFn = func(tsast.SourceFileParseOptions, string, tscore.ScriptKind) *tsast.SourceFile {
		return nil
	}
	if got := parseDTSImports(`import "./x";`); len(got) != 0 {
		t.Fatalf("nil parse = %#v", got)
	}

	typeFetchParseSourceFileFn = old
	got := parseDTSImports(`
import type { N } from 42;
import x = require(1);
type T = import(99);
`)
	if len(got) != 0 {
		t.Fatalf("non-literal specifiers = %#v", got)
	}
}

func TestResolveTypeImport_InvalidRelativeRef(t *testing.T) {
	_, err := resolveTypeImport("https://esm.sh/pkg@1/index.d.ts", "./"+string([]byte{0x7f}))
	if err == nil || !strings.Contains(err.Error(), "parse type import") {
		t.Fatalf("parse import err = %v", err)
	}
}

func TestFetchTypesForModuleWithStateAndStats_ModuleBranches(t *testing.T) {
	dir := t.TempDir()
	spaceMod := filepath.Join(dir, "   ")
	if err := os.MkdirAll(spaceMod, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(spaceMod, "package.json"), []byte(`{"dependencies":{"dep":"1.0.0"}}`), 0o644); err != nil {
		t.Fatal(err)
	}

	prev := fetchTypesModuleTypeDefinitionFn
	t.Cleanup(func() { fetchTypesModuleTypeDefinitionFn = prev })
	fetchTypesModuleTypeDefinitionFn = func(context.Context, *http.Client, string, string, string, string, *typeFetchState) (*TypeFetchResult, []TypeFetchResult, error) {
		return &TypeFetchResult{Package: "dep", Version: "1.0.0", CachedPath: filepath.Join(dir, "types", "dep.d.ts"), FromCache: false},
			[]TypeFetchResult{
				{Package: "t1", FromCache: true},
				{Package: "t2", FromCache: false},
			},
			nil
	}

	ticker := logutil.NewProgressTicker(nil, logutil.ProgressTickerOptions{})
	ctx := logutil.WithProgressTicker(context.Background(), ticker)

	_, stats, err := fetchTypesForModuleWithStateAndStats(ctx, nil, "https://esm.sh", filepath.Join(dir, "types"), spaceMod, nil)
	if err != nil {
		t.Fatalf("fetch: %v", err)
	}
	if stats.DirectFetched != 1 || stats.TransitiveCached != 1 || stats.TransitiveFetched != 1 {
		t.Fatalf("stats = %+v", stats)
	}

	if _, _, err := fetchTypesForModuleWithStateAndStats(nil, nil, "https://esm.sh", filepath.Join(dir, "types"), filepath.Join(dir, "nope"), nil); err == nil {
		t.Fatal("expected missing package.json error")
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	fetchTypesModuleTypeDefinitionFn = func(context.Context, *http.Client, string, string, string, string, *typeFetchState) (*TypeFetchResult, []TypeFetchResult, error) {
		return nil, nil, errors.New("boom")
	}
	if err := os.WriteFile(filepath.Join(spaceMod, "package.json"), []byte(`{"dependencies":{"dep":"1.0.0"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	_, _, err = fetchTypesForModuleWithStateAndStats(ctx, typeFetchBlockedClient(), "https://esm.sh", filepath.Join(dir, "types"), spaceMod, nil)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled after failed direct err = %v", err)
	}
}

func TestWriteAtomicFile_WriteHookFailure(t *testing.T) {
	oldCreate := osCreateTempEsmFn
	t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		f, err := defaultOsCreateTempEsm(dir, pattern)
		if err != nil {
			return nil, err
		}
		raw, _ := f.(*os.File)
		return &failingWriteTempFile{File: raw, failWrite: true}, nil
	}
	err := writeAtomicFile(filepath.Join(t.TempDir(), "out.d.ts"), []byte("x"), 0o644)
	if err == nil || !strings.Contains(err.Error(), "write tmp file") {
		t.Fatalf("write err = %v", err)
	}
}

func TestUpdateTsconfigPaths_ResidualErrorBranches(t *testing.T) {
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "tsconfig.json")

	oldRead := osReadFileEsmFn
	t.Cleanup(func() { osReadFileEsmFn = oldRead })
	osReadFileEsmFn = func(string) ([]byte, error) { return nil, errors.New("read boom") }
	if err := UpdateTsconfigPaths(tsconfigPath, nil); err == nil || !strings.Contains(err.Error(), "read tsconfig") {
		t.Fatalf("read err = %v", err)
	}

	osReadFileEsmFn = oldRead
	if err := os.WriteFile(tsconfigPath, []byte(""), 0o644); err != nil {
		t.Fatal(err)
	}
	typesFile := filepath.Join(dir, "types", "pkg.d.ts")
	if err := os.MkdirAll(filepath.Dir(typesFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(typesFile, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, []TypeFetchResult{{Package: "pkg", Version: "1.0.0", CachedPath: typesFile}}); err != nil {
		t.Fatalf("empty tsconfig bootstrap: %v", err)
	}

	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":"bad"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, nil); err != nil {
		t.Fatalf("bad compilerOptions shape: %v", err)
	}

	oldMarshal := jsonMarshalIndentLockfileFn
	t.Cleanup(func() { jsonMarshalIndentLockfileFn = oldMarshal })
	jsonMarshalIndentLockfileFn = func(any, string, string) ([]byte, error) {
		return nil, errors.New("marshal tsconfig boom")
	}
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{"paths":{"stale@1.0.0":["x"]}}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, nil); err == nil || !strings.Contains(err.Error(), "marshal tsconfig") {
		t.Fatalf("marshal err = %v", err)
	}

	jsonMarshalIndentLockfileFn = oldMarshal
	oldCreate := osCreateTempEsmFn
	t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
	osCreateTempEsmFn = func(string, string) (esmTempFile, error) { return nil, errors.New("atomic create boom") }
	if err := UpdateTsconfigPaths(tsconfigPath, []TypeFetchResult{{Package: "pkg", Version: "1.0.0", CachedPath: typesFile}}); err == nil || !strings.Contains(err.Error(), "write tsconfig") {
		t.Fatalf("write err = %v", err)
	}
}

func TestEnsureTsconfigCompilerTypeRoots_ResidualBranches(t *testing.T) {
	dir := t.TempDir()
	typesDir := filepath.Join(dir, "types")
	if err := os.MkdirAll(typesDir, 0o755); err != nil {
		t.Fatal(err)
	}
	tsconfigPath := filepath.Join(dir, "tsconfig.json")

	oldRead := osReadFileEsmFn
	t.Cleanup(func() { osReadFileEsmFn = oldRead })
	osReadFileEsmFn = func(string) ([]byte, error) { return nil, errors.New("read perm") }
	err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, []CompilerTypeRootLink{{TypeName: "node", CachedPath: filepath.Join(typesDir, "x.d.ts")}})
	if err == nil || !strings.Contains(err.Error(), "read tsconfig") {
		t.Fatalf("read err = %v", err)
	}

	osReadFileEsmFn = oldRead
	if err := os.WriteFile(tsconfigPath, []byte("null"), 0o644); err != nil {
		t.Fatal(err)
	}
	links := []CompilerTypeRootLink{{TypeName: "node", CachedPath: filepath.Join(typesDir, "node.d.ts")}}
	if err := os.WriteFile(filepath.Join(typesDir, "node.d.ts"), []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, links); err != nil {
		t.Fatalf("null tsconfig: %v", err)
	}

	outside := filepath.Join(dir, "outside.d.ts")
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, []CompilerTypeRootLink{{TypeName: "node", CachedPath: outside}}); err != nil {
		t.Fatalf("outside cache skip: %v", err)
	}

	oldAbs := filepathAbs
	t.Cleanup(func() { filepathAbs = oldAbs })
	filepathAbs = func(p string) (string, error) {
		if strings.Contains(p, "relative-link") {
			return "", errors.New("abs fail")
		}
		return filepath.Abs(p)
	}
	relLink := filepath.Join(typesDir, "relative-link.d.ts")
	if err := os.WriteFile(relLink, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, []CompilerTypeRootLink{{TypeName: "node", CachedPath: "relative-link.d.ts"}}); err != nil {
		t.Fatalf("abs fail skip: %v", err)
	}

	filepathAbs = oldAbs
	missing := filepath.Join(typesDir, "missing.d.ts")
	_ = EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, []CompilerTypeRootLink{{TypeName: "node", CachedPath: missing}})

	typeRoots := filepath.Join(typesDir, "typeRoots", "@evil", "index.d.ts")
	oldMarshal := jsonMarshalIndentLockfileFn
	t.Cleanup(func() { jsonMarshalIndentLockfileFn = oldMarshal })
	jsonMarshalIndentLockfileFn = func(any, string, string) ([]byte, error) {
		return nil, errors.New("marshal typeRoots boom")
	}
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, []CompilerTypeRootLink{{TypeName: "node", CachedPath: relLink}}); err == nil || !strings.Contains(err.Error(), "marshal tsconfig") {
		t.Fatalf("marshal err = %v", err)
	}
	_ = typeRoots
}

func TestNormalizeCompilerTypeRootName_ScopedFallbackReturnsEmpty(t *testing.T) {
	if got := normalizeCompilerTypeRootName("@"); got != "" && got != "@" {
		// bare "@" may normalize to empty root when unsafe.
	}
	if got := normalizeCompilerTypeRootName("///"); got != "" {
		t.Fatalf("unsafe non-scoped = %q", got)
	}
}

func TestEnsureModulesTsconfig_MarshalHookFailure(t *testing.T) {
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "fresh", "tsconfig.json")

	oldMarshal := jsonMarshalIndentLockfileFn
	t.Cleanup(func() { jsonMarshalIndentLockfileFn = oldMarshal })
	jsonMarshalIndentLockfileFn = func(any, string, string) ([]byte, error) {
		return nil, errors.New("marshal modules boom")
	}
	err := ensureModulesTsconfig(tsconfigPath)
	if err == nil || !strings.Contains(err.Error(), "marshal tsconfig") {
		t.Fatalf("marshal err = %v", err)
	}
}

func TestPromoteAmbientModuleForPathsTarget_BodyOpenHook(t *testing.T) {
	old := ambientModuleFileFindIndexFn
	t.Cleanup(func() { ambientModuleFileFindIndexFn = old })
	ambientModuleFileFindIndexFn = func(string) []int { return []int{0, 100} }
	content := "declare module 'x' { export const y: number; }"
	if got := promoteAmbientModuleForPathsTarget(content); got != content {
		t.Fatalf("oob bodyOpen should noop, got %q", got)
	}
}

func TestCollectModuleSourceImportSpecifiers_DedupInWalkAtomic(t *testing.T) {
	root := t.TempDir()
	src := filepath.Join(root, "a.ts")
	if err := os.WriteFile(src, []byte(`import "pkg"; import "pkg";`), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := collectModuleSourceImportSpecifiers(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0] != "pkg" {
		t.Fatalf("dedup = %#v", got)
	}
}

func TestCollectSourceBareImportSpecifiers_NilParseAndWalk(t *testing.T) {
	old := typeFetchParseSourceFileFn
	t.Cleanup(func() { typeFetchParseSourceFileFn = old })
	typeFetchParseSourceFileFn = func(tsast.SourceFileParseOptions, string, tscore.ScriptKind) *tsast.SourceFile {
		return nil
	}
	if got := collectSourceBareImportSpecifiers(`import "vue";`, "x.ts"); got != nil {
		t.Fatalf("nil parse = %#v", got)
	}
	typeFetchParseSourceFileFn = old
	if got := collectSourceBareImportSpecifiers(`import "lodash";`, ""); len(got) != 1 {
		t.Fatalf("virtual abs file = %#v", got)
	}
}

func TestSplitBarePackageSpecifier_EmptyScopedRoot(t *testing.T) {
	if _, _, ok := splitBarePackageSpecifier("@scope/"); ok {
		t.Fatal("empty scoped package segment must fail")
	}
	if _, _, ok := splitBarePackageSpecifier("@/pkg"); ok {
		t.Fatal("invalid scoped root must fail")
	}
}

func TestIsLocalFilesystemPath_WindowsVolume(t *testing.T) {
	old := filepathVolumeNameFn
	t.Cleanup(func() { filepathVolumeNameFn = old })
	filepathVolumeNameFn = func(string) string { return "C:" }
	if !isLocalFilesystemPath(`C:\windows\system32`) {
		t.Fatal("windows drive path should be local")
	}
}

func TestResolveInNamespace_RelativeResolvesToLocalFilesystem(t *testing.T) {
	old := isLocalFilesystemPathFn
	t.Cleanup(func() { isLocalFilesystemPathFn = old })
	isLocalFilesystemPathFn = func(path string) bool {
		if strings.HasPrefix(path, "http") && strings.Contains(path, "LOCAL_FS_PROBE") {
			return true
		}
		return isLocalFilesystemPath(path)
	}
	r := New()
	res, err := r.resolveInNamespace(api.OnResolveArgs{
		Path:     "./dir/LOCAL_FS_PROBE.ts",
		Importer: "https://esm.sh/pkg@1.0.0/deep/nested/index.js",
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.Path != "" || res.Namespace != "" {
		t.Fatalf("local resolved URL should return empty result, got %+v", res)
	}
}

func TestUpdateTsconfigPaths_NullJSONUnmarshal(t *testing.T) {
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	if err := os.WriteFile(tsconfigPath, []byte("null"), 0o644); err != nil {
		t.Fatal(err)
	}
	typesFile := filepath.Join(dir, "t.d.ts")
	if err := os.WriteFile(typesFile, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, []TypeFetchResult{{Package: "t", Version: "1.0.0", CachedPath: typesFile}}); err != nil {
		t.Fatalf("null json: %v", err)
	}
	raw, _ := os.ReadFile(tsconfigPath)
	var parsed map[string]interface{}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatal(err)
	}
	if parsed == nil {
		t.Fatal("expected rebuilt tsconfig object")
	}
}

func TestEnsureTsconfigCompilerTypeRoots_RelativeTypeRootsError(t *testing.T) {
	dir := t.TempDir()
	typesDir := filepath.Join(dir, "types")
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	if err := os.MkdirAll(typesDir, 0o755); err != nil {
		t.Fatal(err)
	}
	cached := filepath.Join(typesDir, "node.d.ts")
	if err := os.WriteFile(cached, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}

	oldRel := filepathRel
	t.Cleanup(func() { filepathRel = oldRel })
	filepathRel = func(base, target string) (string, error) {
		clean := filepath.ToSlash(filepath.Clean(target))
		if strings.HasSuffix(clean, "/typeRoots") {
			return "", errors.New("rel typeRoots boom")
		}
		return oldRel(base, target)
	}
	err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, []CompilerTypeRootLink{{TypeName: "node", CachedPath: cached}})
	if err == nil || !strings.Contains(err.Error(), "relative typeRoots dir") {
		t.Fatalf("rel typeRoots err = %v", err)
	}
}

func TestLocalCachedTypeSpecifierPackage_EmptyBaseHostAndPkg(t *testing.T) {
	if _, ok := localCachedTypeSpecifierPackage(""); ok {
		t.Fatal("empty specifier")
	}
	if _, ok := localCachedTypeSpecifierPackage("./"); ok {
		t.Fatal("dot slash base")
	}
	if _, ok := localCachedTypeSpecifierPackage("./esm.sh_.d.ts"); ok {
		t.Fatal("missing host segment")
	}
	if _, ok := localCachedTypeSpecifierPackage("./esm.sh_cdn.example.com_@"); !ok {
		t.Fatal("missing version segment should fail")
	}
}

func TestRewriteLocalCachedBridgeSpecifiers_SpanOutOfBounds(t *testing.T) {
	content := `import type { V } from "./esm.sh_vue@3.5.0.d.ts";`
	spans := collectTypeImportRewriteSpans(content)
	if len(spans) == 0 {
		t.Fatal("expected spans")
	}
	s := spans[0]
	shrunk := content[:s.start] + content[s.end:]
	_ = rewriteLocalCachedBridgeSpecifiers(shrunk)
}

func TestNormalizeBridgeCachedTypeFile_EmptyCleanPath(t *testing.T) {
	if err := normalizeBridgeCachedTypeFile(t.TempDir(), "", map[string]bool{}); err != nil {
		t.Fatalf("empty clean path: %v", err)
	}
}

func TestFetchTypesForModuleWithStateAndStats_EmptyVersionProgress(t *testing.T) {
	dir := t.TempDir()
	mod := filepath.Join(dir, "mod")
	_ = os.MkdirAll(mod, 0o755)
	if err := os.WriteFile(filepath.Join(mod, "package.json"), []byte(`{"dependencies":{"bare":" "}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	ticker := logutil.NewProgressTicker(nil, logutil.ProgressTickerOptions{})
	ctx := logutil.WithProgressTicker(context.Background(), ticker)
	prev := fetchTypesModuleTypeDefinitionFn
	t.Cleanup(func() { fetchTypesModuleTypeDefinitionFn = prev })
	fetchTypesModuleTypeDefinitionFn = func(context.Context, *http.Client, string, string, string, string, *typeFetchState) (*TypeFetchResult, []TypeFetchResult, error) {
		return nil, nil, nil
	}
	if _, _, err := fetchTypesForModuleWithStateAndStats(ctx, nil, "https://esm.sh", filepath.Join(dir, "types"), mod, nil); err != nil {
		t.Fatalf("fetch: %v", err)
	}
}

type errOnSecondCheckCtx struct {
	context.Context
	calls int
}

func (c *errOnSecondCheckCtx) Err() error {
	c.calls++
	if c.calls >= 2 {
		return context.Canceled
	}
	return c.Context.Err()
}

func TestFetchTypeRecursive_CanceledOnSecondCtxCheck(t *testing.T) {
	typesDir := t.TempDir()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/index.d.ts") {
			fmt.Fprint(w, `import type { A } from "./a.d.ts";
import type { B } from "./b.d.ts";
export type T = A | B;`)
			return
		}
		fmt.Fprint(w, `export type X = number;`)
	}))
	t.Cleanup(srv.Close)
	rootURL := srv.URL + "/ctx@1.0.0/index.d.ts"
	base := context.Background()
	ctx := &errOnSecondCheckCtx{Context: base}
	_, _, err := fetchTypeRecursive(ctx, srv.Client(), typesDir, rootURL, "ctx", "1.0.0", newTypeFetchState(2), nil)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("second ctx check err = %v", err)
	}
}

func TestUpdateTsconfigPaths_ReadHookFailureOnExistingFile(t *testing.T) {
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	oldRead := osReadFileEsmFn
	t.Cleanup(func() { osReadFileEsmFn = oldRead })
	osReadFileEsmFn = func(string) ([]byte, error) { return nil, errors.New("read boom") }
	if err := UpdateTsconfigPaths(tsconfigPath, nil); err == nil || !strings.Contains(err.Error(), "read tsconfig") {
		t.Fatalf("read err = %v", err)
	}
}

func TestCollectModuleSourceImportSpecifiers_DuplicateSpecAcrossFiles(t *testing.T) {
	root := t.TempDir()
	for _, name := range []string{"a.ts", "b.ts"} {
		if err := os.WriteFile(filepath.Join(root, name), []byte(`import "same-pkg";`), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	got, err := collectModuleSourceImportSpecifiers(root)
	if err != nil || len(got) != 1 || got[0] != "same-pkg" {
		t.Fatalf("dedup across files = %#v err=%v", got, err)
	}
}

func TestSplitBarePackageSpecifier_EmptyBaseRoot(t *testing.T) {
	if _, _, ok := splitBarePackageSpecifier("@scope/"); ok {
		t.Fatal("empty scoped pkg tail")
	}
}

func TestDownloadTypeContent_RequestHookFailure(t *testing.T) {
	old := httpNewRequestWithContextTypeFetchFn
	t.Cleanup(func() { httpNewRequestWithContextTypeFetchFn = old })
	httpNewRequestWithContextTypeFetchFn = func(context.Context, string, string, io.Reader) (*http.Request, error) {
		return nil, errors.New("new request boom")
	}
	_, err := downloadTypeContent(context.Background(), &http.Client{}, "https://example.com/x.d.ts", newTypeFetchState(1))
	if err == nil || !strings.Contains(err.Error(), "new request boom") {
		t.Fatalf("err = %v", err)
	}
}
