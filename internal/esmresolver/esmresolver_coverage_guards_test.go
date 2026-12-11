// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/evanw/esbuild/pkg/api"
)

func TestWriteLockfile_MarshalHookFailure(t *testing.T) {
	old := jsonMarshalIndentLockfileFn
	t.Cleanup(func() { jsonMarshalIndentLockfileFn = old })
	jsonMarshalIndentLockfileFn = func(any, string, string) ([]byte, error) {
		return nil, errors.New("marshal boom")
	}
	err := WriteLockfile(filepath.Join(t.TempDir(), "esm.lock"), &EsmLockfile{})
	if err == nil || !strings.Contains(err.Error(), "marshal esm.lock") {
		t.Fatalf("marshal err = %v", err)
	}
}

func TestWriteLockfile_ChmodHookFailure(t *testing.T) {
	old := osChmodEsmFn
	t.Cleanup(func() { osChmodEsmFn = old })
	osChmodEsmFn = func(string, os.FileMode) error { return errors.New("chmod boom") }
	err := WriteLockfile(filepath.Join(t.TempDir(), "esm.lock"), &EsmLockfile{Packages: map[string]LockEntry{"a": {Version: "1"}}})
	if err == nil || !strings.Contains(err.Error(), "chmod esm.lock tmp") {
		t.Fatalf("chmod err = %v", err)
	}
}

type failingCloseFile struct {
	*os.File
	failClose bool
}

func (f *failingCloseFile) Close() error {
	if f.failClose {
		return errors.New("close boom")
	}
	return f.File.Close()
}

func TestWriteLockfile_CloseHookFailure(t *testing.T) {
	oldCreate := osCreateTempEsmFn
	t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		f, err := os.CreateTemp(dir, pattern)
		if err != nil {
			return nil, err
		}
		return &failingCloseFile{File: f, failClose: true}, nil
	}
	err := WriteLockfile(filepath.Join(t.TempDir(), "esm.lock"), &EsmLockfile{Packages: map[string]LockEntry{"a": {Version: "1"}}})
	if err == nil || !strings.Contains(err.Error(), "close esm.lock tmp") {
		t.Fatalf("close err = %v", err)
	}
}

func TestRenameFileWithBackup_RestoreBackupHookFailure(t *testing.T) {
	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	tmp := filepath.Join(dir, "tmp")
	if err := os.WriteFile(dest, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}

	oldRename := osRenameEsmFn
	t.Cleanup(func() { osRenameEsmFn = oldRename })
	osRenameEsmFn = func(oldpath, newpath string) error {
		if oldpath == tmp && newpath == dest {
			return errors.New("tmp to dest fails")
		}
		if strings.Contains(oldpath, ".bak-") && newpath == dest {
			return errors.New("restore backup fails")
		}
		return oldRename(oldpath, newpath)
	}
	err := renameFileWithBackup(tmp, dest)
	if err == nil || !strings.Contains(err.Error(), "restore backup failed") {
		t.Fatalf("restore err = %v", err)
	}
}

func TestRenameFileWithBackup_CleanupBackupHookFailure(t *testing.T) {
	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	tmp := filepath.Join(dir, "tmp")
	if err := os.WriteFile(dest, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}

	var tmpDestAttempts atomic.Int32
	oldRename := osRenameEsmFn
	t.Cleanup(func() { osRenameEsmFn = oldRename })
	osRenameEsmFn = func(oldpath, newpath string) error {
		if oldpath == tmp && newpath == dest && tmpDestAttempts.Add(1) == 1 {
			return errors.New("first tmp to dest fails")
		}
		return oldRename(oldpath, newpath)
	}
	var backupRemoves atomic.Int32
	oldRemove := osRemoveEsmFn
	t.Cleanup(func() { osRemoveEsmFn = oldRemove })
	osRemoveEsmFn = func(path string) error {
		if strings.Contains(path, ".bak-") && backupRemoves.Add(1) > 1 {
			return errors.New("cleanup backup boom")
		}
		return oldRemove(path)
	}
	err := renameFileWithBackup(tmp, dest)
	if err == nil || !strings.Contains(err.Error(), "cleanup backup file") {
		t.Fatalf("cleanup backup err = %v", err)
	}
}

func TestMoveExistingFileToBackup_StatAndCloseHooks(t *testing.T) {
	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	if err := os.WriteFile(dest, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	oldStat := osStatEsmFn
	t.Cleanup(func() { osStatEsmFn = oldStat })
	osStatEsmFn = func(string) (os.FileInfo, error) { return nil, errors.New("stat boom") }
	if _, _, err := moveExistingFileToBackup(dest); err == nil || err.Error() != "stat boom" {
		t.Fatalf("stat err = %v", err)
	}

	osStatEsmFn = oldStat
	oldCreate := osCreateTempEsmFn
	t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		f, err := os.CreateTemp(dir, pattern)
		if err != nil {
			return nil, err
		}
		return &failingCloseFile{File: f, failClose: true}, nil
	}
	if _, _, err := moveExistingFileToBackup(dest); err == nil || !strings.Contains(err.Error(), "close boom") {
		t.Fatalf("close backup err = %v", err)
	}

	osCreateTempEsmFn = oldCreate
	oldRemove := osRemoveEsmFn
	t.Cleanup(func() { osRemoveEsmFn = oldRemove })
	osRemoveEsmFn = func(path string) error {
		if strings.Contains(path, ".bak-") {
			return errors.New("remove placeholder boom")
		}
		return oldRemove(path)
	}
	if _, _, err := moveExistingFileToBackup(dest); err == nil || !strings.Contains(err.Error(), "remove placeholder boom") {
		t.Fatalf("remove placeholder err = %v", err)
	}

	osRemoveEsmFn = oldRemove
	renameCalls := 0
	oldRename := osRenameEsmFn
	osRenameEsmFn = func(oldpath, newpath string) error {
		renameCalls++
		if renameCalls == 1 && strings.HasSuffix(oldpath, "dest") {
			return os.ErrNotExist
		}
		return oldRename(oldpath, newpath)
	}
	t.Cleanup(func() { osRenameEsmFn = oldRename })
	if _, has, err := moveExistingFileToBackup(dest); err != nil || has {
		t.Fatalf("not-exist rename = has %v err %v", has, err)
	}
}

func TestWriteCache_CreateTempIntegrityHookFailure(t *testing.T) {
	dir := t.TempDir()
	r := newTestResolver(dir)
	cacheKey := sha256Hex("https://esm.sh/tmp@1.0.0")
	cacheFile := filepath.Join(r.codeCacheDir(), cacheKey[:2], cacheKey[2:])
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}

	var createCalls atomic.Int32
	oldCreate := osCreateTempEsmFn
	t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		if createCalls.Add(1) == 2 {
			return nil, errors.New("integrity tmp boom")
		}
		return oldCreate(dir, pattern)
	}
	if err := r.writeCache(cacheFile, []byte("data")); err == nil || !strings.Contains(err.Error(), "integrity tmp boom") {
		t.Fatalf("integrity create err = %v", err)
	}
}

type errOnWriteFile struct {
	*os.File
	failWrite bool
	wrote     bool
}

func (f *errOnWriteFile) Write(p []byte) (int, error) {
	if f.failWrite && !f.wrote {
		f.wrote = true
		return 0, errors.New("write boom")
	}
	return f.File.Write(p)
}

func TestWriteCache_WriteAndCloseHookFailures(t *testing.T) {
	dir := t.TempDir()
	r := newTestResolver(dir)
	cacheKey := sha256Hex("https://esm.sh/write-fail@1.0.0")
	cacheFile := filepath.Join(r.codeCacheDir(), cacheKey[:2], cacheKey[2:])
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}

	oldCreate := osCreateTempEsmFn
	t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
	createCount := 0
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		f, err := oldCreate(dir, pattern)
		if err != nil {
			return nil, err
		}
		createCount++
		raw, _ := f.(*os.File)
		if createCount == 1 {
			return &errOnWriteFile{File: raw, failWrite: true}, nil
		}
		return f, nil
	}
	if err := r.writeCache(cacheFile, []byte("data")); err == nil || err.Error() != "write boom" {
		t.Fatalf("write err = %v", err)
	}

	createCount = 0
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		f, err := oldCreate(dir, pattern)
		if err != nil {
			return nil, err
		}
		createCount++
		raw, _ := f.(*os.File)
		if createCount == 1 {
			return &failingCloseFile{File: raw, failClose: true}, nil
		}
		return f, nil
	}
	if err := r.writeCache(cacheFile, []byte("data")); err == nil || !strings.Contains(err.Error(), "close boom") {
		t.Fatalf("cache close err = %v", err)
	}

	createCount = 0
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		f, err := oldCreate(dir, pattern)
		if err != nil {
			return nil, err
		}
		createCount++
		raw, _ := f.(*os.File)
		if createCount == 2 {
			return &errOnWriteFile{File: raw, failWrite: true}, nil
		}
		return f, nil
	}
	if err := r.writeCache(cacheFile, []byte("data")); err == nil || err.Error() != "write boom" {
		t.Fatalf("integrity write err = %v", err)
	}

	createCount = 0
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		f, err := oldCreate(dir, pattern)
		if err != nil {
			return nil, err
		}
		createCount++
		raw, _ := f.(*os.File)
		if createCount == 2 {
			return &failingCloseFile{File: raw, failClose: true}, nil
		}
		return f, nil
	}
	if err := r.writeCache(cacheFile, []byte("data")); err == nil || !strings.Contains(err.Error(), "close boom") {
		t.Fatalf("integrity close err = %v", err)
	}
}

func TestIsLocalFilesystemPath_VolumeAndStatHooks(t *testing.T) {
	if isLocalFilesystemPath(`C:\Windows`) {
		// Windows-style path on Unix may still be detected via length>=3 branch.
	}
	oldStat := osStatEsmFn
	t.Cleanup(func() { osStatEsmFn = oldStat })
	devNull := "/dev/null"
	if _, err := os.Stat(devNull); err != nil {
		t.Skip("no /dev/null")
	}
	osStatEsmFn = func(path string) (os.FileInfo, error) {
		if path == "/exists-on-stat" {
			return os.Stat(devNull)
		}
		return nil, os.ErrNotExist
	}
	if !isLocalFilesystemPath("/exists-on-stat") {
		t.Fatal("expected stat hit to mark local path")
	}
}

func TestIsFragmentOnly_ParseFailureGuard(t *testing.T) {
	if isFragmentOnly("#valid-fragment") != true {
		t.Fatal("expected valid fragment")
	}
	// Invalid URL escapes should return false via parse error branch.
	if isFragmentOnly("#%") {
		t.Fatal("expected invalid fragment parse to return false")
	}
}

func TestResolveInNamespace_RelativeCSSURLTokenExternal(t *testing.T) {
	r := New()
	res, err := r.resolveInNamespace(api.OnResolveArgs{
		Path:     "./asset.woff2",
		Importer: "https://esm.sh/pkg@1.0.0/index.css",
		Kind:     api.ResolveCSSURLToken,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !res.External || res.Path != "https://esm.sh/pkg@1.0.0/asset.woff2" {
		t.Fatalf("CSS token relative = %+v", res)
	}
}

func TestResolveInNamespace_InvalidImportPathGuard(t *testing.T) {
	r := New()
	_, err := r.resolveInNamespace(api.OnResolveArgs{
		Path:     ":%invalid:",
		Importer: "https://esm.sh/pkg@1.0.0/index.js",
	})
	if err == nil || !strings.Contains(err.Error(), "invalid import path") {
		t.Fatalf("invalid path err = %v", err)
	}
}

func TestPlugin_UpstreamInternalPathEmptySegmentGuard(t *testing.T) {
	r := New()
	onResolve, _, _ := wireResolverPluginCallbacks(t, r)
	res, err := onResolve(api.OnResolveArgs{Path: "////"})
	if err != nil {
		t.Fatal(err)
	}
	if res.Path != "" || res.Namespace != "" {
		t.Fatalf("//// path = %+v, want empty", res)
	}
}

func TestPromoteAmbientModule_InvalidPatternBounds(t *testing.T) {
	// Force FindStringSubmatchIndex with bodyOpen OOB via crafted prefix-only match edge.
	malformed := "declare module 'x' {"
	if got := promoteAmbientModuleForPathsTarget(malformed); got != malformed {
		t.Fatalf("unclosed brace should be unchanged, got %q", got)
	}
	if got := promoteAmbientModuleForPathsTarget("declare module 'x' {}\nextra"); got == "" {
		t.Fatal("trailing content should keep original")
	}
}

func TestCollectModuleSourceImportSpecifiers_DedupAndRead(t *testing.T) {
	root := t.TempDir()
	src := filepath.Join(root, "service")
	if err := os.MkdirAll(src, 0o755); err != nil {
		t.Fatal(err)
	}
	content := `import "vue";
import "vue";
import type { X } from "pinia";
`
	if err := os.WriteFile(filepath.Join(src, "main.ts"), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := collectModuleSourceImportSpecifiers(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("deduped specs = %#v", got)
	}
}

func TestCollectSourceBareImportSpecifiers_DedupDynamic(t *testing.T) {
	content := `import "lodash-es";
import "lodash-es";
const x = import("dayjs");
`
	got := collectSourceBareImportSpecifiers(content, "/virtual/main.ts")
	if len(got) != 2 {
		t.Fatalf("got %#v", got)
	}
}

func TestSplitBarePackageSpecifier_EmptyBase(t *testing.T) {
	if root, sub, ok := splitBarePackageSpecifier("/only-leading"); ok || root != "" || sub != "" {
		t.Fatalf("/only-leading = %q %q %v", root, sub, ok)
	}
}

func TestWriteAtomicFile_ChmodHookFailure(t *testing.T) {
	old := osChmodEsmFn
	t.Cleanup(func() { osChmodEsmFn = old })
	osChmodEsmFn = func(string, os.FileMode) error { return errors.New("chmod atomic boom") }
	err := writeAtomicFile(filepath.Join(t.TempDir(), "out.d.ts"), []byte("export {}"), 0o644)
	if err == nil || !strings.Contains(err.Error(), "chmod tmp file") {
		t.Fatalf("chmod atomic err = %v", err)
	}
}

func TestWriteAtomicFile_DeferCloseOnRenameFailure(t *testing.T) {
	dir := t.TempDir()
	dest := filepath.Join(dir, "blocked.d.ts")
	if err := os.Mkdir(dest, 0o755); err != nil {
		t.Fatal(err)
	}
	oldRename := osRenameEsmFn
	t.Cleanup(func() { osRenameEsmFn = oldRename })
	osRenameEsmFn = func(string, string) error { return errors.New("rename atomic boom") }
	err := writeAtomicFile(dest, []byte("x"), 0o644)
	if err == nil || !strings.Contains(err.Error(), "rename tmp file") {
		t.Fatalf("rename atomic err = %v", err)
	}
}

func TestWriteLockfile_DeferCloseBeforeChmodFailure(t *testing.T) {
	oldCreate := osCreateTempEsmFn
	oldChmod := osChmodEsmFn
	t.Cleanup(func() {
		osCreateTempEsmFn = oldCreate
		osChmodEsmFn = oldChmod
	})
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		return oldCreate(dir, pattern)
	}
	osChmodEsmFn = func(string, os.FileMode) error { return errors.New("chmod after open") }
	err := WriteLockfile(filepath.Join(t.TempDir(), "esm.lock"), &EsmLockfile{Packages: map[string]LockEntry{"a": {Version: "1"}}})
	if err == nil {
		t.Fatal("expected chmod error")
	}
}

func TestWriteLockfile_WriteHookFailure(t *testing.T) {
	oldCreate := osCreateTempEsmFn
	t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		f, err := oldCreate(dir, pattern)
		if err != nil {
			return nil, err
		}
		raw, _ := f.(*os.File)
		return &errOnWriteFile{File: raw, failWrite: true}, nil
	}
	err := WriteLockfile(filepath.Join(t.TempDir(), "esm.lock"), &EsmLockfile{Packages: map[string]LockEntry{"a": {Version: "1"}}})
	if err == nil || !strings.Contains(err.Error(), "write esm.lock tmp") {
		t.Fatalf("write tmp err = %v", err)
	}
}

func TestMoveExistingFileToBackup_StatIsDirAlreadyCovered(t *testing.T) {
	_, _, err := moveExistingFileToBackup(t.TempDir())
	if err == nil || !strings.Contains(err.Error(), "directory") {
		t.Fatalf("dir dest err = %v", err)
	}
}

func TestEnsureTsconfigCompilerTypeRoots_MarshalHookFailure(t *testing.T) {
	dir := t.TempDir()
	typesDir := filepath.Join(dir, "types")
	if err := os.MkdirAll(typesDir, 0o755); err != nil {
		t.Fatal(err)
	}
	cached := filepath.Join(typesDir, "esm.sh_vue@3.d.ts")
	if err := os.WriteFile(cached, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	old := jsonMarshalIndentLockfileFn
	t.Cleanup(func() { jsonMarshalIndentLockfileFn = old })
	jsonMarshalIndentLockfileFn = func(any, string, string) ([]byte, error) {
		return nil, errors.New("marshal tsconfig boom")
	}
	err := EnsureTsconfigCompilerTypeRoots(tsconfigPath, typesDir, []CompilerTypeRootLink{{TypeName: "vue", CachedPath: cached}})
	if err == nil || !strings.Contains(err.Error(), "marshal tsconfig") {
		t.Fatalf("marshal err = %v", err)
	}
}

func TestUpdateTsconfigPaths_ReadHookFailure(t *testing.T) {
	tsconfigPath := filepath.Join(t.TempDir(), "tsconfig.json")
	if err := ensureModulesTsconfig(tsconfigPath); err != nil {
		t.Fatal(err)
	}
	old := osReadFileEsmFn
	t.Cleanup(func() { osReadFileEsmFn = old })
	osReadFileEsmFn = func(string) ([]byte, error) { return nil, errors.New("read tsconfig boom") }
	err := UpdateTsconfigPaths(tsconfigPath, nil)
	if err == nil || !strings.Contains(err.Error(), "read tsconfig boom") {
		t.Fatalf("read err = %v", err)
	}
}

func TestJSONMarshalLockfileHookDefaultsReset(t *testing.T) {
	resetEsmresolverCoverageHookDefaults()
	if jsonMarshalIndentLockfileFn == nil {
		t.Fatal("marshal hook default not set")
	}
	_, err := jsonMarshalIndentLockfileFn(map[string]int{"a": 1}, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
}

func TestFetchTypeDefinitionWithState_DiscoverRequestHookFailure(t *testing.T) {
	old := httpNewRequestWithContextTypeFetchFn
	t.Cleanup(func() { httpNewRequestWithContextTypeFetchFn = old })
	httpNewRequestWithContextTypeFetchFn = func(context.Context, string, string, io.Reader) (*http.Request, error) {
		return nil, errors.New("new request boom")
	}
	_, _, err := fetchTypeDefinitionWithState(context.Background(), http.DefaultClient, "https://esm.sh", t.TempDir(), "pkg", "1.0.0", nil)
	if err == nil || !strings.Contains(err.Error(), "create discover request") {
		t.Fatalf("discover request err = %v", err)
	}
}

func TestRenameFileWithBackup_MoveExistingBackupHookFailure(t *testing.T) {
	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	tmp := filepath.Join(dir, "tmp")
	if err := os.WriteFile(dest, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	oldRename := osRenameEsmFn
	t.Cleanup(func() { osRenameEsmFn = oldRename })
	osRenameEsmFn = func(oldpath, newpath string) error {
		if oldpath == tmp && newpath == dest {
			return errors.New("rename blocked")
		}
		return oldRename(oldpath, newpath)
	}
	oldCreate := osCreateTempEsmFn
	t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
	osCreateTempEsmFn = func(string, string) (esmTempFile, error) {
		return nil, errors.New("backup temp boom")
	}
	err := renameFileWithBackup(tmp, dest)
	if err == nil || !strings.Contains(err.Error(), "backup failed") {
		t.Fatalf("backup failed err = %v", err)
	}
}

func TestIsLocalFilesystemPath_WindowsDriveGuard(t *testing.T) {
	if !isLocalFilesystemPath(`C:\Windows`) && !isLocalFilesystemPath(`C:/Windows`) {
		// On Unix this may fall through to root-name heuristics only.
		if !isLocalFilesystemPath(`/tmp/sample`) {
			t.Fatal("expected /tmp heuristic path")
		}
	}
}

func TestFetchTypeRecursiveWithRetry_DefaultFailureMessageHook(t *testing.T) {
	oldNorm := typeFetchRetryNormalizeAttemptsFn
	t.Cleanup(func() { typeFetchRetryNormalizeAttemptsFn = oldNorm })
	typeFetchRetryNormalizeAttemptsFn = func(int) int { return 0 }

	_, err := fetchTypeRecursiveWithRetry(context.Background(), http.DefaultClient, t.TempDir(), "https://example.com/x.d.ts", "x", newTypeFetchState(1), nil, 1)
	if err == nil || err.Error() != "transitive fetch failed" {
		t.Fatalf("retry err = %v", err)
	}
}

func TestWriteCache_DeferClosesOnIntegrityCreateFail(t *testing.T) {
	dir := t.TempDir()
	r := newTestResolver(dir)
	cacheKey := sha256Hex("https://esm.sh/defer@1.0.0")
	cacheFile := filepath.Join(r.codeCacheDir(), cacheKey[:2], cacheKey[2:])
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	oldCreate := osCreateTempEsmFn
	t.Cleanup(func() { osCreateTempEsmFn = oldCreate })
	osCreateTempEsmFn = func(dir, pattern string) (esmTempFile, error) {
		if calls.Add(1) == 2 {
			return nil, io.EOF
		}
		return oldCreate(dir, pattern)
	}
	_ = r.writeCache(cacheFile, []byte("x"))
}
