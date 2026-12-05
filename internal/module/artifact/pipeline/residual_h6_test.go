// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package pipeline

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMirrorDir_Residuals(t *testing.T) {
	t.Parallel()

	src := t.TempDir()
	if err := os.MkdirAll(filepath.Join(src, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "a.txt"), []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "sub", "b.txt"), []byte("b"), 0o644); err != nil {
		t.Fatal(err)
	}
	dst := filepath.Join(t.TempDir(), "out")
	if err := mirrorDir(src, dst); err != nil {
		t.Fatalf("mirrorDir: %v", err)
	}
	if raw, err := os.ReadFile(filepath.Join(dst, "a.txt")); err != nil || string(raw) != "a" {
		t.Fatalf("a.txt = %q %v", raw, err)
	}
	if raw, err := os.ReadFile(filepath.Join(dst, "sub", "b.txt")); err != nil || string(raw) != "b" {
		t.Fatalf("b.txt = %q %v", raw, err)
	}

	blocker := filepath.Join(t.TempDir(), "not-a-dir")
	if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := mirrorDir(src, blocker); err == nil {
		t.Fatal("expected mirror into file path to fail")
	}
}
