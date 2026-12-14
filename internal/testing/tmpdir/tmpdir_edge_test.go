// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package tmpdir

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestContextHelpersNilAndEmpty(t *testing.T) {
	ctx := ContextWithTestingRunID(nil, "run-1")
	if got := TestingRunIDFromContext(ctx); got != "run-1" {
		t.Fatalf("TestingRunIDFromContext() = %q", got)
	}
	if got := ContextWithTestingRunID(context.Background(), "  "); TestingRunIDFromContext(got) != "" {
		t.Fatal("empty run id should leave context unchanged")
	}
	if TestingRunIDFromContext(nil) != "" {
		t.Fatal("nil context run id should be empty")
	}

	tmpCtx := ContextWithCLITestTmpRoot(nil, "/tmp/cli")
	if got := CLITestTmpRootFromContext(tmpCtx); got != "/tmp/cli" {
		t.Fatalf("CLITestTmpRootFromContext() = %q", got)
	}
	if got := ContextWithCLITestTmpRoot(context.Background(), " "); CLITestTmpRootFromContext(got) != "" {
		t.Fatal("empty tmp root should leave context unchanged")
	}
	if CLITestTmpRootFromContext(nil) != "" {
		t.Fatal("nil context tmp root should be empty")
	}

	homeCtx := ContextWithCLITestRunHome(nil, "/tmp/home")
	if got := CLITestRunHomeFromContext(homeCtx); got != "/tmp/home" {
		t.Fatalf("CLITestRunHomeFromContext() = %q", got)
	}
	if got := ContextWithCLITestRunHome(context.Background(), " "); CLITestRunHomeFromContext(got) != "" {
		t.Fatal("empty run home should leave context unchanged")
	}
	if CLITestRunHomeFromContext(nil) != "" {
		t.Fatal("nil context run home should be empty")
	}

	if got := EffectiveCLITestTmpRoot(tmpCtx, "/fallback"); got != "/tmp/cli" {
		t.Fatalf("EffectiveCLITestTmpRoot(override) = %q", got)
	}
	if got := EffectiveCLITestTmpRoot(context.Background(), " /fallback "); got != "/fallback" {
		t.Fatalf("EffectiveCLITestTmpRoot(fallback) = %q", got)
	}
}

func TestNewTestingRunIDRandFallback(t *testing.T) {
	prev := randRead
	randRead = func([]byte) (int, error) { return 0, errors.New("rand failed") }
	t.Cleanup(func() { randRead = prev })
	got := NewTestingRunID()
	if !strings.Contains(got, "-r") {
		t.Fatalf("expected fallback run id, got %q", got)
	}
}

func TestNormalizeHelpersEdgeCases(t *testing.T) {
	if _, err := normalizeTestingRunID("."); err == nil {
		t.Fatal("expected invalid run id for '.'")
	}
	if _, err := normalizeTestingRunID(".."); err == nil {
		t.Fatal("expected invalid run id for '..'")
	}
	if _, err := ResolveTestingTmpDirWithRunID(t.TempDir(), t.TempDir(), "..", ""); err == nil {
		t.Fatal("expected kind '..' rejection")
	}
	if _, err := normalizeTmpRoot("/"); err == nil {
		t.Fatal("expected root tmpRoot rejection")
	}

	prevGetwd := osGetwd
	prevAbs := filepathAbs
	t.Cleanup(func() {
		osGetwd = prevGetwd
		filepathAbs = prevAbs
	})
	osGetwd = func() (string, error) { return "", errors.New("cwd failed") }
	filepathAbs = func(string) (string, error) { return "", errors.New("abs failed") }
	if got := normalizeWorkspaceRoot(""); got != "." {
		t.Fatalf("normalizeWorkspaceRoot fallback = %q, want .", got)
	}
}

func TestCLITestTmpRootErrors(t *testing.T) {
	t.Setenv(EnvCLITestTMP, "/")
	if _, err := CLITestTmpRoot(); err == nil {
		t.Fatal("expected CLITestTmpRoot to reject root path")
	}

	t.Setenv(EnvCLITestTMP, filepath.Join(t.TempDir(), "cli-tmp"))
	prev := osMkdirAll
	osMkdirAll = func(string, os.FileMode) error { return errors.New("mkdir failed") }
	t.Cleanup(func() { osMkdirAll = prev })
	if _, err := CLITestTmpRoot(); err == nil || !strings.Contains(err.Error(), "create CLI test tmp root") {
		t.Fatalf("expected mkdir error, got %v", err)
	}
}

func TestResolveCLITestingPkgCacheAndLinkErrors(t *testing.T) {
	if _, err := ResolveCLITestingPkgCache(""); err == nil {
		t.Fatal("expected empty tmpRoot error")
	}
	if err := EnsureCLITestingPkgLink("", ""); err != nil {
		t.Fatalf("empty args should no-op: %v", err)
	}
	if err := LinkCLITestingPkgCache("", ""); err != nil {
		t.Fatalf("empty LinkCLITestingPkgCache should no-op: %v", err)
	}

	tmpRoot := filepath.Join(t.TempDir(), "tmp")
	prev := osMkdirAll
	osMkdirAll = func(string, os.FileMode) error { return errors.New("mkdir cache failed") }
	t.Cleanup(func() { osMkdirAll = prev })
	if _, err := ResolveCLITestingPkgCache(tmpRoot); err == nil || !strings.Contains(err.Error(), "create CLI testing pkg cache") {
		t.Fatalf("expected pkg cache mkdir error, got %v", err)
	}

	osMkdirAll = prev
	prevAbs := filepathAbs
	filepathAbs = func(string) (string, error) { return "", errors.New("abs failed") }
	t.Cleanup(func() { filepathAbs = prevAbs })
	if err := EnsureCLITestingPkgLink(t.TempDir(), t.TempDir()); err == nil || !strings.Contains(err.Error(), "abs pkg cache") {
		t.Fatalf("expected abs error, got %v", err)
	}
	filepathAbs = prevAbs

	osMkdirAll = func(path string, mode os.FileMode) error {
		if strings.Contains(path, "cache") {
			return errors.New("cache mkdir failed")
		}
		return os.MkdirAll(path, mode)
	}
	if err := EnsureCLITestingPkgLink(t.TempDir(), filepath.Join(t.TempDir(), "pkg-cache")); err == nil || !strings.Contains(err.Error(), "create pkg cache") {
		t.Fatalf("expected create pkg cache error, got %v", err)
	}
	osMkdirAll = prev

	home := filepath.Join(t.TempDir(), "home")
	call := 0
	osMkdirAll = func(path string, mode os.FileMode) error {
		call++
		if call >= 2 {
			return errors.New("home mkdir failed")
		}
		return os.MkdirAll(path, mode)
	}
	if err := EnsureCLITestingPkgLink(home, filepath.Join(t.TempDir(), "cache-pkg")); err == nil || !strings.Contains(err.Error(), "create choysum home") {
		t.Fatalf("expected create choysum home error, got %v", err)
	}
	osMkdirAll = prev

	if err := LinkCLITestingPkgCache(t.TempDir(), "/"); err == nil {
		t.Fatal("expected LinkCLITestingPkgCache invalid tmpRoot error")
	}
}

func TestEnsureCLITestingPkgLinkSymlinkAndFilePaths(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink semantics differ on windows")
	}
	home := filepath.Join(t.TempDir(), "home")
	pkgCache := filepath.Join(t.TempDir(), "cache", "pkg")
	if err := os.MkdirAll(pkgCache, 0o755); err != nil {
		t.Fatalf("mkdir cache: %v", err)
	}
	if err := os.MkdirAll(home, 0o755); err != nil {
		t.Fatalf("mkdir home: %v", err)
	}

	relTarget, err := filepath.Rel(home, pkgCache)
	if err != nil {
		t.Fatalf("rel: %v", err)
	}
	linkPath := filepath.Join(home, CLITestingPkgName)
	if err := os.Symlink(relTarget, linkPath); err != nil {
		t.Fatalf("symlink rel: %v", err)
	}
	if err := EnsureCLITestingPkgLink(home, pkgCache); err != nil {
		t.Fatalf("matching relative symlink: %v", err)
	}

	otherCache := filepath.Join(t.TempDir(), "other-cache")
	if err := os.MkdirAll(otherCache, 0o755); err != nil {
		t.Fatalf("mkdir other: %v", err)
	}
	if err := EnsureCLITestingPkgLink(home, otherCache); err != nil {
		t.Fatalf("replace mismatched symlink: %v", err)
	}

	home2 := filepath.Join(t.TempDir(), "home2")
	if err := os.MkdirAll(home2, 0o755); err != nil {
		t.Fatalf("mkdir home2: %v", err)
	}
	if err := os.WriteFile(filepath.Join(home2, CLITestingPkgName), []byte("file"), 0o644); err != nil {
		t.Fatalf("write file pkg: %v", err)
	}
	if err := EnsureCLITestingPkgLink(home2, pkgCache); err != nil {
		t.Fatalf("replace file pkg: %v", err)
	}
}

func TestMergeCopyAndRunHomeErrorPaths(t *testing.T) {
	if err := mergeDirInto(filepath.Join(t.TempDir(), "missing"), t.TempDir()); err == nil {
		t.Fatal("expected mergeDirInto read error")
	}
	if err := copyAndRemove(filepath.Join(t.TempDir(), "missing"), filepath.Join(t.TempDir(), "to")); err == nil {
		t.Fatal("expected copyAndRemove missing source error")
	}
	if err := copyPath(filepath.Join(t.TempDir(), "missing"), filepath.Join(t.TempDir(), "to")); err == nil {
		t.Fatal("expected copyPath missing source error")
	}
	if err := copyFile(filepath.Join(t.TempDir(), "missing"), filepath.Join(t.TempDir(), "to"), 0o644); err == nil {
		t.Fatal("expected copyFile open error")
	}

	root := t.TempDir()
	fromFile := filepath.Join(root, "blocked-src")
	if err := os.WriteFile(fromFile, []byte("x"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	toDir := filepath.Join(root, "as-dir")
	if err := os.MkdirAll(toDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := copyFile(fromFile, toDir, 0o644); err == nil {
		t.Fatal("expected copyFile open destination error")
	}

	if runtime.GOOS != "windows" {
		src := filepath.Join(root, "sym-src")
		dst := filepath.Join(root, "sym-dst")
		if err := os.Symlink("target-name", src); err != nil {
			t.Fatalf("symlink: %v", err)
		}
		if err := copyPath(src, dst); err != nil {
			t.Fatalf("copyPath symlink: %v", err)
		}
		got, err := os.Readlink(dst)
		if err != nil || got != "target-name" {
			t.Fatalf("copied symlink = %q err=%v", got, err)
		}
	}

	srcTree := filepath.Join(root, "tree-src")
	if err := os.MkdirAll(filepath.Join(srcTree, "nested"), 0o755); err != nil {
		t.Fatalf("mkdir tree: %v", err)
	}
	if err := os.WriteFile(filepath.Join(srcTree, "nested", "a.txt"), []byte("a"), 0o644); err != nil {
		t.Fatalf("write nested: %v", err)
	}
	prev := osMkdirAll
	osMkdirAll = func(string, os.FileMode) error { return errors.New("mkdir copy failed") }
	if err := copyPath(srcTree, filepath.Join(root, "tree-dst")); err == nil || !strings.Contains(err.Error(), "mkdir copy failed") {
		t.Fatalf("expected copyPath mkdir error, got %v", err)
	}
	osMkdirAll = prev

	dstExisting := filepath.Join(root, "merge-dst")
	srcMerge := filepath.Join(root, "merge-src")
	if err := os.MkdirAll(filepath.Join(dstExisting, "keep"), 0o755); err != nil {
		t.Fatalf("mkdir dst: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(srcMerge, "keep"), 0o755); err != nil {
		t.Fatalf("mkdir src: %v", err)
	}
	if err := os.WriteFile(filepath.Join(srcMerge, "keep", "new.txt"), []byte("n"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	blocked := filepath.Join(dstExisting, "file-not-dir")
	if err := os.WriteFile(blocked, []byte("x"), 0o644); err != nil {
		t.Fatalf("write blocked: %v", err)
	}
	if err := os.WriteFile(filepath.Join(srcMerge, "file-not-dir"), []byte("y"), 0o644); err != nil {
		t.Fatalf("write src file: %v", err)
	}
	if err := mergeDirInto(srcMerge, dstExisting); err != nil {
		t.Fatalf("mergeDirInto with existing file name should skip: %v", err)
	}

	if _, err := ResolveCLITestingRunHome(context.Background(), t.TempDir(), ""); err == nil {
		t.Fatal("expected ResolveCLITestingRunHome tmpRoot error")
	}
	osMkdirAll = func(string, os.FileMode) error { return errors.New("home mkdir failed") }
	t.Cleanup(func() { osMkdirAll = prev })
	if _, err := ResolveCLITestingRunHome(ContextWithTestingRunID(context.Background(), "r1"), t.TempDir(), t.TempDir()); err == nil || !strings.Contains(err.Error(), "create CLI testing run home") {
		t.Fatalf("expected run home mkdir error, got %v", err)
	}
}

func TestBindCLITestRuntimePathsEdges(t *testing.T) {
	cliTmp := filepath.Join(t.TempDir(), "bound")
	t.Setenv(EnvCLITestTMP, cliTmp)

	ctx, _, _, err := BindCLITestRuntimePaths(nil, "")
	if err != nil {
		t.Fatalf("BindCLITestRuntimePaths(nil, empty) error = %v", err)
	}
	if TestingRunIDFromContext(ctx) == "" {
		t.Fatal("expected run id")
	}

	t.Setenv(EnvCLITestTMP, "/")
	if _, _, _, err := BindCLITestRuntimePaths(context.Background(), t.TempDir()); err == nil {
		t.Fatal("expected BindCLITestRuntimePaths error for invalid tmp root")
	}
}

func TestEnsureCLITestingPkgLinkMigrateMergeError(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink semantics differ on windows")
	}
	home := filepath.Join(t.TempDir(), "home")
	pkgCache := filepath.Join(t.TempDir(), "cache", "pkg")
	legacyDir := filepath.Join(home, "pkg")
	if err := os.MkdirAll(filepath.Join(legacyDir, "esm"), 0o755); err != nil {
		t.Fatalf("mkdir legacy: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(pkgCache, "esm"), 0o755); err != nil {
		t.Fatalf("mkdir cache: %v", err)
	}
	if err := os.WriteFile(filepath.Join(legacyDir, "esm", "a.txt"), []byte("a"), 0o644); err != nil {
		t.Fatalf("write legacy: %v", err)
	}
	if err := EnsureCLITestingPkgLink(home, pkgCache); err != nil {
		t.Fatalf("migrate with nested merge: %v", err)
	}
}
