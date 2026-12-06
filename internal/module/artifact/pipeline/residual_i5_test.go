// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package pipeline

import (
	"os"
	"path/filepath"
	"testing"
)

func TestMirrorDir_MissingSource_I5(t *testing.T) {
	t.Parallel()
	dst := filepath.Join(t.TempDir(), "out")
	if err := mirrorDir(filepath.Join(t.TempDir(), "missing"), dst); err == nil {
		t.Fatal("expected missing source error")
	}
}

func TestMirrorDir_EmptySource_I5(t *testing.T) {
	t.Parallel()
	src := t.TempDir()
	dst := filepath.Join(t.TempDir(), "out")
	if err := mirrorDir(src, dst); err != nil {
		t.Fatalf("empty source: %v", err)
	}
	info, err := os.Stat(dst)
	if err != nil || !info.IsDir() {
		t.Fatalf("dst should exist as dir: %v %#v", err, info)
	}
}

func TestMirrorDir_UnreadableFile_I5(t *testing.T) {
	t.Parallel()
	src := t.TempDir()
	file := filepath.Join(src, "secret.bin")
	if err := os.WriteFile(file, []byte("secret"), 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(file, 0o644) })
	if _, err := os.ReadFile(file); err == nil {
		t.Skip("filesystem does not enforce mode 000 reads; skip unreadable mirrorDir path")
	}
	dst := filepath.Join(t.TempDir(), "out")
	if err := mirrorDir(src, dst); err == nil {
		t.Fatal("expected unreadable source file to fail mirrorDir")
	}
}
