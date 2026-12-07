// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package staging

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestWriteFileAtomicWriteFailure(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses directory permission bits")
	}
	root := t.TempDir()
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(root, 0o755) })
	if err := os.Chmod(root, 0o555); err != nil {
		t.Fatal(err)
	}
	probe := filepath.Join(root, ".write-probe")
	if probeErr := os.WriteFile(probe, []byte("x"), 0o644); probeErr == nil {
		_ = os.Remove(probe)
		t.Skip("directory remains writable after chmod; cannot simulate atomic write failure")
	}
	path := filepath.Join(root, "out.txt")
	err := WriteFileAtomic(path, []byte("data"), 0o644)
	if err == nil {
		t.Fatal("expected atomic write failure in read-only directory")
	}
}

func TestCleanupCrashArtifactsNilContext(t *testing.T) {
	t.Parallel()
	ctx := WithTmpRoot(nil, t.TempDir())
	if err := CleanupCrashArtifacts(ctx, []string{t.TempDir()}, "keep"); err != nil {
		t.Fatalf("CleanupCrashArtifacts: %v", err)
	}
}

func TestCleanupCrashArtifactsSkipsBlankRoots(t *testing.T) {
	t.Parallel()
	ctx := WithTmpRoot(context.Background(), t.TempDir())
	if err := CleanupCrashArtifacts(ctx, []string{"", ".", "  "}, "keep"); err != nil {
		t.Fatalf("CleanupCrashArtifacts: %v", err)
	}
}
