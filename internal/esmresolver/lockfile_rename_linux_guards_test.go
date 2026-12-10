// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

//go:build linux

package esmresolver

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestRenameFileWithBackup_ClearsImmutableDestinationOnLinux(t *testing.T) {
	if _, err := exec.LookPath("chattr"); err != nil {
		t.Skip("chattr not available")
	}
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
	if out, err := exec.Command("chattr", "+i", dest).CombinedOutput(); err != nil {
		t.Skipf("chattr +i unsupported: %v (%s)", err, out)
	}
	t.Cleanup(func() { _ = exec.Command("chattr", "-i", dest).Run() })

	if err := renameFileWithBackup(tmp, dest); err == nil {
		t.Fatal("expected failure while destination is immutable")
	}
	if err := exec.Command("chattr", "-i", dest).Run(); err != nil {
		t.Fatalf("chattr -i dest: %v", err)
	}
	if err := renameFileWithBackup(tmp, dest); err != nil {
		t.Fatalf("rename after clearing immutable flag: %v", err)
	}
	data, err := os.ReadFile(dest)
	if err != nil || string(data) != "new" {
		t.Fatalf("dest after rename = %q err=%v", data, err)
	}
}
