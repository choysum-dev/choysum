// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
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

func TestPeekLocalModuleEntryPointsAndSemVerErrors(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginParseHooks(t)
	modulesPath := t.TempDir()
	coordinator := &Coordinator{runtimeScope: &sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath}}}

	writeSourceTestPackageJSON(t, modulesPath, "bad-ep", &meta.Module{Name: "bad-ep", ApplicationStr: "bad-ep", Version: "v1.0.0"})
	parsePackageJSONToModuleFn = func([]byte, string, map[string]string) (*contract.PackageToModuleResult, error) {
		return &contract.PackageToModuleResult{
			Module: &meta.Module{Name: "bad-ep", Version: "v1.0.0", EntryPoints: []byte(`"not-a-map"`)},
		}, nil
	}
	if _, err := coordinator.peekLocalModule("bad-ep"); err == nil || !strings.Contains(err.Error(), "error unmarshalling entry points") {
		t.Fatalf("entry points err = %v", err)
	}
	parsePackageJSONToModuleFn = contract.ParsePackageJSONToModule

	writeSourceTestPackageJSON(t, modulesPath, "bad-ver", &meta.Module{Name: "bad-ver", ApplicationStr: "bad-ver", Version: "v1.0.0"})
	parsePackageJSONToModuleFn = func([]byte, string, map[string]string) (*contract.PackageToModuleResult, error) {
		return &contract.PackageToModuleResult{Module: &meta.Module{Name: "bad-ver", Version: "not-a-semver"}}, nil
	}
	if _, err := coordinator.peekLocalModule("bad-ver"); err == nil || !strings.Contains(err.Error(), "invalid module version") {
		t.Fatalf("semver err = %v", err)
	}
}

func TestResolveRegistrySourcePreferredVersionFromLatest(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/index.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"modules": map[string]any{
				"auth": map[string]any{
					"moduleId":      "auth",
					"latestVersion": "v3.1.0",
					"package":       "@acme/auth",
				},
			},
		})
	})
	server := httptest.NewServer(mux)
	t.Cleanup(server.Close)

	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{
		ModulesPath: t.TempDir(), DefaultChoysumPath: t.TempDir(), ModuleCatalogIndexURL: server.URL + "/v1/index.json",
	}}
	coordinator := NewCoordinator(runtimeScope, WithRegistryProvider(&fakeRegistryProvider{}))
	resolved, err := coordinator.resolveRegistrySource(context.Background(), ParsedInput{Kind: InputKindRegistry, ModuleName: "auth", Version: "latest"})
	if err != nil || resolved.preferredVersion != "v3.1.0" {
		t.Fatalf("resolved = %#v err=%v", resolved, err)
	}
}

func TestCoordinatorPeekFallbackFillsModuleName(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginParseHooks(t)
	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DefaultChoysumPath: t.TempDir()}}
	provider := &fakeRegistryProvider{
		peekFn: func(context.Context, string, string, string, string) (*meta.Module, error) {
			return &meta.Module{Name: "auth", Version: "v1.0.0"}, nil
		},
	}
	coordinator := NewCoordinator(runtimeScope, WithRegistryProvider(provider), WithLockStore(NewLockStore(WithLockStoreDefaultChoysumPath(runtimeScope.cfg.DefaultChoysumPath))))
	parseInputFn = func(string) (ParsedInput, error) {
		return ParsedInput{Kind: InputKindLocal, LocalName: "auth"}, nil
	}
	mod, err := coordinator.Peek(context.Background(), "auth")
	if err != nil || mod == nil || mod.Name != "auth" {
		t.Fatalf("Peek fallback = %#v err=%v", mod, err)
	}
}

func TestCoordinatorFetchLocalLoadError(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	modulesPath := t.TempDir()
	writeSourceTestPackageJSON(t, modulesPath, "auth", &meta.Module{Name: "auth", ApplicationStr: "auth", Version: "not-semver"})
	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath, DefaultChoysumPath: t.TempDir()}}
	coordinator := NewCoordinator(runtimeScope, WithLockStore(NewLockStore(WithLockStoreDefaultChoysumPath(runtimeScope.cfg.DefaultChoysumPath))))
	_, err := coordinator.Fetch(context.Background(), "auth")
	if err == nil || !strings.Contains(err.Error(), "load local module auth failed") {
		t.Fatalf("Fetch local load err = %v", err)
	}
}

func TestCoordinatorResolveRegistryFetchAndUpsertErrors(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DefaultChoysumPath: t.TempDir()}}
	store := NewLockStore(WithLockStoreDefaultChoysumPath(runtimeScope.cfg.DefaultChoysumPath))
	coordinator := NewCoordinator(runtimeScope, WithLockStore(store), WithRegistryProvider(&fakeRegistryProvider{
		fetchFn: func(context.Context, string, string, string, string) (*meta.Module, error) {
			return nil, errors.New("fetch failed")
		},
	}))
	_, err := coordinator.resolveRegistry(context.Background(), ParsedInput{Kind: InputKindRegistry, ModuleName: "auth", Version: "v1.0.0"})
	if err == nil || !strings.Contains(err.Error(), "fetch failed") {
		t.Fatalf("fetch err = %v", err)
	}

	coordinator = NewCoordinator(runtimeScope, WithLockStore(store), WithRegistryProvider(&fakeRegistryProvider{
		fetchFn: func(context.Context, string, string, string, string) (*meta.Module, error) {
			return &meta.Module{Name: "auth", Version: "v1.0.0", Path: t.TempDir()}, nil
		},
	}))
	restoreOriginCoverageHooks(t)
	osMkdirAllFn = func(string, os.FileMode) error { return errors.New("upsert blocked") }
	_, err = coordinator.resolveRegistry(context.Background(), ParsedInput{Kind: InputKindRegistry, ModuleName: "auth", Version: "v1.0.0"})
	if err == nil {
		t.Fatal("expected upsert binding failure")
	}
}

func TestCoordinatorPurgeDeleteBindingAndRemoveErrors(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	modulesPath := t.TempDir()
	choysumPath := t.TempDir()
	runtimeScope := &sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath, DefaultChoysumPath: choysumPath}}
	store := NewLockStore(WithLockStoreDefaultChoysumPath(choysumPath))
	coordinator := NewCoordinator(runtimeScope, WithLockStore(store))

	restoreOriginCoverageHooks(t)
	workspaceChoysumDirFn = func(string, string) (string, error) { return "", errors.New("choysum dir blocked") }
	if err := coordinator.Purge(context.Background(), "auth"); err == nil {
		t.Fatal("expected delete binding error")
	}
	workspaceChoysumDirFn = workspaceChoysumDir

	moduleDir := filepath.Join(modulesPath, "purge-remove")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	restoreOriginCoverageHooks(t)
	osRemoveAllFn = func(string) error { return errors.New("remove blocked") }
	if err := coordinator.Purge(context.Background(), "purge-remove"); err == nil || !strings.Contains(err.Error(), "purge module") {
		t.Fatalf("purge remove = %v", err)
	}
}

func TestResolveLocalNonNotExistWrapsError(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginParseHooks(t)
	modulesPath := t.TempDir()
	coordinator := NewCoordinator(&sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath, DefaultChoysumPath: t.TempDir()}},
		WithLockStore(NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir()))))
	parsePackageJSONToModuleFn = contract.ParsePackageJSONToModule
	writeSourceTestPackageJSON(t, modulesPath, "auth", &meta.Module{Name: "auth", ApplicationStr: "auth", Version: "v1.0.0"})
	osReadFileFn = func(string) ([]byte, error) { return nil, errors.New("read blocked") }
	_, err := coordinator.resolveLocal(context.Background(), ParsedInput{Kind: InputKindLocal, LocalName: "auth"})
	if err == nil || !strings.Contains(err.Error(), "load local module auth failed") {
		t.Fatalf("resolveLocal = %v", err)
	}
}

func TestWriteLeaseFileExclusiveWriteFailure(t *testing.T) {
	restoreOriginCoverageHooks(t)
	_, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}
	osOpenFileFn = func(string, int, os.FileMode) (*os.File, error) { return w, nil }
	if err := writeLeaseFileExclusive(filepath.Join(t.TempDir(), "lease.lock"), ModulesLockLease{Operation: "op"}); err == nil {
		t.Fatal("expected write failure")
	}
}

func TestWriteWorkspaceModulesLockWriteAndCloseFailures(t *testing.T) {
	restoreOriginCoverageHooks(t)
	path := filepath.Join(t.TempDir(), "modules.lock.json")
	osCreateTempFn = func(dir, pattern string) (*os.File, error) {
		f, err := os.CreateTemp(dir, pattern)
		if err != nil {
			return nil, err
		}
		_ = f.Close()
		_ = os.Chmod(f.Name(), 0o444)
		t.Cleanup(func() { _ = os.Chmod(f.Name(), 0o644) })
		return os.OpenFile(f.Name(), os.O_WRONLY, 0o644)
	}
	if err := writeWorkspaceModulesLock(path, newWorkspaceModulesLock()); err == nil {
		t.Fatalf("write temp = %v", err)
	}

	osCreateTempFn = os.CreateTemp
	osRenameFn = func(string, string) error { return errors.New("rename blocked") }
	if err := writeWorkspaceModulesLock(path, newWorkspaceModulesLock()); err == nil || !strings.Contains(err.Error(), "replace modules lock file failed") {
		t.Fatalf("rename lock = %v", err)
	}
}

func TestLockStoreUpsertAndDeleteResolvePathErrors(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginCoverageHooks(t)
	store := NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir()))
	workspaceChoysumDirFn = func(string, string) (string, error) { return "", errors.New("blocked") }
	if err := store.UpsertBinding(t.TempDir(), Binding{ModuleName: "auth", OriginType: OriginTypeLocal, OriginRef: "auth"}); err == nil {
		t.Fatal("expected upsert path error")
	}
	if err := store.DeleteBinding(t.TempDir(), "auth"); err == nil {
		t.Fatal("expected delete path error")
	}
}

func TestPrepareUpgradeSwitchBackupMkdirAndRenameFailures(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginCoverageHooks(t)
	parsed := ParsedInput{Kind: InputKindRegistry, ModuleName: "auth", Version: "latest"}
	modulesPath := t.TempDir()
	modulePath := filepath.Join(modulesPath, "auth")
	if err := os.MkdirAll(modulePath, 0o755); err != nil {
		t.Fatal(err)
	}

	osMkdirAllFn = func(string, os.FileMode) error { return errors.New("mkdir backup blocked") }
	_, err := PrepareUpgradeSwitch(context.Background(), upgradeSwitchStubCoordinator{}, t.TempDir(), modulesPath, t.TempDir(), t.TempDir(), parsed, "auth", "op")
	if err == nil || !strings.Contains(err.Error(), "create upgrade backup dir") {
		t.Fatalf("mkdir backup = %v", err)
	}
	osMkdirAllFn = os.MkdirAll

	osRenameFn = func(string, string) error { return errors.New("rename blocked") }
	_, err = PrepareUpgradeSwitch(context.Background(), upgradeSwitchStubCoordinator{}, t.TempDir(), modulesPath, t.TempDir(), t.TempDir(), parsed, "auth", "op")
	if err == nil || !strings.Contains(err.Error(), "backup current module origin") {
		t.Fatalf("rename backup = %v", err)
	}
}

func TestPrepareUpgradeSwitchNormalizeTmpRootFailure(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	modulesPath := t.TempDir()
	if err := os.MkdirAll(filepath.Join(modulesPath, "auth"), 0o755); err != nil {
		t.Fatal(err)
	}
	_, err := PrepareUpgradeSwitch(context.Background(), upgradeSwitchStubCoordinator{}, t.TempDir(), modulesPath, string(filepath.Separator), t.TempDir(), ParsedInput{Kind: InputKindRegistry, ModuleName: "auth", Version: "latest"}, "auth", "op")
	if err == nil || !strings.Contains(err.Error(), "non-root") {
		t.Fatalf("normalize tmp = %v", err)
	}
}

func TestUpgradeSwitchRollbackMultipleErrors(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	choysumPath := t.TempDir()
	store := NewLockStore(WithLockStoreDefaultChoysumPath(choysumPath))
	_ = store.UpsertBinding(workspaceRoot, Binding{ModuleName: "auth", OriginType: OriginTypeLocal, OriginRef: "auth"})
	modulePath := filepath.Join(t.TempDir(), "auth")
	if err := os.MkdirAll(modulePath, 0o755); err != nil {
		t.Fatal(err)
	}
	snap := &UpgradeSwitchSnapshot{
		workspaceRoot:   workspaceRoot,
		moduleName:      "auth",
		modulePath:      modulePath,
		lockStore:       store,
		hadBinding:      true,
		previousBinding: Binding{ModuleName: "auth", OriginType: OriginTypeLocal, OriginRef: "auth"},
	}
	restoreOriginCoverageHooks(t)
	osRemoveAllFn = func(string) error { return errors.New("remove switched") }
	if err := snap.Rollback(); err == nil {
		t.Fatal("expected joined rollback errors")
	}
}

func TestAcquireModulesLockLeaseZeroAttemptsGuard(t *testing.T) {
	restoreOriginCoverageHooks(t)
	modulesLockAcquireAttempts = 0
	if _, err := AcquireModulesLockLease(t.TempDir(), "op", t.TempDir()); err == nil || !strings.Contains(err.Error(), "acquire workspace modules lock failed") {
		t.Fatalf("err = %v", err)
	}
}

func TestLockStoreUpsertModulesLockPathFailureOnSecondResolve(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginCoverageHooks(t)
	calls := 0
	workspaceChoysumDirFn = func(ws, p string) (string, error) {
		calls++
		if calls < 2 {
			return workspaceChoysumDir(ws, p)
		}
		return "", errors.New("blocked after lease")
	}
	store := NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir()))
	err := store.UpsertBinding(t.TempDir(), Binding{ModuleName: "auth", OriginType: OriginTypeLocal, OriginRef: "auth"})
	if err == nil || !strings.Contains(err.Error(), "resolve modules lock file path") {
		t.Fatalf("err = %v", err)
	}
}

func TestLockStoreUpsertWriteFailure(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginCoverageHooks(t)
	store := NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir()))
	workspace := t.TempDir()
	osRenameFn = func(string, string) error { return errors.New("replace blocked") }
	if err := store.UpsertBinding(workspace, Binding{ModuleName: "auth", OriginType: OriginTypeLocal, OriginRef: "auth"}); err == nil {
		t.Fatal("expected upsert write failure")
	}
}

func TestLockStoreDeleteWriteFailure(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	store := NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir()))
	workspace := t.TempDir()
	if err := store.UpsertBinding(workspace, Binding{ModuleName: "auth", OriginType: OriginTypeLocal, OriginRef: "auth"}); err != nil {
		t.Fatal(err)
	}
	restoreOriginCoverageHooks(t)
	osRenameFn = func(string, string) error { return errors.New("replace blocked") }
	if err := store.DeleteBinding(workspace, "auth"); err == nil {
		t.Fatal("expected delete write failure")
	}
}

func TestWriteWorkspaceModulesLockTempWriteFailureAfterCreate(t *testing.T) {
	restoreOriginCoverageHooks(t)
	path := filepath.Join(t.TempDir(), "modules.lock.json")
	osCreateTempFn = func(dir, pattern string) (*os.File, error) {
		f, err := os.CreateTemp(dir, pattern)
		if err != nil {
			return nil, err
		}
		name := f.Name()
		_ = f.Close()
		_ = os.Chmod(name, 0o444)
		t.Cleanup(func() { _ = os.Chmod(name, 0o644) })
		return os.OpenFile(name, os.O_WRONLY, 0o644)
	}
	if err := writeWorkspaceModulesLock(path, newWorkspaceModulesLock()); err == nil {
		t.Skip("platform allows writing to mode 0444 temp file")
	}
}

func TestUpgradeSwitchRollbackBackupStatFailure(t *testing.T) {
	backup := filepath.Join(t.TempDir(), "backup")
	snap := &UpgradeSwitchSnapshot{
		modulePath:   filepath.Join(t.TempDir(), "auth"),
		backupPath:   backup,
		hadModuleDir: true,
	}
	restoreOriginCoverageHooks(t)
	osStatFn = func(string) (os.FileInfo, error) { return nil, errors.New("stat backup blocked") }
	if err := snap.Rollback(); err == nil || !strings.Contains(err.Error(), "check backup module path") {
		t.Fatalf("err = %v", err)
	}
}

func TestUpgradeSwitchRollbackDeleteBindingWhenNoPriorBinding(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	choysumPath := t.TempDir()
	store := NewLockStore(WithLockStoreDefaultChoysumPath(choysumPath))
	snap := &UpgradeSwitchSnapshot{workspaceRoot: workspaceRoot, moduleName: "auth", lockStore: store, hadBinding: false}
	restoreOriginCoverageHooks(t)
	workspaceChoysumDirFn = func(string, string) (string, error) { return "", errors.New("delete blocked") }
	if err := snap.Rollback(); err == nil || !strings.Contains(err.Error(), "remove module origin binding") {
		t.Fatalf("err = %v", err)
	}
}

func TestReadLeaseFileDecodeFailure(t *testing.T) {
	path := filepath.Join(t.TempDir(), "lease.lock")
	if err := os.WriteFile(path, []byte("{"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := readLeaseFile(path); err == nil {
		t.Fatal("expected decode error")
	}
}

func TestReadLeaseFileOpenFailure(t *testing.T) {
	restoreOriginCoverageHooks(t)
	osReadFileFn = func(string) ([]byte, error) { return nil, errors.New("read blocked") }
	if _, err := readLeaseFile(filepath.Join(t.TempDir(), "missing.lock")); err == nil {
		t.Fatal("expected read error")
	}
}

func TestLockStoreDeletePathResolveFailure(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginCoverageHooks(t)
	store := NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir()))
	calls := 0
	workspaceChoysumDirFn = func(ws, p string) (string, error) {
		calls++
		if calls == 1 {
			return workspaceChoysumDir(ws, p)
		}
		return "", errors.New("blocked on delete path")
	}
	if err := store.DeleteBinding(t.TempDir(), "auth"); err == nil || !strings.Contains(err.Error(), "resolve modules lock file path") {
		t.Fatalf("err = %v", err)
	}
}

func TestWriteWorkspaceModulesLockTempBytesAndCloseFailures(t *testing.T) {
	restoreOriginCoverageHooks(t)
	path := filepath.Join(t.TempDir(), "modules.lock.json")
	writeModulesLockTempBytesFn = func(*os.File, []byte) (int, error) { return 0, errors.New("write blocked") }
	if err := writeWorkspaceModulesLock(path, newWorkspaceModulesLock()); err == nil || !strings.Contains(err.Error(), "write modules lock temp file failed") {
		t.Fatalf("write err = %v", err)
	}
	writeModulesLockTempBytesFn = func(f *os.File, b []byte) (int, error) { return f.Write(b) }
	closeModulesLockTempFileFn = func(*os.File) error { return errors.New("close blocked") }
	if err := writeWorkspaceModulesLock(path, newWorkspaceModulesLock()); err == nil || !strings.Contains(err.Error(), "close modules lock temp file failed") {
		t.Fatalf("close err = %v", err)
	}
}

func TestCoordinatorPurgeParseError(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginParseHooks(t)
	coordinator := NewCoordinator(&sourceTestScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DefaultChoysumPath: t.TempDir()}})
	parseInputFn = func(string) (ParsedInput, error) { return ParsedInput{}, errors.New("parse blocked") }
	if err := coordinator.Purge(context.Background(), "auth"); err == nil {
		t.Fatal("expected parse error")
	}
}

func TestLockStoreUpsertAndDeleteReadErrors(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginCoverageHooks(t)
	store := NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir()))
	workspace := t.TempDir()
	osReadFileFn = func(string) ([]byte, error) { return nil, errors.New("read blocked") }
	if err := store.UpsertBinding(workspace, Binding{ModuleName: "auth", OriginType: OriginTypeLocal, OriginRef: "auth"}); err == nil {
		t.Fatal("expected upsert read error")
	}
	if err := store.DeleteBinding(workspace, "auth"); err == nil {
		t.Fatal("expected delete read error")
	}
}

func TestUpgradeSwitchRollbackRestoreBindingAndDeleteFailures(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	choysumPath := t.TempDir()
	store := NewLockStore(WithLockStoreDefaultChoysumPath(choysumPath))
	snap := &UpgradeSwitchSnapshot{
		workspaceRoot: workspaceRoot,
		moduleName:    "auth",
		hadBinding:    false,
		lockStore:     store,
	}
	if err := snap.Rollback(); err != nil {
		t.Fatalf("delete binding rollback: %v", err)
	}
	_ = store.UpsertBinding(workspaceRoot, Binding{ModuleName: "auth", OriginType: OriginTypeLocal, OriginRef: "auth"})
	snap.hadBinding = true
	snap.previousBinding = Binding{ModuleName: "auth", OriginType: OriginTypeLocal, OriginRef: "auth"}
	restoreOriginCoverageHooks(t)
	osMkdirAllFn = func(string, os.FileMode) error { return errors.New("upsert blocked") }
	if err := snap.Rollback(); err == nil {
		t.Fatal("expected restore binding error")
	}
}

func TestPrepareUpgradeSwitchFetchFailureWhenRollbackFails(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	restoreOriginCoverageHooks(t)
	parsed := ParsedInput{Kind: InputKindRegistry, ModuleName: "auth", Version: "latest"}
	modulesPath := t.TempDir()
	tmpPath := filepath.Join(t.TempDir(), "tmp")
	if err := os.MkdirAll(filepath.Join(modulesPath, "auth"), 0o755); err != nil {
		t.Fatal(err)
	}
	origRename := osRenameFn
	osRenameFn = func(oldpath, newpath string) error {
		if strings.Contains(newpath, filepath.Join(modulesPath, "auth")) && strings.Contains(oldpath, "upgrade-origin-backups") {
			return errors.New("restore blocked")
		}
		return origRename(oldpath, newpath)
	}
	coordinator := upgradeSwitchStubCoordinator{fetchFn: func(context.Context, string) (*meta.Module, error) {
		return nil, errors.New("fetch failed")
	}}
	_, err := PrepareUpgradeSwitch(context.Background(), coordinator, t.TempDir(), modulesPath, tmpPath, t.TempDir(), parsed, "auth", "op")
	if err == nil || !strings.Contains(err.Error(), "rollback failed") {
		t.Fatalf("err = %v", err)
	}
}
