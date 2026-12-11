// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	tscore "github.com/buke/typescript-go-internal/v7/pkg/core"

	logutil "github.com/choysum-dev/choysum/internal/logger"
)

func TestEsmTypeURLBarePackage_FirstSegmentUnescapeFallbackOnBuildToken(t *testing.T) {
	old := esmTypeURLPathSegmentsFn
	t.Cleanup(func() { esmTypeURLPathSegmentsFn = old })
	esmTypeURLPathSegmentsFn = func(string) []string { return []string{"%GG", "pkg@1.0.0"} }
	_ = esmTypeURLBarePackage("https://esm.sh/x")
	esmTypeURLPathSegmentsFn = func(string) []string { return []string{"@scope/pkg@1.0.0"} }
	if got := esmTypeURLBarePackage("https://esm.sh/x"); got != "@scope/pkg" {
		t.Fatalf("scoped slash = %q", got)
	}
}

func TestLocalCachedTypeSpecifierPackage_EmptyBaseHostPkg(t *testing.T) {
	if _, ok := localCachedTypeSpecifierPackage("./   "); ok {
		t.Fatal("whitespace base")
	}
	if _, ok := localCachedTypeSpecifierPackage("./   _pkg@1.0.0.d.ts"); ok {
		t.Fatal("whitespace host")
	}
}

func TestRewriteLocalCachedBridgeSpecifiers_ReplacesVueBridge(t *testing.T) {
	content := `import { Ref } from "./esm.sh_vue@3.5.35_dist_vue.d.mts.d.ts";`
	got := rewriteLocalCachedBridgeSpecifiers(content)
	if !strings.Contains(got, `"vue"`) {
		t.Fatalf("expected vue bridge, got %q", got)
	}
	// Force invalid span bounds after bridged match.
	spans := collectTypeImportRewriteSpans(content)
	if len(spans) == 0 {
		t.Fatal("no spans")
	}
	shrunk := content[:spans[0].start]
	_ = rewriteLocalCachedBridgeSpecifiers(shrunk + content[spans[0].end:])
}

func TestNormalizeBridgeCachedTypeFile_ChildRecursion(t *testing.T) {
	typesDir := t.TempDir()
	parent := filepath.Join(typesDir, "esm.sh_localhost_vue@3.0.0", "index.d.ts")
	child := filepath.Join(filepath.Dir(parent), "esm.sh_localhost_vue@3.0.0_child.d.ts")
	if err := os.MkdirAll(filepath.Dir(parent), 0o755); err != nil {
		t.Fatal(err)
	}
	body := `import type { C } from "./esm.sh_localhost_vue@3.0.0_child.d.ts";`
	if err := os.WriteFile(parent, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(child, []byte(`import type { V } from "./esm.sh_localhost_vue@3.0.0.d.ts";`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := normalizeBridgeCachedTypeFile(typesDir, parent, map[string]bool{}); err != nil {
		t.Fatalf("normalize: %v", err)
	}
}

func TestRewriteTypeImportSpecifiers_SuccessAndSpanGuards(t *testing.T) {
	typesDir := t.TempDir()
	cacheFile := filepath.Join(typesDir, "root.d.ts")
	content := `import type { X } from "./peer";`
	imports := []resolvedTypeImport{
		{Original: "./peer", ResolvedURL: "https://esm.sh/lodash@4.17.21/index.d.ts"},
		{Original: "./missing", ResolvedURL: "https://esm.sh/peer@1/index.d.ts"},
	}
	out := rewriteTypeImportSpecifiers(content, cacheFile, typesDir, imports)
	if out == content {
		t.Fatal("expected rewrite of ./peer")
	}
	spans := collectTypeImportRewriteSpans(content)
	if len(spans) == 0 {
		t.Fatal("spans")
	}
	shrunk := content[:spans[0].start]
	_ = rewriteTypeImportSpecifiers(shrunk+content[spans[0].end:], cacheFile, typesDir, imports)
}

func TestCollectTypeImportRewriteSpans_ReferenceDupAndImportType(t *testing.T) {
	dupRef := `/// <reference path="dup.d.ts" />
/// <reference path="dup.d.ts" />
`
	spans := collectTypeImportRewriteSpans(dupRef)
	if len(spans) < 1 {
		t.Fatalf("dup reference spans = %d", len(spans))
	}
	content := `type T = import("pkg");
import type { X } from "./ok";
`
	_ = collectTypeImportRewriteSpans(content)
	_ = parseDTSImports(content)

	old := typeFetchParseSourceFileFn
	t.Cleanup(func() { typeFetchParseSourceFileFn = old })
	typeFetchParseSourceFileFn = func(opts tsast.SourceFileParseOptions, content string, scriptKind tscore.ScriptKind) *tsast.SourceFile {
		return old(opts, `import "./x";
export type R = import("literal");
`, scriptKind)
	}
	_ = collectTypeImportRewriteSpans(`import "./x";`)
	_ = parseDTSImports(`import "./x";`)
}

func TestFetchTypesForModuleWithStateAndStats_ProgressAndCtxAfterFail(t *testing.T) {
	dir := t.TempDir()
	mod := filepath.Join(dir, "mod")
	if err := os.MkdirAll(mod, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mod, "package.json"), []byte(`{"dependencies":{"bare":"1.0.0"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	ticker := logutil.NewProgressTicker(nil, logutil.ProgressTickerOptions{})
	ctx := logutil.WithProgressTicker(context.Background(), ticker)
	prev := fetchTypesModuleTypeDefinitionFn
	t.Cleanup(func() { fetchTypesModuleTypeDefinitionFn = prev })
	fetchTypesModuleTypeDefinitionFn = func(context.Context, *http.Client, string, string, string, string, *typeFetchState) (*TypeFetchResult, []TypeFetchResult, error) {
		return nil, nil, errors.New("direct boom")
	}
	if err := os.WriteFile(filepath.Join(mod, "package.json"), []byte(`{"dependencies":{"bare":" "}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	_, _, err := fetchTypesForModuleWithStateAndStats(ctx, nil, "https://esm.sh", filepath.Join(dir, "types"), mod, nil)
	if err != nil {
		t.Fatalf("warn path: %v", err)
	}
	fetchTypesModuleTypeDefinitionFn = func(context.Context, *http.Client, string, string, string, string, *typeFetchState) (*TypeFetchResult, []TypeFetchResult, error) {
		return nil, nil, errors.New("direct boom")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, _, err = fetchTypesForModuleWithStateAndStats(ctx, typeFetchBlockedClient(), "https://esm.sh", filepath.Join(dir, "types"), mod, nil)
	if err != nil && !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled = %v", err)
	}
}

func TestUpdateTsconfigPaths_ParseMarshalWriteBranches(t *testing.T) {
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	if err := os.WriteFile(tsconfigPath, []byte("{not-json"), 0o644); err != nil {
		t.Fatal(err)
	}
	typesFile := filepath.Join(dir, "types", "pkg.d.ts")
	if err := os.MkdirAll(filepath.Dir(typesFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(typesFile, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, []TypeFetchResult{{Package: "pkg", Version: "1.0.0", CachedPath: typesFile}}); err == nil {
		t.Fatal("expected parse error")
	}
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{"paths":{}}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	oldMarshal := jsonMarshalIndentLockfileFn
	t.Cleanup(func() { jsonMarshalIndentLockfileFn = oldMarshal })
	jsonMarshalIndentLockfileFn = func(any, string, string) ([]byte, error) {
		return []byte(`{"compilerOptions":{"paths":{"pkg":["types/pkg.d.ts"]}}}`), nil
	}
	if err := UpdateTsconfigPaths(tsconfigPath, []TypeFetchResult{{Package: "pkg", Version: "1.0.0", CachedPath: typesFile}}); err != nil {
		t.Fatalf("happy marshal: %v", err)
	}
}

func TestEnsureTsconfigCompilerTypeRoots_AbsMkdirRelWriteErrors(t *testing.T) {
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
	links := []CompilerTypeRootLink{{TypeName: "node", CachedPath: cached}}

	tsconfigDir := filepath.Dir(tsconfigPath)
	oldAbs := filepathAbs
	t.Cleanup(func() { filepathAbs = oldAbs })
	filepathAbs = func(p string) (string, error) {
		if filepath.Clean(p) == filepath.Clean(tsconfigDir) {
			return "", errors.New("abs tsconfig boom")
		}
		return filepath.Abs(p)
	}
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, links); err == nil || !strings.Contains(err.Error(), "absolute tsconfig dir") {
		t.Fatalf("abs err = %v", err)
	}
	filepathAbs = oldAbs

	oldMkdir := osMkdirAllEsmFn
	t.Cleanup(func() { osMkdirAllEsmFn = oldMkdir })
	osMkdirAllEsmFn = func(path string, mode os.FileMode) error {
		if strings.HasSuffix(filepath.Clean(path), "typeRoots") {
			return errors.New("mkdir typeRoots boom")
		}
		return os.MkdirAll(path, mode)
	}
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, links); err == nil || !strings.Contains(err.Error(), "ensure typeRoots dir") {
		t.Fatalf("mkdir typeRoots = %v", err)
	}
	osMkdirAllEsmFn = oldMkdir

	realRel := filepathRel
	t.Cleanup(func() { filepathRel = realRel })
	filepathRel = func(base, target string) (string, error) {
		if strings.HasSuffix(filepath.Clean(target), "node.d.ts") && strings.Contains(filepath.Clean(base), string(filepath.Separator)+"node") {
			return "", errors.New("rel bridge boom")
		}
		return realRel(base, target)
	}
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, links); err == nil || !strings.Contains(err.Error(), "relative cached path") {
		t.Fatalf("rel bridge = %v", err)
	}
	filepathRel = realRel

	typeRoots := filepath.Join(typesDir, "typeRoots", "node")
	osMkdirAllEsmFn = func(path string, mode os.FileMode) error {
		if filepath.Clean(path) == filepath.Clean(typeRoots) {
			return errors.New("mkdir pkg boom")
		}
		return os.MkdirAll(path, mode)
	}
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, links); err == nil || !strings.Contains(err.Error(), "ensure typeRoots package dir") {
		t.Fatalf("mkdir pkg = %v", err)
	}
	osMkdirAllEsmFn = oldMkdir

	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, links); err != nil {
		t.Fatalf("success write: %v", err)
	}
	raw, err := os.ReadFile(tsconfigPath)
	if err != nil {
		t.Fatal(err)
	}
	var parsed map[string]interface{}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatal(err)
	}
	if parsed == nil {
		t.Fatal("expected tsconfig write")
	}
}

func TestSplitBarePackageSpecifier_EmptyBaseAfterSlash(t *testing.T) {
	if _, _, ok := splitBarePackageSpecifier("/only-sub"); ok {
		t.Fatal("empty base must fail")
	}
}

func TestNormalizeCompilerTypeRootName_ScopedEmptyPkgTail(t *testing.T) {
	if got := normalizeCompilerTypeRootName("@scope/"); got != "" {
		t.Fatalf("empty pkg = %q", got)
	}
}

func TestCollectTypeImportRewriteSpans_HookAdjustsInvalidBounds(t *testing.T) {
	old := typeFetchImportSpanPosAdjustFn
	t.Cleanup(func() { typeFetchImportSpanPosAdjustFn = old })
	typeFetchImportSpanPosAdjustFn = func(_, _ int, _ int) (int, int) { return -1, 0 }
	content := `import "./x";`
	if got := collectTypeImportRewriteSpans(content); len(got) != 0 {
		t.Fatalf("invalid bounds = %#v", got)
	}
	typeFetchImportSpanPosAdjustFn = func(start, end, n int) (int, int) { return 0, n + 5 }
	if got := collectTypeImportRewriteSpans(content); len(got) != 0 {
		t.Fatalf("oob end = %#v", got)
	}
}

func TestLocalCachedTypeSpecifierPackage_WhitespaceBasePath(t *testing.T) {
	if _, ok := localCachedTypeSpecifierPackage("nested/   "); ok {
		t.Fatal("expected empty trimmed base")
	}
	_, _ = localCachedTypeSpecifierPackage("./esm.sh_cdn.example.com_@1.0.0.d.ts")
}

func TestNormalizeBridgeCachedTypeFile_ChildNormalizeError(t *testing.T) {
	typesDir := t.TempDir()
	parent := filepath.Join(typesDir, "esm.sh_vue@3.5.0", "index.d.ts")
	child := filepath.Join(filepath.Dir(parent), "esm.sh_vue@3.5.0_child.d.ts")
	if err := os.MkdirAll(filepath.Dir(parent), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(parent, []byte(`import "./esm.sh_vue@3.5.0_child.d.ts";`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(child, []byte(`broken`), 0o644); err != nil {
		t.Fatal(err)
	}
	old := osReadFileEsmFn
	t.Cleanup(func() { osReadFileEsmFn = old })
	calls := 0
	osReadFileEsmFn = func(path string) ([]byte, error) {
		calls++
		if calls >= 3 {
			return nil, errors.New("child read boom")
		}
		return os.ReadFile(path)
	}
	_ = normalizeBridgeCachedTypeFile(typesDir, parent, map[string]bool{})
}

func TestUpdateTsconfigPaths_ReadUnmarshalWriteErrorPaths(t *testing.T) {
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	oldRead := osReadFileEsmFn
	t.Cleanup(func() { osReadFileEsmFn = oldRead })
	osReadFileEsmFn = func(string) ([]byte, error) { return nil, errors.New("read boom") }
	if err := UpdateTsconfigPaths(tsconfigPath, nil); err == nil || !strings.Contains(err.Error(), "read tsconfig") {
		t.Fatalf("read = %v", err)
	}
	osReadFileEsmFn = oldRead
	if err := os.WriteFile(tsconfigPath, []byte("null"), 0o644); err != nil {
		t.Fatal(err)
	}
	typesFile := filepath.Join(dir, "t.d.ts")
	if err := os.WriteFile(typesFile, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, []TypeFetchResult{{Package: "t", Version: "1.0.0", CachedPath: typesFile}}); err != nil {
		t.Fatalf("null tsconfig: %v", err)
	}
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":"x"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, nil); err != nil {
		t.Fatalf("bad compilerOptions type: %v", err)
	}
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{"paths":{"stale@1.0.0":["x"]}}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	oldMarshal := jsonMarshalIndentLockfileFn
	t.Cleanup(func() { jsonMarshalIndentLockfileFn = oldMarshal })
	jsonMarshalIndentLockfileFn = func(any, string, string) ([]byte, error) {
		return nil, errors.New("marshal boom")
	}
	if err := UpdateTsconfigPaths(tsconfigPath, nil); err == nil || !strings.Contains(err.Error(), "marshal tsconfig") {
		t.Fatalf("marshal = %v", err)
	}
	jsonMarshalIndentLockfileFn = oldMarshal
	oldCreate := osCreateTempEsmFn
	t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
	osCreateTempEsmFn = func(string, string) (esmTempFile, error) { return nil, errors.New("write boom") }
	if err := UpdateTsconfigPaths(tsconfigPath, []TypeFetchResult{{Package: "t", Version: "1.0.0", CachedPath: typesFile}}); err == nil || !strings.Contains(err.Error(), "write tsconfig") {
		t.Fatalf("write = %v", err)
	}
}

func TestEnsureTsconfigCompilerTypeRoots_RelToTypesAndWriteError(t *testing.T) {
	dir := t.TempDir()
	typesDir := filepath.Join(dir, "types")
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	cached := filepath.Join(typesDir, "node.d.ts")
	if err := os.MkdirAll(typesDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cached, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	links := []CompilerTypeRootLink{{TypeName: "node", CachedPath: cached}}
	realRel := filepathRel
	t.Cleanup(func() { filepathRel = realRel })
	filepathRel = func(base, target string) (string, error) {
		if filepath.Clean(target) == filepath.Clean(cached) && filepath.Clean(base) == filepath.Clean(typesDir) {
			return "", errors.New("rel types boom")
		}
		return realRel(base, target)
	}
	_ = EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, links)
	filepathRel = realRel
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, links); err != nil {
		t.Fatalf("bridge success: %v", err)
	}
	oldCreate := osCreateTempEsmFn
	t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		if strings.Contains(pattern, "tsconfig") {
			return nil, errors.New("final write boom")
		}
		return defaultOsCreateTempEsm(dir, pattern)
	}
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, links); err == nil || !strings.Contains(err.Error(), "write") {
		t.Fatalf("final write = %v", err)
	}
}

func TestSplitBarePackageSpecifier_EmptyBaseViaHook(t *testing.T) {
	old := isBarePackageImportSpecifierFn
	t.Cleanup(func() { isBarePackageImportSpecifierFn = old })
	isBarePackageImportSpecifierFn = func(string) bool { return true }
	if _, _, ok := splitBarePackageSpecifier("/sub"); ok {
		t.Fatal("empty base after cut must fail")
	}
}

func TestCollectTypeImportRewriteSpans_EmptyQuotedImport(t *testing.T) {
	content := `import type { X } from "";
const dyn = import("");
type T = import(42);
type U = import("lit");
`
	_ = collectTypeImportRewriteSpans(content)
	_ = parseDTSImports(content)
}

func TestRewriteTypeImportSpecifiers_MapMissAndBadSpan(t *testing.T) {
	typesDir := t.TempDir()
	cacheFile := filepath.Join(typesDir, "root.d.ts")
	content := `import type { A } from "./a";
import type { B } from "./b";`
	imports := []resolvedTypeImport{
		{Original: "./a", ResolvedURL: "https://esm.sh/a@1/index.d.ts"},
	}
	out := rewriteTypeImportSpecifiers(content, cacheFile, typesDir, imports)
	if out == content {
		t.Fatal("expected ./a rewrite")
	}
	spans := collectTypeImportRewriteSpans(content)
	if len(spans) < 2 {
		t.Fatal("spans")
	}
	broken := content[:spans[1].start]
	_ = rewriteTypeImportSpecifiers(broken, cacheFile, typesDir, imports)
}

func TestRewriteLocalCachedBridgeSpecifiers_InvalidSpanAfterBridge(t *testing.T) {
	content := `import type { V } from "./esm.sh_vue@3.5.0.d.ts";`
	spans := collectTypeImportRewriteSpans(content)
	if len(spans) == 0 {
		t.Fatal("spans")
	}
	s := spans[0]
	bad := content[:s.start] + content[s.end:]
	_ = rewriteLocalCachedBridgeSpecifiers(bad)
}

func TestCollectTypeImportRewriteSpans_ReferenceSpanHookGuards(t *testing.T) {
	ref := `/// <reference path="dup.d.ts" />`
	old := typeFetchRefSpanAdjustFn
	t.Cleanup(func() { typeFetchRefSpanAdjustFn = old })
	typeFetchRefSpanAdjustFn = func(_, _, _ int) (int, int) { return -1, 0 }
	if got := collectTypeImportRewriteSpans(ref); len(got) != 0 {
		t.Fatalf("invalid ref bounds = %#v", got)
	}
	typeFetchRefSpanAdjustFn = func(start, end, _ int) (int, int) { return start, end }
	_ = collectTypeImportRewriteSpans(`/// <reference path="dup.d.ts" />
/// <reference path="dup.d.ts" />`)
	typeFetchRefSpanAdjustFn = func(_, _, n int) (int, int) { return 2, min(10, n) }
	_ = collectTypeImportRewriteSpans(`/// <reference path="dup.d.ts" />
/// <reference path="dup.d.ts" />`)
}

func TestCollectTypeImportRewriteSpans_ImportTypeNonLiteralAndEmptyString(t *testing.T) {
	content := `import '';
type T = import(42);
type U = import("ok");
`
	_ = collectTypeImportRewriteSpans(content)
	_ = parseDTSImports(content)
}

func TestLocalCachedTypeSpecifierPackage_EmptyTrimmedBase(t *testing.T) {
	if _, ok := localCachedTypeSpecifierPackage("   / "); ok {
		t.Fatal("empty base")
	}
}

func TestEnsureTsconfigCompilerTypeRoots_RelCachedPathAddsDotPrefix(t *testing.T) {
	dir := t.TempDir()
	typesDir := filepath.Join(dir, "types")
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	typeRootsNode := filepath.Join(typesDir, "typeRoots", "node")
	cached := filepath.Join(typeRootsNode, "x.d.ts")
	if err := os.MkdirAll(typeRootsNode, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cached, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, []CompilerTypeRootLink{{TypeName: "node", CachedPath: cached}}); err != nil {
		t.Fatalf("typeRoots bridge: %v", err)
	}
}

func TestUpdateTsconfigPaths_ReadErrorAfterEnsure(t *testing.T) {
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	if err := ensureModulesTsconfig(tsconfigPath); err != nil {
		t.Fatal(err)
	}
	old := osReadFileEsmFn
	t.Cleanup(func() { osReadFileEsmFn = old })
	osReadFileEsmFn = func(string) ([]byte, error) { return nil, errors.New("read boom") }
	if err := UpdateTsconfigPaths(tsconfigPath, nil); err == nil || !strings.Contains(err.Error(), "read tsconfig") {
		t.Fatalf("read = %v", err)
	}
}

func TestCollectTypeImportRewriteSpans_DuplicateSpanKeyHook(t *testing.T) {
	old := typeFetchImportSpanPosAdjustFn
	t.Cleanup(func() { typeFetchImportSpanPosAdjustFn = old })
	typeFetchImportSpanPosAdjustFn = func(_, _, n int) (int, int) { return 1, min(12, n) }
	content := `import "./a"; import "./b";`
	_ = collectTypeImportRewriteSpans(content)
}

func TestFetchTypesForModuleWithStateAndStats_ProgressWithoutVersion(t *testing.T) {
	dir := t.TempDir()
	mod := filepath.Join(dir, "m")
	if err := os.MkdirAll(mod, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mod, "package.json"), []byte(`{"dependencies":{"dep":"   "}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	ticker := logutil.NewProgressTicker(nil, logutil.ProgressTickerOptions{})
	ctx := logutil.WithProgressTicker(context.Background(), ticker)
	prev := fetchTypesModuleTypeDefinitionFn
	t.Cleanup(func() { fetchTypesModuleTypeDefinitionFn = prev })
	fetchTypesModuleTypeDefinitionFn = func(_ context.Context, _ *http.Client, _, _, name, version string, _ *typeFetchState) (*TypeFetchResult, []TypeFetchResult, error) {
		return &TypeFetchResult{Package: name, Version: version, CachedPath: filepath.Join(dir, "types", name+".d.ts")}, nil, nil
	}
	typesDir := filepath.Join(dir, "types")
	if err := os.MkdirAll(typesDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, _, err := fetchTypesForModuleWithStateAndStats(ctx, nil, "https://esm.sh", typesDir, mod, nil); err != nil {
		t.Fatalf("fetch: %v", err)
	}
}

func TestUpdateTsconfigPaths_EmptyFileAndNilUnmarshal(t *testing.T) {
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	typesFile := filepath.Join(dir, "t.d.ts")
	if err := os.WriteFile(typesFile, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tsconfigPath, []byte{}, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, []TypeFetchResult{{Package: "t", Version: "1.0.0", CachedPath: typesFile}}); err != nil {
		t.Fatalf("empty file: %v", err)
	}
	if err := os.WriteFile(tsconfigPath, []byte("null"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, []TypeFetchResult{{Package: "t", Version: "1.0.0", CachedPath: typesFile}}); err != nil {
		t.Fatalf("null json: %v", err)
	}
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":[]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, nil); err != nil {
		t.Fatalf("compilerOptions not object: %v", err)
	}
}

func TestNormalizeBridgeCachedTypeFile_OutsideTypesDirNoop(t *testing.T) {
	typesDir := t.TempDir()
	if err := normalizeBridgeCachedTypeFile(typesDir, filepath.Join(typesDir, "..", "..", "outside.d.ts"), map[string]bool{}); err != nil {
		t.Fatalf("outside path: %v", err)
	}
}

func TestFetchTypesForModuleWithStateAndStats_DirectFailCanceled(t *testing.T) {
	dir := t.TempDir()
	mod := filepath.Join(dir, "mod")
	if err := os.MkdirAll(mod, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mod, "package.json"), []byte(`{"dependencies":{"dep":"1.0.0"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	prev := fetchTypesModuleTypeDefinitionFn
	t.Cleanup(func() { fetchTypesModuleTypeDefinitionFn = prev })
	fetchTypesModuleTypeDefinitionFn = func(context.Context, *http.Client, string, string, string, string, *typeFetchState) (*TypeFetchResult, []TypeFetchResult, error) {
		return nil, nil, errors.New("boom")
	}
	ctx := &errOnSecondCheckCtx{Context: context.Background()}
	_, _, err := fetchTypesForModuleWithStateAndStats(ctx, nil, "https://esm.sh", filepath.Join(dir, "types"), mod, nil)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("ctx after fail = %v", err)
	}
}

func TestFetchTypesForModuleWithStateAndStats_ProgressPkgOnlyMessage(t *testing.T) {
	dir := t.TempDir()
	mod := filepath.Join(dir, "spaced")
	if err := os.MkdirAll(mod, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mod, "package.json"), []byte(`{"dependencies":{"dep":"1.0.0"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	ticker := logutil.NewProgressTicker(nil, logutil.ProgressTickerOptions{})
	ctx := logutil.WithProgressTicker(context.Background(), ticker)
	prev := fetchTypesModuleTypeDefinitionFn
	t.Cleanup(func() { fetchTypesModuleTypeDefinitionFn = prev })
	fetchTypesModuleTypeDefinitionFn = func(_ context.Context, _ *http.Client, _, _, _ string, version string, _ *typeFetchState) (*TypeFetchResult, []TypeFetchResult, error) {
		return &TypeFetchResult{Package: "dep", Version: version}, nil, nil
	}
	if _, _, err := fetchTypesForModuleWithStateAndStats(ctx, nil, "https://esm.sh", filepath.Join(dir, "types"), mod, nil); err != nil {
		t.Fatalf("fetch: %v", err)
	}
}
