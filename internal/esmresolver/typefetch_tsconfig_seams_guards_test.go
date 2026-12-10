// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEnsureModulesTsconfig_MkdirFailure(t *testing.T) {
	// Not parallel: overrides package-level modulesTsconfigMkdirAll.
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "nested", "tsconfig.json")

	oldMkdir := modulesTsconfigMkdirAll
	t.Cleanup(func() { modulesTsconfigMkdirAll = oldMkdir })
	modulesTsconfigMkdirAll = func(string, os.FileMode) error {
		return errors.New("mkdir boom")
	}

	err := ensureModulesTsconfig(tsconfigPath)
	if err == nil || !strings.Contains(err.Error(), "create tsconfig dir") {
		t.Fatalf("mkdir failure err = %v", err)
	}
}

func TestEnsureTsconfigCompilerTypeRoots_ReadPermissionError(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses permission checks")
	}
	dir := t.TempDir()
	typesDir := filepath.Join(dir, "types")
	if err := os.MkdirAll(typesDir, 0o755); err != nil {
		t.Fatal(err)
	}
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(tsconfigPath, 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(tsconfigPath, 0o644) })

	err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, []CompilerTypeRootLink{{TypeName: "vue", CachedPath: filepath.Join(typesDir, "x.d.ts")}})
	if err == nil || !strings.Contains(err.Error(), "read tsconfig") {
		t.Fatalf("read tsconfig permission err = %v", err)
	}
}

func TestRewriteTypeImportSpecifiers_BacktickQuote(t *testing.T) {
	t.Parallel()
	typesDir := t.TempDir()
	cacheFile := filepath.Join(typesDir, "host.d.ts")
	content := "import type { X } from `./peer`;\n"
	rewritten := rewriteTypeImportSpecifiers(content, cacheFile, typesDir, []resolvedTypeImport{
		{Original: "./peer", ResolvedURL: "https://esm.sh/peer@1/index.d.ts"},
	})
	if rewritten == content || !strings.Contains(rewritten, "esm.sh_peer") {
		t.Fatalf("expected cached relative rewrite, got %q", rewritten)
	}
}
