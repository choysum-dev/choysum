// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestCoordinatorPurgeRemovesLocalModuleDir(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	modulesPath := t.TempDir()
	choysumPath := t.TempDir()
	moduleDir := filepath.Join(modulesPath, "purge-me")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(moduleDir, "marker"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{
		ModulesPath:        modulesPath,
		DefaultChoysumPath: choysumPath,
	}}
	coordinator := NewCoordinator(runtimeScope, WithLockStore(NewLockStore(WithLockStoreDefaultChoysumPath(choysumPath))))
	if err := coordinator.Purge(context.Background(), "purge-me"); err != nil {
		t.Fatalf("Purge: %v", err)
	}
	if _, err := os.Stat(moduleDir); !os.IsNotExist(err) {
		t.Fatalf("module dir should be gone, stat=%v", err)
	}
}

func TestCoordinatorFetchLocalMissing(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{
		ModulesPath:        t.TempDir(),
		DefaultChoysumPath: t.TempDir(),
	}}
	coordinator := NewCoordinator(runtimeScope, WithLockStore(NewLockStore(WithLockStoreDefaultChoysumPath(runtimeScope.cfg.DefaultChoysumPath))))
	_, err := coordinator.Fetch(context.Background(), "no-such-local-mod")
	if err == nil || !strings.Contains(err.Error(), "not found") {
		t.Fatalf("Fetch missing = %v", err)
	}
}

func TestUpgradeSwitchRollbackRestoresBinding(t *testing.T) {
	t.Parallel()
	workspaceRoot := t.TempDir()
	choysumPath := t.TempDir()
	store := NewLockStore(WithLockStoreDefaultChoysumPath(choysumPath))
	prev := Binding{ModuleName: "auth", OriginType: OriginTypeLocal, OriginRef: "auth", ResolvedVersion: "1.0.0"}
	if err := store.UpsertBinding(workspaceRoot, prev); err != nil {
		t.Fatalf("seed binding: %v", err)
	}
	modulePath := filepath.Join(t.TempDir(), "auth")
	if err := os.MkdirAll(modulePath, 0o755); err != nil {
		t.Fatal(err)
	}
	snap := &UpgradeSwitchSnapshot{
		workspaceRoot:   workspaceRoot,
		moduleName:      "auth",
		modulePath:      modulePath,
		hadModuleDir:    false,
		lockStore:       store,
		hadBinding:      true,
		previousBinding: prev,
	}
	if err := snap.Rollback(); err != nil {
		t.Fatalf("Rollback: %v", err)
	}
	got, ok, err := store.LookupBinding(workspaceRoot, "auth")
	if err != nil {
		t.Fatalf("LookupBinding: %v", err)
	}
	if !ok || got.ResolvedVersion != "1.0.0" {
		t.Fatalf("binding after rollback = %#v ok=%v", got, ok)
	}
}
