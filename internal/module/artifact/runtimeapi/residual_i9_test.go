// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtimeapi

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestSyncMissingProtos_GuardsAndRestore_I9(t *testing.T) {
	t.Parallel()
	if _, err := SyncMissingProtos("", []string{"auth"}); err == nil || !strings.Contains(err.Error(), "empty") {
		t.Fatalf("empty dist: %v", err)
	}
	if _, err := SyncMissingProtos(".", []string{"auth"}); err == nil || !strings.Contains(err.Error(), "empty") {
		t.Fatalf("dot dist: %v", err)
	}

	choysumRoot := t.TempDir()
	distRoot := filepath.Join(choysumRoot, "dist")
	if err := os.MkdirAll(distRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	// Path-like / traversal names are skipped.
	synced, err := SyncMissingProtos(distRoot, []string{"../evil", "a/b", `c\d`, "ok"})
	if err != nil {
		t.Fatalf("skip bad names: %v", err)
	}
	if len(synced) != 1 || synced[0] != "ok" {
		t.Fatalf("synced = %#v", synced)
	}

	// Generated exists as a file → error.
	badApp := "badfile"
	genRoot := GeneratedProtoRootFromDist(distRoot)
	if err := os.MkdirAll(genRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(genRoot, badApp), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := SyncMissingProtos(distRoot, []string{badApp}); err == nil || !strings.Contains(err.Error(), "not a directory") {
		t.Fatalf("file generated proto: %v", err)
	}

	// Generated tree restores into runtime api proto dir.
	app := "crm"
	src := filepath.Join(genRoot, app)
	if err := os.MkdirAll(filepath.Join(src, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "nested", "m.proto"), []byte("syntax='proto3';"), 0o644); err != nil {
		t.Fatal(err)
	}
	synced, err = SyncMissingProtos(distRoot, []string{app})
	if err != nil {
		t.Fatalf("restore: %v", err)
	}
	if len(synced) != 1 || synced[0] != app {
		t.Fatalf("restore synced = %#v", synced)
	}
	dst := filepath.Join(config.APIAppProtoDir(distRoot, app), "nested", "m.proto")
	if raw, err := os.ReadFile(dst); err != nil || string(raw) != "syntax='proto3';" {
		t.Fatalf("restored = %q %v", raw, err)
	}
}

func TestCopyFile_MissingSource_I9(t *testing.T) {
	t.Parallel()
	dst := filepath.Join(t.TempDir(), "out.txt")
	if err := copyFile(filepath.Join(t.TempDir(), "missing.txt"), dst); err == nil {
		t.Fatal("expected missing source error")
	}
}

func TestCopyDirContents_ParentAsFile_I9(t *testing.T) {
	t.Parallel()
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "a.proto"), []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}
	blocker := filepath.Join(t.TempDir(), "not-a-dir")
	if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := copyDirContents(src, blocker); err == nil {
		t.Fatal("expected mkdir into file path to fail")
	}
}
