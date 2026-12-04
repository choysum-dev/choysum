// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtimeapi

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSyncMissingProtos_EmptyDistRoot(t *testing.T) {
	t.Parallel()

	if _, err := SyncMissingProtos("", []string{"auth"}); err == nil || !strings.Contains(err.Error(), "dist root is empty") {
		t.Fatalf("expected empty dist root error, got %v", err)
	}
	if _, err := SyncMissingProtos(".", []string{"auth"}); err == nil || !strings.Contains(err.Error(), "dist root is empty") {
		t.Fatalf("expected '.' dist root error, got %v", err)
	}
}

func TestSyncMissingProtos_GeneratedIsFile(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	distRoot := filepath.Join(root, "dist")
	if err := os.MkdirAll(distRoot, 0o755); err != nil {
		t.Fatalf("mkdir dist: %v", err)
	}
	generated := filepath.Join(root, "generated", "proto")
	if err := os.MkdirAll(generated, 0o755); err != nil {
		t.Fatalf("mkdir generated: %v", err)
	}
	if err := os.WriteFile(filepath.Join(generated, "auth"), []byte("not-a-dir"), 0o644); err != nil {
		t.Fatalf("write file: %v", err)
	}

	_, err := SyncMissingProtos(distRoot, []string{"auth"})
	if err == nil || !strings.Contains(err.Error(), "generated proto is not a directory") {
		t.Fatalf("expected not-a-directory error, got %v", err)
	}
	// Runtime protos live next to dist: <parent(distRoot)>/api/<app>/proto.
	if _, err := os.Stat(filepath.Join(filepath.Dir(distRoot), "api", "auth", "proto")); !os.IsNotExist(err) {
		t.Fatalf("expected no partial runtime proto dir after error, err=%v", err)
	}
}

func TestGeneratedProtoRootFromDist(t *testing.T) {
	t.Parallel()

	got := GeneratedProtoRootFromDist(filepath.Join("choysum", "dist"))
	want := filepath.Join("choysum", "generated", "proto")
	if got != want {
		t.Fatalf("GeneratedProtoRootFromDist = %q, want %q", got, want)
	}
}

func TestCopyDirContentsAndCopyFile(t *testing.T) {
	t.Parallel()

	src := t.TempDir()
	dst := filepath.Join(t.TempDir(), "out")
	if err := os.MkdirAll(filepath.Join(src, "nested"), 0o755); err != nil {
		t.Fatalf("mkdir nested: %v", err)
	}
	if err := os.WriteFile(filepath.Join(src, "nested", "a.proto"), []byte("hello"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	if err := copyDirContents(src, dst); err != nil {
		t.Fatalf("copyDirContents: %v", err)
	}
	body, err := os.ReadFile(filepath.Join(dst, "nested", "a.proto"))
	if err != nil || string(body) != "hello" {
		t.Fatalf("copied body=%q err=%v", body, err)
	}

	missing := filepath.Join(src, "missing.proto")
	if err := copyFile(missing, filepath.Join(dst, "x.proto")); err == nil {
		t.Fatal("expected copyFile open error for missing src")
	}
}
