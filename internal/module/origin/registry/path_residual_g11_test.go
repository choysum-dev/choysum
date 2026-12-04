// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package registry

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestIsUnsafeTarPathAndSafeJoin(t *testing.T) {
	t.Parallel()

	if !isUnsafeTarPath("") {
		t.Fatal("empty should be unsafe")
	}
	if !isUnsafeTarPath(filepath.Join(string(filepath.Separator), "etc", "passwd")) {
		t.Fatal("absolute should be unsafe")
	}
	if !isUnsafeTarPath(filepath.Join("..", "escape")) {
		t.Fatal("parent escape should be unsafe")
	}
	if !isUnsafeTarPath("..") {
		t.Fatal(".. should be unsafe")
	}
	if isUnsafeTarPath(".") {
		t.Fatal(". should be safe")
	}
	if isUnsafeTarPath(filepath.Join("pkg", "index.js")) {
		t.Fatal("relative nested should be safe")
	}

	base := t.TempDir()
	if _, err := safeJoin(base, ""); err == nil || !strings.Contains(err.Error(), "unsafe tar path") {
		t.Fatalf("safeJoin empty: %v", err)
	}
	got, err := safeJoin(base, filepath.Join("a", "b.txt"))
	if err != nil {
		t.Fatalf("safeJoin: %v", err)
	}
	if got != filepath.Join(base, "a", "b.txt") {
		t.Fatalf("joined=%q", got)
	}
	if _, err := safeJoin(base, filepath.Join("..", "x")); err == nil {
		t.Fatal("expected escape error")
	}
}
