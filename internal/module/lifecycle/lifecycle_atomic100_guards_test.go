// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/artifact/pipeline"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	statepkg "github.com/choysum-dev/choysum/pkg/state"
)

func TestModuleManagerInstallEmptyNameFastFail(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	locker := &moduleIndexSyncTestLocker{}
	manager := NewModuleManager(runtimeScope, nil, WithLockerFactory(func(scope.Scope) statepkg.Locker { return locker }))
	manager.bootstrapOnce.Do(func() {})
	err := manager.Install(context.Background(), "  ")
	if err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("Install() error = %v", err)
	}
	if locker.acquired != 1 {
		t.Fatalf("locker acquired = %d, want 1", locker.acquired)
	}
}

func TestModuleManagerGenerateAppToDirsCanceled(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	manager.bootstrapOnce.Do(func() {})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := manager.generateAppToDirs(ctx, "crm", pipeline.ModulesAppTargets{}, t.TempDir())
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("generateAppToDirs() error = %v", err)
	}
}

func TestModuleManagerBuildBackendAppToDirCanceled(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	manager.bootstrapOnce.Do(func() {})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := manager.buildBackendAppToDir(ctx, "crm", t.TempDir())
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("buildBackendAppToDir() error = %v", err)
	}
}

func TestModuleManagerBuildGlobalWebToDirCanceled(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	manager.bootstrapOnce.Do(func() {})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	err := manager.buildGlobalWebToDir(ctx, t.TempDir())
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("buildGlobalWebToDir() error = %v", err)
	}
}

func TestResolveInstallModuleFromOriginPrefetchedCoreMigrates(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	manager.bootstrapOnce.Do(func() {})
	core := &meta.Module{Name: "core", Version: "1.0.0", Status: meta.Installed}
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{"core": core})
	mod, err := manager.resolveInstallModuleFromOrigin(ctx, "core")
	if err != nil || mod == nil || mod.Name != "core" {
		t.Fatalf("resolveInstallModuleFromOrigin() = %#v, %v", mod, err)
	}
}

func TestResolveInstallModuleFromOriginPrefetchedMissing(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	manager.bootstrapOnce.Do(func() {})
	ctx := WithPrefetchedInstallModules(context.Background(), map[string]*meta.Module{"ok": {Name: "ok"}})
	_, err := manager.resolveInstallModuleFromOrigin(ctx, "missing")
	if err == nil || !strings.Contains(err.Error(), "not prefetched") {
		t.Fatalf("err = %v", err)
	}
}

func TestModuleManagerPeekLoadRequireMeta(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)
	manager.bootstrapOnce.Do(func() {})
	if _, err := manager.Peek(context.Background(), "x"); err != nil {
		_ = err
	}
	if _, err := manager.Load("x"); err == nil {
		t.Fatal("Load missing want error")
	}
}
