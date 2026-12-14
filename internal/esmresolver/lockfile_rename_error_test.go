// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestMoveExistingFileToBackup_RenameNonNotExistError(t *testing.T) {
	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	if err := os.WriteFile(dest, []byte("payload"), 0o644); err != nil {
		t.Fatal(err)
	}

	oldRename := osRenameEsmFn
	t.Cleanup(func() { osRenameEsmFn = oldRename })
	osRenameEsmFn = func(oldpath, newpath string) error {
		if oldpath == dest {
			return errors.New("rename dest to backup denied")
		}
		return oldRename(oldpath, newpath)
	}

	backup, has, err := moveExistingFileToBackup(dest)
	if err == nil || has || backup != "" {
		t.Fatalf("backup=%q has=%v err=%v", backup, has, err)
	}
	if !strings.Contains(err.Error(), "rename dest to backup denied") {
		t.Fatalf("err = %v", err)
	}
}
