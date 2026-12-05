// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtimeapi

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestCopyDirContentsAndFile_Residuals(t *testing.T) {
	t.Parallel()

	src := t.TempDir()
	if err := os.MkdirAll(filepath.Join(src, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "nested", "f.proto"), []byte("syntax='proto3';"), 0o644); err != nil {
		t.Fatal(err)
	}
	dst := filepath.Join(t.TempDir(), "dst")
	if err := copyDirContents(src, dst); err != nil {
		t.Fatalf("copyDirContents: %v", err)
	}
	if raw, err := os.ReadFile(filepath.Join(dst, "nested", "f.proto")); err != nil || string(raw) != "syntax='proto3';" {
		t.Fatalf("copied = %q %v", raw, err)
	}

	fileSrc := filepath.Join(t.TempDir(), "one.txt")
	fileDst := filepath.Join(t.TempDir(), "two.txt")
	if err := os.WriteFile(fileSrc, []byte("hi"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := copyFile(fileSrc, fileDst); err != nil {
		t.Fatalf("copyFile: %v", err)
	}
	if raw, err := os.ReadFile(fileDst); err != nil || string(raw) != "hi" {
		t.Fatalf("file = %q %v", raw, err)
	}
}

func TestSyncMissingProtos_DedupAndSkipExisting_Residuals(t *testing.T) {
	t.Parallel()

	choysumRoot := t.TempDir()
	distRoot := filepath.Join(choysumRoot, "dist")
	if err := os.MkdirAll(distRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	// auth is absent → SyncMissingProtos creates empty runtime dir; duplicate entry must not double-count.
	synced, err := SyncMissingProtos(distRoot, []string{"auth", "auth", "  "})
	if err != nil {
		t.Fatalf("SyncMissingProtos: %v", err)
	}
	if len(synced) != 1 || synced[0] != "auth" {
		t.Fatalf("dedup sync = %#v, want [auth]", synced)
	}
	if st, err := os.Stat(config.APIAppProtoDir(distRoot, "auth")); err != nil || !st.IsDir() {
		t.Fatalf("runtime proto dir: %v", err)
	}
	// Second call with existing dir → skip.
	synced, err = SyncMissingProtos(distRoot, []string{"auth"})
	if err != nil || len(synced) != 0 {
		t.Fatalf("skip existing = %#v err=%v", synced, err)
	}
}
