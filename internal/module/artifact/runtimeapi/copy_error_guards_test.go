// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtimeapi

import (
	"os"
	"path/filepath"
	"testing"
)

func TestCopyFileAndDirMissingSource(t *testing.T) {
	t.Parallel()
	dst := filepath.Join(t.TempDir(), "dst.txt")
	if err := copyFile(filepath.Join(t.TempDir(), "missing.txt"), dst); err == nil {
		t.Fatal("expected missing source copyFile error")
	}
	if err := copyDirContents(filepath.Join(t.TempDir(), "missing-dir"), t.TempDir()); err == nil {
		t.Fatal("expected missing source copyDirContents error")
	}

	// Destination parent blocked: open destination fails after source opens.
	if os.Geteuid() == 0 {
		t.Skip("root bypasses directory permission bits")
	}
	src := filepath.Join(t.TempDir(), "ok.txt")
	if err := os.WriteFile(src, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	roDir := t.TempDir()
	t.Cleanup(func() { _ = os.Chmod(roDir, 0o755) })
	if err := os.Chmod(roDir, 0o555); err != nil {
		t.Fatal(err)
	}
	probe := filepath.Join(roDir, ".probe")
	if err := os.WriteFile(probe, []byte("x"), 0o644); err == nil {
		_ = os.Remove(probe)
		t.Skip("directory remains writable after chmod")
	}
	if err := copyFile(src, filepath.Join(roDir, "out.txt")); err == nil {
		t.Fatal("expected copyFile destination open failure")
	}
}
