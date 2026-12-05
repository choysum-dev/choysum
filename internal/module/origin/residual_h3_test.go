// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestWriteWorkspaceModulesLock_Residuals(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	path := filepath.Join(root, "nested", "modules.lock.json")
	if err := writeWorkspaceModulesLock(path, nil); err != nil {
		t.Fatalf("nil lock: %v", err)
	}
	got, err := readWorkspaceModulesLock(path)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if got.Version != ModulesLockVersion || got.Modules == nil || len(got.Modules) != 0 {
		t.Fatalf("nil-lock defaults = %#v", got)
	}

	// Non-nil zero-valued lock should also receive Version/Modules defaults.
	zeroPath := filepath.Join(root, "zero", "modules.lock.json")
	if err := writeWorkspaceModulesLock(zeroPath, &WorkspaceModulesLock{}); err != nil {
		t.Fatalf("zero lock: %v", err)
	}
	zeroGot, err := readWorkspaceModulesLock(zeroPath)
	if err != nil {
		t.Fatalf("read zero: %v", err)
	}
	if zeroGot.Version != ModulesLockVersion || zeroGot.Modules == nil || len(zeroGot.Modules) != 0 {
		t.Fatalf("zero-lock defaults = %#v", zeroGot)
	}

	// Parent path is a file → MkdirAll fails (deterministic; no permission races).
	blocker := filepath.Join(t.TempDir(), "not-a-dir")
	if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
		t.Fatalf("write blocker: %v", err)
	}
	if err := writeWorkspaceModulesLock(filepath.Join(blocker, "modules.lock.json"), &WorkspaceModulesLock{}); err == nil || !strings.Contains(err.Error(), "create modules lock dir failed") {
		t.Fatalf("mkdir fail = %v", err)
	}
}

func TestWithLockStoreDefaultChoysumPath_NilStore(t *testing.T) {
	t.Parallel()
	opt := WithLockStoreDefaultChoysumPath("/tmp/choysum-h3-nil")
	opt(nil) // no-op when store is nil
	store := NewLockStore(nil, opt)
	if store.defaultChoysumPath != "/tmp/choysum-h3-nil" {
		t.Fatalf("path = %q", store.defaultChoysumPath)
	}
}

func TestLockStoreReadLookup_Residuals(t *testing.T) {
	t.Parallel()

	store := NewLockStore() // empty defaultChoysumPath → path resolve fails
	if _, err := store.Read(t.TempDir()); err == nil || !strings.Contains(err.Error(), "resolve modules lock file path") {
		t.Fatalf("Read empty default: %v", err)
	}
	if _, _, err := store.LookupBinding(t.TempDir(), "  "); err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("Lookup empty name: %v", err)
	}
	if err := store.DeleteBinding(t.TempDir(), ""); err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("Delete empty name: %v", err)
	}
}

func TestUpgradeSwitchRollbackBinding_Residuals(t *testing.T) {
	t.Parallel()

	workspaceRoot := t.TempDir()
	defaultChoysumPath := t.TempDir()
	modulesPath := t.TempDir()
	modulePath := filepath.Join(modulesPath, "auth")
	if err := os.MkdirAll(modulePath, 0o755); err != nil {
		t.Fatalf("mkdir module: %v", err)
	}
	if err := os.WriteFile(filepath.Join(modulePath, "marker.txt"), []byte("old"), 0o644); err != nil {
		t.Fatalf("marker: %v", err)
	}

	store := NewLockStore(WithLockStoreDefaultChoysumPath(defaultChoysumPath))
	prev := Binding{ModuleName: "auth", OriginType: OriginTypeRegistry, OriginRef: "registry:auth@1.0.0", ResolvedVersion: "1.0.0"}
	if err := store.UpsertBinding(workspaceRoot, prev); err != nil {
		t.Fatalf("seed binding: %v", err)
	}

	backupRoot := filepath.Join(t.TempDir(), "backups")
	if err := os.MkdirAll(backupRoot, 0o755); err != nil {
		t.Fatalf("backup root: %v", err)
	}
	backupPath := filepath.Join(backupRoot, "auth.bak")
	if err := os.Rename(modulePath, backupPath); err != nil {
		t.Fatalf("rename to backup: %v", err)
	}
	// Simulate switched tree that Rollback should remove then restore.
	if err := os.MkdirAll(modulePath, 0o755); err != nil {
		t.Fatalf("switched module: %v", err)
	}
	if err := os.WriteFile(filepath.Join(modulePath, "new.txt"), []byte("new"), 0o644); err != nil {
		t.Fatalf("new marker: %v", err)
	}
	if err := store.UpsertBinding(workspaceRoot, Binding{ModuleName: "auth", OriginType: OriginTypeRegistry, OriginRef: "registry:auth@2.0.0", ResolvedVersion: "2.0.0"}); err != nil {
		t.Fatalf("switch binding: %v", err)
	}

	snap := &UpgradeSwitchSnapshot{
		workspaceRoot:   workspaceRoot,
		moduleName:      "auth",
		modulePath:      modulePath,
		backupPath:      backupPath,
		hadModuleDir:    true,
		lockStore:       store,
		hadBinding:      true,
		previousBinding: prev,
	}
	if err := snap.Rollback(); err != nil {
		t.Fatalf("Rollback hadBinding: %v", err)
	}
	if _, err := os.Stat(filepath.Join(modulePath, "marker.txt")); err != nil {
		t.Fatalf("restored marker: %v", err)
	}
	got, ok, err := store.LookupBinding(workspaceRoot, "auth")
	if err != nil || !ok {
		t.Fatalf("restored binding lookup ok=%v err=%v", ok, err)
	}
	if got.ModuleName != prev.ModuleName || got.OriginType != prev.OriginType || got.OriginRef != prev.OriginRef || got.ResolvedVersion != prev.ResolvedVersion {
		t.Fatalf("restored binding = %#v, want content %#v", got, prev)
	}

	// No prior binding → DeleteBinding on rollback.
	module2 := filepath.Join(modulesPath, "demo")
	if err := os.MkdirAll(module2, 0o755); err != nil {
		t.Fatalf("demo module: %v", err)
	}
	if err := store.UpsertBinding(workspaceRoot, Binding{ModuleName: "demo", OriginType: OriginTypeRegistry, OriginRef: "registry:demo@1.0.0", ResolvedVersion: "1.0.0"}); err != nil {
		t.Fatalf("demo binding: %v", err)
	}
	snap2 := &UpgradeSwitchSnapshot{
		workspaceRoot: workspaceRoot,
		moduleName:    "demo",
		modulePath:    module2,
		lockStore:     store,
		hadBinding:    false,
	}
	if err := snap2.Rollback(); err != nil {
		t.Fatalf("Rollback noBinding: %v", err)
	}
	if _, ok, err := store.LookupBinding(workspaceRoot, "demo"); err != nil || ok {
		t.Fatalf("demo binding should be deleted, ok=%v err=%v", ok, err)
	}
}

func TestPrepareUpgradeSwitch_Residuals(t *testing.T) {
	t.Parallel()

	parsed := ParsedInput{Kind: InputKindRegistry, ModuleName: "auth", Version: "latest"}
	modulesPath := t.TempDir()
	defaultChoysumPath := t.TempDir()
	workspaceRoot := t.TempDir()

	// Module path exists as a file → not a directory.
	moduleFile := filepath.Join(modulesPath, "auth")
	if err := os.WriteFile(moduleFile, []byte("x"), 0o644); err != nil {
		t.Fatalf("module file: %v", err)
	}
	if _, err := PrepareUpgradeSwitch(nil, upgradeSwitchStubCoordinator{}, workspaceRoot, modulesPath, "", defaultChoysumPath, parsed, "auth", ""); err == nil || !strings.Contains(err.Error(), "is not a directory") {
		t.Fatalf("file module path: %v", err)
	}

	// Empty tmpPath falls back to defaultChoysumPath/tmp; fetch failure rolls back with empty opid.
	_ = os.Remove(moduleFile)
	if err := os.MkdirAll(moduleFile, 0o755); err != nil {
		t.Fatalf("module dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(moduleFile, "keep.txt"), []byte("keep"), 0o644); err != nil {
		t.Fatalf("keep: %v", err)
	}
	wantBackupRoot := filepath.Join(defaultChoysumPath, "tmp", "upgrade-origin-backups")
	var sawBackupUnderFallback bool
	_, err := PrepareUpgradeSwitch(
		nil,
		upgradeSwitchStubCoordinator{fetchFn: func(context.Context, string) (*meta.Module, error) {
			entries, listErr := os.ReadDir(wantBackupRoot)
			if listErr == nil {
				for _, e := range entries {
					if strings.HasPrefix(e.Name(), "auth.") {
						sawBackupUnderFallback = true
						break
					}
				}
			}
			return nil, errors.New("boom")
		}},
		workspaceRoot,
		modulesPath,
		"  ",
		defaultChoysumPath,
		parsed,
		"auth",
		"",
	)
	if err == nil || !strings.Contains(err.Error(), "switch module origin binding for upgrade auth failed") {
		t.Fatalf("fetch fail: %v", err)
	}
	if !sawBackupUnderFallback {
		t.Fatalf("expected backup under %s before fetch failure", wantBackupRoot)
	}
	if _, statErr := os.Stat(filepath.Join(moduleFile, "keep.txt")); statErr != nil {
		t.Fatalf("keep.txt should be restored: %v", statErr)
	}

	// LookupBinding fails when defaultChoysumPath is invalid root "/".
	if _, err := PrepareUpgradeSwitch(context.Background(), upgradeSwitchStubCoordinator{}, workspaceRoot, t.TempDir(), t.TempDir(), string(filepath.Separator), parsed, "auth", ""); err == nil {
		t.Fatal("expected lookup failure for root defaultChoysumPath")
	}
}
