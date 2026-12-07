// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCoordinatorNilEnvGuards(t *testing.T) {
	t.Parallel()
	var nilCoord *Coordinator
	if _, err := nilCoord.Peek(context.Background(), "auth"); err == nil || !strings.Contains(err.Error(), "env is nil") {
		t.Fatalf("nil Peek = %v", err)
	}
	if _, err := nilCoord.Fetch(context.Background(), "auth"); err == nil || !strings.Contains(err.Error(), "env is nil") {
		t.Fatalf("nil Fetch = %v", err)
	}
	if err := nilCoord.Purge(context.Background(), "auth"); err == nil || !strings.Contains(err.Error(), "env is nil") {
		t.Fatalf("nil Purge = %v", err)
	}

	empty := &Coordinator{}
	if _, err := empty.Peek(context.Background(), "auth"); err == nil || !strings.Contains(err.Error(), "env is nil") {
		t.Fatalf("empty Peek = %v", err)
	}
}

func TestUpgradeSwitchRollbackMissingBackupIsOK(t *testing.T) {
	t.Parallel()
	modulePath := filepath.Join(t.TempDir(), "auth")
	if err := os.MkdirAll(modulePath, 0o755); err != nil {
		t.Fatal(err)
	}
	snap := &UpgradeSwitchSnapshot{
		modulePath:   modulePath,
		backupPath:   filepath.Join(t.TempDir(), "missing-backup"),
		hadModuleDir: true,
		moduleName:   "auth",
	}
	if err := snap.Rollback(); err != nil {
		t.Fatalf("Rollback missing backup: %v", err)
	}
	if _, err := os.Stat(modulePath); !os.IsNotExist(err) {
		t.Fatalf("module path should be removed, stat=%v", err)
	}
}

func TestUpgradeSwitchCommitBlankBackup(t *testing.T) {
	t.Parallel()
	if err := (*UpgradeSwitchSnapshot)(nil).Commit(); err != nil {
		t.Fatalf("nil Commit = %v", err)
	}
	if err := (&UpgradeSwitchSnapshot{}).Commit(); err != nil {
		t.Fatalf("blank backup Commit = %v", err)
	}
}
