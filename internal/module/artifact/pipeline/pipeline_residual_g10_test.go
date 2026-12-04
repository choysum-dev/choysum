// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package pipeline

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMirrorDir_CopiesNestedTree(t *testing.T) {
	t.Parallel()

	src := t.TempDir()
	dst := filepath.Join(t.TempDir(), "dst")
	if err := os.MkdirAll(filepath.Join(src, "a", "b"), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(src, "a", "b", "c.txt"), []byte("payload"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	if err := os.WriteFile(filepath.Join(src, "root.txt"), []byte("root"), 0o644); err != nil {
		t.Fatalf("write root: %v", err)
	}

	if err := os.MkdirAll(dst, 0o755); err != nil {
		t.Fatalf("mkdir dst: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dst, "root.txt"), []byte("old-root"), 0o644); err != nil {
		t.Fatalf("seed overwrite target: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dst, "stale.txt"), []byte("stale"), 0o644); err != nil {
		t.Fatalf("seed stale: %v", err)
	}

	if err := mirrorDir(src, dst); err != nil {
		t.Fatalf("mirrorDir: %v", err)
	}
	body, err := os.ReadFile(filepath.Join(dst, "a", "b", "c.txt"))
	if err != nil || string(body) != "payload" {
		t.Fatalf("nested body=%q err=%v", body, err)
	}
	rootBody, err := os.ReadFile(filepath.Join(dst, "root.txt"))
	if err != nil || string(rootBody) != "root" {
		t.Fatalf("root body=%q err=%v", rootBody, err)
	}
	// mirrorDir overlays files; it does not delete destinations absent from src.
	if stale, err := os.ReadFile(filepath.Join(dst, "stale.txt")); err != nil || string(stale) != "stale" {
		t.Fatalf("stale should remain, got %q err=%v", stale, err)
	}
}

func TestMirrorDir_MissingSource(t *testing.T) {
	t.Parallel()

	dst := filepath.Join(t.TempDir(), "dst")
	if err := mirrorDir(filepath.Join(t.TempDir(), "missing"), dst); err == nil {
		t.Fatal("expected missing source error")
	}
}
