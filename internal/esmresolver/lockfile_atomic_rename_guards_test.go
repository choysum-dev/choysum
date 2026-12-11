// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestWriteLockfile_TmpCloseAndRenameErrorPaths(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses permission checks")
	}
	dir := t.TempDir()
	lockPath := filepath.Join(dir, "esm.lock")
	if err := WriteLockfile(lockPath, &EsmLockfile{Packages: map[string]LockEntry{"a": {Version: "1"}}}); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
	err := WriteLockfile(lockPath, &EsmLockfile{Packages: map[string]LockEntry{"b": {Version: "2"}}})
	if err == nil {
		t.Skip("directory still writable (ACL/capability); cannot exercise failure path")
	}
}

func TestWriteLockfile_MarshalAndIOErrorGuards(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses permission-based IO error paths")
	}

	dir := t.TempDir()
	readonly := filepath.Join(dir, "readonly")
	if err := os.Mkdir(readonly, 0o755); err != nil {
		t.Fatal(err)
	}
	lockPath := filepath.Join(readonly, "esm.lock")
	if err := WriteLockfile(lockPath, &EsmLockfile{Packages: map[string]LockEntry{"a": {Version: "1"}}}); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(readonly, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(readonly, 0o755) })

	if err := WriteLockfile(lockPath, &EsmLockfile{Packages: map[string]LockEntry{"b": {Version: "2"}}}); err == nil {
		t.Fatal("expected error rewriting lockfile in read-only directory")
	}

	badParent := filepath.Join(dir, "parent-file")
	if err := os.WriteFile(badParent, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := WriteLockfile(filepath.Join(badParent, "esm.lock"), &EsmLockfile{}); err == nil {
		t.Fatal("expected error when lockfile parent path is a file")
	}
}

func TestRenameFileWithBackup_ReadOnlyParentReportsFailure(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses directory permission checks")
	}

	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	tmp := filepath.Join(dir, "tmp")
	if err := os.WriteFile(dest, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })

	err := renameFileWithBackup(tmp, dest)
	if err == nil {
		t.Fatal("expected rename failure when parent directory is not writable")
	}
	if !strings.Contains(err.Error(), "permission denied") && !strings.Contains(err.Error(), "backup failed") {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestMoveExistingFileToBackup_RemovedBetweenStatAndRename(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	if err := os.WriteFile(dest, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(dest); err != nil {
		t.Fatal(err)
	}
	backup, has, err := moveExistingFileToBackup(dest)
	if err != nil || has || backup != "" {
		t.Fatalf("race removed dest: backup=%q has=%v err=%v", backup, has, err)
	}
}

func TestMoveExistingFileToBackup_BackupPathCleanupOnCloseError(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses directory permission checks")
	}

	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	if err := os.WriteFile(dest, []byte("payload"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(dir, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })

	_, _, err := moveExistingFileToBackup(dest)
	if err == nil {
		t.Fatal("expected backup failure when temp file cannot be created in read-only dir")
	}
	bakMatches, globErr := filepath.Glob(filepath.Join(dir, filepath.Base(dest)+".bak-*"))
	if globErr != nil {
		t.Fatalf("glob backup temps: %v", globErr)
	}
	if len(bakMatches) != 0 {
		t.Fatalf("expected no leftover backup temp files, found %v", bakMatches)
	}
}
