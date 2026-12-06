// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package extract

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCollectVueSkipsBlankScript(t *testing.T) {
	content := "<script>  \n</script>\n<template><p>Hello</p></template>\n"
	terms, issues := CollectVue(CollectOptions{ModuleName: "web", RelPath: "views/Hello.vue"}, content)
	if len(issues) != 0 {
		t.Fatalf("issues = %#v", issues)
	}
	if len(terms) != 0 {
		t.Fatalf("terms = %#v", terms)
	}
	if templateInnerHTML(nil) != "" {
		t.Fatal("nil template rendered")
	}
}

func TestExtractModuleNameWalkAndPotGuards(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "missing")
	if _, err := ExtractModule(missing, "", nil, false); err == nil {
		t.Fatal("missing module root returned nil error")
	}

	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "notes.txt"), []byte("no"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "types.d.ts"), []byte("export {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	result, err := ExtractModule(root, "", nil, false)
	if err != nil {
		t.Fatal(err)
	}
	if result.ModuleName != filepath.Base(root) {
		t.Fatalf("module name = %q", result.ModuleName)
	}
	if len(result.Terms) != 0 {
		t.Fatalf("terms = %#v", result.Terms)
	}

	i18nDir := filepath.Join(root, "i18n")
	potPath := filepath.Join(i18nDir, result.ModuleName+".pot")
	if err := os.MkdirAll(potPath, 0o755); err != nil {
		t.Fatal(err)
	}
	_, err = ExtractModule(root, result.ModuleName, nil, true)
	if err == nil || !strings.Contains(err.Error(), "create pot") {
		t.Fatalf("pot create = %v", err)
	}

	blocker := filepath.Join(t.TempDir(), "not-a-dir")
	if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err = LoadPathAliasFromModulesTsconfig(filepath.Join(blocker, "modules"))
	if err == nil || os.IsNotExist(err) {
		t.Fatalf("tsconfig stat = %v", err)
	}
}

func TestExtractModuleReadAndMkdirErrors(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("mode 000/0555 does not block root")
	}
	root := t.TempDir()
	src := filepath.Join(root, "app.ts")
	if err := os.WriteFile(src, []byte("export const n = 1\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(src, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(src, 0o644) })
	if _, readErr := os.ReadFile(src); readErr == nil {
		t.Skip("filesystem ignores mode 000; unreadable-source path not exercised")
	}
	if _, err := ExtractModule(root, "app", nil, false); err == nil {
		t.Fatal("unreadable source returned nil error")
	}

	writable := t.TempDir()
	if err := os.WriteFile(filepath.Join(writable, "notes.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(writable, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(writable, 0o755) })
	if mkErr := os.Mkdir(filepath.Join(writable, "probe"), 0o755); mkErr == nil {
		t.Skip("filesystem ignores mode 0555; mkdir error path not exercised")
	}
	_, err := ExtractModule(writable, "app", nil, true)
	if err == nil || !strings.Contains(err.Error(), "create i18n dir") {
		t.Fatalf("mkdir = %v", err)
	}
}
