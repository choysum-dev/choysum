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

func TestMirrorDir_BrokenSymlink_I5(t *testing.T) {
	t.Parallel()
	src := t.TempDir()
	broken := filepath.Join(src, "broken.bin")
	if err := os.Symlink(filepath.Join(src, "missing-target"), broken); err != nil {
		t.Fatal(err)
	}
	dst := filepath.Join(t.TempDir(), "out")
	if err := mirrorDir(src, dst); err == nil {
		t.Fatal("expected broken symlink source to fail mirrorDir")
	}
}
