// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package tmpdir

import (
	"context"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTestingRunIDContextAndNewFallback(t *testing.T) {
	if TestingRunIDFromContext(nil) != "" {
		t.Fatal("nil context")
	}
	if ContextWithTestingRunID(nil, "  ") == nil {
		t.Fatal("blank run id")
	}
	ctx := ContextWithTestingRunID(nil, "run-1")
	if TestingRunIDFromContext(ctx) != "run-1" {
		t.Fatal("run id roundtrip")
	}

	prev := randRead
	t.Cleanup(func() { randRead = prev })
	randRead = func([]byte) (int, error) { return 0, errors.New("rand fail") }
	id := NewTestingRunID()
	if !strings.Contains(id, "-r") {
		t.Fatalf("fallback id = %q", id)
	}
}

func TestNormalizeHelpers_ErrorAndFallback(t *testing.T) {
	if _, err := normalizeTestingRunID(".."); err == nil {
		t.Fatal("expected invalid run id")
	}
	if _, err := normalizeTestingRunID("a/b"); err == nil {
		t.Fatal("expected nested run id")
	}
	if got, err := normalizeTestingRunID("  ok  "); err != nil || got != "ok" {
		t.Fatalf("normalize = %q %v", got, err)
	}

	prevWD := osGetwd
	prevAbs := filepathAbs
	t.Cleanup(func() {
		osGetwd = prevWD
		filepathAbs = prevAbs
	})
	osGetwd = func() (string, error) { return "", errors.New("wd fail") }
	filepathAbs = func(string) (string, error) { return "", errors.New("abs fail") }
	if got := normalizeWorkspaceRoot(""); got != "." {
		t.Fatalf("workspace fallback = %q", got)
	}
	if _, err := normalizeTmpRoot("/"); err == nil {
		t.Fatal("expected root tmp rejected")
	}
	if _, err := normalizeTmpRoot("  "); err == nil {
		t.Fatal("expected empty tmp rejected")
	}
}

func TestResolveTestingTmpDirFromContextAndCLIRoot(t *testing.T) {
	tmp := t.TempDir()
	ctx := ContextWithTestingRunID(context.Background(), "rid")
	got, err := ResolveTestingTmpDirFromContext(ctx, tmp, tmp, "kind")
	if err != nil || !strings.Contains(got, "rid") {
		t.Fatalf("from context = %q %v", got, err)
	}

	t.Setenv(EnvCLITestTMP, tmp)
	root, err := CLITestTmpRoot()
	if err != nil || root == "" {
		t.Fatalf("CLITestTmpRoot = %q %v", root, err)
	}

	prevMkdir := osMkdirAll
	t.Cleanup(func() { osMkdirAll = prevMkdir })
	osMkdirAll = func(string, os.FileMode) error { return errors.New("mkdir fail") }
	if _, err := CLITestTmpRoot(); err == nil {
		t.Fatal("expected mkdir failure")
	}
}

func TestEnsureCLITestingPkgLink_Branches(t *testing.T) {
	if err := EnsureCLITestingPkgLink("", ""); err != nil {
		t.Fatalf("empty noop: %v", err)
	}
	if err := LinkCLITestingPkgCache("", ""); err != nil {
		t.Fatalf("link empty noop: %v", err)
	}

	home := t.TempDir()
	cache := filepath.Join(t.TempDir(), "cache", "pkg")
	if err := os.MkdirAll(cache, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := EnsureCLITestingPkgLink(home, cache); err != nil {
		t.Fatalf("create link: %v", err)
	}
	// Idempotent correct symlink.
	if err := EnsureCLITestingPkgLink(home, cache); err != nil {
		t.Fatalf("reuse link: %v", err)
	}

	// Wrong symlink target gets replaced.
	link := filepath.Join(home, CLITestingPkgName)
	_ = os.Remove(link)
	if err := os.Symlink(filepath.Join(t.TempDir(), "other"), link); err != nil {
		t.Fatal(err)
	}
	if err := EnsureCLITestingPkgLink(home, cache); err != nil {
		t.Fatalf("replace symlink: %v", err)
	}

	// Existing directory is migrated then replaced with symlink.
	_ = os.Remove(link)
	if err := os.MkdirAll(filepath.Join(link, "esm"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(link, "esm", "a.js"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := EnsureCLITestingPkgLink(home, cache); err != nil {
		t.Fatalf("migrate dir: %v", err)
	}

	// Existing regular file is replaced.
	_ = os.RemoveAll(link)
	if err := os.WriteFile(link, []byte("file"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := EnsureCLITestingPkgLink(home, cache); err != nil {
		t.Fatalf("replace file: %v", err)
	}
}

func TestMergeCopyAndResolveHome(t *testing.T) {
	src := t.TempDir()
	dst := t.TempDir()
	if err := os.MkdirAll(filepath.Join(src, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "nested", "a.txt"), []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dst, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dst, "nested", "b.txt"), []byte("b"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "only.txt"), []byte("o"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("only.txt", filepath.Join(src, "link.txt")); err != nil {
		t.Fatal(err)
	}
	if err := mergeDirInto(src, dst); err != nil {
		t.Fatalf("mergeDirInto: %v", err)
	}

	from := filepath.Join(t.TempDir(), "copy-src")
	to := filepath.Join(t.TempDir(), "copy-dst")
	if err := os.MkdirAll(filepath.Join(from, "d"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(from, "d", "f.txt"), []byte("f"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("f.txt", filepath.Join(from, "d", "l")); err != nil {
		t.Fatal(err)
	}
	if err := copyAndRemove(from, to); err != nil {
		t.Fatalf("copyAndRemove: %v", err)
	}

	tmpRoot := t.TempDir()
	t.Setenv(EnvCLITestTMP, tmpRoot)
	home, err := ResolveCLITestingRunHome(ContextWithTestingRunID(context.Background(), "rid2"), t.TempDir(), tmpRoot)
	if err != nil || home == "" {
		t.Fatalf("ResolveCLITestingRunHome = %q %v", home, err)
	}

	prevMkdir := osMkdirAll
	t.Cleanup(func() { osMkdirAll = prevMkdir })
	osMkdirAll = func(string, os.FileMode) error { return errors.New("deny") }
	if _, err := ResolveCLITestingRunHome(context.Background(), t.TempDir(), tmpRoot); err == nil {
		t.Fatal("expected home mkdir error")
	}
}

func TestEnsureCLITestingPkgLink_AbsAndMkdirErrors(t *testing.T) {
	prevAbs := filepathAbs
	prevMkdir := osMkdirAll
	t.Cleanup(func() {
		filepathAbs = prevAbs
		osMkdirAll = prevMkdir
	})
	filepathAbs = func(string) (string, error) { return "", errors.New("abs denied") }
	if err := EnsureCLITestingPkgLink(t.TempDir(), t.TempDir()); err == nil {
		t.Fatal("expected abs error")
	}
	filepathAbs = prevAbs
	osMkdirAll = func(string, os.FileMode) error { return errors.New("mkdir denied") }
	if err := EnsureCLITestingPkgLink(t.TempDir(), t.TempDir()); err == nil {
		t.Fatal("expected mkdir error")
	}
}

func TestEnsureAndMerge_SeamErrors(t *testing.T) {
	home := t.TempDir()
	cache := filepath.Join(t.TempDir(), "pkg")
	_ = os.MkdirAll(cache, 0o755)

	// Wrong symlink + remove failure.
	link := filepath.Join(home, CLITestingPkgName)
	_ = os.Symlink(filepath.Join(t.TempDir(), "other"), link)
	prevRemove := osRemove
	osRemove = func(string) error { return errors.New("remove denied") }
	if err := EnsureCLITestingPkgLink(home, cache); err == nil || !strings.Contains(err.Error(), "replace pkg symlink") {
		t.Fatalf("remove symlink err=%v", err)
	}
	osRemove = prevRemove
	_ = os.Remove(link)

	// Directory migrate + RemoveAll failure.
	_ = os.MkdirAll(filepath.Join(link, "esm"), 0o755)
	prevRemoveAll := osRemoveAll
	osRemoveAll = func(string) error { return errors.New("rmall denied") }
	if err := EnsureCLITestingPkgLink(home, cache); err == nil || !strings.Contains(err.Error(), "replace pkg dir") {
		t.Fatalf("remove dir err=%v", err)
	}
	osRemoveAll = prevRemoveAll
	_ = os.RemoveAll(link)

	// File replace remove failure.
	_ = os.WriteFile(link, []byte("x"), 0o644)
	osRemove = func(string) error { return errors.New("remove file denied") }
	if err := EnsureCLITestingPkgLink(home, cache); err == nil || !strings.Contains(err.Error(), "replace pkg path") {
		t.Fatalf("remove file err=%v", err)
	}
	osRemove = prevRemove
	_ = os.Remove(link)

	// Lstat unexpected error.
	prevLstat := osLstat
	osLstat = func(string) (os.FileInfo, error) { return nil, errors.New("lstat boom") }
	if err := EnsureCLITestingPkgLink(home, cache); err == nil || !strings.Contains(err.Error(), "stat pkg path") {
		t.Fatalf("lstat err=%v", err)
	}
	osLstat = prevLstat

	// Symlink create failure.
	prevSymlink := osSymlink
	osSymlink = func(string, string) error { return errors.New("symlink denied") }
	if err := EnsureCLITestingPkgLink(home, cache); err == nil || !strings.Contains(err.Error(), "link") {
		t.Fatalf("symlink err=%v", err)
	}
	osSymlink = prevSymlink

	// mergeDirInto recursive error + rename fallback + non-not-exist lstat.
	src := t.TempDir()
	dst := t.TempDir()
	_ = os.MkdirAll(filepath.Join(src, "n"), 0o755)
	_ = os.MkdirAll(filepath.Join(dst, "n"), 0o755)
	prevMergeRead := osReadDir
	calls := 0
	osReadDir = func(path string) ([]os.DirEntry, error) {
		calls++
		if calls > 1 {
			return nil, errors.New("readdir nested fail")
		}
		return prevMergeRead(path)
	}
	if err := mergeDirInto(src, dst); err == nil {
		t.Fatal("expected nested merge error")
	}
	osReadDir = prevMergeRead

	src2 := t.TempDir()
	dst2 := t.TempDir()
	_ = os.WriteFile(filepath.Join(src2, "a.txt"), []byte("a"), 0o644)
	prevRename := osRename
	osRename = func(string, string) error { return errors.New("exdev") }
	if err := mergeDirInto(src2, dst2); err != nil {
		t.Fatalf("rename fallback copy should succeed: %v", err)
	}
	osRename = prevRename

	src3 := t.TempDir()
	dst3 := t.TempDir()
	_ = os.WriteFile(filepath.Join(src3, "b.txt"), []byte("b"), 0o644)
	osLstat = func(path string) (os.FileInfo, error) {
		if strings.HasSuffix(path, "b.txt") && strings.Contains(path, filepath.Base(dst3)) {
			return nil, errors.New("stat dst boom")
		}
		return prevLstat(path)
	}
	if err := mergeDirInto(src3, dst3); err == nil {
		t.Fatal("expected dst lstat error")
	}
	osLstat = prevLstat

	// copyPath symlink readlink failure + readdir failure.
	sym := filepath.Join(t.TempDir(), "s")
	_ = os.Symlink("t", sym)
	prevReadlink := osReadlink
	osReadlink = func(string) (string, error) { return "", errors.New("readlink fail") }
	if err := copyPath(sym, filepath.Join(t.TempDir(), "d")); err == nil {
		t.Fatal("expected readlink error")
	}
	osReadlink = prevReadlink

	dir := t.TempDir()
	_ = os.WriteFile(filepath.Join(dir, "f"), []byte("f"), 0o644)
	osReadDir = func(string) ([]os.DirEntry, error) { return nil, errors.New("readdir fail") }
	if err := copyPath(dir, filepath.Join(t.TempDir(), "out")); err == nil {
		t.Fatal("expected readdir error")
	}
	osReadDir = prevMergeRead

	// io.Copy failure.
	prevCopy := ioCopy
	ioCopy = func(io.Writer, io.Reader) (int64, error) { return 0, errors.New("copy fail") }
	from := filepath.Join(t.TempDir(), "in")
	_ = os.WriteFile(from, []byte("z"), 0o644)
	if err := copyFile(from, filepath.Join(t.TempDir(), "out"), 0o644); err == nil {
		t.Fatal("expected io copy error")
	}
	ioCopy = prevCopy

	// ResolveCLITestingRunHome link failure after mkdir.
	prevMkdir := osMkdirAll
	osMkdirAll = prevMkdir
	osSymlink = func(string, string) error { return errors.New("link home pkg denied") }
	t.Cleanup(func() { osSymlink = prevSymlink })
	if _, err := ResolveCLITestingRunHome(ContextWithTestingRunID(context.Background(), "rlink"), t.TempDir(), t.TempDir()); err == nil {
		t.Fatal("expected link failure from run home")
	}
}

func TestEnsureMigrateAndCopyChildErrors(t *testing.T) {
	home := t.TempDir()
	cache := filepath.Join(t.TempDir(), "pkg")
	_ = os.MkdirAll(cache, 0o755)
	link := filepath.Join(home, CLITestingPkgName)
	_ = os.MkdirAll(filepath.Join(link, "esm"), 0o755)
	_ = os.WriteFile(filepath.Join(link, "esm", "a.txt"), []byte("a"), 0o644)

	prevReadDir := osReadDir
	osReadDir = func(string) ([]os.DirEntry, error) { return nil, errors.New("merge read fail") }
	if err := EnsureCLITestingPkgLink(home, cache); err == nil || !strings.Contains(err.Error(), "migrate pkg dir into cache") {
		t.Fatalf("migrate err=%v", err)
	}
	osReadDir = prevReadDir
	_ = os.RemoveAll(link)

	src := t.TempDir()
	dst := t.TempDir()
	_ = os.WriteFile(filepath.Join(src, "x.txt"), []byte("x"), 0o644)
	prevRename := osRename
	prevCopy := ioCopy
	osRename = func(string, string) error { return errors.New("exdev") }
	ioCopy = func(io.Writer, io.Reader) (int64, error) { return 0, errors.New("copy fail") }
	if err := mergeDirInto(src, dst); err == nil {
		t.Fatal("expected copyAndRemove failure after rename fail")
	}
	osRename = prevRename
	ioCopy = prevCopy

	dir := t.TempDir()
	child := filepath.Join(dir, "c")
	_ = os.MkdirAll(child, 0o755)
	_ = os.WriteFile(filepath.Join(child, "f.txt"), []byte("f"), 0o644)
	calls := 0
	osReadDir = func(path string) ([]os.DirEntry, error) {
		calls++
		if calls == 1 {
			return prevReadDir(path)
		}
		return nil, errors.New("child readdir fail")
	}
	if err := copyPath(dir, filepath.Join(t.TempDir(), "out")); err == nil {
		t.Fatal("expected nested copyPath error")
	}
	osReadDir = prevReadDir
}
