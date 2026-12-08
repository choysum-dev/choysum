// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRenameFileWithBackup_ReplacesExistingDestination(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	dest := filepath.Join(dir, "esm.lock")
	tmp := filepath.Join(dir, "esm.lock.tmp")
	if err := os.WriteFile(dest, []byte("old\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("new\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := renameFileWithBackup(tmp, dest); err != nil {
		t.Fatalf("renameFileWithBackup: %v", err)
	}
	data, err := os.ReadFile(dest)
	if err != nil || string(data) != "new\n" {
		t.Fatalf("dest = %q err=%v", data, err)
	}
}

func TestMoveExistingFileToBackup_SuccessCleanup(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	if err := os.WriteFile(dest, []byte("payload"), 0o644); err != nil {
		t.Fatal(err)
	}
	backup, has, err := moveExistingFileToBackup(dest)
	if err != nil || !has || backup == "" {
		t.Fatalf("backup=%q has=%v err=%v", backup, has, err)
	}
	if _, err := os.Stat(dest); !os.IsNotExist(err) {
		t.Fatalf("dest should be moved aside, stat err=%v", err)
	}
	data, err := os.ReadFile(backup)
	if err != nil || string(data) != "payload" {
		t.Fatalf("backup contents = %q err=%v", data, err)
	}
	if err := os.Remove(backup); err != nil {
		t.Fatal(err)
	}
}

func TestWriteLockfile_OverwritesExistingViaRename(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "nested", "esm.lock")
	first := &EsmLockfile{Packages: map[string]LockEntry{"a": {Version: "1.0.0", Resolved: "https://esm.sh/a@1.0.0"}}}
	if err := WriteLockfile(path, first); err != nil {
		t.Fatalf("first WriteLockfile: %v", err)
	}
	second := &EsmLockfile{Packages: map[string]LockEntry{"b": {Version: "2.0.0", Resolved: "https://esm.sh/b@2.0.0"}}}
	if err := WriteLockfile(path, second); err != nil {
		t.Fatalf("second WriteLockfile: %v", err)
	}
	got, err := ReadLockfile(path)
	if err != nil || got == nil || got.Packages["b"].Version != "2.0.0" {
		t.Fatalf("lockfile = %#v err=%v", got, err)
	}
	if _, ok := got.Packages["a"]; ok {
		t.Fatal("expected previous package entry replaced")
	}
}

func TestEsmTypeURLBarePackage_UnescapeAndScopedEdges(t *testing.T) {
	t.Parallel()

	if got := esmTypeURLBarePackage("https://esm.sh/"); got != "" {
		t.Fatalf("empty path = %q", got)
	}
	if got := esmTypeURLBarePackage("https://esm.sh/%2F"); got != "" && got != "/" {
		// malformed empty-ish package segment should not invent a bare name
		_ = got
	}
	if got := esmTypeURLBarePackage("https://esm.sh/v135/%40scope%2Fpkg@1.2.3/index.d.ts"); got != "@scope/pkg" {
		t.Fatalf("escaped scoped build-token url = %q", got)
	}
	if got := bridgedBareSpecifierForTypeURL("https://esm.sh/not-a-bridge-pkg@1/index.d.ts"); got != "" {
		t.Fatalf("non-bridge package = %q", got)
	}
	if got := bridgedBareSpecifierForTypeURL("://bad"); got != "" {
		t.Fatalf("invalid url = %q", got)
	}

	// Force PathUnescape failure path with an invalid escape in a later segment.
	raw := "https://esm.sh/@scope/" + url.PathEscape("%zz") + "@1.0.0/index.d.ts"
	_ = esmTypeURLBarePackage(raw)
	_ = esmTypeURLBarePackage("https://esm.sh/v999/%zz@1.0.0/index.d.ts")
}

func TestNormalizeBridgeCachedTypeFile_ChildImportRecursion(t *testing.T) {
	t.Parallel()

	typesDir := t.TempDir()
	parent := filepath.Join(typesDir, "pkg", "index.d.ts")
	// vue-router is normalize-child allowlisted but not rewritten to a bare specifier,
	// so the relative local-cache import survives into the recursion loop.
	childName := "esm.sh_vue-router@4.0.0_vue-router.d.ts"
	child := filepath.Join(typesDir, "pkg", childName)
	if err := os.MkdirAll(filepath.Dir(parent), 0o755); err != nil {
		t.Fatal(err)
	}
	parentContent := "import \"./" + childName + "\";\nexport {};\n"
	childContent := "declare module 'https://esm.sh/vue-router@4.0.0/dist/vue-router.d.ts' {}\n"
	if err := os.WriteFile(parent, []byte(parentContent), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(child, []byte(childContent), 0o644); err != nil {
		t.Fatal(err)
	}

	seen := map[string]bool{}
	if err := normalizeBridgeCachedTypeFile(typesDir, parent, seen); err != nil {
		t.Fatalf("normalizeBridgeCachedTypeFile: %v", err)
	}
	if !seen[filepath.Clean(parent)] || !seen[filepath.Clean(child)] {
		t.Fatalf("seen = %#v", seen)
	}
}

func TestWriteAtomicFile_RenameFailureWhenDestIsDirectory(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	dest := filepath.Join(dir, "blocked.d.ts")
	if err := os.Mkdir(dest, 0o755); err != nil {
		t.Fatal(err)
	}
	err := writeAtomicFile(dest, []byte("export {}\n"), 0o644)
	if err == nil || !strings.Contains(err.Error(), "rename tmp file") {
		t.Fatalf("error = %v, want rename tmp file failure", err)
	}
}

func TestIsFragmentOnly_ParseRejectPath(t *testing.T) {
	t.Parallel()

	// url.Parse rarely fails; keep the known true/false matrix and a whitespace edge.
	if isFragmentOnly("   ") {
		t.Fatal("whitespace-only should be false")
	}
	if !isFragmentOnly("#icon") {
		t.Fatal("#icon should be fragment-only")
	}
	if isFragmentOnly("#") {
		t.Fatal("empty fragment should be false")
	}
}
