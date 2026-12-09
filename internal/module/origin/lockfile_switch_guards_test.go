// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestWriteWorkspaceModulesLock_RenameFailureWhenDestIsNonEmptyDir(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "modules.lock.json")
	if err := os.Mkdir(path, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(path, "keep"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	err := writeWorkspaceModulesLock(path, &WorkspaceModulesLock{
		Modules: map[string]Binding{"auth": {ModuleName: "auth", OriginType: "local", OriginRef: "auth"}},
	})
	if err == nil || !strings.Contains(err.Error(), "replace modules lock file failed") {
		t.Fatalf("error = %v, want replace modules lock file failed", err)
	}
}

func TestWriteWorkspaceModulesLock_OverwriteExistingFile(t *testing.T) {
	t.Parallel()

	path := filepath.Join(t.TempDir(), "nested", "modules.lock.json")
	if err := writeWorkspaceModulesLock(path, &WorkspaceModulesLock{
		Modules: map[string]Binding{"a": {ModuleName: "a", OriginType: "local", OriginRef: "a"}},
	}); err != nil {
		t.Fatalf("first write: %v", err)
	}
	if err := writeWorkspaceModulesLock(path, &WorkspaceModulesLock{
		Version: ModulesLockVersion,
		Modules: map[string]Binding{"b": {ModuleName: "b", OriginType: "local", OriginRef: "b"}},
	}); err != nil {
		t.Fatalf("second write: %v", err)
	}
	lock, err := readWorkspaceModulesLock(path)
	if err != nil || lock == nil || lock.Modules["b"].ModuleName != "b" {
		t.Fatalf("lock = %#v err=%v", lock, err)
	}
	if _, ok := lock.Modules["a"]; ok {
		t.Fatal("expected previous binding replaced")
	}
}

func TestUpgradeSwitchSnapshot_RollbackRestoreParentMissing(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	backup := filepath.Join(root, "backup-mod")
	if err := os.MkdirAll(backup, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backup, "package.json"), []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	missingParent := filepath.Join(root, "gone", "modules", "auth")
	snap := &UpgradeSwitchSnapshot{
		modulePath:   missingParent,
		backupPath:   backup,
		hadModuleDir: true,
	}
	err := snap.Rollback()
	if err == nil || !strings.Contains(err.Error(), "restore previous module path") {
		t.Fatalf("Rollback = %v, want restore previous module path failure", err)
	}
}

func TestUpgradeSwitchSnapshot_CommitRemoveBackupFailure(t *testing.T) {
	t.Parallel()
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("permission-bit failure path is POSIX non-root only")
	}

	root := t.TempDir()
	backupParent := filepath.Join(root, "bak-parent")
	backup := filepath.Join(backupParent, "mod")
	if err := os.MkdirAll(backup, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backup, "x"), []byte("1"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(backupParent, 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(backupParent, 0o755) })

	snap := &UpgradeSwitchSnapshot{backupPath: backup}
	err := snap.Commit()
	if err == nil {
		// Some platforms still allow RemoveAll under 0555 parent; treat as soft skip.
		t.Skip("backup still removable under read-only parent")
	}
	if !strings.Contains(err.Error(), "remove upgrade backup path") {
		t.Fatalf("Commit = %v, want remove upgrade backup path failure", err)
	}
}

func TestReadWorkspaceModulesLock_UnreadableFile(t *testing.T) {
	t.Parallel()
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("permission-bit failure path is POSIX non-root only")
	}

	path := filepath.Join(t.TempDir(), "modules.lock.json")
	if err := os.WriteFile(path, []byte(`{"version":1,"modules":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(path, 0o644) })
	_, err := readWorkspaceModulesLock(path)
	if err == nil || !strings.Contains(err.Error(), "read modules lock file failed") {
		t.Fatalf("error = %v, want read modules lock file failed", err)
	}
}
