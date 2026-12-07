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

func TestPrepareFileCanceledContext(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(WithTmpRoot(context.Background(), t.TempDir()))
	cancel()
	_, err := PrepareFile(ctx, filepath.Join(t.TempDir(), "out.json"))
	if err == nil || !strings.Contains(err.Error(), context.Canceled.Error()) {
		t.Fatalf("expected canceled, got %v", err)
	}
}

func TestFileStagingCommitWrapsFinalizePath(t *testing.T) {
	t.Parallel()
	target := filepath.Join(t.TempDir(), "nested", "manifest.json")
	ctx := WithTmpRoot(WithOpID(context.Background(), "file-commit"), t.TempDir())
	s, err := PrepareFile(ctx, target)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(s.StagingPath, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("CommitKeepBackup: %v", err)
	}
	if err := s.Finalize(); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	got, err := os.ReadFile(target)
	if err != nil || string(got) != "new" {
		t.Fatalf("target = %q err=%v", got, err)
	}
}

func TestFileStagingAbortNilReceiver(t *testing.T) {
	t.Parallel()
	if err := (*FileStaging)(nil).Abort(); err != nil {
		t.Fatalf("Abort(nil): %v", err)
	}
}
