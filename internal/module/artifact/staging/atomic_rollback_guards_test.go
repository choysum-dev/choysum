// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package staging

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWriteFileAtomic_RenameFailureWhenDestIsNonEmptyDirectory(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	dest := filepath.Join(dir, "blocked.txt")
	if err := os.Mkdir(dest, 0o755); err != nil {
		t.Fatal(err)
	}
	// Keep the directory non-empty so the Windows-style remove+retry fallback cannot clear it.
	if err := os.WriteFile(filepath.Join(dest, "keep"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	err := WriteFileAtomic(dest, []byte("payload\n"), 0o644)
	if err == nil || !strings.Contains(err.Error(), "rename into place") {
		t.Fatalf("error = %v, want rename into place failure", err)
	}
}

func TestWriteFileAtomic_ReplaceEmptyDirectoryViaFallback(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	dest := filepath.Join(dir, "was-dir.txt")
	if err := os.Mkdir(dest, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := WriteFileAtomic(dest, []byte("file-now\n"), 0o644); err != nil {
		t.Fatalf("WriteFileAtomic empty-dir fallback: %v", err)
	}
	data, err := os.ReadFile(dest)
	if err != nil || string(data) != "file-now\n" {
		t.Fatalf("dest = %q err=%v", data, err)
	}
}

func TestWriteFileAtomic_OverwriteNestedPath(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "nested", "out.txt")
	if err := WriteFileAtomic(path, []byte("v1"), 0o644); err != nil {
		t.Fatalf("first write: %v", err)
	}
	if err := WriteFileAtomic(path, []byte("v2"), 0o600); err != nil {
		t.Fatalf("second write: %v", err)
	}
	data, err := os.ReadFile(path)
	if err != nil || string(data) != "v2" {
		t.Fatalf("data = %q err=%v", data, err)
	}
}

func TestDirStagingRollback_HadTargetMissingBackup(t *testing.T) {
	t.Parallel()

	s := &DirStaging{
		committed: true,
		HadTarget: true,
		BackupDir: filepath.Join(t.TempDir(), "missing-backup"),
		TargetDir: filepath.Join(t.TempDir(), "target"),
	}
	if err := s.Rollback(); err != nil {
		t.Fatalf("Rollback missing backup = %v", err)
	}
}

func TestDirStagingRollback_RestoresBackup(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	target := filepath.Join(root, "target")
	backup := filepath.Join(root, "backup")
	if err := os.MkdirAll(filepath.Join(target, "new"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(target, "new", "x.txt"), []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(backup, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backup, "old.txt"), []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}

	s := &DirStaging{
		committed:   true,
		HadTarget:   true,
		TargetDir:   target,
		BackupDir:   backup,
		OpID:        "op-n2",
		OpDir:       filepath.Join(root, "op"),
		StagingRoot: filepath.Join(root, "staging-root"),
	}
	_ = os.MkdirAll(s.OpDir, 0o755)
	_ = os.MkdirAll(s.StagingRoot, 0o755)

	if err := s.Rollback(); err != nil {
		t.Fatalf("Rollback: %v", err)
	}
	data, err := os.ReadFile(filepath.Join(target, "old.txt"))
	if err != nil || string(data) != "old" {
		t.Fatalf("restored = %q err=%v", data, err)
	}
	if _, err := os.Stat(filepath.Join(target, "new")); !os.IsNotExist(err) {
		t.Fatalf("new target tree should be moved aside, err=%v", err)
	}
}

func TestDirStagingRollback_NoPriorTargetRemovesLive(t *testing.T) {
	t.Parallel()

	target := filepath.Join(t.TempDir(), "fresh-target")
	if err := os.MkdirAll(target, 0o755); err != nil {
		t.Fatal(err)
	}
	s := &DirStaging{committed: true, HadTarget: false, TargetDir: target}
	if err := s.Rollback(); err != nil {
		t.Fatalf("Rollback: %v", err)
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatalf("target should be removed, err=%v", err)
	}
}
