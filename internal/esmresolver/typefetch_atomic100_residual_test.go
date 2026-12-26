// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	tsast "github.com/buke/typescript-go-internal/v7/pkg/ast"
	tscore "github.com/buke/typescript-go-internal/v7/pkg/core"
	tspath "github.com/buke/typescript-go-internal/v7/pkg/tspath"

	logutil "github.com/choysum-dev/choysum/internal/logger"
)

func typeFetchSourceClearImportTypeLiteral(content string) *tsast.SourceFile {
	sf := defaultTypeFetchParseSourceFile(tsast.SourceFileParseOptions{FileName: tspath.RootedFilePathFromAbsolute("/virtual/type.d.ts")}, content, tscore.ScriptKindTS)
	var visit func(*tsast.Node)
	visit = func(node *tsast.Node) {
		if node == nil {
			return
		}
		if node.Kind == tsast.KindImportType {
			if it := node.AsImportTypeNode(); it != nil && it.Argument != nil && it.Argument.Kind == tsast.KindLiteralType {
				if lt := it.Argument.AsLiteralTypeNode(); lt != nil {
					lt.Literal = nil
				}
			}
		}
		node.ForEachChild(func(child *tsast.Node) bool {
			visit(child)
			return false
		})
	}
	if sf != nil && sf.Statements != nil {
		for _, stmt := range sf.Statements.Nodes {
			visit(stmt)
		}
	}
	return sf
}

func skipReconcileForUpdateTsconfigPaths(t *testing.T) {
	t.Helper()
	old := reconcileModulesTsconfigStockFn
	t.Cleanup(func() { reconcileModulesTsconfigStockFn = old })
	reconcileModulesTsconfigStockFn = func(string) error { return nil }
}

func TestLocalCachedTypeSpecifierPackage_WhitespaceOnlyPkgSegment(t *testing.T) {
	if _, ok := localCachedTypeSpecifierPackage("./ / "); ok {
		t.Fatal("whitespace-only base")
	}
}

func TestRewriteLocalCachedBridgeSpecifiers_InvalidBoundsAfterFirstRewrite(t *testing.T) {
	content := `import type { A } from "./esm.sh_vue@3.5.0.d.ts"; import type { B } from "./esm.sh_vue@3.5.35_dist_vue.d.mts.d.ts";`
	got := rewriteLocalCachedBridgeSpecifiers(content)
	if !strings.Contains(got, `"vue"`) {
		t.Fatalf("expected bridge rewrite, got %q", got)
	}
}

func TestRewriteTypeImportSpecifiers_InvalidBoundsAfterFirstRewrite(t *testing.T) {
	typesDir := t.TempDir()
	cacheFile := filepath.Join(typesDir, "root.d.ts")
	short := "./peer.d.ts"
	long := "./esm.sh_lodash@4.17.21_dist_lodash.min.d.ts"
	content := `import type { A } from "` + short + `"; import type { B } from "` + long + `";`
	imports := []resolvedTypeImport{
		{Original: short, ResolvedURL: "https://esm.sh/peer@1/index.d.ts"},
		{Original: long, ResolvedURL: "https://esm.sh/lodash@4.17.21/index.d.ts"},
	}
	got := rewriteTypeImportSpecifiers(content, cacheFile, typesDir, imports)
	if got == content {
		t.Fatal("expected rewrite")
	}
}

func TestCollectTypeImportRewriteSpans_DuplicateAddSpanKey(t *testing.T) {
	old := typeFetchImportSpanPosAdjustFn
	t.Cleanup(func() { typeFetchImportSpanPosAdjustFn = old })
	typeFetchImportSpanPosAdjustFn = func(start, end, n int) (int, int) {
		const fixedEnd = 14
		if fixedEnd > n {
			return 1, n
		}
		return 1, fixedEnd
	}
	content := `import "./dup"; import "./dup";`
	spans := collectTypeImportRewriteSpans(content)
	if len(spans) < 1 {
		t.Fatalf("spans = %#v", spans)
	}
}

func TestCollectTypeImportRewriteSpans_ImportTypeNonLiteralArgument(t *testing.T) {
	typeOnly := `type FromType = import(String);`
	_ = collectTypeImportRewriteSpans(typeOnly)
	_ = parseDTSImports(typeOnly)

	old := typeFetchParseSourceFileFn
	t.Cleanup(func() { typeFetchParseSourceFileFn = old })
	typeFetchParseSourceFileFn = func(tsast.SourceFileParseOptions, string, tscore.ScriptKind) *tsast.SourceFile {
		return typeFetchSourceClearImportTypeLiteral(`type FromLit = import("pkg");`)
	}
	_ = collectTypeImportRewriteSpans(`type FromLit = import("pkg");`)
	_ = parseDTSImports(`type FromLit = import("pkg");`)
}

func TestNormalizeBridgeCachedTypeFile_ChildNormalizeReturnsError(t *testing.T) {
	typesDir := t.TempDir()
	child := filepath.Join(typesDir, "esm.sh_moment-timezone@0.5.45_index.d.ts")
	grandchild := filepath.Join(typesDir, "esm.sh_moment-timezone@0.5.45_nested.d.ts")
	if err := os.WriteFile(child, []byte(`import type { Z } from "./esm.sh_moment-timezone@0.5.45_nested.d.ts";`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(grandchild, []byte(`export {};`), 0o644); err != nil {
		t.Fatal(err)
	}
	oldRead := osReadFileEsmFn
	t.Cleanup(func() { osReadFileEsmFn = oldRead })
	osReadFileEsmFn = func(path string) ([]byte, error) {
		if strings.HasSuffix(filepath.Base(path), "nested.d.ts") {
			return nil, errors.New("grandchild read boom")
		}
		return os.ReadFile(path)
	}
	if err := normalizeBridgeCachedTypeFile(typesDir, child, map[string]bool{}); err == nil || !strings.Contains(err.Error(), "grandchild read boom") {
		t.Fatalf("propagate = %v", err)
	}
}

func TestFetchTypesForModuleWithStateAndStats_ProgressPkgWithoutVersion(t *testing.T) {
	dir := t.TempDir()
	mod := filepath.Join(dir, "mod")
	if err := os.MkdirAll(mod, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mod, "package.json"), []byte(`{"dependencies":{"bare":"\t"}}`), 0o644); err != nil {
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

func TestUpdateTsconfigPaths_ParseBranchesAfterReconcileSkip(t *testing.T) {
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	typesFile := filepath.Join(dir, "t.d.ts")
	if err := os.WriteFile(typesFile, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	skipReconcileForUpdateTsconfigPaths(t)

	if err := os.WriteFile(tsconfigPath, []byte{}, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, []TypeFetchResult{{Package: "t", Version: "1.0.0", CachedPath: typesFile}}); err != nil {
		t.Fatalf("empty tsconfig: %v", err)
	}

	if err := os.WriteFile(tsconfigPath, []byte("null"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, []TypeFetchResult{{Package: "t", Version: "1.0.0", CachedPath: typesFile}}); err != nil {
		t.Fatalf("null tsconfig: %v", err)
	}

	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":[]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := UpdateTsconfigPaths(tsconfigPath, nil); err != nil {
		t.Fatalf("bad compilerOptions: %v", err)
	}
}

func TestUpdateTsconfigPaths_ReadMarshalWriteResidual(t *testing.T) {
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	typesFile := filepath.Join(dir, "t.d.ts")
	if err := os.WriteFile(typesFile, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{"target":"ESNext","paths":{"stale@1.0.0":["x"]}}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	skipReconcileForUpdateTsconfigPaths(t)

	oldRead := osReadFileEsmFn
	t.Cleanup(func() { osReadFileEsmFn = oldRead })
	osReadFileEsmFn = func(string) ([]byte, error) { return nil, errors.New("read boom") }
	if err := UpdateTsconfigPaths(tsconfigPath, nil); err == nil || !strings.Contains(err.Error(), "read tsconfig") {
		t.Fatalf("read = %v", err)
	}

	osReadFileEsmFn = oldRead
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
