// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtimeapi

import (
	"github.com/choysum-dev/choysum/pkg/config"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSyncMissingProtosRestoresFromGenerated(t *testing.T) {
	root := t.TempDir()
	distRoot := filepath.Join(root, "dist")
	generated := filepath.Join(root, "generated", "proto")
	_ = os.MkdirAll(distRoot, 0o755)

	for _, app := range []string{"auth", "base", "task"} {
		dir := filepath.Join(generated, app)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir generated: %v", err)
		}
		if err := os.WriteFile(filepath.Join(dir, app+".proto"), []byte("body-"+app), 0o644); err != nil {
			t.Fatalf("write generated: %v", err)
		}
	}
	// base already present at runtime
	baseDst := filepath.Join(root, "api", "base", "proto")
	if err := os.MkdirAll(baseDst, 0o755); err != nil {
		t.Fatalf("mkdir base runtime: %v", err)
	}
	if err := os.WriteFile(filepath.Join(baseDst, "base.proto"), []byte("keep-base"), 0o644); err != nil {
		t.Fatalf("write base runtime: %v", err)
	}

	synced, err := SyncMissingProtos(distRoot, []string{"auth", "base", "task", "web", ""})
	if err != nil {
		t.Fatalf("SyncMissingProtos: %v", err)
	}
	if len(synced) != 3 {
		t.Fatalf("synced = %v, want auth+task+web", synced)
	}
	seen := map[string]bool{}
	for _, app := range synced {
		seen[app] = true
	}
	if !seen["auth"] || !seen["task"] || !seen["web"] {
		t.Fatalf("synced = %v, want auth+task+web", synced)
	}

	authBody, err := os.ReadFile(filepath.Join(root, "api", "auth", "proto", "auth.proto"))
	if err != nil || string(authBody) != "body-auth" {
		t.Fatalf("auth proto = %q err=%v", authBody, err)
	}
	baseBody, err := os.ReadFile(filepath.Join(baseDst, "base.proto"))
	if err != nil || string(baseBody) != "keep-base" {
		t.Fatalf("base proto should be unchanged, got %q err=%v", baseBody, err)
	}
}

func TestSyncMissingProtosSkipsPathTraversalApps(t *testing.T) {
	root := t.TempDir()
	distRoot := filepath.Join(root, "dist")
	if err := os.MkdirAll(distRoot, 0o755); err != nil {
		t.Fatalf("mkdir dist: %v", err)
	}

	synced, err := SyncMissingProtos(distRoot, []string{"../etc", "foo/bar", `foo\bar`, "okapp"})
	if err != nil {
		t.Fatalf("SyncMissingProtos: %v", err)
	}
	if len(synced) != 1 || synced[0] != "okapp" {
		t.Fatalf("synced=%v, want [okapp]", synced)
	}
	if _, err := os.Stat(filepath.Join(root, "etc")); !os.IsNotExist(err) {
		t.Fatalf("traversal app should not create paths outside generated/api layout, err=%v", err)
	}
}

func TestSyncMissingProtosCreatesEmptyDirWhenGeneratedMissing(t *testing.T) {
	root := t.TempDir()
	distRoot := filepath.Join(root, "dist")
	_ = os.MkdirAll(distRoot, 0o755)

	synced, err := SyncMissingProtos(distRoot, []string{"core"})
	if err != nil {
		t.Fatalf("SyncMissingProtos: %v", err)
	}
	if len(synced) != 1 || synced[0] != "core" {
		t.Fatalf("synced = %v", synced)
	}
	st, err := os.Stat(filepath.Join(root, "api", "core", "proto"))
	if err != nil || !st.IsDir() {
		t.Fatalf("expected empty core proto dir, err=%v", err)
	}
}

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
