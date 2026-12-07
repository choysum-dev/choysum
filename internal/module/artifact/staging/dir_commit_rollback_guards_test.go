// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package staging

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPrepareDirCanceledContext(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(WithTmpRoot(context.Background(), t.TempDir()))
	cancel()
	_, err := PrepareDir(ctx, filepath.Join(t.TempDir(), "target"))
	if err == nil || !strings.Contains(err.Error(), context.Canceled.Error()) {
		t.Fatalf("expected canceled, got %v", err)
	}
}

func TestDirStagingCommitWrapsCommitKeepBackup(t *testing.T) {
	t.Parallel()
	base := t.TempDir()
	target := filepath.Join(base, "live")
	ctx := WithTmpRoot(WithOpID(context.Background(), "commit-wrap"), filepath.Join(base, "tmp"))
	if err := os.MkdirAll(target, 0o755); err != nil {
		t.Fatal(err)
	}
	s, err := PrepareDir(ctx, target)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(s.StagingDir, "new.txt"), []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.Commit(); err != nil {
		t.Fatalf("Commit: %v", err)
	}
	if _, err := os.Stat(filepath.Join(target, "new.txt")); err != nil {
		t.Fatalf("promoted file missing: %v", err)
	}
}

func TestDirStagingFinalizeNoOpBeforeCommit(t *testing.T) {
	t.Parallel()
	s, err := PrepareDir(WithTmpRoot(context.Background(), t.TempDir()), filepath.Join(t.TempDir(), "target"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Abort()
	if err := s.Finalize(); err != nil {
		t.Fatalf("Finalize before commit: %v", err)
	}
}

func TestWithStagingDirCanceledAfterCallback(t *testing.T) {
	t.Parallel()
	target := filepath.Join(t.TempDir(), "dist")
	ctx, cancel := context.WithCancel(WithTmpRoot(context.Background(), t.TempDir()))
	err := WithStagingDir(ctx, target, func(stagingDir string) error {
		cancel()
		return os.WriteFile(filepath.Join(stagingDir, "out.txt"), []byte("x"), 0o644)
	})
	if err == nil || !strings.Contains(err.Error(), context.Canceled.Error()) {
		t.Fatalf("expected canceled after callback, got %v", err)
	}
}

func TestFileStagingFinalizeNoOpBeforeCommit(t *testing.T) {
	t.Parallel()
	s, err := PrepareFile(WithTmpRoot(context.Background(), t.TempDir()), filepath.Join(t.TempDir(), "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Abort()
	if err := s.Finalize(); err != nil {
		t.Fatalf("Finalize before commit: %v", err)
	}
}
