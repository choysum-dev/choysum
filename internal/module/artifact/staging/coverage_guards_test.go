// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package staging

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func restoreStagingHooks(t *testing.T) {
	t.Helper()
	orig := struct {
		abs             func(string) (string, error)
		stat            func(string) (os.FileInfo, error)
		mkdir           func(string, os.FileMode) error
		readDir         func(string) ([]fs.DirEntry, error)
		removeAll       func(string) error
		remove          func(string) error
		rename          func(string, string) error
		createTemp      func(string, string) (*os.File, error)
		workspaceTmp    func(string, string) (string, error)
		volumeName      func(string) string
		atomicWrite     func(*os.File, []byte) (int, error)
		atomicChmod     func(*os.File, os.FileMode) error
		atomicClose     func(*os.File) error
		cleanupCheckCtx func(context.Context) error
	}{
		filepathAbsFn,
		osStatFn,
		osMkdirAllFn,
		osReadDirFn,
		osRemoveAllFn,
		osRemoveFn,
		osRenameFn,
		osCreateTempFn,
		workspaceTmpFn,
		filepathVolumeNameFn,
		writeFileAtomicWriteFn,
		writeFileAtomicChmodFn,
		writeFileAtomicCloseFn,
		cleanupCheckContextFn,
	}
	t.Cleanup(func() {
		filepathAbsFn = orig.abs
		osStatFn = orig.stat
		osMkdirAllFn = orig.mkdir
		osReadDirFn = orig.readDir
		osRemoveAllFn = orig.removeAll
		osRemoveFn = orig.remove
		osRenameFn = orig.rename
		osCreateTempFn = orig.createTemp
		workspaceTmpFn = orig.workspaceTmp
		filepathVolumeNameFn = orig.volumeName
		writeFileAtomicWriteFn = orig.atomicWrite
		writeFileAtomicChmodFn = orig.atomicChmod
		writeFileAtomicCloseFn = orig.atomicClose
		cleanupCheckContextFn = orig.cleanupCheckCtx
	})
}

type fakeDirEntry struct {
	name  string
	isDir bool
}

func (f fakeDirEntry) Name() string               { return f.name }
func (f fakeDirEntry) IsDir() bool                { return f.isDir }
func (f fakeDirEntry) Type() fs.FileMode          { return 0 }
func (f fakeDirEntry) Info() (fs.FileInfo, error) { return nil, errors.New("no info") }

func TestCleanupCrashArtifactsNilContextUsesBackground(t *testing.T) {
	if err := CleanupCrashArtifacts(nil, nil, ""); err != nil {
		t.Fatalf("nil ctx: %v", err)
	}
}

func TestCleanupCrashArtifactsHookFailures(t *testing.T) {
	restoreStagingHooks(t)
	tmp := t.TempDir()
	ctx := WithTmpRoot(context.Background(), tmp)
	root := filepath.Join(tmp, "workspace")

	workspaceTmpFn = func(string, string) (string, error) {
		return "", errors.New("staging root failed")
	}
	if err := CleanupCrashArtifacts(ctx, []string{root}, ""); err == nil || !strings.Contains(err.Error(), "staging root failed") {
		t.Fatalf("workspace root err = %v", err)
	}
	workspaceTmpFn = WorkspaceStagingRoot

	ctx, cancel := context.WithCancel(WithTmpRoot(context.Background(), tmp))
	cancel()
	if err := CleanupCrashArtifacts(ctx, []string{root}, ""); err == nil {
		t.Fatal("expected canceled context")
	}

	ctx = WithTmpRoot(context.Background(), tmp)
	stagingRoot, err := WorkspaceStagingRoot(root, tmp)
	if err != nil {
		t.Fatal(err)
	}
	if err := osMkdirAllFn(filepath.Join(stagingRoot, "oldop"), 0o755); err != nil {
		t.Fatal(err)
	}
	osRemoveAllFn = func(path string) error {
		if strings.Contains(path, "oldop") {
			return errors.New("remove op failed")
		}
		return os.RemoveAll(path)
	}
	if err := CleanupCrashArtifacts(ctx, []string{root}, "current"); err == nil || !strings.Contains(err.Error(), "remove op failed") {
		t.Fatalf("remove op err = %v", err)
	}
	osRemoveAllFn = os.RemoveAll

	osReadDirFn = func(path string) ([]fs.DirEntry, error) {
		if path == stagingRoot {
			return nil, errors.New("read staging failed")
		}
		return os.ReadDir(path)
	}
	if err := CleanupCrashArtifacts(ctx, []string{root}, ""); err == nil || !strings.Contains(err.Error(), "read staging root") {
		t.Fatalf("read staging err = %v", err)
	}
	osReadDirFn = os.ReadDir

	artifactRoot := filepath.Join(root, "leftovers")
	if err := osMkdirAllFn(artifactRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(artifactRoot, ".old.deadbeef"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	osRemoveAllFn = func(path string) error {
		if strings.Contains(path, ".old.") {
			return errors.New("cleanup artifact failed")
		}
		return os.RemoveAll(path)
	}
	if err := CleanupCrashArtifacts(ctx, []string{artifactRoot}, ""); err == nil || !strings.Contains(err.Error(), "cleanup leftover artifact") {
		t.Fatalf("artifact cleanup err = %v", err)
	}
}

func TestPrepareFileAndDirContextHooks(t *testing.T) {
	restoreStagingHooks(t)
	if _, err := PrepareFile(nil, filepath.Join(t.TempDir(), "x.json")); err == nil {
		t.Fatal("expected missing tmp root error with nil ctx")
	}
	if _, err := PrepareDir(nil, filepath.Join(t.TempDir(), "target")); err == nil {
		t.Fatal("expected missing tmp root error with nil ctx")
	}
	ctx := WithTmpRoot(WithOpID(context.Background(), "mkdir-fail"), t.TempDir())
	osMkdirAllFn = func(path string, perm os.FileMode) error {
		if strings.Contains(path, "mkdir-fail") {
			return errors.New("mkdir staging failed")
		}
		return os.MkdirAll(path, perm)
	}
	if _, err := PrepareFile(ctx, filepath.Join(t.TempDir(), "nested", "out.json")); err == nil || !strings.Contains(err.Error(), "create file staging dir") {
		t.Fatalf("PrepareFile mkdir: %v", err)
	}
	if _, err := PrepareDir(ctx, filepath.Join(t.TempDir(), "nested", "target")); err == nil || !strings.Contains(err.Error(), "create staging dir") {
		t.Fatalf("PrepareDir mkdir: %v", err)
	}
}

func TestFileStagingCommitAndRollbackHookPaths(t *testing.T) {
	restoreStagingHooks(t)
	var nilFile *FileStaging
	if err := nilFile.CommitKeepBackup(); err != nil {
		t.Fatalf("nil commit: %v", err)
	}
	ctx := WithTmpRoot(WithOpID(context.Background(), "file-hooks"), t.TempDir())
	s, err := PrepareFile(ctx, filepath.Join(t.TempDir(), "manifest.json"))
	if err != nil {
		t.Fatal(err)
	}
	target := s.TargetPath
	osStatFn = func(path string) (os.FileInfo, error) {
		if path == target {
			return nil, errors.New("stat target failed")
		}
		return os.Stat(path)
	}
	if err := s.CommitKeepBackup(); err == nil || !strings.Contains(err.Error(), "stat target file") {
		t.Fatalf("stat target err = %v", err)
	}
	osStatFn = os.Stat

	if err := os.WriteFile(s.StagingPath, []byte("data"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(target, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	osRenameFn = func(oldpath, newpath string) error {
		if oldpath == target && strings.Contains(newpath, ".old.") {
			return errors.New("backup failed")
		}
		return os.Rename(oldpath, newpath)
	}
	if err := s.CommitKeepBackup(); err == nil || !strings.Contains(err.Error(), "backup target file") {
		t.Fatalf("backup err = %v", err)
	}
	osRenameFn = os.Rename

	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("commit: %v", err)
	}
	osStatFn = func(path string) (os.FileInfo, error) {
		if path == s.BackupPath {
			return nil, errors.New("stat backup failed")
		}
		return os.Stat(path)
	}
	if err := s.Rollback(); err == nil || !strings.Contains(err.Error(), "stat backup file") {
		t.Fatalf("stat backup err = %v", err)
	}
	osStatFn = os.Stat

	osRenameFn = func(oldpath, newpath string) error {
		if oldpath == s.BackupPath {
			return errors.New("restore failed")
		}
		return os.Rename(oldpath, newpath)
	}
	if err := s.Rollback(); err == nil || !strings.Contains(err.Error(), "rollback restore backup file") {
		t.Fatalf("restore err = %v", err)
	}
}

func TestDirStagingCommitRollbackAndAtomicHooks(t *testing.T) {
	restoreStagingHooks(t)
	var nilDir *DirStaging
	if err := nilDir.Commit(); err != nil {
		t.Fatalf("nil commit: %v", err)
	}
	logDirStagingCommit(nil)

	ctx := WithTmpRoot(WithOpID(context.Background(), "dir-hooks"), t.TempDir())
	target := filepath.Join(t.TempDir(), "live")
	s, err := PrepareDir(ctx, target)
	if err != nil {
		t.Fatal(err)
	}
	osStatFn = func(path string) (os.FileInfo, error) {
		if path == target {
			return nil, errors.New("stat target dir failed")
		}
		return os.Stat(path)
	}
	if err := s.CommitKeepBackup(); err == nil || !strings.Contains(err.Error(), "stat target dir") {
		t.Fatalf("stat target dir err = %v", err)
	}
	osStatFn = os.Stat

	if err := os.WriteFile(filepath.Join(s.StagingDir, "new.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	osRenameFn = func(oldpath, newpath string) error {
		if oldpath == s.StagingDir {
			return errors.New("promote failed")
		}
		return os.Rename(oldpath, newpath)
	}
	if err := s.CommitKeepBackup(); err == nil {
		t.Fatal("expected promote failure")
	}
	osRenameFn = os.Rename
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatal(err)
	}

	// Rollback error branches with HadTarget.
	s.HadTarget = true
	s.BackupDir = filepath.Join(t.TempDir(), "missing-backup")
	osStatFn = func(path string) (os.FileInfo, error) {
		if path == s.BackupDir {
			return nil, errors.New("stat backup dir failed")
		}
		return os.Stat(path)
	}
	if err := s.Rollback(); err == nil || !strings.Contains(err.Error(), "stat backup dir") {
		t.Fatalf("stat backup dir err = %v", err)
	}
	osStatFn = os.Stat

	if err := os.MkdirAll(s.BackupDir, 0o755); err != nil {
		t.Fatal(err)
	}
	osRenameFn = func(oldpath, newpath string) error {
		if oldpath == s.TargetDir && strings.Contains(newpath, ".failed.") {
			return errors.New("move new target failed")
		}
		return os.Rename(oldpath, newpath)
	}
	if err := s.Rollback(); err == nil || !strings.Contains(err.Error(), "rollback move new target") {
		t.Fatalf("move new err = %v", err)
	}
	osRenameFn = os.Rename

	osStatFn = func(path string) (os.FileInfo, error) {
		if path == s.TargetDir {
			return nil, errors.New("stat live target failed")
		}
		return os.Stat(path)
	}
	if err := s.Rollback(); err == nil || !strings.Contains(err.Error(), "stat target dir for rollback") {
		t.Fatalf("stat live err = %v", err)
	}
	osStatFn = os.Stat

	osRenameFn = func(oldpath, newpath string) error {
		if oldpath == s.BackupDir {
			return errors.New("restore backup dir failed")
		}
		return os.Rename(oldpath, newpath)
	}
	if err := s.Rollback(); err == nil || !strings.Contains(err.Error(), "rollback restore backup") {
		t.Fatalf("restore backup err = %v", err)
	}
}

func TestWriteFileAtomicHookFailures(t *testing.T) {
	restoreStagingHooks(t)
	osCreateTempFn = func(dir, pattern string) (*os.File, error) {
		return nil, errors.New("create temp failed")
	}
	if err := WriteFileAtomic(filepath.Join(t.TempDir(), "out.txt"), []byte("x"), 0o644); err == nil || !strings.Contains(err.Error(), "create temp file") {
		t.Fatalf("create temp err = %v", err)
	}
	osCreateTempFn = os.CreateTemp

	dir := t.TempDir()
	if os.Geteuid() != 0 {
		t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
		_ = os.Chmod(dir, 0o555)
		path := filepath.Join(dir, "blocked.txt")
		if err := WriteFileAtomic(path, []byte("data"), 0o644); err == nil {
			t.Fatal("expected write failure in read-only dir")
		}
	}
}

func TestWithStagingDirCanceledBeforeCommit(t *testing.T) {
	ctx, cancel := context.WithCancel(WithTmpRoot(context.Background(), t.TempDir()))
	target := filepath.Join(t.TempDir(), "target")
	err := WithStagingDir(ctx, target, func(stagingDir string) error {
		cancel()
		return nil
	})
	if err == nil || !strings.Contains(err.Error(), context.Canceled.Error()) {
		t.Fatalf("canceled before commit: %v", err)
	}
}

func TestAtomicReplaceDirStatNonNotExist(t *testing.T) {
	restoreStagingHooks(t)
	staging := filepath.Join(t.TempDir(), "stage")
	target := filepath.Join(t.TempDir(), "target")
	backup := target + ".old.op"
	if err := os.MkdirAll(staging, 0o755); err != nil {
		t.Fatal(err)
	}
	osStatFn = func(path string) (os.FileInfo, error) {
		if path == target {
			return nil, errors.New("stat target failed")
		}
		return os.Stat(path)
	}
	if err := atomicReplaceDir(staging, target, backup); err == nil || !strings.Contains(err.Error(), "stat target dir") {
		t.Fatalf("atomic stat err = %v", err)
	}
}

func TestCleanupCrashArtifactsContextAndEntryGuards(t *testing.T) {
	restoreStagingHooks(t)
	tmp := t.TempDir()
	root := filepath.Join(tmp, "ws")
	stagingRoot, err := WorkspaceStagingRoot(root, tmp)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(stagingRoot, "staleop"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(stagingRoot, "file-not-dir"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(WithTmpRoot(context.Background(), tmp))
	osReadDirFn = func(path string) ([]fs.DirEntry, error) {
		entries, err := os.ReadDir(path)
		if path == stagingRoot && err == nil {
			cancel()
		}
		return entries, err
	}
	if err := CleanupCrashArtifacts(ctx, []string{root}, "current"); err == nil {
		t.Fatal("expected canceled during staging cleanup")
	}
	osReadDirFn = os.ReadDir

	ctx = WithTmpRoot(context.Background(), tmp)
	if err := CleanupCrashArtifacts(ctx, []string{root}, "current"); err != nil {
		t.Fatalf("cleanup with file entry: %v", err)
	}

}

func TestNilFileStagingCommitAndDirCommitWrap(t *testing.T) {
	var f *FileStaging
	if err := f.CommitKeepBackup(); err != nil {
		t.Fatalf("nil file commit: %v", err)
	}
	restoreStagingHooks(t)
	ctx := WithTmpRoot(WithOpID(context.Background(), "commit-wrap-err"), t.TempDir())
	s, err := PrepareDir(ctx, filepath.Join(t.TempDir(), "live"))
	if err != nil {
		t.Fatal(err)
	}
	osRenameFn = func(string, string) error { return errors.New("promote failed") }
	if err := s.Commit(); err == nil {
		t.Fatal("expected wrapped commit failure")
	}
}

func TestWriteFileAtomicWriteChmodCloseHooks(t *testing.T) {
	restoreStagingHooks(t)
	path := filepath.Join(t.TempDir(), "out.txt")
	writeFileAtomicWriteFn = func(*os.File, []byte) (int, error) {
		return 0, errors.New("write failed")
	}
	if err := WriteFileAtomic(path, []byte("x"), 0o644); err == nil || !strings.Contains(err.Error(), "write temp file") {
		t.Fatalf("write err = %v", err)
	}
	writeFileAtomicWriteFn = func(f *os.File, data []byte) (int, error) { return f.Write(data) }

	writeFileAtomicChmodFn = func(*os.File, os.FileMode) error { return errors.New("chmod failed") }
	if err := WriteFileAtomic(path, []byte("x"), 0o644); err == nil || !strings.Contains(err.Error(), "chmod temp file") {
		t.Fatalf("chmod err = %v", err)
	}
	writeFileAtomicChmodFn = func(f *os.File, perm os.FileMode) error { return f.Chmod(perm) }

	writeFileAtomicCloseFn = func(*os.File) error { return errors.New("close failed") }
	if err := WriteFileAtomic(path, []byte("x"), 0o644); err == nil || !strings.Contains(err.Error(), "close temp file") {
		t.Fatalf("close err = %v", err)
	}
}

func TestWithStagingDirCanceledAfterCallbackBeforeCommit(t *testing.T) {
	ctx, cancel := context.WithCancel(WithTmpRoot(context.Background(), t.TempDir()))
	target := filepath.Join(t.TempDir(), "promoted")
	err := WithStagingDir(ctx, target, func(stagingDir string) error {
		cancel()
		return nil
	})
	if err == nil || !strings.Contains(err.Error(), context.Canceled.Error()) {
		t.Fatalf("want cancel before commit, got %v", err)
	}
}

func TestSplitPathSegmentsVolumePrefixHook(t *testing.T) {
	restoreStagingHooks(t)
	filepathVolumeNameFn = func(string) string { return "Z:" }
	if got := splitPathSegments(`Z:\api\crm\proto`); len(got) == 0 {
		t.Fatalf("segments = %#v", got)
	}
}

func TestCleanupCheckContextCallSites(t *testing.T) {
	restoreStagingHooks(t)
	tmp := t.TempDir()
	root := filepath.Join(tmp, "ws")
	ctx := WithTmpRoot(context.Background(), tmp)

	calls := 0
	cleanupCheckContextFn = func(context.Context) error {
		calls++
		if calls == 2 {
			return errors.New("staging loop canceled")
		}
		return nil
	}
	if err := CleanupCrashArtifacts(ctx, []string{root}, ""); err == nil || !strings.Contains(err.Error(), "staging loop canceled") {
		t.Fatalf("staging loop check err = %v calls=%d", err, calls)
	}

	calls = 0
	cleanupCheckContextFn = func(context.Context) error {
		calls++
		if calls == 3 {
			return errors.New("normalized root loop canceled")
		}
		return nil
	}
	if err := CleanupCrashArtifacts(ctx, []string{root}, ""); err == nil || !strings.Contains(err.Error(), "normalized root loop canceled") {
		t.Fatalf("normalized root loop check err = %v calls=%d", err, calls)
	}

	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "left.old.op"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	calls = 0
	cleanupCheckContextFn = func(context.Context) error {
		calls++
		if calls == 4 {
			return errors.New("artifact scan canceled")
		}
		return nil
	}
	if err := CleanupCrashArtifacts(ctx, []string{root}, ""); err == nil || !strings.Contains(err.Error(), "artifact scan canceled") {
		t.Fatalf("artifact loop check err = %v calls=%d", err, calls)
	}
	cleanupCheckContextFn = func(ctx context.Context) error {
		select {
		case <-ctx.Done():
			return ctx.Err()
		default:
			return nil
		}
	}

	root2 := filepath.Join(tmp, "ws2")
	osReadDirFn = func(path string) ([]fs.DirEntry, error) {
		if path == root2 {
			return []fs.DirEntry{fakeDirEntry{name: "", isDir: true}, fakeDirEntry{name: "stale.old.op", isDir: true}}, nil
		}
		return os.ReadDir(path)
	}
	if err := os.MkdirAll(filepath.Join(root2, "stale.old.op"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := CleanupCrashArtifacts(ctx, []string{root2}, ""); err != nil {
		t.Fatalf("empty name skip: %v", err)
	}
	osReadDirFn = os.ReadDir
}

func TestCleanupRemovesEmptyStagingRoot(t *testing.T) {
	tmp := t.TempDir()
	ctx := WithTmpRoot(context.Background(), tmp)
	stagingRoot := filepath.Join(tmp, "staging")
	if err := os.MkdirAll(stagingRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := CleanupCrashArtifacts(ctx, []string{filepath.Join(tmp, "ws")}, "op"); err != nil {
		t.Fatalf("cleanup: %v", err)
	}
}

func TestFileStagingSecondCommitNoOp(t *testing.T) {
	ctx := WithTmpRoot(WithOpID(context.Background(), "twice"), t.TempDir())
	s, err := PrepareFile(ctx, filepath.Join(t.TempDir(), "twice.json"))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(s.StagingPath, []byte("v"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatal(err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("second commit should no-op: %v", err)
	}
}

func TestWithStagingDirCommitFailure(t *testing.T) {
	restoreStagingHooks(t)
	ctx := WithTmpRoot(WithOpID(context.Background(), "commit-fail"), t.TempDir())
	target := filepath.Join(t.TempDir(), "live")
	osRenameFn = func(string, string) error { return errors.New("commit promote failed") }
	err := WithStagingDir(ctx, target, func(stagingDir string) error {
		return os.WriteFile(filepath.Join(stagingDir, "x.txt"), []byte("x"), 0o644)
	})
	if err == nil || !strings.Contains(err.Error(), "commit promote failed") {
		t.Fatalf("commit err = %v", err)
	}
}

func TestTmpRootAndPathGuardResiduals(t *testing.T) {
	if _, ok := tmpRootFromContext(context.WithValue(context.Background(), tmpRootKey{}, "   ")); ok {
		t.Fatal("blank tmp root in context should miss")
	}
	if _, ok := tmpRootFromContext(context.WithValue(context.Background(), tmpRootKey{}, 42)); ok {
		t.Fatal("non-string tmp root should miss")
	}
	if anomalousRuntimeAPICommitTarget("   ") {
		t.Fatal("blank target is not anomalous")
	}
	if parts := splitPathSegments(filepath.VolumeName(os.TempDir()) + string(filepath.Separator) + "api" + string(filepath.Separator) + "app"); len(parts) == 0 {
		t.Fatal("expected volume-split segments")
	}
}
