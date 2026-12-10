// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/origin/contract"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func restoreOriginParseHooks(t *testing.T) {
	t.Helper()
	origParse := parseInputFn
	origPkg := parsePackageJSONToModuleFn
	origRead := osReadFileFn
	t.Cleanup(func() {
		parseInputFn = origParse
		parsePackageJSONToModuleFn = origPkg
		osReadFileFn = origRead
	})
}

func TestCoordinatorUnsupportedInputKindBranches(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginParseHooks(t)
	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{
		ModulesPath: t.TempDir(), DefaultChoysumPath: t.TempDir(),
	}}
	coordinator := NewCoordinator(runtimeScope, WithLockStore(NewLockStore(WithLockStoreDefaultChoysumPath(runtimeScope.cfg.DefaultChoysumPath))))
	parseInputFn = func(string) (ParsedInput, error) {
		return ParsedInput{Kind: InputKind("bogus"), LocalName: "x"}, nil
	}
	if _, err := coordinator.Peek(context.Background(), "x"); err == nil || !strings.Contains(err.Error(), "unsupported origin input kind") {
		t.Fatalf("Peek unsupported = %v", err)
	}
	if _, err := coordinator.Fetch(context.Background(), "x"); err == nil || !strings.Contains(err.Error(), "unsupported origin input kind") {
		t.Fatalf("Fetch unsupported = %v", err)
	}
}

func TestPeekLocalModuleEmptyResultAndEntryPointsError(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginParseHooks(t)
	modulesPath := t.TempDir()
	coordinator := &Coordinator{runtimeScope: &sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath}}}
	writeSourceTestPackageJSON(t, modulesPath, "demo", &meta.Module{Name: "demo", ApplicationStr: "demo", Version: "v1.0.0"})
	parsePackageJSONToModuleFn = func([]byte, string, map[string]string) (*contract.PackageToModuleResult, error) {
		return &contract.PackageToModuleResult{}, nil
	}
	if _, err := coordinator.peekLocalModule("demo"); err == nil || !strings.Contains(err.Error(), "empty module result") {
		t.Fatalf("empty module result = %v", err)
	}

	parsePackageJSONToModuleFn = contract.ParsePackageJSONToModule
	writeSourceTestPackageJSON(t, modulesPath, "bad-entry", &meta.Module{Name: "bad-entry", ApplicationStr: "bad-entry", Version: "v1.0.0"})
	modDir := filepath.Join(modulesPath, "bad-entry")
	raw, err := os.ReadFile(filepath.Join(modDir, "package.json"))
	if err != nil {
		t.Fatal(err)
	}
	var payload map[string]any
	if err := json.Unmarshal(raw, &payload); err != nil {
		t.Fatal(err)
	}
	choysum := payload["choysum"].(map[string]any)
	choysum["entryPoints"] = map[string]string{"web": "web/index.ts"}
	payload["choysum"] = choysum
	fixed, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(modDir, "package.json"), fixed, 0o644); err != nil {
		t.Fatal(err)
	}
	if mod, err := coordinator.peekLocalModule("bad-entry"); err != nil || mod == nil {
		t.Fatalf("valid peek = %#v err=%v", mod, err)
	}

	if err := os.WriteFile(filepath.Join(modDir, "package.json"), []byte(`not-json`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := coordinator.peekLocalModule("bad-entry"); err == nil || !strings.Contains(err.Error(), "parse package.json") {
		t.Fatalf("parse error = %v", err)
	}
}

func TestPeekLocalNonNotExistError(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginParseHooks(t)
	modulesPath := t.TempDir()
	coordinator := NewCoordinator(&sourceTestScope{ctx: context.Background(), cfg: &config.Config{
		ModulesPath: modulesPath, DefaultChoysumPath: t.TempDir(),
	}}, WithLockStore(NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir()))))

	osReadFileFn = func(string) ([]byte, error) { return nil, errors.New("read blocked") }
	writeSourceTestPackageJSON(t, modulesPath, "demo", &meta.Module{Name: "demo", ApplicationStr: "demo", Version: "v1.0.0"})
	if _, err := coordinator.Peek(context.Background(), "demo"); err == nil || !strings.Contains(err.Error(), "read blocked") {
		t.Fatalf("Peek read error = %v", err)
	}
}

func TestLockStoreUpsertAndDeleteGuards(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	choysumPath := t.TempDir()
	store := NewLockStore(WithLockStoreDefaultChoysumPath(choysumPath))
	binding := Binding{ModuleName: "auth", OriginType: OriginTypeLocal, OriginRef: "auth"}
	if err := store.UpsertBinding(workspaceRoot, binding); err != nil {
		t.Fatalf("first upsert: %v", err)
	}
	if err := store.UpsertBinding(workspaceRoot, binding); err != nil {
		t.Fatalf("idempotent upsert: %v", err)
	}
	if err := store.DeleteBinding(workspaceRoot, "missing"); err != nil {
		t.Fatalf("delete missing: %v", err)
	}
	if err := store.UpsertBinding(workspaceRoot, Binding{}); err == nil || !strings.Contains(err.Error(), "moduleName is empty") {
		t.Fatalf("empty upsert = %v", err)
	}
	if err := store.DeleteBinding(workspaceRoot, "  "); err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("empty delete = %v", err)
	}
}

func TestPrepareUpgradeSwitchStatOtherError(t *testing.T) {
	restoreOriginCoverageHooks(t)
	t.Setenv("HOME", t.TempDir())
	modulesPath := t.TempDir()
	modulePath := filepath.Join(modulesPath, "auth")
	if err := os.WriteFile(modulePath, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	osStatFn = func(string) (os.FileInfo, error) { return nil, errors.New("stat boom") }
	_, err := PrepareUpgradeSwitch(context.Background(), upgradeSwitchStubCoordinator{}, t.TempDir(), modulesPath, t.TempDir(), t.TempDir(),
		ParsedInput{Kind: InputKindRegistry, ModuleName: "auth"}, "auth", "op")
	if err == nil || !strings.Contains(err.Error(), "stat module path") {
		t.Fatalf("stat error = %v", err)
	}
}

func TestUpgradeSwitchRollbackDeleteBindingPath(t *testing.T) {
	t.Parallel()
	workspaceRoot := t.TempDir()
	choysumPath := t.TempDir()
	store := NewLockStore(WithLockStoreDefaultChoysumPath(choysumPath))
	snap := &UpgradeSwitchSnapshot{
		workspaceRoot: workspaceRoot,
		moduleName:    "auth",
		modulePath:    filepath.Join(t.TempDir(), "auth"),
		lockStore:     store,
		hadBinding:    false,
	}
	if err := snap.Rollback(); err != nil {
		t.Fatalf("rollback delete binding: %v", err)
	}
}

func TestAcquireModulesLockLeaseUnknownOwnerAndEmptyOperation(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginCoverageHooks(t)
	osHostnameFn = func() (string, error) { return "", nil }
	release, err := AcquireModulesLockLease(t.TempDir(), "  ", t.TempDir())
	if err != nil {
		t.Fatalf("acquire: %v", err)
	}
	t.Cleanup(func() { _ = release() })
}
