// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package staging

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWriteFileAtomic_EmptyPath(t *testing.T) {
	t.Parallel()

	if err := WriteFileAtomic("", []byte("x"), 0o644); err == nil || !strings.Contains(err.Error(), "path is empty") {
		t.Fatalf("expected empty path error, got %v", err)
	}
}

func TestWriteFileAtomic_OverwriteExisting(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "out.txt")
	if err := os.WriteFile(path, []byte("old"), 0o644); err != nil {
		t.Fatalf("seed: %v", err)
	}
	if err := WriteFileAtomic(path, []byte("new"), 0o600); err != nil {
		t.Fatalf("WriteFileAtomic: %v", err)
	}
	body, err := os.ReadFile(path)
	if err != nil || string(body) != "new" {
		t.Fatalf("body=%q err=%v", body, err)
	}
}

func TestSanitizeStagingEntryAndNormalizeTmpRoot(t *testing.T) {
	t.Parallel()

	if got := sanitizeStagingEntry(""); got != "" {
		t.Fatalf("empty => %q", got)
	}
	if got := sanitizeStagingEntry("."); got != "" {
		t.Fatalf("dot => %q", got)
	}
	if got := sanitizeStagingEntry(string(filepath.Separator)); got != "" {
		t.Fatalf("separator => %q", got)
	}
	if got := sanitizeStagingEntry("App Name!v2"); got != "App_Name_v2" {
		t.Fatalf("sanitize = %q", got)
	}
	if got := sanitizeStagingEntry("___"); got != "" {
		t.Fatalf("trim-only => %q", got)
	}

	if _, err := normalizeTmpRoot(""); err == nil {
		t.Fatal("expected empty tmpRoot error")
	}
	if _, err := normalizeTmpRoot(string(filepath.Separator)); err == nil {
		t.Fatal("expected root tmpRoot error")
	}
	root := t.TempDir()
	got, err := normalizeTmpRoot(root)
	if err != nil {
		t.Fatalf("normalizeTmpRoot: %v", err)
	}
	abs, _ := filepath.Abs(root)
	if got != filepath.Clean(abs) {
		t.Fatalf("normalizeTmpRoot = %q, want %q", got, filepath.Clean(abs))
	}

	name := stagingEntryName("dir", filepath.Join(root, "My App"))
	if !strings.HasPrefix(name, "My_App-") {
		t.Fatalf("stagingEntryName = %q", name)
	}
	nameEmpty := stagingEntryName("dir", "___")
	if !strings.HasPrefix(nameEmpty, "dir-") {
		t.Fatalf("stagingEntryName fallback = %q", nameEmpty)
	}
}

func TestSplitPathSegments(t *testing.T) {
	t.Parallel()

	// Clean("") and Clean("/") both collapse to "." / root with no segments.
	if got := splitPathSegments(string(filepath.Separator)); got != nil {
		t.Fatalf("root => %#v", got)
	}
	got := splitPathSegments(filepath.Join("a", "b", "c"))
	if len(got) != 3 || got[0] != "a" || got[1] != "b" || got[2] != "c" {
		t.Fatalf("segments = %#v", got)
	}
	if got := splitPathSegments("."); len(got) != 1 || got[0] != "." {
		t.Fatalf("dot => %#v", got)
	}
}

func TestDirStaging_FinalizeAndRollbackNil(t *testing.T) {
	t.Parallel()

	if err := (*DirStaging)(nil).Finalize(); err != nil {
		t.Fatalf("nil Finalize: %v", err)
	}
	if err := (*DirStaging)(nil).Rollback(); err != nil {
		t.Fatalf("nil Rollback: %v", err)
	}
	s := &DirStaging{}
	if err := s.Finalize(); err != nil {
		t.Fatalf("uncommitted Finalize: %v", err)
	}
	if err := s.Rollback(); err != nil {
		t.Fatalf("uncommitted Rollback: %v", err)
	}
}
