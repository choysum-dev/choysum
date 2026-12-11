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

	logutil "github.com/choysum-dev/choysum/internal/logger"
)

func TestNormalizeBridgeCachedTypeChildren_RewritesEligibleImports(t *testing.T) {
	t.Parallel()
	typesDir := t.TempDir()
	parent := filepath.Join(typesDir, "esm.sh_vue@3.5.0", "index.d.ts")
	child := filepath.Join(typesDir, "esm.sh_vue@3.5.0", "esm.sh_vue@3.5.35_dist_vue.d.ts.d.ts")
	if err := os.MkdirAll(filepath.Dir(parent), 0o755); err != nil {
		t.Fatal(err)
	}
	parentBody := `/// <reference path="./esm.sh_vue@3.5.35_dist_vue.d.ts.d.ts" />
declare module 'vue' {}
`
	if err := os.WriteFile(parent, []byte(parentBody), 0o644); err != nil {
		t.Fatal(err)
	}
	childBody := `declare module 'https://esm.sh/vue@3.5.35/dist/vue.d.ts' {}`
	if err := os.WriteFile(child, []byte(childBody), 0o644); err != nil {
		t.Fatal(err)
	}

	if err := normalizeBridgeCachedTypeChildren(typesDir, parent, []string{"./esm.sh_vue@3.5.35_dist_vue.d.ts.d.ts"}); err != nil {
		t.Fatalf("normalizeBridgeCachedTypeChildren: %v", err)
	}
	rewritten, err := os.ReadFile(child)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(rewritten), `declare module 'vue'`) {
		t.Fatalf("child bridge rewrite missing, got %q", rewritten)
	}
}

func TestRewriteTypeImportSpecifiers_NoSpansReturnsContent(t *testing.T) {
	t.Parallel()
	typesDir := t.TempDir()
	cacheFile := filepath.Join(typesDir, "pkg.d.ts")
	content := "// no import specifiers\nexport type T = number;\n"
	got := rewriteTypeImportSpecifiers(content, cacheFile, typesDir, []resolvedTypeImport{
		{Original: "./missing", ResolvedURL: "https://esm.sh/vue@3/index.d.ts"},
	})
	if got != content {
		t.Fatalf("rewrite without spans = %q", got)
	}
}

func TestNormalizeCompilerTypeRootName_ScopedAndUnsafeSegments(t *testing.T) {
	t.Parallel()
	if got := normalizeCompilerTypeRootName("@types/node"); got != "node" {
		t.Fatalf("@types strip = %q", got)
	}
	if got := normalizeCompilerTypeRootName("@scope/pkg/sub"); got != "scope__pkg" {
		t.Fatalf("scoped encode = %q", got)
	}
	if got := normalizeCompilerTypeRootName("@../bad"); got != "" {
		t.Fatalf("unsafe scoped = %q", got)
	}
	if got := normalizeCompilerTypeRootName("vitest/globals"); got != "vitest" {
		t.Fatalf("subpath drop = %q", got)
	}
	if got := normalizeCompilerTypeRootName("../escape"); got != "" {
		t.Fatalf("unsafe segment = %q", got)
	}
}

func TestPromoteAmbientModuleForPathsTarget_RejectsNestedAmbient(t *testing.T) {
	t.Parallel()
	content := `declare module 'pkg' {
  export const ok: number;
  declare module 'inner' {}
}`
	if got := promoteAmbientModuleForPathsTarget(content); got != content {
		t.Fatalf("nested ambient must be unchanged, got %q", got)
	}
}

func TestCollectModuleSourceImportSpecifiers_PropagatesWalkError(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses permission checks")
	}
	root := t.TempDir()
	blocked := filepath.Join(root, "blocked")
	if err := os.Mkdir(blocked, 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(blocked, 0o755) })

	_, err := collectModuleSourceImportSpecifiers(root)
	if err == nil {
		t.Fatal("expected walk error from unreadable directory")
	}
}

func TestFetchTypesForModuleWithStateAndStats_SkipsWorkspaceDeps(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	moduleDir := filepath.Join(dir, "mod")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	pkg := &PackageJSON{
		Dependencies: map[string]string{
			"vue":     "workspace:*",
			"linked":  "link:../other",
			"filedep": "file:../pkg",
			"star":    "*",
			"blank":   "  ",
		},
	}
	raw, err := json.Marshal(pkg)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(moduleDir, "package.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}

	results, stats, err := fetchTypesForModuleWithStateAndStats(context.Background(), typeFetchBlockedClient(), "https://esm.sh", filepath.Join(dir, "types"), moduleDir, nil)
	if err != nil {
		t.Fatalf("fetch: %v", err)
	}
	if len(results) != 0 || stats.DirectTargets != 0 {
		t.Fatalf("workspace/file/link deps skipped: results=%#v stats=%+v", results, stats)
	}
}

func TestFetchTypesForModuleWithStateAndStats_CanceledDuringLoop(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	moduleDir := filepath.Join(dir, "mod")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	pkg := &PackageJSON{Dependencies: map[string]string{"a": "1.0.0", "b": "2.0.0"}}
	raw, err := json.Marshal(pkg)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(moduleDir, "package.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, _, runErr := fetchTypesForModuleWithStateAndStats(ctx, typeFetchBlockedClient(), "https://esm.sh", filepath.Join(dir, "types"), moduleDir, nil)
	if !errors.Is(runErr, context.Canceled) {
		t.Fatalf("canceled fetch = %v", runErr)
	}
}

func TestFetchTypesForModuleWithStateAndStats_ModuleProgressTicker(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	moduleDir := filepath.Join(dir, "tickmod")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	pkg := &PackageJSON{Dependencies: map[string]string{"dep": "1.0.0"}}
	raw, err := json.Marshal(pkg)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(moduleDir, "package.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}

	ticker := logutil.NewProgressTicker(nil, logutil.ProgressTickerOptions{})
	defer ticker.Stop()
	ctx := logutil.WithProgressTicker(context.Background(), ticker)

	_, stats, err := fetchTypesForModuleWithStateAndStats(ctx, typeFetchBlockedClient(), "https://esm.sh", filepath.Join(dir, "types"), moduleDir, nil)
	if err != nil {
		t.Fatalf("fetch with module progress ticker: %v", err)
	}
	if stats.DirectTargets != 1 || stats.DirectFailed != 1 {
		t.Fatalf("stats = %+v", stats)
	}
	if msg := ticker.Message(); !strings.Contains(msg, "tickmod") || !strings.Contains(msg, "dep@1.0.0") {
		t.Fatalf("ticker message = %q", msg)
	}
}

func TestWriteAtomicFile_ChmodAndWriteFailureGuards(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses permission checks")
	}
	dir := t.TempDir()
	targetDir := filepath.Join(dir, "nested")
	if err := os.MkdirAll(targetDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(targetDir, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(targetDir, 0o755) })

	err := writeAtomicFile(filepath.Join(targetDir, "out.d.ts"), []byte("export {}\n"), 0o644)
	if err == nil {
		t.Fatal("expected writeAtomicFile failure in read-only directory")
	}
}

func typeFetchBlockedClient() *http.Client {
	return &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return nil, errors.New("network blocked in guard test")
	})}
}
