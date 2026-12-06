// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package origin

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type originPathsScope struct {
	ctx   context.Context
	input scope.FactoryInput
}

func (s *originPathsScope) Run(fn func(scope.Scope) error) error {
	if fn == nil {
		return nil
	}
	return fn(s)
}

func (s *originPathsScope) Session() *scope.Session { return nil }
func (s *originPathsScope) Transactor() scope.Transactor {
	return nil
}

func (s *originPathsScope) WithContext(ctx context.Context) scope.Scope {
	clone := *s
	clone.ctx = ctx
	return &clone
}

func (s *originPathsScope) Context() context.Context {
	if s.ctx == nil {
		return context.Background()
	}
	return s.ctx
}

func (s *originPathsScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func (s *originPathsScope) FactoryInput() scope.FactoryInput {
	return s.input
}

type originPathsInput struct {
	modulesPath string
	configPath  string
}

func (i originPathsInput) Environment() string        { return "" }
func (i originPathsInput) ModulesPath() string        { return i.modulesPath }
func (i originPathsInput) DistPath() string           { return "" }
func (i originPathsInput) TmpPath() string            { return "" }
func (i originPathsInput) DefaultChoysumPath() string { return "" }
func (i originPathsInput) ConfigPath() string         { return i.configPath }

func TestWorkspaceRootPrefersConfigPath(t *testing.T) {
	workspaceRoot := t.TempDir()
	configPath := filepath.Join(workspaceRoot, "configs", "dev.yaml")
	modulesPath := filepath.Join(workspaceRoot, "modules")

	runtimeScope := &originPathsScope{ctx: context.Background(), input: originPathsInput{configPath: configPath, modulesPath: modulesPath}}
	got := WorkspaceRoot(runtimeScope)

	absConfigPath, err := filepath.Abs(configPath)
	if err != nil {
		t.Fatalf("filepath.Abs(%q) error = %v", configPath, err)
	}
	want := filepath.Dir(absConfigPath)
	if got != want {
		t.Fatalf("WorkspaceRoot() = %q, want %q", got, want)
	}
}

func TestWorkspaceRootFallsBackToModulesPathAndCWD(t *testing.T) {
	workspaceRoot := t.TempDir()
	modulesPath := filepath.Join(workspaceRoot, "modules")

	runtimeScope := &originPathsScope{ctx: context.Background(), input: originPathsInput{modulesPath: modulesPath}}
	got := WorkspaceRoot(runtimeScope)
	absModulesPath, err := filepath.Abs(modulesPath)
	if err != nil {
		t.Fatalf("filepath.Abs(%q) error = %v", modulesPath, err)
	}
	want := filepath.Dir(absModulesPath)
	if got != want {
		t.Fatalf("WorkspaceRoot() with modules path = %q, want %q", got, want)
	}

	originCWD, err := os.Getwd()
	if err != nil {
		t.Fatalf("os.Getwd() error = %v", err)
	}
	defer func() {
		_ = os.Chdir(originCWD)
	}()
	fallbackCWD := t.TempDir()
	if err := os.Chdir(fallbackCWD); err != nil {
		t.Fatalf("os.Chdir(%q) error = %v", fallbackCWD, err)
	}

	fallbackScope := &originPathsScope{ctx: context.Background(), input: originPathsInput{}}
	gotFallback := WorkspaceRoot(fallbackScope)
	resolvedGot := gotFallback
	if eval, err := filepath.EvalSymlinks(gotFallback); err == nil {
		resolvedGot = eval
	}
	resolvedWant := fallbackCWD
	if eval, err := filepath.EvalSymlinks(fallbackCWD); err == nil {
		resolvedWant = eval
	}
	if resolvedGot != resolvedWant {
		t.Fatalf("WorkspaceRoot() cwd fallback = %q (resolved %q), want %q (resolved %q)", gotFallback, resolvedGot, fallbackCWD, resolvedWant)
	}
}

func TestWorkspaceRootModulesPathDirFallbackWhenAbsFails(t *testing.T) {
	originCWD, err := os.Getwd()
	if err != nil {
		t.Fatalf("os.Getwd() error = %v", err)
	}
	defer func() {
		_ = os.Chdir(originCWD)
	}()

	brokenRoot := t.TempDir()
	brokenCWD := filepath.Join(brokenRoot, "gone")
	if err := os.MkdirAll(brokenCWD, 0o755); err != nil {
		t.Fatalf("os.MkdirAll(%q) error = %v", brokenCWD, err)
	}
	if err := os.Chdir(brokenCWD); err != nil {
		t.Fatalf("os.Chdir(%q) error = %v", brokenCWD, err)
	}
	if err := os.RemoveAll(brokenRoot); err != nil {
		t.Fatalf("os.RemoveAll(%q) error = %v", brokenRoot, err)
	}

	if _, err := filepath.Abs("relative/modules"); err == nil {
		t.Skip("platform did not trigger filepath.Abs failure from deleted cwd")
	}

	runtimeScope := &originPathsScope{ctx: context.Background(), input: originPathsInput{modulesPath: "relative/modules"}}
	if got := WorkspaceRoot(runtimeScope); got != "relative" {
		t.Fatalf("WorkspaceRoot() = %q, want %q", got, "relative")
	}
}

func TestWorkspaceChoysumDirAndLockPaths(t *testing.T) {
	workspaceRoot := t.TempDir()

	if _, err := workspaceChoysumDir(workspaceRoot, ""); err == nil {
		t.Fatal("expected workspaceChoysumDir to reject empty defaultChoysumPath")
	}
	if _, err := workspaceChoysumDir(workspaceRoot, string(filepath.Separator)); err == nil {
		t.Fatal("expected workspaceChoysumDir to reject root path")
	}

	override := filepath.Join(workspaceRoot, ".choysum")
	choysumDir, err := workspaceChoysumDir(workspaceRoot, override)
	if err != nil {
		t.Fatalf("workspaceChoysumDir() error = %v", err)
	}
	absOverride, err := filepath.Abs(override)
	if err != nil {
		t.Fatalf("filepath.Abs(%q) error = %v", override, err)
	}
	if choysumDir != filepath.Clean(absOverride) {
		t.Fatalf("workspaceChoysumDir() = %q, want %q", choysumDir, filepath.Clean(absOverride))
	}

	lockPath, err := modulesLockFilePath(workspaceRoot, override)
	if err != nil {
		t.Fatalf("modulesLockFilePath() error = %v", err)
	}
	if lockPath != filepath.Join(choysumDir, "modules.lock.json") {
		t.Fatalf("modulesLockFilePath() = %q, want %q", lockPath, filepath.Join(choysumDir, "modules.lock.json"))
	}

	leasePath, err := modulesLockLeasePath(workspaceRoot, override)
	if err != nil {
		t.Fatalf("modulesLockLeasePath() error = %v", err)
	}
	if leasePath != lockPath+".lock" {
		t.Fatalf("modulesLockLeasePath() = %q, want %q", leasePath, lockPath+".lock")
	}
}

func TestLockStoreUpsertLookupDelete(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	defaultChoysumPath := t.TempDir()
	store := NewLockStore(WithLockStoreDefaultChoysumPath(defaultChoysumPath))

	if err := store.UpsertBinding(workspaceRoot, Binding{
		ModuleName:      "auth",
		OriginType:      OriginTypeRegistry,
		OriginRef:       "auth@v1.2.3",
		ResolvedVersion: "v1.2.3",
		Integrity:       "sha512-auth-v1.2.3",
		LocalPath:       "/tmp/modules/auth",
	}); err != nil {
		t.Fatalf("UpsertBinding() error = %v", err)
	}

	binding, ok, err := store.LookupBinding(workspaceRoot, "auth")
	if err != nil {
		t.Fatalf("LookupBinding() error = %v", err)
	}
	if !ok || binding.OriginRef != "auth@v1.2.3" {
		t.Fatalf("unexpected binding after upsert: ok=%v binding=%#v", ok, binding)
	}
	if binding.Integrity != "sha512-auth-v1.2.3" {
		t.Fatalf("unexpected integrity after upsert: %#v", binding)
	}

	if err := store.DeleteBinding(workspaceRoot, "auth"); err != nil {
		t.Fatalf("DeleteBinding() error = %v", err)
	}
	_, ok, err = store.LookupBinding(workspaceRoot, "auth")
	if err != nil {
		t.Fatalf("LookupBinding(after delete) error = %v", err)
	}
	if ok {
		t.Fatal("expected binding to be deleted")
	}
}

func TestLockStoreUpsertBindingSameContentDoesNotRewriteFile(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	defaultChoysumPath := t.TempDir()
	store := NewLockStore(WithLockStoreDefaultChoysumPath(defaultChoysumPath))

	binding := Binding{
		ModuleName:      "auth",
		OriginType:      OriginTypeRegistry,
		OriginRef:       "auth@v2.0.0",
		ResolvedVersion: "v2.0.0",
		Integrity:       "sha512-auth-v2",
		LocalPath:       "/tmp/modules/auth",
	}
	if err := store.UpsertBinding(workspaceRoot, binding); err != nil {
		t.Fatalf("first UpsertBinding() error = %v", err)
	}

	lockPath, err := modulesLockFilePath(workspaceRoot, defaultChoysumPath)
	if err != nil {
		t.Fatalf("modulesLockFilePath() error = %v", err)
	}
	before, err := os.ReadFile(lockPath)
	if err != nil {
		t.Fatalf("read lock file (before): %v", err)
	}

	time.Sleep(5 * time.Millisecond)
	if err := store.UpsertBinding(workspaceRoot, binding); err != nil {
		t.Fatalf("second UpsertBinding() error = %v", err)
	}

	after, err := os.ReadFile(lockPath)
	if err != nil {
		t.Fatalf("read lock file (after): %v", err)
	}
	if !bytes.Equal(before, after) {
		t.Fatalf("expected identical lockfile after idempotent upsert\nbefore=%s\nafter=%s", string(before), string(after))
	}
}

func TestLockStoreDeleteMissingBindingDoesNotCreateFile(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	defaultChoysumPath := t.TempDir()
	store := NewLockStore(WithLockStoreDefaultChoysumPath(defaultChoysumPath))

	if err := store.DeleteBinding(workspaceRoot, "missing"); err != nil {
		t.Fatalf("DeleteBinding(missing) error = %v", err)
	}

	lockPath, err := modulesLockFilePath(workspaceRoot, defaultChoysumPath)
	if err != nil {
		t.Fatalf("modulesLockFilePath() error = %v", err)
	}
	if _, statErr := os.Stat(lockPath); !os.IsNotExist(statErr) {
		t.Fatalf("expected lock file to stay absent, stat err = %v", statErr)
	}
}

func TestLockStoreUpsertBindingConcurrentStress(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	defaultChoysumPath := t.TempDir()
	store := NewLockStore(WithLockStoreDefaultChoysumPath(defaultChoysumPath))

	lockPath, err := modulesLockLeasePath(workspaceRoot, defaultChoysumPath)
	if err != nil {
		t.Fatalf("modulesLockLeasePath() error = %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(lockPath), 0o755); err != nil {
		t.Fatalf("mkdir lock dir: %v", err)
	}
	busy := ModulesLockLease{
		Owner:         "holder",
		PID:           12345,
		StartedAt:     time.Now().UTC().Format(time.RFC3339Nano),
		TTL:           (2 * time.Second).String(),
		Operation:     "stress",
		LastHeartbeat: time.Now().UTC().Format(time.RFC3339Nano),
		ErrorCode:     LockConflictErrorCodeDefault,
		RetryBackoff:  LockRetryBackoffInitialDefault.String(),
	}
	if err := writeLeaseFileExclusive(lockPath, busy); err != nil {
		t.Fatalf("write initial busy lease failed: %v", err)
	}
	go func() {
		time.Sleep(150 * time.Millisecond)
		_ = os.Remove(lockPath)
	}()

	const workers = 16
	const iterations = 20
	errCh := make(chan error, workers)
	var wg sync.WaitGroup
	var conflictCount atomic.Int64

	for worker := 0; worker < workers; worker++ {
		wg.Add(1)
		go func(worker int) {
			defer wg.Done()
			moduleName := fmt.Sprintf("auth_%02d", worker%4)
			for i := 0; i < iterations; i++ {
				binding := Binding{
					ModuleName:      moduleName,
					OriginType:      OriginTypeLocal,
					OriginRef:       moduleName,
					ResolvedVersion: fmt.Sprintf("v1.0.%d", i),
					LocalPath:       fmt.Sprintf("/tmp/%s", moduleName),
				}

				deadline := time.Now().Add(5 * time.Second)
				lastErr := error(nil)
				for {
					err := store.UpsertBinding(workspaceRoot, binding)
					if err == nil {
						lastErr = nil
						break
					}
					var conflictErr *LockConflictError
					if errors.As(err, &conflictErr) {
						conflictCount.Add(1)
						lastErr = err
						if time.Now().After(deadline) {
							break
						}
						time.Sleep(2 * time.Millisecond)
						continue
					}
					lastErr = err
					break
				}

				if lastErr != nil {
					errCh <- fmt.Errorf("worker %d iteration %d upsert failed: %w", worker, i, lastErr)
					return
				}
			}
		}(worker)
	}

	wg.Wait()
	close(errCh)
	for err := range errCh {
		if err != nil {
			t.Fatal(err)
		}
	}

	if conflictCount.Load() == 0 {
		t.Fatal("expected at least one lock conflict under concurrent stress")
	}

	lock, err := store.Read(workspaceRoot)
	if err != nil {
		t.Fatalf("Read() after stress error = %v", err)
	}
	if len(lock.Modules) == 0 {
		t.Fatalf("expected non-empty lock modules after stress, got %#v", lock)
	}
}

func TestAcquireModulesLockLeaseConflictAndStaleRecovery(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	defaultChoysumPath := t.TempDir()
	lockPath, err := modulesLockLeasePath(workspaceRoot, defaultChoysumPath)
	if err != nil {
		t.Fatalf("modulesLockLeasePath() error = %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(lockPath), 0o755); err != nil {
		t.Fatalf("mkdir lock dir: %v", err)
	}

	busy := ModulesLockLease{
		Owner:         "holder",
		PID:           12345,
		StartedAt:     time.Now().UTC().Format(time.RFC3339Nano),
		TTL:           (10 * time.Minute).String(),
		Operation:     "busy",
		LastHeartbeat: time.Now().UTC().Format(time.RFC3339Nano),
		ErrorCode:     LockConflictErrorCodeDefault,
		RetryBackoff:  LockRetryBackoffInitialDefault.String(),
	}
	if err := writeLeaseFileExclusive(lockPath, busy); err != nil {
		t.Fatalf("write busy lease failed: %v", err)
	}

	if _, err := AcquireModulesLockLease(workspaceRoot, "op", defaultChoysumPath); err == nil {
		t.Fatal("expected AcquireModulesLockLease conflict error")
	}

	if err := os.Remove(lockPath); err != nil {
		t.Fatalf("remove busy lock failed: %v", err)
	}
	stale := busy
	stale.TTL = (100 * time.Millisecond).String()
	stale.StartedAt = time.Now().Add(-time.Minute).UTC().Format(time.RFC3339Nano)
	stale.LastHeartbeat = stale.StartedAt
	if err := writeLeaseFileExclusive(lockPath, stale); err != nil {
		t.Fatalf("write stale lease failed: %v", err)
	}

	release, err := AcquireModulesLockLease(workspaceRoot, "op", defaultChoysumPath)
	if err != nil {
		t.Fatalf("AcquireModulesLockLease(stale) error = %v", err)
	}
	if err := release(); err != nil {
		t.Fatalf("release lock failed: %v", err)
	}
}

func TestLockStoreLookupBindingRejectsEmptyModuleName(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	store := NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir()))
	if _, _, err := store.LookupBinding(t.TempDir(), "   "); err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("expected empty module name error, got %v", err)
	}
}

func TestLockStoreUpsertBindingRejectsEmptyModuleName(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	store := NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir()))
	if err := store.UpsertBinding(t.TempDir(), Binding{}); err == nil || !strings.Contains(err.Error(), "moduleName is empty") {
		t.Fatalf("expected empty moduleName error, got %v", err)
	}
}

func TestLockStoreDeleteBindingRejectsEmptyModuleName(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	store := NewLockStore(WithLockStoreDefaultChoysumPath(t.TempDir()))
	if err := store.DeleteBinding(t.TempDir(), ""); err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("expected empty module name error, got %v", err)
	}
}

func TestLockStoreReadDecodingAndNormalization(t *testing.T) {
	t.Setenv("HOME", t.TempDir())
	workspaceRoot := t.TempDir()
	defaultChoysumPath := t.TempDir()
	lockPath, err := modulesLockFilePath(workspaceRoot, defaultChoysumPath)
	if err != nil {
		t.Fatalf("modulesLockFilePath() error = %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(lockPath), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	t.Run("invalid json", func(t *testing.T) {
		if err := os.WriteFile(lockPath, []byte(`{"modules":`), 0o644); err != nil {
			t.Fatalf("write corrupt lock: %v", err)
		}
		store := NewLockStore(WithLockStoreDefaultChoysumPath(defaultChoysumPath))
		if _, err := store.Read(workspaceRoot); err == nil || !strings.Contains(err.Error(), "decode modules lock file") {
			t.Fatalf("expected decode error, got %v", err)
		}
	})

	t.Run("version zero and null modules normalized", func(t *testing.T) {
		if err := os.WriteFile(lockPath, []byte(`{"version":0,"modules":null}`), 0o644); err != nil {
			t.Fatalf("write sparse lock: %v", err)
		}
		store := NewLockStore(WithLockStoreDefaultChoysumPath(defaultChoysumPath))
		lock, err := store.Read(workspaceRoot)
		if err != nil {
			t.Fatalf("Read() error = %v", err)
		}
		if lock.Version != ModulesLockVersion {
			t.Fatalf("version = %d, want %d", lock.Version, ModulesLockVersion)
		}
		if lock.Modules == nil {
			t.Fatal("expected non-nil modules map after normalization")
		}
	})
}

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
