// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package staging

import (
	"context"
	"strings"
	"testing"
)

func TestWriteFileAtomicEmptyPath(t *testing.T) {
	t.Parallel()
	err := WriteFileAtomic("", []byte("x"), 0o644)
	if err == nil || !strings.Contains(err.Error(), "path is empty") {
		t.Fatalf("WriteFileAtomic(\"\") = %v", err)
	}
}

func TestDirStagingRollbackNilAndUncommitted(t *testing.T) {
	t.Parallel()
	var nilStaging *DirStaging
	if err := nilStaging.Rollback(); err != nil {
		t.Fatalf("nil Rollback = %v", err)
	}
	uncommitted := &DirStaging{committed: false}
	if err := uncommitted.Rollback(); err != nil {
		t.Fatalf("uncommitted Rollback = %v", err)
	}
}

func TestCleanupCrashArtifactsCanceledContext(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	ctx = WithTmpRoot(ctx, t.TempDir())
	err := CleanupCrashArtifacts(ctx, []string{t.TempDir()}, "keep")
	if err == nil {
		t.Fatal("expected canceled context error")
	}
}
