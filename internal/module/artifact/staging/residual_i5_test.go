// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package staging

import (
	"context"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestWriteFileAtomic_ParentAsFile_I5(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	parent := filepath.Join(dir, "as-file")
	if err := os.WriteFile(parent, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(parent, "child.txt")
	if err := WriteFileAtomic(path, []byte("y"), 0o644); err == nil {
		t.Fatal("expected error when parent path is a file")
	}
	if data, err := os.ReadFile(path); err == nil {
		t.Fatalf("must not write through file parent, got %q", data)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "as-file" {
		t.Fatalf("temp file leaked in parent dir: %#v", entries)
	}
}

func TestSplitPathSegments_I5Residuals(t *testing.T) {
	t.Parallel()
	if got := splitPathSegments(""); len(got) != 1 || got[0] != "." {
		t.Fatalf("empty cleans to dot = %#v", got)
	}
	if got := splitPathSegments(string(filepath.Separator)); got != nil {
		t.Fatalf("root = %#v", got)
	}
	got := splitPathSegments(filepath.Join(".", "a", "b"))
	if len(got) != 2 || got[0] != "a" || got[1] != "b" {
		t.Fatalf("dot-prefixed = %#v", got)
	}
}

func TestDirStaging_RollbackNoPriorTarget_I5(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	target := filepath.Join(t.TempDir(), "dist", "app")
	ctx := WithTmpRoot(context.Background(), tmpRoot)
	s, err := PrepareDir(ctx, target)
	if err != nil {
		t.Fatalf("PrepareDir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(s.StagingDir, "out.txt"), []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("CommitKeepBackup: %v", err)
	}
	if raw, err := os.ReadFile(filepath.Join(target, "out.txt")); err != nil || string(raw) != "new" {
		t.Fatalf("target content after commit = %q %v", raw, err)
	}
	stagingDir := s.StagingDir
	if err := s.Rollback(); err != nil {
		t.Fatalf("Rollback: %v", err)
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatalf("no-prior-target rollback should remove target, stat=%v", err)
	}
	if _, err := os.Stat(stagingDir); !os.IsNotExist(err) {
		t.Fatalf("rollback should clean staging dir, stat=%v", err)
	}
}

func TestDirStaging_FinalizeAfterKeepBackup_I5(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	target := filepath.Join(t.TempDir(), "dist", "keep")
	if err := os.MkdirAll(target, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(target, "old.txt"), []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx := WithTmpRoot(context.Background(), tmpRoot)
	s, err := PrepareDir(ctx, target)
	if err != nil {
		t.Fatalf("PrepareDir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(s.StagingDir, "new.txt"), []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("CommitKeepBackup: %v", err)
	}
	if s.BackupDir == "" {
		t.Fatal("expected backup dir")
	}
	if raw, err := os.ReadFile(filepath.Join(s.BackupDir, "old.txt")); err != nil || string(raw) != "old" {
		t.Fatalf("backup should retain old target = %q %v", raw, err)
	}
	if err := s.Finalize(); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	if _, err := os.Stat(s.BackupDir); !os.IsNotExist(err) {
		t.Fatalf("Finalize should remove backup, stat=%v", err)
	}
	if raw, err := os.ReadFile(filepath.Join(target, "new.txt")); err != nil || string(raw) != "new" {
		t.Fatalf("target content = %q %v", raw, err)
	}
}

func TestWithStagingDir_Success_I5(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	target := filepath.Join(t.TempDir(), "dist", "cb")
	ctx := WithTmpRoot(context.Background(), tmpRoot)
	var saw string
	if err := WithStagingDir(ctx, target, func(dir string) error {
		saw = dir
		return os.WriteFile(filepath.Join(dir, "ok.txt"), []byte("1"), 0o644)
	}); err != nil {
		t.Fatalf("WithStagingDir: %v", err)
	}
	if strings.TrimSpace(saw) == "" {
		t.Fatal("expected staging dir callback")
	}
	if raw, err := os.ReadFile(filepath.Join(target, "ok.txt")); err != nil || string(raw) != "1" {
		t.Fatalf("committed = %q %v", raw, err)
	}
}

func TestNormalizeTmpRoot_RootRejected_I5(t *testing.T) {
	t.Parallel()
	if runtime.GOOS == "windows" {
		// Product check compares against filepath.Separator only; volume roots like C:\ are not rejected.
		t.Skip("normalizeTmpRoot root reject is POSIX Separator-based")
	}
	if _, err := normalizeTmpRoot(string(filepath.Separator)); err == nil {
		t.Fatal("root tmpRoot must be rejected")
	}
}

func TestDirStaging_AbortRemovesStaging_I5(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	target := filepath.Join(t.TempDir(), "dist", "abort")
	ctx := WithTmpRoot(context.Background(), tmpRoot)
	s, err := PrepareDir(ctx, target)
	if err != nil {
		t.Fatalf("PrepareDir: %v", err)
	}
	stagingDir := s.StagingDir
	if err := os.WriteFile(filepath.Join(stagingDir, "x.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.Abort(); err != nil {
		t.Fatalf("Abort: %v", err)
	}
	if _, err := os.Stat(stagingDir); !os.IsNotExist(err) {
		t.Fatalf("Abort should remove staging dir, stat=%v", err)
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatalf("Abort must not create target, stat=%v", err)
	}
}

func TestFileStaging_RollbackMissingBackup_I5(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	target := filepath.Join(t.TempDir(), "dist", "file.txt")
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(target, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx := WithTmpRoot(context.Background(), tmpRoot)
	s, err := PrepareFile(ctx, target)
	if err != nil {
		t.Fatalf("PrepareFile: %v", err)
	}
	if err := os.WriteFile(s.StagingPath, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("CommitKeepBackup: %v", err)
	}
	if !s.HadTarget || s.BackupPath == "" {
		t.Fatalf("expected backup after commit: %#v", s)
	}
	if err := os.Remove(s.BackupPath); err != nil {
		t.Fatal(err)
	}
	// Contract: missing backup makes Rollback a successful no-op; promoted target stays.
	if err := s.Rollback(); err != nil {
		t.Fatalf("missing backup should no-op: %v", err)
	}
	if raw, err := os.ReadFile(target); err != nil || string(raw) != "new" {
		t.Fatalf("target should remain promoted = %q %v", raw, err)
	}
}

func TestFileStaging_RollbackNoPriorTarget_I5(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	target := filepath.Join(t.TempDir(), "dist", "fresh.txt")
	ctx := WithTmpRoot(context.Background(), tmpRoot)
	s, err := PrepareFile(ctx, target)
	if err != nil {
		t.Fatalf("PrepareFile: %v", err)
	}
	if err := os.WriteFile(s.StagingPath, []byte("only"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("CommitKeepBackup: %v", err)
	}
	if s.HadTarget {
		t.Fatal("expected no prior target")
	}
	if err := s.Rollback(); err != nil {
		t.Fatalf("Rollback: %v", err)
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatalf("rollback should remove new file, stat=%v", err)
	}
}
