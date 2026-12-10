// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package staging

import (
	"bytes"
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWithLoggerAndContextHelpers(t *testing.T) {
	t.Parallel()

	logger := slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil))
	if got := WithLogger(nil, logger); got == nil {
		t.Fatal("expected non-nil context from nil parent")
	}
	if got := WithLogger(context.Background(), nil); got == nil {
		t.Fatal("expected context when logger is nil")
	}
	ctx := WithLogger(context.Background(), logger)
	if loggerFromContext(ctx) == nil {
		t.Fatal("expected logger from context")
	}
	if loggerFromContext(nil) != nil {
		t.Fatal("expected nil logger for nil context")
	}

	if got := WithTmpRoot(nil, t.TempDir()); got == nil {
		t.Fatal("expected non-nil context from nil parent")
	}
	if got := WithTmpRoot(context.Background(), ""); got == nil {
		t.Fatal("expected context when tmpRoot is empty")
	}
	if got := WithTmpRoot(context.Background(), "/"); got == nil {
		t.Fatal("expected context when tmpRoot is filesystem root")
	}
	if _, ok := tmpRootFromContext(context.WithValue(context.Background(), tmpRootKey{}, 123)); ok {
		t.Fatal("expected non-string tmp root to be ignored")
	}
	if _, ok := OpIDFromContext(context.WithValue(context.Background(), opIDKey{}, 42)); ok {
		t.Fatal("expected non-string opid to be ignored")
	}
}

func TestWriteFileAtomic_ErrorPaths(t *testing.T) {
	t.Parallel()

	t.Run("mkdir parent fails when parent path is a file", func(t *testing.T) {
		root := t.TempDir()
		blocker := filepath.Join(root, "blocker")
		if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
			t.Fatalf("write blocker file: %v", err)
		}
		path := filepath.Join(blocker, "nested", "out.txt")
		if err := WriteFileAtomic(path, []byte("data"), 0o644); err == nil || !strings.Contains(err.Error(), "mkdir parent") {
			t.Fatalf("expected mkdir parent error, got %v", err)
		}
	})

	t.Run("create temp fails in read-only directory", func(t *testing.T) {
		if os.Geteuid() == 0 {
			t.Skip("root bypasses directory permission bits")
		}
		root := t.TempDir()
		roDir := filepath.Join(root, "ro")
		if err := os.MkdirAll(roDir, 0o755); err != nil {
			t.Fatalf("mkdir ro: %v", err)
		}
		t.Cleanup(func() { _ = os.Chmod(roDir, 0o755) })
		if err := os.Chmod(roDir, 0o555); err != nil {
			t.Fatalf("chmod ro: %v", err)
		}
		path := filepath.Join(roDir, "out.txt")
		if err := WriteFileAtomic(path, []byte("data"), 0o644); err == nil || !strings.Contains(err.Error(), "create temp file") {
			t.Fatalf("expected create temp file error, got %v", err)
		}
	})
}

func TestDirStaging_CommitAndRollback_ErrorPaths(t *testing.T) {
	t.Parallel()

	t.Run("CommitKeepBackup mkdir parent fails", func(t *testing.T) {
		root := t.TempDir()
		ctx := WithTmpRoot(context.Background(), filepath.Join(root, "tmp"))
		blocker := filepath.Join(root, "blocker")
		if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
			t.Fatalf("write blocker: %v", err)
		}
		target := filepath.Join(blocker, "nested", "dir")
		s, err := PrepareDir(ctx, target)
		if err != nil {
			t.Fatalf("PrepareDir: %v", err)
		}
		defer s.Abort()
		if err := os.MkdirAll(s.StagingDir, 0o755); err != nil {
			t.Fatalf("mkdir staging: %v", err)
		}
		if err := s.CommitKeepBackup(); err == nil || !strings.Contains(err.Error(), "mkdir target parent") {
			t.Fatalf("expected mkdir target parent error, got %v", err)
		}
	})

	t.Run("Rollback is no-op when backup already removed", func(t *testing.T) {
		base := t.TempDir()
		target := filepath.Join(base, "dist", "app")
		ctx := WithTmpRoot(WithOpID(context.Background(), "rb-missing-backup"), filepath.Join(base, "tmp"))
		if err := os.MkdirAll(target, 0o755); err != nil {
			t.Fatalf("mkdir target: %v", err)
		}
		if err := os.WriteFile(filepath.Join(target, "old.txt"), []byte("old"), 0o644); err != nil {
			t.Fatalf("seed target: %v", err)
		}
		s, err := PrepareDir(ctx, target)
		if err != nil {
			t.Fatalf("PrepareDir: %v", err)
		}
		if err := os.WriteFile(filepath.Join(s.StagingDir, "new.txt"), []byte("new"), 0o644); err != nil {
			t.Fatalf("write staging: %v", err)
		}
		if err := s.CommitKeepBackup(); err != nil {
			t.Fatalf("CommitKeepBackup: %v", err)
		}
		if err := os.RemoveAll(s.BackupDir); err != nil {
			t.Fatalf("remove backup: %v", err)
		}
		if err := s.Rollback(); err != nil {
			t.Fatalf("Rollback without backup: %v", err)
		}
	})

	t.Run("atomicReplaceDir backup target fails when backup path is occupied", func(t *testing.T) {
		root := t.TempDir()
		target := filepath.Join(root, "target")
		backup := filepath.Join(root, "backup")
		staging := filepath.Join(root, "staging")
		if err := os.MkdirAll(target, 0o755); err != nil {
			t.Fatalf("mkdir target: %v", err)
		}
		if err := os.MkdirAll(staging, 0o755); err != nil {
			t.Fatalf("mkdir staging: %v", err)
		}
		if err := os.WriteFile(backup, []byte("occupied"), 0o644); err != nil {
			t.Fatalf("occupy backup path: %v", err)
		}
		if err := atomicReplaceDir(staging, target, backup); err == nil || !strings.Contains(err.Error(), "backup target dir") {
			t.Fatalf("expected backup target dir error, got %v", err)
		}
	})
}

func TestFileStaging_CommitAndRollback_ErrorPaths(t *testing.T) {
	t.Parallel()

	t.Run("CommitKeepBackup promote failure restores backup", func(t *testing.T) {
		root := t.TempDir()
		ctx := WithTmpRoot(WithOpID(context.Background(), "file-promote-fail"), filepath.Join(root, "tmp"))
		target := filepath.Join(root, "manifest.json")
		if err := os.WriteFile(target, []byte("old"), 0o644); err != nil {
			t.Fatalf("write target: %v", err)
		}
		s, err := PrepareFile(ctx, target)
		if err != nil {
			t.Fatalf("PrepareFile: %v", err)
		}
		defer s.Abort()
		// StagingPath missing: promote fails and should best-effort restore the backup.
		if err := s.CommitKeepBackup(); err == nil || !strings.Contains(err.Error(), "promote staging file") {
			t.Fatalf("expected promote staging file error, got %v", err)
		}
		got, readErr := os.ReadFile(target)
		if readErr != nil {
			t.Fatalf("read target after failed promote: %v", readErr)
		}
		if string(got) != "old" {
			t.Fatalf("expected backup restored, got %q", string(got))
		}
	})

	t.Run("Rollback removes new target when original was absent", func(t *testing.T) {
		root := t.TempDir()
		ctx := WithTmpRoot(WithOpID(context.Background(), "file-rb-new"), filepath.Join(root, "tmp"))
		target := filepath.Join(root, "new-only.json")
		s, err := PrepareFile(ctx, target)
		if err != nil {
			t.Fatalf("PrepareFile: %v", err)
		}
		if err := os.WriteFile(s.StagingPath, []byte("new"), 0o644); err != nil {
			t.Fatalf("write staging: %v", err)
		}
		if err := s.CommitKeepBackup(); err != nil {
			t.Fatalf("CommitKeepBackup: %v", err)
		}
		if err := s.Rollback(); err != nil {
			t.Fatalf("Rollback: %v", err)
		}
		if _, statErr := os.Stat(target); !os.IsNotExist(statErr) {
			t.Fatalf("expected target removed, err=%v", statErr)
		}
	})

	t.Run("CommitKeepBackup mkdir parent fails", func(t *testing.T) {
		root := t.TempDir()
		ctx := WithTmpRoot(context.Background(), filepath.Join(root, "tmp"))
		blocker := filepath.Join(root, "blocker")
		if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
			t.Fatalf("write blocker: %v", err)
		}
		target := filepath.Join(blocker, "nested", "out.json")
		s, err := PrepareFile(ctx, target)
		if err != nil {
			t.Fatalf("PrepareFile: %v", err)
		}
		defer s.Abort()
		if err := os.WriteFile(s.StagingPath, []byte("staged"), 0o644); err != nil {
			t.Fatalf("write staging: %v", err)
		}
		if err := s.CommitKeepBackup(); err == nil || !strings.Contains(err.Error(), "mkdir target parent") {
			t.Fatalf("expected mkdir target parent error, got %v", err)
		}
	})
}

func TestCleanupCrashArtifacts_ErrorPaths(t *testing.T) {
	t.Parallel()

	t.Run("requires tmpRoot when resolving staging roots", func(t *testing.T) {
		if err := CleanupCrashArtifacts(context.Background(), []string{t.TempDir()}, "current"); err == nil || !strings.Contains(err.Error(), "resolve staging root") {
			t.Fatalf("expected staging root resolution error, got %v", err)
		}
	})

	t.Run("read root error when root path is a file", func(t *testing.T) {
		root := t.TempDir()
		blocker := filepath.Join(root, "notadir")
		if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
			t.Fatalf("write blocker: %v", err)
		}
		ctx := WithTmpRoot(context.Background(), filepath.Join(root, "tmp"))
		if err := CleanupCrashArtifacts(ctx, []string{blocker}, "keep"); err == nil || !strings.Contains(err.Error(), "read root") {
			t.Fatalf("expected read root error, got %v", err)
		}
	})

	t.Run("cleanup staging read error on missing staging parent", func(t *testing.T) {
		root := t.TempDir()
		tmpRoot := filepath.Join(root, "tmp")
		stagingRoot := filepath.Join(tmpRoot, "staging")
		if err := os.MkdirAll(filepath.Dir(stagingRoot), 0o755); err != nil {
			t.Fatalf("mkdir staging parent: %v", err)
		}
		if err := os.WriteFile(stagingRoot, []byte("not a dir"), 0o644); err != nil {
			t.Fatalf("write staging root blocker: %v", err)
		}
		ctx := WithTmpRoot(context.Background(), tmpRoot)
		if err := CleanupCrashArtifacts(ctx, []string{root}, "keep"); err == nil || !strings.Contains(err.Error(), "read staging root") {
			t.Fatalf("expected read staging root error, got %v", err)
		}
	})
}
