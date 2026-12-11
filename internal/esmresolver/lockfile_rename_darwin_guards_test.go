// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

//go:build darwin

package esmresolver

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestRenameFileWithBackup_ReplacesBlockedDestination(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	tmp := filepath.Join(dir, "tmp")
	if err := os.WriteFile(dest, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := exec.Command("chflags", "uchg", dest).Run(); err != nil {
		t.Fatalf("chflags uchg dest: %v", err)
	}
	t.Cleanup(func() { _ = exec.Command("chflags", "nouchg", dest).Run() })

	err := renameFileWithBackup(tmp, dest)
	if err == nil {
		t.Fatal("expected failure while destination is immutable")
	}

	if err := exec.Command("chflags", "nouchg", dest).Run(); err != nil {
		t.Fatalf("chflags nouchg dest: %v", err)
	}
	if err := renameFileWithBackup(tmp, dest); err != nil {
		t.Fatalf("rename after clearing immutable flag: %v", err)
	}
	data, err := os.ReadFile(dest)
	if err != nil || string(data) != "new" {
		t.Fatalf("dest after backup rename = %q err=%v", data, err)
	}
}
