// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

var errOriginCoverage = errors.New("origin coverage guard")

func restoreOriginCoverageHooks(t *testing.T) {
	t.Helper()
	orig := struct {
		getwd, abs, stat, mkdir, open, rename, remove, create func()
		marshalLease, marshalLock                             func()
	}{}
	// store originals
	gwd, abs, stat, mkdir, open, rename, remove, create := osGetwdFn, filepathAbsFn, osStatFn, osMkdirAllFn, osOpenFileFn, osRenameFn, osRemoveAllFn, osCreateTempFn
	ml, mlock := jsonMarshalLeaseFn, jsonMarshalIndentLockFn
	choysumDir := workspaceChoysumDirFn
	readFile := osReadFileFn
	lockAttempts := modulesLockAcquireAttempts
	writeTemp := writeModulesLockTempBytesFn
	closeTemp := closeModulesLockTempFileFn
	t.Cleanup(func() {
		osGetwdFn, filepathAbsFn, osStatFn, osMkdirAllFn, osOpenFileFn, osRenameFn, osRemoveAllFn, osCreateTempFn = gwd, abs, stat, mkdir, open, rename, remove, create
		jsonMarshalLeaseFn, jsonMarshalIndentLockFn = ml, mlock
		workspaceChoysumDirFn = choysumDir
		osReadFileFn = readFile
		modulesLockAcquireAttempts = lockAttempts
		writeModulesLockTempBytesFn = writeTemp
		closeModulesLockTempFileFn = closeTemp
	})
	_ = orig
}

func TestWorkspaceRootFallsBackToDotOnGetwdError(t *testing.T) {
	restoreOriginCoverageHooks(t)
	osGetwdFn = func() (string, error) { return "", errOriginCoverage }
	runtimeScope := &originPathsScope{ctx: context.Background(), input: originPathsInput{}}
	if got := WorkspaceRoot(runtimeScope); got != "." {
		t.Fatalf("WorkspaceRoot() = %q, want .", got)
	}
}

func TestPeekLocalModuleStatAndParseFailures(t *testing.T) {
	t.Parallel()
	modulesPath := t.TempDir()
	coordinator := &Coordinator{runtimeScope: &sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath}}}

	if _, err := coordinator.peekLocalModule(""); err == nil {
		t.Fatal("expected empty name error")
	}

	moduleDir := filepath.Join(modulesPath, "bad-stat")
	if err := os.WriteFile(moduleDir, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := coordinator.peekLocalModule("bad-stat"); err == nil || !strings.Contains(err.Error(), "stat local module") {
		t.Fatalf("stat error = %v", err)
	}

	emptyJSON := filepath.Join(modulesPath, "empty-json")
	if err := os.MkdirAll(emptyJSON, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(emptyJSON, "package.json"), []byte(`{"name":"@x/y","version":"1.0.0"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := coordinator.peekLocalModule("empty-json"); err == nil {
		t.Fatal("expected parse/apply failure for minimal package without choysum moduleName")
	}
}

func TestCoordinatorPeekFetchUnsupportedAndPurgeRegistry(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DefaultChoysumPath: t.TempDir()}}
	coordinator := NewCoordinator(runtimeScope, WithLockStore(NewLockStore(WithLockStoreDefaultChoysumPath(runtimeScope.cfg.DefaultChoysumPath))))

	if _, err := coordinator.Peek(context.Background(), "://bad"); err == nil {
		t.Fatal("expected parse error")
	}
	if _, err := coordinator.Fetch(context.Background(), "://bad"); err == nil {
		t.Fatal("expected parse error")
	}
	if err := coordinator.Purge(context.Background(), "auth@v1.0.0"); err == nil || !strings.Contains(err.Error(), "purge accepts local module name only") {
		t.Fatalf("Purge registry = %v", err)
	}
}

func TestCoordinatorPeekLocalRegistryFallback(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DefaultChoysumPath: t.TempDir()}}
	provider := &fakeRegistryProvider{
		peekFn: func(context.Context, string, string, string, string) (*meta.Module, error) {
			return &meta.Module{Name: "auth", Version: "v1.0.0"}, nil
		},
	}
	coordinator := NewCoordinator(runtimeScope, WithRegistryProvider(provider), WithLockStore(NewLockStore(WithLockStoreDefaultChoysumPath(runtimeScope.cfg.DefaultChoysumPath))))
	mod, err := coordinator.Peek(context.Background(), "auth")
	if err != nil || mod == nil || mod.Name != "auth" {
		t.Fatalf("Peek fallback = %#v err=%v", mod, err)
	}
}

func TestCoordinatorFetchLocalFallbackFailure(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DefaultChoysumPath: t.TempDir()}}
	provider := &fakeRegistryProvider{
		fetchFn: func(context.Context, string, string, string, string) (*meta.Module, error) {
			return nil, errOriginCoverage
		},
	}
	coordinator := NewCoordinator(runtimeScope, WithRegistryProvider(provider), WithLockStore(NewLockStore(WithLockStoreDefaultChoysumPath(runtimeScope.cfg.DefaultChoysumPath))))
	_, err := coordinator.Fetch(context.Background(), "missing-local")
	if err == nil || !strings.Contains(err.Error(), "registry fallback failed") {
		t.Fatalf("Fetch fallback err = %v", err)
	}
}

func TestResolveLocalUpsertBindingError(t *testing.T) {
	restoreOriginCoverageHooks(t)
	t.Setenv("HOME", t.TempDir())
	modulesPath := t.TempDir()
	choysumPath := t.TempDir()
	writeSourceTestPackageJSON(t, modulesPath, "auth", &meta.Module{Name: "auth", ApplicationStr: "auth", Version: "v1.0.0"})
	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath, DefaultChoysumPath: choysumPath}}
	store := NewLockStore(WithLockStoreDefaultChoysumPath(choysumPath))
	coordinator := NewCoordinator(runtimeScope, WithLockStore(store))
	osMkdirAllFn = func(string, os.FileMode) error { return errOriginCoverage }
	_, err := coordinator.resolveLocal(context.Background(), ParsedInput{Kind: InputKindLocal, LocalName: "auth"})
	if err == nil {
		t.Fatal("expected upsert binding failure")
	}
}

func TestAcquireModulesLockLeaseMkdirAndMarshalFailures(t *testing.T) {
	restoreOriginCoverageHooks(t)
	root := t.TempDir()
	choysum := filepath.Join(root, ".choysum")
	osMkdirAllFn = func(string, os.FileMode) error { return errOriginCoverage }
	if _, err := AcquireModulesLockLease("ws", "op", choysum); err == nil || !strings.Contains(err.Error(), "create workspace .choysum dir") {
		t.Fatalf("mkdir error = %v", err)
	}
	osMkdirAllFn = os.MkdirAll
	jsonMarshalLeaseFn = func(ModulesLockLease) ([]byte, error) { return nil, errOriginCoverage }
	if _, err := AcquireModulesLockLease("ws", "op", choysum); err == nil {
		t.Fatal("expected marshal failure")
	}
}

func TestWriteWorkspaceModulesLockHookFailures(t *testing.T) {
	restoreOriginCoverageHooks(t)
	path := filepath.Join(t.TempDir(), "modules.lock.json")
	jsonMarshalIndentLockFn = func(*WorkspaceModulesLock) ([]byte, error) { return nil, errOriginCoverage }
	if err := writeWorkspaceModulesLock(path, newWorkspaceModulesLock()); err == nil || !strings.Contains(err.Error(), "encode modules lock file failed") {
		t.Fatalf("marshal lock = %v", err)
	}
	jsonMarshalIndentLockFn = func(lock *WorkspaceModulesLock) ([]byte, error) {
		return json.MarshalIndent(lock, "", "  ")
	}
	osCreateTempFn = func(string, string) (*os.File, error) { return nil, errOriginCoverage }
	if err := writeWorkspaceModulesLock(path, newWorkspaceModulesLock()); err == nil || !strings.Contains(err.Error(), "create modules lock temp file failed") {
		t.Fatalf("createtemp = %v", err)
	}
}

func TestPrepareUpgradeSwitchRegistryPaths(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	modulesPath := t.TempDir()
	choysumPath := t.TempDir()
	coordinator := NewCoordinator(&sourceTestScope{ctx: context.Background(), cfg: &config.Config{
		ModulesPath: modulesPath, DefaultChoysumPath: choysumPath,
	}}, WithLockStore(NewLockStore(WithLockStoreDefaultChoysumPath(choysumPath))))

	if snap, err := PrepareUpgradeSwitch(context.Background(), coordinator, workspaceRoot, modulesPath, "", choysumPath, ParsedInput{Kind: InputKindLocal}, "auth", "op"); err != nil || snap != nil {
		t.Fatalf("local upgrade = snap %#v err %v", snap, err)
	}

	moduleFile := filepath.Join(modulesPath, "auth")
	if err := os.WriteFile(moduleFile, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := PrepareUpgradeSwitch(context.Background(), coordinator, workspaceRoot, modulesPath, "", choysumPath, ParsedInput{Kind: InputKindRegistry, ModuleName: "auth"}, "auth", "op")
	if err == nil || !strings.Contains(err.Error(), "is not a directory") {
		t.Fatalf("non-dir module path = %v", err)
	}
}

func TestCoordinatorRegistryProviderNilOnResolve(t *testing.T) {
	coordinator := &Coordinator{runtimeScope: &sourceTestScope{ctx: context.Background(), cfg: &config.Config{DefaultChoysumPath: t.TempDir()}}, lockStore: NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir()))}
	_, err := coordinator.resolveRegistry(context.Background(), ParsedInput{Kind: InputKindRegistry, ModuleName: "auth"})
	if err == nil || !strings.Contains(err.Error(), "registry provider is nil") {
		t.Fatalf("err = %v", err)
	}
}

func TestResolveRegistrySourceCacheHit(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	server := startCoordinatorCatalogServer(t, "@acme/pkg", "https://registry.npmjs.org", "")
	t.Cleanup(server.Close)
	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{
		ModulesPath: t.TempDir(), DefaultChoysumPath: t.TempDir(), ModuleCatalogIndexURL: server.URL + "/v1/index.json",
	}}
	coordinator := NewCoordinator(runtimeScope, WithRegistryProvider(&fakeRegistryProvider{}), WithLockStore(NewLockStore(WithLockStoreDefaultChoysumPath(runtimeScope.cfg.DefaultChoysumPath))))
	parsed := ParsedInput{Kind: InputKindRegistry, ModuleName: "auth", Version: "v2.0.0"}
	if _, err := coordinator.resolveRegistrySource(context.Background(), parsed); err != nil {
		t.Fatal(err)
	}
	if _, err := coordinator.resolveRegistrySource(context.Background(), parsed); err != nil {
		t.Fatal(err)
	}
}

// Ensure coordinator env uses scopetest transactor path in guard tests that touch scope.
func TestCoverageGuardScopeTransactor(t *testing.T) {
	t.Parallel()
	rs := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir()}}
	if rs.Transactor() == nil {
		t.Fatal("expected transactor")
	}
	_ = scopetest.NewPassthroughTransactor(rs)
	_ = scope.FactoryInput(nil)
	_ = io.Discard
}
