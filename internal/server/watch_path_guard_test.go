// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveWatchPathReportsUnreadableParent(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("mode 000 does not block root")
	}
	root := t.TempDir()
	blocked := filepath.Join(root, "secret")
	if err := os.Mkdir(blocked, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(blocked, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(blocked, 0o755) })
	_, err := resolveWatchPath(filepath.Join(blocked, "missing.ts"))
	if err == nil {
		t.Fatal("unreadable parent returned nil error")
	}
}
