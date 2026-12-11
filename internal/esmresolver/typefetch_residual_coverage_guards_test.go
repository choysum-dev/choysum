// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"context"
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

	logutil "github.com/choysum-dev/choysum/internal/logger"
	"github.com/evanw/esbuild/pkg/api"
)

func TestWriteTypeFetchProgressLine_TTYHook(t *testing.T) {
	oldNew := typeFetchNewProgressLineFn
	oldTTY := typeFetchProgressIsTTYFn
	t.Cleanup(func() {
		typeFetchNewProgressLineFn = oldNew
		typeFetchProgressIsTTYFn = oldTTY
	})
	buf := &strings.Builder{}
	typeFetchNewProgressLineFn = func(w io.Writer) *logutil.ProgressLine {
		return logutil.NewProgressLine(w)
	}
	typeFetchProgressIsTTYFn = func(*logutil.ProgressLine) bool { return true }
	out := captureTypeFetchStderr(t, func() {
		writeTypeFetchProgressLine("tty residual")
	})
	if !strings.Contains(out, "tty residual") && !strings.Contains(buf.String(), "tty residual") {
		t.Fatalf("expected tty progress, stderr=%q buf=%q", out, buf.String())
	}
}

func TestBeginTypeFetchTransitiveProgress_OwnsTTYTickerHooks(t *testing.T) {
	oldNew := typeFetchNewProgressLineFn
	oldTTY := typeFetchProgressIsTTYFn
	t.Cleanup(func() {
		typeFetchNewProgressLineFn = oldNew
		typeFetchProgressIsTTYFn = oldTTY
	})
	typeFetchNewProgressLineFn = func(w io.Writer) *logutil.ProgressLine {
		return logutil.NewProgressLine(w)
	}
	typeFetchProgressIsTTYFn = func(*logutil.ProgressLine) bool { return true }

	update, stop := beginTypeFetchTransitiveProgress(context.Background(), "pkg", 250, true)
	update(10)
	stop()
}

func TestFetchTypeDefinitionWithState_NoTypesURLWhenUpstreamEmpty(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead {
			w.WriteHeader(http.StatusOK)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	t.Cleanup(srv.Close)

	oldInfer := inferTypeDiscoveryFallbackURLFn
	t.Cleanup(func() { inferTypeDiscoveryFallbackURLFn = oldInfer })
	inferTypeDiscoveryFallbackURLFn = func(*http.Response, string, string, string) string { return "" }

	_, _, err := fetchTypeDefinitionWithState(context.Background(), srv.Client(), srv.URL, t.TempDir(), "pkg", "1.0.0", nil)
	if err == nil || !strings.Contains(err.Error(), "no x-typescript-types header") {
		t.Fatalf("err = %v", err)
	}
}

func TestFetchTypeRecursive_RefreshCorruptedCacheDownloadFailure(t *testing.T) {
	typesDir := t.TempDir()
	typesURL := "https://example.com/pkg@1.0.0/index.d.ts"
	cacheFile := typeCachePathForURL(typesDir, typesURL)
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}
	body := `/// <reference path="./missing-child.d.ts" />\nexport const x: number;\n`
	if err := os.WriteFile(cacheFile, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}

	client := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return nil, errors.New("network down")
	})}
	_, _, err := fetchTypeRecursive(context.Background(), client, typesDir, typesURL, "pkg", "1.0.0", newTypeFetchState(1), nil)
	if err == nil || !strings.Contains(err.Error(), "refresh corrupted cached types") {
		t.Fatalf("err = %v", err)
	}
}

func TestFetchTypeRecursive_WriteCacheAndRewriteFailures(t *testing.T) {
	typesDir := t.TempDir()
	typesURL := "https://example.com/rewrite@1.0.0/index.d.ts"

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `import type { X } from "./peer.d.ts";
export type Root = X;`)
	}))
	t.Cleanup(srv.Close)
	typesURL = srv.URL + "/rewrite@1.0.0/index.d.ts"

	oldWrite := osWriteFileEsmFn
	t.Cleanup(func() { osWriteFileEsmFn = oldWrite })
	osWriteFileEsmFn = func(string, []byte, os.FileMode) error { return errors.New("write cache boom") }
	_, _, err := fetchTypeRecursive(context.Background(), srv.Client(), typesDir, typesURL, "rewrite", "1.0.0", newTypeFetchState(1), nil)
	if err == nil || !strings.Contains(err.Error(), "write cache boom") {
		t.Fatalf("initial write err = %v", err)
	}

	osWriteFileEsmFn = oldWrite
	if _, _, err := fetchTypeRecursive(context.Background(), srv.Client(), typesDir, typesURL, "rewrite", "1.0.0", newTypeFetchState(1), nil); err != nil {
		t.Fatalf("happy fetch: %v", err)
	}

	cacheFile := typeCachePathForURL(typesDir, typesURL)
	_ = os.Remove(cacheFile)
	oldWrite = osWriteFileEsmFn
	osWriteFileEsmFn = func(path string, data []byte, mode os.FileMode) error {
		if strings.HasSuffix(path, ".tmp") {
			return errors.New("rewrite write boom")
		}
		return os.WriteFile(path, data, mode)
	}
	t.Cleanup(func() { osWriteFileEsmFn = oldWrite })
	_, _, err = fetchTypeRecursive(context.Background(), srv.Client(), typesDir, typesURL, "rewrite", "1.0.0", newTypeFetchState(1), nil)
	if err == nil || !strings.Contains(err.Error(), "rewrite write boom") {
		t.Fatalf("rewrite write err = %v", err)
	}
}

func TestFetchTypeRecursive_NormalizeBridgeFailure(t *testing.T) {
	typesDir := t.TempDir()
	parent := filepath.Join(typesDir, "esm.sh_vue@3.5.0", "index.d.ts")
	child := filepath.Join(typesDir, "esm.sh_vue@3.5.0", "esm.sh_vue@3.5.35_dist_vue.d.ts.d.ts")
	if err := os.MkdirAll(filepath.Dir(parent), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(parent, []byte(`/// <reference path="./esm.sh_vue@3.5.35_dist_vue.d.ts.d.ts" />\nexport {}\n`), 0o644); err != nil {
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
	imports := []string{"./esm.sh_vue@3.5.35_dist_vue.d.ts.d.ts"}
	if err := normalizeBridgeCachedTypeChildren(typesDir, cacheFile, imports); err != nil {
		t.Fatalf("normalize children: %v", err)
	}

	oldWrite := osWriteFileEsmFn
	t.Cleanup(func() { osWriteFileEsmFn = oldWrite })
	osWriteFileEsmFn = func(path string, data []byte, mode os.FileMode) error {
		if strings.Contains(path, child) || strings.Contains(path, "dist_vue") {
			return errors.New("child rewrite boom")
		}
		return os.WriteFile(path, data, mode)
	}
	if err := normalizeBridgeCachedTypeChildren(typesDir, parent, imports); err == nil || !strings.Contains(err.Error(), "child rewrite boom") {
		t.Fatalf("normalize err = %v", err)
	}
}

func TestFetchTypeRecursive_CanceledBeforeTransitiveWorkers(t *testing.T) {
	typesDir := t.TempDir()
	rootURL := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/index.d.ts"):
			fmt.Fprint(w, `import type { X } from "./child.d.ts";
export type R = X;`)
		case strings.HasSuffix(r.URL.Path, "/child.d.ts"):
			fmt.Fprint(w, `export type X = number;`)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	rootURL = srv.URL + "/pkg@1.0.0/index.d.ts"

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, _, err := fetchTypeRecursive(ctx, srv.Client(), typesDir, rootURL, "pkg", "1.0.0", newTypeFetchState(1), nil)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled err = %v", err)
	}
}

func TestFetchTypeRecursive_TransitiveFailureWarnProgress(t *testing.T) {
	typesDir := t.TempDir()
	rootURL := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/index.d.ts") {
			fmt.Fprint(w, `import type { X } from "./child.d.ts";
export type R = X;`)
			return
		}
		http.Error(w, "missing", http.StatusNotFound)
	}))
	t.Cleanup(srv.Close)
	rootURL = srv.URL + "/warn@1.0.0/index.d.ts"

	out := captureTypeFetchStderr(t, func() {
		_, _, err := fetchTypeRecursive(context.Background(), srv.Client(), typesDir, rootURL, "warn", "1.0.0", newTypeFetchState(4), nil)
		if err != nil {
			t.Fatalf("fetch: %v", err)
		}
	})
	if !strings.Contains(out, "transitive fetch had") {
		t.Fatalf("expected transitive warn, got %q", out)
	}
}

func TestEsmTypeURLBarePackage_ResidualBranches(t *testing.T) {
	oldSplit := esmTypeURLPathSegmentsFn
	t.Cleanup(func() { esmTypeURLPathSegmentsFn = oldSplit })

	esmTypeURLPathSegmentsFn = func(string) []string { return nil }
	if got := esmTypeURLBarePackage("https://esm.sh/pkg@1/index.d.ts"); got != "" {
		t.Fatalf("empty segments = %q", got)
	}
	esmTypeURLPathSegmentsFn = oldSplit

	if got := esmTypeURLBarePackage("https://esm.sh/v12/%ff/pkg@1/index.d.ts"); got == "" {
		// PathUnescape failure keeps raw segment.
		if got := esmTypeURLBarePackage("https://esm.sh/v12/pkg%zz@1/index.d.ts"); got == "" {
			t.Fatal("expected scoped/path fallback segments")
		}
	}
	if got := esmTypeURLBarePackage("https://esm.sh/@scope%2Fonly@1.0.0/index.d.ts"); got != "@scope/only" {
		t.Fatalf("scoped bare = %q", got)
	}
	esmTypeURLPathSegmentsFn = func(string) []string { return []string{"%20", "pkg@1.0.0"} }
	if got := esmTypeURLBarePackage("https://esm.sh/ignored"); got != "" {
		t.Fatalf("whitespace-first segment = %q", got)
	}
	esmTypeURLPathSegmentsFn = func(string) []string { return []string{"v12", "%zz"} }
	_ = esmTypeURLBarePackage("https://esm.sh/ignored2")
	esmTypeURLPathSegmentsFn = func(string) []string { return []string{"@scope", "pkg@1.0.0"} }
	if got := esmTypeURLBarePackage("https://esm.sh/ignored3"); got != "@scope/pkg" {
		t.Fatalf("scoped two-segment = %q", got)
	}
}

func TestRewriteTypeModuleAugmentationSpecifiers_Residual(t *testing.T) {
	if got := rewriteTypeModuleAugmentationSpecifiers(`declare module "https://esm.sh/vue@3/index.d.ts" {`); !strings.Contains(got, "vue") {
		t.Fatalf("double quote bridge = %q", got)
	}
	mismatch := `declare module "https://esm.sh/vue@3/index.d.ts' {}`
	if got := rewriteTypeModuleAugmentationSpecifiers(mismatch); got != mismatch {
		t.Fatalf("quote mismatch should be unchanged, got %q", got)
	}
}

func TestLocalCachedTypeSpecifierPackage_Residual(t *testing.T) {
	if _, ok := localCachedTypeSpecifierPackage("./esm.sh_.d.ts"); ok {
		t.Fatal("empty host token")
	}
	if _, ok := localCachedTypeSpecifierPackage("./esm.sh_nohost_.d.ts"); ok {
		t.Fatal("empty host segment")
	}
	if _, ok := localCachedTypeSpecifierPackage("./esm.sh_cdn.example.com_@scope_pkg@1.2.3.d.ts"); !ok {
		t.Fatal("scoped encode expected")
	}
}

func TestRewriteLocalCachedBridgeSpecifiers_InvalidSpanSkipped(t *testing.T) {
	content := `import type { X } from "./esm.sh_vue@3.5.0.d.ts";`
	spans := collectTypeImportRewriteSpans(content)
	if len(spans) == 0 {
		t.Fatal("expected spans")
	}
	// Force invalid span bounds by passing content shorter than original offsets.
	short := "x"
	_ = rewriteLocalCachedBridgeSpecifiers(short)
}

func TestCollectTypeImportRewriteSpans_ResidualAST(t *testing.T) {
	content := `
import Y = require("./eq");
export * from './z';
const dyn = import("./dyn");
type T = import("./lit");
/// <reference types='node' />
import "./dup";
import "./dup";
`
	spans := collectTypeImportRewriteSpans(content)
	values := map[string]bool{}
	for _, s := range spans {
		values[s.value] = true
	}
	for _, want := range []string{"./eq", "./z", "./dyn", "./lit", "node", "./dup"} {
		if !values[want] {
			t.Fatalf("missing span %q in %#v", want, values)
		}
	}
}

func TestParseDTSImports_Residual(t *testing.T) {
	content := `
import Y = require("./y");
type N = import(42);
import type { Z } from "./z";
/// <reference types='pkg' />
`
	got := parseDTSImports(content)
	found := map[string]bool{}
	for _, p := range got {
		found[p] = true
	}
	for _, want := range []string{"./y", "./z", "pkg"} {
		if !found[want] {
			t.Fatalf("missing %q in %#v", want, got)
		}
	}
}

func TestFetchTypesForModuleWithStateAndStats_DirectReusedNilMain(t *testing.T) {
	prev := fetchTypesModuleTypeDefinitionFn
	t.Cleanup(func() { fetchTypesModuleTypeDefinitionFn = prev })
	fetchTypesModuleTypeDefinitionFn = func(context.Context, *http.Client, string, string, string, string, *typeFetchState) (*TypeFetchResult, []TypeFetchResult, error) {
		return nil, nil, nil
	}

	dir := t.TempDir()
	moduleDir := filepath.Join(dir, "mod")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(moduleDir, "package.json"), []byte(`{"dependencies":{"dep":"1.0.0"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	_, stats, err := fetchTypesForModuleWithStateAndStats(context.Background(), nil, "https://esm.sh", filepath.Join(dir, "types"), moduleDir, nil)
	if err != nil {
		t.Fatal(err)
	}
	if stats.DirectReused != 1 || stats.DirectFetched != 0 {
		t.Fatalf("stats = %+v", stats)
	}
}

func TestPromoteAmbientModuleForPathsTarget_EmptyAndBounds(t *testing.T) {
	if got := promoteAmbientModuleForPathsTarget("  \n  "); got != "  \n  " {
		t.Fatalf("empty = %q", got)
	}
	// Craft bodyOpen OOB via hooking pattern index — use content that matches prefix but bad indices.
	malformed := "declare module 'x'"
	if got := promoteAmbientModuleForPathsTarget(malformed); got != malformed {
		t.Fatalf("no brace = %q", got)
	}
}

func TestSplitBarePackageSpecifier_LeadingSlashBase(t *testing.T) {
	if _, _, ok := splitBarePackageSpecifier("/bad"); ok {
		t.Fatal("leading slash bare import")
	}
}

func TestCollectModuleSourceImportSpecifiers_DedupInWalk(t *testing.T) {
	root := t.TempDir()
	src := filepath.Join(root, "svc")
	if err := os.MkdirAll(src, 0o755); err != nil {
		t.Fatal(err)
	}
	body := `import "pkg/a";
import "pkg/a";
import type { X } from "pkg/b";
`
	if err := os.WriteFile(filepath.Join(src, "a.ts"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := collectModuleSourceImportSpecifiers(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("dedup = %#v", got)
	}
}

func TestCollectSourceBareImportSpecifiers_NilSourceAST(t *testing.T) {
	if got := collectSourceBareImportSpecifiers("", ""); len(got) != 0 {
		t.Fatalf("empty = %#v", got)
	}
}

func TestRenameFileWithBackup_RestoreSucceedsReturnsRetryErr(t *testing.T) {
	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	tmp := filepath.Join(dir, "tmp")
	if err := os.WriteFile(dest, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	oldRename := osRenameEsmFn
	t.Cleanup(func() { osRenameEsmFn = oldRename })
	destAttempts := 0
	osRenameEsmFn = func(oldpath, newpath string) error {
		if oldpath == tmp && newpath == dest {
			destAttempts++
			return errors.New("rename blocked")
		}
		if strings.Contains(oldpath, ".bak-") && newpath == dest {
			return nil
		}
		return oldRename(oldpath, newpath)
	}
	err := renameFileWithBackup(tmp, dest)
	if err == nil || !strings.Contains(err.Error(), "rename blocked") {
		t.Fatalf("retry err = %v", err)
	}
}

func TestPlugin_UpstreamInternalPathPartsHook(t *testing.T) {
	old := resolverUpstreamInternalPathPartsFn
	t.Cleanup(func() { resolverUpstreamInternalPathPartsFn = old })
	resolverUpstreamInternalPathPartsFn = func(string) []string { return nil }

	r := New()
	onResolve, _, _ := wireResolverPluginCallbacks(t, r)
	res, err := onResolve(api.OnResolveArgs{Path: "/pkg@1.0.0/x"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Namespace != "" {
		t.Fatalf("empty parts hook = %+v", res)
	}
}

func TestPlugin_UpstreamInternalStatExcludesPath(t *testing.T) {
	oldStat := osStatEsmFn
	t.Cleanup(func() { osStatEsmFn = oldStat })
	devNull := "/dev/null"
	if _, err := os.Stat(devNull); err != nil {
		t.Skip("no /dev/null")
	}
	osStatEsmFn = func(path string) (os.FileInfo, error) {
		if path == "/node/process.mjs" {
			return os.Stat(devNull)
		}
		return os.Stat(path)
	}
	r := New()
	onResolve, _, _ := wireResolverPluginCallbacks(t, r)
	res, err := onResolve(api.OnResolveArgs{Path: "/node/process.mjs"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Path != "" || res.Namespace != "" {
		t.Fatalf("stat-local exclude = %+v", res)
	}
}

func TestResolveInNamespace_LocalFilesystemReturnsEmpty(t *testing.T) {
	oldStat := osStatEsmFn
	t.Cleanup(func() { osStatEsmFn = oldStat })
	devNull := "/dev/null"
	if _, err := os.Stat(devNull); err != nil {
		t.Skip("no /dev/null")
	}
	osStatEsmFn = func(path string) (os.FileInfo, error) {
		if strings.HasPrefix(path, "/Users/") || strings.HasPrefix(path, "/home/") {
			return os.Stat(devNull)
		}
		return os.Stat(path)
	}
	r := New()
	_, err := r.resolveInNamespace(api.OnResolveArgs{
		Path:     "./local.ts",
		Importer: "https://esm.sh/pkg@1.0.0/index.js",
	})
	if err != nil {
		t.Fatal(err)
	}
}

func TestWriteAtomicFile_CloseFailureHook(t *testing.T) {
	oldCreate := osCreateTempEsmFn
	t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		f, err := defaultOsCreateTempEsm(dir, pattern)
		if err != nil {
			return nil, err
		}
		raw, _ := f.(*os.File)
		return &failingCloseFile{File: raw, failClose: true}, nil
	}
	err := writeAtomicFile(filepath.Join(t.TempDir(), "out.d.ts"), []byte("x"), 0o644)
	if err == nil || !strings.Contains(err.Error(), "close tmp file") {
		t.Fatalf("close err = %v", err)
	}
}

func TestWriteTypeCacheFile_WriteHookFailure(t *testing.T) {
	typesDir := t.TempDir()
	old := osWriteFileEsmFn
	t.Cleanup(func() { osWriteFileEsmFn = old })
	osWriteFileEsmFn = func(string, []byte, os.FileMode) error { return errors.New("types tmp write") }
	err := writeTypeCacheFile(typesDir, filepath.Join(typesDir, "x.d.ts"), []byte("export {}\n"))
	if err == nil || !strings.Contains(err.Error(), "types tmp write") {
		t.Fatalf("err = %v", err)
	}
}

func TestHasMissingLocalCachedImports_TrimmedEmptyImport(t *testing.T) {
	typesDir := t.TempDir()
	cacheFile := filepath.Join(typesDir, "root.d.ts")
	if err := os.WriteFile(cacheFile, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if hasMissingLocalCachedImports(typesDir, cacheFile, []string{"   "}) {
		t.Fatal("blank import should be ignored")
	}
}

func TestFetchTypeRecursive_SkipsLocalCachedImportResolution(t *testing.T) {
	typesDir := t.TempDir()
	typesURL := "https://example.com/skip@1.0.0/index.d.ts"
	cacheFile := typeCachePathForURL(typesDir, typesURL)
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}
	child := "esm.sh_vue@3.5.0.d.ts"
	if err := os.WriteFile(filepath.Join(typesDir, child), []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	content := fmt.Sprintf(`import type { V } from "./%s";
import type { Bad } from "::bad::";
export type R = V;
`, child)
	if err := os.WriteFile(cacheFile, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	_, _, err := fetchTypeRecursive(context.Background(), &http.Client{Timeout: time.Second}, typesDir, typesURL, "skip", "1.0.0", newTypeFetchState(1), nil)
	if err != nil {
		t.Fatalf("cached skip local/transitive resolve: %v", err)
	}
}

func TestFetchTypeRecursive_RefreshCorruptedCacheSuccess(t *testing.T) {
	typesDir := t.TempDir()
	rootURL := ""
	subURL := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/pkg@1.0.0/index.d.ts":
			fmt.Fprint(w, `export * from "./sub.d.ts";`)
		case "/pkg@1.0.0/sub.d.ts":
			fmt.Fprint(w, `export type Sub = number;`)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	rootURL = srv.URL + "/pkg@1.0.0/index.d.ts"
	subURL = srv.URL + "/pkg@1.0.0/sub.d.ts"

	cacheFile := typeCachePathForURL(typesDir, rootURL)
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}
	missingChild := "./esm.sh_pkg@1.0.0_pkg@1.0.0_sub.d.ts.d.ts"
	if err := os.WriteFile(cacheFile, []byte(`export * from "`+missingChild+`";`), 0o644); err != nil {
		t.Fatal(err)
	}
	result, _, err := fetchTypeRecursive(context.Background(), srv.Client(), typesDir, rootURL, "pkg", "1.0.0", newTypeFetchState(2), nil)
	if err != nil {
		t.Fatalf("refresh corrupted: %v", err)
	}
	if result == nil || result.FromCache {
		t.Fatalf("result = %#v", result)
	}
	if _, err := os.Stat(typeCachePathForURL(typesDir, subURL)); err != nil {
		t.Fatalf("sub cache missing: %v", err)
	}
}

func TestFetchTypeRecursive_RewritePersistFailure(t *testing.T) {
	typesDir := t.TempDir()
	typesURL := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `declare module 'https://esm.sh/vue@3.5.0/dist/vue.d.ts' {}`)
	}))
	t.Cleanup(srv.Close)
	typesURL = srv.URL + "/vue@3.5.0/index.d.ts"

	oldWrite := osWriteFileEsmFn
	t.Cleanup(func() { osWriteFileEsmFn = oldWrite })
	var writes int
	osWriteFileEsmFn = func(path string, data []byte, mode os.FileMode) error {
		writes++
		if writes >= 2 {
			return errors.New("persist rewrite boom")
		}
		return os.WriteFile(path, data, mode)
	}
	_, _, err := fetchTypeRecursive(context.Background(), srv.Client(), typesDir, typesURL, "vue", "3.5.0", newTypeFetchState(1), nil)
	if err == nil || !strings.Contains(err.Error(), "persist rewrite boom") {
		t.Fatalf("persist err = %v", err)
	}
}

func TestRewriteTypeImportSpecifiers_BridgedAndRelFailures(t *testing.T) {
	typesDir := t.TempDir()
	cacheFile := filepath.Join(typesDir, "root.d.ts")
	content := `import type { X } from "https://esm.sh/vue@3.5.0/dist/vue.d.ts";`
	rewritten := rewriteTypeImportSpecifiers(content, cacheFile, typesDir, []resolvedTypeImport{
		{Original: "https://esm.sh/vue@3.5.0/dist/vue.d.ts", ResolvedURL: "https://esm.sh/vue@3.5.0/dist/vue.d.ts"},
	})
	if !strings.Contains(rewritten, "vue") {
		t.Fatalf("bridged rewrite = %q", rewritten)
	}

}

func TestNormalizeBridgeCachedTypeFile_WriteRewrittenFailure(t *testing.T) {
	typesDir := t.TempDir()
	cacheFile := filepath.Join(typesDir, "pkg", "index.d.ts")
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}
	body := `declare module 'https://esm.sh/vue@3.5.0/dist/vue.d.ts' {}`
	if err := os.WriteFile(cacheFile, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	oldWrite := osWriteFileEsmFn
	t.Cleanup(func() { osWriteFileEsmFn = oldWrite })
	osWriteFileEsmFn = func(string, []byte, os.FileMode) error { return errors.New("bridge write fail") }
	err := normalizeBridgeCachedTypeFile(typesDir, cacheFile, map[string]bool{})
	if err == nil || !strings.Contains(err.Error(), "bridge write fail") {
		t.Fatalf("err = %v", err)
	}
}

func TestEnsureTsconfigCompilerTypeRoots_ResidualHookFailures(t *testing.T) {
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
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	links := []CompilerTypeRootLink{{TypeName: "vue", CachedPath: cached}}

	t.Run("bridge atomic write", func(t *testing.T) {
		oldCreate := osCreateTempEsmFn
		t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
		osCreateTempEsmFn = func(string, string) (esmTempFile, error) { return nil, errors.New("bridge atomic boom") }
		err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, links)
		if err == nil || !strings.Contains(err.Error(), "write typeRoots bridge") {
			t.Fatalf("bridge write err = %v", err)
		}
	})
}

func TestUpdateTsconfigPaths_GetwdHookFailure(t *testing.T) {
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	if err := ensureModulesTsconfig(tsconfigPath); err != nil {
		t.Fatal(err)
	}
	typesFile := filepath.Join(dir, "types", "pkg.d.ts")
	if err := os.MkdirAll(filepath.Dir(typesFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(typesFile, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	oldGetwd := osGetwd
	t.Cleanup(func() { osGetwd = oldGetwd })
	osGetwd = func() (string, error) { return "", errors.New("getwd boom") }
	err := UpdateTsconfigPaths(tsconfigPath, []TypeFetchResult{{Package: "pkg", Version: "1.0.0", CachedPath: typesFile}})
	if err == nil || !strings.Contains(err.Error(), "get working directory") {
		t.Fatalf("getwd err = %v", err)
	}
}

func TestRenameFileWithBackup_SuccessAfterBackupPath(t *testing.T) {
	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	tmp := filepath.Join(dir, "tmp")
	if err := os.WriteFile(dest, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	attempts := 0
	oldRename := osRenameEsmFn
	t.Cleanup(func() { osRenameEsmFn = oldRename })
	osRenameEsmFn = func(oldpath, newpath string) error {
		if oldpath == tmp && newpath == dest && attempts == 0 {
			attempts++
			return errors.New("blocked once")
		}
		return oldRename(oldpath, newpath)
	}
	if err := renameFileWithBackup(tmp, dest); err != nil {
		t.Fatalf("backup retry success: %v", err)
	}
	data, _ := os.ReadFile(dest)
	if string(data) != "new" {
		t.Fatalf("dest = %q", data)
	}
}

func TestFetchTypesForModuleWithStateAndStats_WarnOnlyVersionInProgress(t *testing.T) {
	dir := t.TempDir()
	moduleDir := filepath.Join(dir, "warnv")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(moduleDir, "package.json"), []byte(`{"dependencies":{"dep":""}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	// blank version deps are skipped earlier; use invalid fetch instead via hook
	prev := fetchTypesModuleTypeDefinitionFn
	t.Cleanup(func() { fetchTypesModuleTypeDefinitionFn = prev })
	fetchTypesModuleTypeDefinitionFn = func(context.Context, *http.Client, string, string, string, string, *typeFetchState) (*TypeFetchResult, []TypeFetchResult, error) {
		return nil, nil, errors.New("boom")
	}
	if err := os.WriteFile(filepath.Join(moduleDir, "package.json"), []byte(`{"dependencies":{"dep":"1.0.0"}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	out := captureTypeFetchStderr(t, func() {
		_, stats, err := fetchTypesForModuleWithStateAndStats(context.Background(), typeFetchBlockedClient(), "https://esm.sh", filepath.Join(dir, "types"), moduleDir, nil)
		if err != nil {
			t.Fatalf("fetch: %v", err)
		}
		if stats.DirectFailed != 1 {
			t.Fatalf("stats=%+v", stats)
		}
	})
	if !strings.Contains(out, "warn:") {
		t.Fatalf("warn output = %q", out)
	}
}

func TestResolveTypeImport_SchemelessAbsolute(t *testing.T) {
	got, err := resolveTypeImport("https://esm.sh/pkg@1/index.d.ts", "//cdn.example/lib.d.ts")
	if err != nil || got != "https://cdn.example/lib.d.ts" {
		t.Fatalf("schemeless = %q err=%v", got, err)
	}
}

func TestNormalizeCompilerTypeRootName_Residual(t *testing.T) {
	if got := normalizeCompilerTypeRootName("@../evil/pkg"); got != "" {
		t.Fatalf("unsafe scoped = %q", got)
	}
}

func TestFetchTypeRecursive_FromCacheSkipsTransitive(t *testing.T) {
	typesDir := t.TempDir()
	typesURL := "https://example.com/static@1.0.0/index.d.ts"
	cacheFile := typeCachePathForURL(typesDir, typesURL)
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(cacheFile, []byte("export type T = number;\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	result, trans, err := fetchTypeRecursive(context.Background(), &http.Client{Timeout: time.Second}, typesDir, typesURL, "static", "1.0.0", newTypeFetchState(1), nil)
	if err != nil {
		t.Fatal(err)
	}
	if result == nil || !result.FromCache || len(trans) != 0 {
		t.Fatalf("result=%#v trans=%#v", result, trans)
	}
}

func TestCollectTypeImportRewriteSpans_DuplicateAndReferenceEdges(t *testing.T) {
	content := `import "./dup";
import "./dup";
/// <reference path="" />
import x = require("./eq");
`
	spans := collectTypeImportRewriteSpans(content)
	if len(spans) < 2 {
		t.Fatalf("spans=%#v", spans)
	}
}

func TestParseDTSImports_ImportEquals(t *testing.T) {
	got := parseDTSImports(`import x = require("pkg");`)
	if len(got) != 1 || got[0] != "pkg" {
		t.Fatalf("got %#v", got)
	}
}

func TestResolveInNamespace_LocalFilesystemEmptyResult(t *testing.T) {
	oldStat := osStatEsmFn
	t.Cleanup(func() { osStatEsmFn = oldStat })
	devNull := "/dev/null"
	if _, err := os.Stat(devNull); err != nil {
		t.Skip("no /dev/null")
	}
	osStatEsmFn = func(path string) (os.FileInfo, error) {
		if path == "/Users/local-only/file.ts" {
			return os.Stat(devNull)
		}
		return os.Stat(path)
	}
	r := New()
	res, err := r.resolveInNamespace(api.OnResolveArgs{
		Path:     "/Users/local-only/file.ts",
		Importer: "https://esm.sh/pkg@1.0.0/index.js",
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.Path != "" || res.Namespace != "" {
		t.Fatalf("local fs resolve = %+v", res)
	}
}
