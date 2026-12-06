// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestModulesLockPathsAndNotFoundHelper(t *testing.T) {
	t.Parallel()

	if _, err := modulesLockFilePath("ws", ""); err == nil {
		t.Fatal("expected empty defaultChoysumPath error")
	}
	if _, err := modulesLockLeasePath("ws", ""); err == nil {
		t.Fatal("expected empty defaultChoysumPath error for lease")
	}

	root := t.TempDir()
	lockPath, err := modulesLockFilePath("ws", root)
	if err != nil {
		t.Fatalf("modulesLockFilePath: %v", err)
	}
	if lockPath != filepath.Join(root, "modules.lock.json") {
		t.Fatalf("lockPath=%q", lockPath)
	}
	leasePath, err := modulesLockLeasePath("ws", root)
	if err != nil {
		t.Fatalf("modulesLockLeasePath: %v", err)
	}
	if leasePath != lockPath+".lock" {
		t.Fatalf("leasePath=%q", leasePath)
	}

	if isModuleNotFoundError(nil) {
		t.Fatal("nil should not be not-found")
	}
	if !isModuleNotFoundError(os.ErrNotExist) {
		t.Fatal("ErrNotExist should be not-found")
	}
	if !isModuleNotFoundError(errors.New("module auth not found in modules path")) {
		t.Fatal("message should match")
	}
	if isModuleNotFoundError(errors.New("permission denied")) {
		t.Fatal("other errors should not match")
	}
}
