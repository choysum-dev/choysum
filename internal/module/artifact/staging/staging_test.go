// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package staging

import (
	"bytes"
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestWithOpIDAndOpIDFromContext_EdgeCases(t *testing.T) {
	if got := WithOpID(context.TODO(), ""); got == nil {
		t.Fatalf("expected WithOpID to return a background context for empty opid")
	}
	if got := WithOpID(context.Background(), "."); got == nil {
		t.Fatalf("expected sanitized dot opid to still return a context")
	}
	if _, ok := OpIDFromContext(context.Background()); ok {
		t.Fatalf("expected background context to have no opid")
	}
	if _, ok := OpIDFromContext(context.TODO()); ok {
		t.Fatalf("expected TODO context to have no opid")
	}
}

func TestPrepareDirAndWithStagingDir_InputValidation(t *testing.T) {
	if _, err := PrepareDir(context.Background(), ""); err == nil {
		t.Fatalf("expected empty targetDir error")
	}
	if _, err := PrepareDir(context.Background(), filepath.Join(t.TempDir(), "dist", "app")); err == nil || !strings.Contains(err.Error(), "tmpRoot is required") {
		t.Fatalf("expected tmpRoot required error, got %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := PrepareDir(ctx, filepath.Join(t.TempDir(), "dist", "app")); err != context.Canceled {
		t.Fatalf("PrepareDir canceled error = %v, want %v", err, context.Canceled)
	}
	if err := WithStagingDir(context.Background(), "", func(string) error { return nil }); err == nil {
		t.Fatalf("expected empty targetDir error")
	}
	if err := WithStagingDir(context.Background(), filepath.Join(t.TempDir(), "dist"), nil); err == nil {
		t.Fatalf("expected nil callback error")
	}
	if err := WithStagingDir(context.Background(), filepath.Join(t.TempDir(), "dist"), func(string) error { return nil }); err == nil || !strings.Contains(err.Error(), "tmpRoot is required") {
		t.Fatalf("expected tmpRoot required error, got %v", err)
	}
	if err := WithStagingDir(ctx, filepath.Join(t.TempDir(), "dist"), func(string) error { return nil }); err != context.Canceled {
		t.Fatalf("WithStagingDir canceled error = %v, want %v", err, context.Canceled)
	}
}

func TestDirStaging_NilAndNoOpBranches(t *testing.T) {
	if err := (*DirStaging)(nil).Abort(); err != nil {
		t.Fatalf("nil Abort error = %v", err)
	}
	if err := (*DirStaging)(nil).Commit(); err != nil {
		t.Fatalf("nil Commit error = %v", err)
	}
	if err := (*DirStaging)(nil).CommitKeepBackup(); err != nil {
		t.Fatalf("nil CommitKeepBackup error = %v", err)
	}
	if err := (*DirStaging)(nil).Finalize(); err != nil {
		t.Fatalf("nil Finalize error = %v", err)
	}
	if err := (*DirStaging)(nil).Rollback(); err != nil {
		t.Fatalf("nil Rollback error = %v", err)
	}

	s := &DirStaging{committed: true}
	if err := s.Abort(); err != nil {
		t.Fatalf("Abort on committed staging: %v", err)
	}
	if err := s.Commit(); err != nil {
		t.Fatalf("Commit on committed staging: %v", err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("CommitKeepBackup on committed staging: %v", err)
	}
	if err := s.Rollback(); err != nil {
		t.Fatalf("Rollback on committed staging without target data: %v", err)
	}

	if err := (&DirStaging{}).Rollback(); err != nil {
		t.Fatalf("Rollback before commit: %v", err)
	}
}

func TestWriteFileAtomicAndAtomicReplaceDir_Errors(t *testing.T) {
	if err := WriteFileAtomic("", []byte("x"), 0o644); err == nil {
		t.Fatalf("expected empty path error")
	}
	if err := atomicReplaceDir("", "/tmp/target", "/tmp/backup"); err == nil {
		t.Fatalf("expected empty path validation error")
	}

	root := t.TempDir()
	target := filepath.Join(root, "dist")
	backup := filepath.Join(root, "dist.old")
	stagingDir := filepath.Join(root, "missing-staging")
	if err := os.MkdirAll(target, 0o755); err != nil {
		t.Fatalf("mkdir target: %v", err)
	}
	if err := os.WriteFile(filepath.Join(target, "old.txt"), []byte("old"), 0o644); err != nil {
		t.Fatalf("seed target: %v", err)
	}

	if err := atomicReplaceDir(stagingDir, target, backup); err == nil {
		t.Fatalf("expected promote staging dir error")
	}
	if _, err := os.Stat(filepath.Join(target, "old.txt")); err != nil {
		t.Fatalf("expected target restored after failed promote: %v", err)
	}
}

func TestWithStagingDir_SuccessReplaces(t *testing.T) {
	base := t.TempDir()
	target := filepath.Join(base, "dist", "app", "assets")
	ctx := WithTmpRoot(context.Background(), filepath.Join(base, "custom-tmp"))
	if err := os.MkdirAll(target, 0o755); err != nil {
		t.Fatalf("mkdir target: %v", err)
	}
	if err := os.WriteFile(filepath.Join(target, "old.txt"), []byte("old"), 0o644); err != nil {
		t.Fatalf("write old: %v", err)
	}

	err := WithStagingDir(ctx, target, func(stagingDir string) error {
		if err := os.MkdirAll(stagingDir, 0o755); err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(stagingDir, "new.txt"), []byte("new"), 0o644)
	})
	if err != nil {
		t.Fatalf("WithStagingDir: %v", err)
	}

	if _, err := os.Stat(filepath.Join(target, "new.txt")); err != nil {
		t.Fatalf("expected new.txt: %v", err)
	}
	if _, err := os.Stat(filepath.Join(target, "old.txt")); err == nil {
		t.Fatalf("expected old.txt removed")
	}
}

func TestWithStagingDir_FailureDoesNotReplace(t *testing.T) {
	base := t.TempDir()
	target := filepath.Join(base, "dist", "app", "assets")
	ctx := WithTmpRoot(context.Background(), filepath.Join(base, "custom-tmp"))
	if err := os.MkdirAll(target, 0o755); err != nil {
		t.Fatalf("mkdir target: %v", err)
	}
	if err := os.WriteFile(filepath.Join(target, "old.txt"), []byte("old"), 0o644); err != nil {
		t.Fatalf("write old: %v", err)
	}

	err := WithStagingDir(ctx, target, func(stagingDir string) error {
		if err := os.WriteFile(filepath.Join(stagingDir, "new.txt"), []byte("new"), 0o644); err != nil {
			return err
		}
		return os.ErrPermission
	})
	if err == nil {
		t.Fatalf("expected error")
	}

	if _, err := os.Stat(filepath.Join(target, "old.txt")); err != nil {
		t.Fatalf("expected old.txt still present: %v", err)
	}
	if _, err := os.Stat(filepath.Join(target, "new.txt")); err == nil {
		t.Fatalf("expected new.txt not present")
	}
}

func TestWithStagingDir_UsesOpIDFromContext(t *testing.T) {
	base := t.TempDir()
	target := filepath.Join(base, "dist", "app", "assets")
	tmpRoot := filepath.Join(base, "custom-tmp")

	opid := "op-test-123"
	ctx := WithTmpRoot(WithOpID(context.Background(), opid), tmpRoot)

	var gotStagingDir string
	err := WithStagingDir(ctx, target, func(stagingDir string) error {
		gotStagingDir = stagingDir
		return os.WriteFile(filepath.Join(stagingDir, "ok.txt"), []byte("ok"), 0o644)
	})
	if err != nil {
		t.Fatalf("WithStagingDir: %v", err)
	}
	if gotStagingDir == "" {
		t.Fatalf("expected staging dir")
	}
	stagingRoot, err := WorkspaceStagingRoot(filepath.Dir(target), tmpRoot)
	if err != nil {
		t.Fatalf("WorkspaceStagingRoot: %v", err)
	}
	wantPrefix := filepath.Join(stagingRoot, opid)
	if filepath.Clean(filepath.Dir(gotStagingDir)) != filepath.Clean(wantPrefix) {
		t.Fatalf("unexpected staging dir parent: got %q, want %q", filepath.Dir(gotStagingDir), wantPrefix)
	}
	if !strings.HasPrefix(filepath.Base(gotStagingDir), filepath.Base(target)+"-") {
		t.Fatalf("unexpected staging dir leaf: %q", filepath.Base(gotStagingDir))
	}
}

func TestPrepareDir_UsesTmpRootFromContext(t *testing.T) {
	base := t.TempDir()
	target := filepath.Join(base, "dist", "app", "assets")
	tmpRoot := filepath.Join(t.TempDir(), "custom-tmp")

	ctx := WithTmpRoot(WithOpID(context.Background(), "op-tmp-root"), tmpRoot)
	s, err := PrepareDir(ctx, target)
	if err != nil {
		t.Fatalf("PrepareDir: %v", err)
	}
	defer s.Abort()

	stagingRoot, err := WorkspaceStagingRoot(filepath.Dir(target), tmpRoot)
	if err != nil {
		t.Fatalf("WorkspaceStagingRoot: %v", err)
	}
	wantParent := filepath.Join(stagingRoot, "op-tmp-root")
	if filepath.Clean(filepath.Dir(s.StagingDir)) != filepath.Clean(wantParent) {
		t.Fatalf("unexpected staging dir parent: got %q, want %q", filepath.Dir(s.StagingDir), wantParent)
	}
}

func TestPrepareDir_CommitReplacesAndSharesOpID(t *testing.T) {
	base := t.TempDir()
	ctx := WithTmpRoot(WithOpID(context.Background(), "op-shared"), filepath.Join(base, "custom-tmp"))

	targetA := filepath.Join(base, "dist", "a")
	targetB := filepath.Join(base, "modules", "api", "a")
	if err := os.MkdirAll(targetA, 0o755); err != nil {
		t.Fatalf("mkdir targetA: %v", err)
	}
	if err := os.MkdirAll(targetB, 0o755); err != nil {
		t.Fatalf("mkdir targetB: %v", err)
	}
	if err := os.WriteFile(filepath.Join(targetA, "old.txt"), []byte("old"), 0o644); err != nil {
		t.Fatalf("seed targetA: %v", err)
	}
	if err := os.WriteFile(filepath.Join(targetB, "old.txt"), []byte("old"), 0o644); err != nil {
		t.Fatalf("seed targetB: %v", err)
	}

	sa, err := PrepareDir(ctx, targetA)
	if err != nil {
		t.Fatalf("PrepareDir A: %v", err)
	}
	defer sa.Abort()

	sb, err := PrepareDir(ctx, targetB)
	if err != nil {
		t.Fatalf("PrepareDir B: %v", err)
	}
	defer sb.Abort()

	if !strings.HasPrefix(filepath.Base(sb.StagingDir), filepath.Base(targetB)+"-") {
		t.Fatalf("unexpected staging dir B leaf: %q", filepath.Base(sb.StagingDir))
	}
	if filepath.Base(filepath.Dir(sa.StagingDir)) != "op-shared" {
		t.Fatalf("unexpected staging dir A opid: %q", sa.StagingDir)
	}
	if filepath.Base(filepath.Dir(sb.StagingDir)) != "op-shared" {
		t.Fatalf("unexpected staging dir B opid: %q", sb.StagingDir)
	}
	if !strings.HasPrefix(filepath.Base(sa.StagingDir), filepath.Base(targetA)+"-") {
		t.Fatalf("unexpected staging dir A leaf: %q", filepath.Base(sa.StagingDir))
	}
	if sa.StagingDir == sb.StagingDir {
		t.Fatalf("expected unique staging dirs for different targets, got %q", sa.StagingDir)
	}

	if err := os.WriteFile(filepath.Join(sa.StagingDir, "new.txt"), []byte("new"), 0o644); err != nil {
		t.Fatalf("write staging A: %v", err)
	}
	if err := os.WriteFile(filepath.Join(sb.StagingDir, "new.txt"), []byte("new"), 0o644); err != nil {
		t.Fatalf("write staging B: %v", err)
	}

	if err := sa.Commit(); err != nil {
		t.Fatalf("Commit A: %v", err)
	}
	if err := sb.Commit(); err != nil {
		t.Fatalf("Commit B: %v", err)
	}

	if _, err := os.Stat(filepath.Join(targetA, "new.txt")); err != nil {
		t.Fatalf("expected targetA new.txt: %v", err)
	}
	if _, err := os.Stat(filepath.Join(targetA, "old.txt")); err == nil {
		t.Fatalf("expected targetA old removed")
	}
	if _, err := os.Stat(filepath.Join(targetB, "new.txt")); err != nil {
		t.Fatalf("expected targetB new.txt: %v", err)
	}
	if _, err := os.Stat(filepath.Join(targetB, "old.txt")); err == nil {
		t.Fatalf("expected targetB old removed")
	}
}

func TestPrepareDir_CommitKeepBackupRollbackRestoresTarget(t *testing.T) {
	t.Parallel()

	base := t.TempDir()
	target := filepath.Join(base, "dist", "app")
	ctx := WithTmpRoot(WithOpID(context.Background(), "rollback-op"), filepath.Join(base, "custom-tmp"))
	if err := os.MkdirAll(target, 0o755); err != nil {
		t.Fatalf("mkdir target: %v", err)
	}
	if err := os.WriteFile(filepath.Join(target, "old.txt"), []byte("old"), 0o644); err != nil {
		t.Fatalf("seed target: %v", err)
	}

	s, err := PrepareDir(ctx, target)
	if err != nil {
		t.Fatalf("PrepareDir: %v", err)
	}
	defer s.Abort()

	if err := os.WriteFile(filepath.Join(s.StagingDir, "new.txt"), []byte("new"), 0o644); err != nil {
		t.Fatalf("write staging: %v", err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("CommitKeepBackup: %v", err)
	}
	if err := s.Rollback(); err != nil {
		t.Fatalf("Rollback: %v", err)
	}

	if _, err := os.Stat(filepath.Join(target, "old.txt")); err != nil {
		t.Fatalf("expected old target restored: %v", err)
	}
	if _, err := os.Stat(filepath.Join(target, "new.txt")); err == nil {
		t.Fatalf("expected promoted file removed after rollback")
	}
	if _, err := os.Stat(target + ".failed." + s.OpID); err == nil {
		t.Fatalf("expected failed target artifact removed")
	}
}

func TestPrepareDir_RollbackRemovesNewTargetWhenOriginalMissing(t *testing.T) {
	t.Parallel()

	base := t.TempDir()
	target := filepath.Join(base, "dist", "app")
	ctx := WithTmpRoot(WithOpID(context.Background(), "rollback-new"), filepath.Join(base, "custom-tmp"))
	s, err := PrepareDir(ctx, target)
	if err != nil {
		t.Fatalf("PrepareDir: %v", err)
	}
	defer s.Abort()

	if err := os.WriteFile(filepath.Join(s.StagingDir, "new.txt"), []byte("new"), 0o644); err != nil {
		t.Fatalf("write staging: %v", err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("CommitKeepBackup: %v", err)
	}
	if err := s.Rollback(); err != nil {
		t.Fatalf("Rollback: %v", err)
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatalf("expected target removed after rollback, got err=%v", err)
	}
}

func TestCleanupCrashArtifacts_RemovesStaleArtifacts(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	tmpRoot := filepath.Join(t.TempDir(), "custom-tmp")
	currentOp := "keep-me"
	stagingRoot, err := WorkspaceStagingRoot(root, tmpRoot)
	if err != nil {
		t.Fatalf("WorkspaceStagingRoot: %v", err)
	}
	staleStaging := filepath.Join(stagingRoot, "stale-op", "assets")
	currentStaging := filepath.Join(stagingRoot, currentOp, "assets")
	leftoverOld := filepath.Join(root, "dist.old.stale-op")
	leftoverFailed := filepath.Join(root, "dist.failed.stale-op")

	for _, path := range []string{staleStaging, currentStaging, leftoverOld, leftoverFailed} {
		if err := os.MkdirAll(path, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", path, err)
		}
	}
	if err := os.WriteFile(filepath.Join(root, "keep.txt"), []byte("ok"), 0o644); err != nil {
		t.Fatalf("write keep marker: %v", err)
	}

	ctx := WithTmpRoot(context.Background(), tmpRoot)
	if err := CleanupCrashArtifacts(ctx, []string{"", root}, currentOp); err != nil {
		t.Fatalf("CleanupCrashArtifacts() error = %v", err)
	}
	if _, err := os.Stat(filepath.Join(stagingRoot, "stale-op")); err == nil {
		t.Fatalf("expected stale staging op removed")
	}
	if _, err := os.Stat(filepath.Join(stagingRoot, currentOp)); err != nil {
		t.Fatalf("expected current op staging kept: %v", err)
	}
	if _, err := os.Stat(leftoverOld); err == nil {
		t.Fatalf("expected .old artifact removed")
	}
	if _, err := os.Stat(leftoverFailed); err == nil {
		t.Fatalf("expected .failed artifact removed")
	}
	if _, err := os.Stat(filepath.Join(root, "keep.txt")); err != nil {
		t.Fatalf("expected unrelated files preserved: %v", err)
	}
}

func TestCleanupCrashArtifacts_ContextCanceled(t *testing.T) {
	t.Parallel()

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := CleanupCrashArtifacts(ctx, []string{t.TempDir()}, "current"); err != context.Canceled {
		t.Fatalf("CleanupCrashArtifacts() error = %v, want %v", err, context.Canceled)
	}
}

func TestCleanupCrashArtifacts_UsesTmpRootFromContext(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	tmpRoot := filepath.Join(t.TempDir(), "custom-tmp")
	currentOp := "keep-me"
	stagingRoot, err := WorkspaceStagingRoot(root, tmpRoot)
	if err != nil {
		t.Fatalf("WorkspaceStagingRoot: %v", err)
	}
	staleStaging := filepath.Join(stagingRoot, "stale-op", "assets")
	currentStaging := filepath.Join(stagingRoot, currentOp, "assets")

	for _, path := range []string{staleStaging, currentStaging} {
		if err := os.MkdirAll(path, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", path, err)
		}
	}

	ctx := WithTmpRoot(context.Background(), tmpRoot)
	if err := CleanupCrashArtifacts(ctx, []string{root}, currentOp); err != nil {
		t.Fatalf("CleanupCrashArtifacts() error = %v", err)
	}
	if _, err := os.Stat(filepath.Join(stagingRoot, "stale-op")); err == nil {
		t.Fatalf("expected stale staging op removed")
	}
	if _, err := os.Stat(filepath.Join(stagingRoot, currentOp)); err != nil {
		t.Fatalf("expected current op staging kept: %v", err)
	}
}

func TestWorkspaceStagingRoot_IsSharedAcrossChoysumTargets(t *testing.T) {
	t.Parallel()

	repoRoot := t.TempDir()
	tmpRoot := filepath.Join(t.TempDir(), "custom-tmp")

	distTarget := filepath.Join(repoRoot, ".choysum", "dist", "apps", "auth")
	generatedTarget := filepath.Join(repoRoot, ".choysum", "generated", "proto", "auth")

	distStagingRoot, err := WorkspaceStagingRoot(distTarget, tmpRoot)
	if err != nil {
		t.Fatalf("WorkspaceStagingRoot(dist) error = %v", err)
	}
	generatedStagingRoot, err := WorkspaceStagingRoot(generatedTarget, tmpRoot)
	if err != nil {
		t.Fatalf("WorkspaceStagingRoot(generated) error = %v", err)
	}

	if filepath.Clean(distStagingRoot) != filepath.Clean(generatedStagingRoot) {
		t.Fatalf("expected dist and generated staging roots to match, got dist=%q generated=%q", distStagingRoot, generatedStagingRoot)
	}
	wantStagingRoot := filepath.Join(tmpRoot, "staging")
	if filepath.Clean(distStagingRoot) != filepath.Clean(wantStagingRoot) {
		t.Fatalf("expected staging root %q, got %q", wantStagingRoot, distStagingRoot)
	}
	if strings.Contains(filepath.ToSlash(distStagingRoot), "/workspaces/") {
		t.Fatalf("expected staging root without workspace-key segment, got %q", distStagingRoot)
	}
	if filepath.Base(distStagingRoot) != "staging" {
		t.Fatalf("expected staging root leaf to be 'staging', got %q", filepath.Base(distStagingRoot))
	}
}

func TestWorkspaceStagingRoot_UsesRepoRootForClassicDistAndModulesPaths(t *testing.T) {
	t.Parallel()

	repoRoot := t.TempDir()
	tmpRoot := filepath.Join(t.TempDir(), "custom-tmp")

	distTarget := filepath.Join(repoRoot, "dist", "apps", "auth")
	modulesTarget := filepath.Join(repoRoot, "modules", "auth")

	distStagingRoot, err := WorkspaceStagingRoot(distTarget, tmpRoot)
	if err != nil {
		t.Fatalf("WorkspaceStagingRoot(dist) error = %v", err)
	}
	modulesStagingRoot, err := WorkspaceStagingRoot(modulesTarget, tmpRoot)
	if err != nil {
		t.Fatalf("WorkspaceStagingRoot(modules) error = %v", err)
	}

	if filepath.Clean(distStagingRoot) != filepath.Clean(modulesStagingRoot) {
		t.Fatalf("expected dist and modules staging roots to match, got dist=%q modules=%q", distStagingRoot, modulesStagingRoot)
	}
}

func TestWorkspaceTmpRoot_IsSharedAcrossChoysumTargets(t *testing.T) {
	t.Parallel()

	repoRoot := t.TempDir()
	tmpRoot := filepath.Join(t.TempDir(), "custom-tmp")

	distTarget := filepath.Join(repoRoot, ".choysum", "dist", "apps", "auth")
	generatedTarget := filepath.Join(repoRoot, ".choysum", "generated", "proto", "auth")

	distTmpRoot, err := WorkspaceTmpRoot(distTarget, tmpRoot)
	if err != nil {
		t.Fatalf("WorkspaceTmpRoot(dist) error = %v", err)
	}
	generatedTmpRoot, err := WorkspaceTmpRoot(generatedTarget, tmpRoot)
	if err != nil {
		t.Fatalf("WorkspaceTmpRoot(generated) error = %v", err)
	}

	if filepath.Clean(distTmpRoot) != filepath.Clean(generatedTmpRoot) {
		t.Fatalf("expected dist and generated tmp roots to match, got dist=%q generated=%q", distTmpRoot, generatedTmpRoot)
	}
	if filepath.Clean(distTmpRoot) != filepath.Clean(tmpRoot) {
		t.Fatalf("expected shared tmp root %q, got %q", tmpRoot, distTmpRoot)
	}
	if strings.Contains(filepath.ToSlash(distTmpRoot), "/workspaces/") {
		t.Fatalf("expected workspace tmp root without workspace-key segment, got %q", distTmpRoot)
	}

	distStagingRoot, err := WorkspaceStagingRoot(distTarget, tmpRoot)
	if err != nil {
		t.Fatalf("WorkspaceStagingRoot(dist) error = %v", err)
	}
	if filepath.Clean(distStagingRoot) != filepath.Clean(filepath.Join(distTmpRoot, "staging")) {
		t.Fatalf("expected staging root to be workspace tmp root + staging, got staging=%q tmp=%q", distStagingRoot, distTmpRoot)
	}
}

func TestWriteFileAtomic_ReplacesExistingFile(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "index.js")

	if err := os.WriteFile(path, []byte("old"), 0o644); err != nil {
		t.Fatalf("seed file: %v", err)
	}

	if err := WriteFileAtomic(path, []byte("new"), 0o644); err != nil {
		t.Fatalf("WriteFileAtomic: %v", err)
	}

	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if string(got) != "new" {
		t.Fatalf("expected new content, got %q", string(got))
	}
}

func TestWriteFileAtomic_CreatesParents(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "a", "b", "index.js")

	if err := WriteFileAtomic(path, []byte("ok"), 0o644); err != nil {
		t.Fatalf("WriteFileAtomic: %v", err)
	}

	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	if string(got) != "ok" {
		t.Fatalf("expected ok, got %q", string(got))
	}
}

func TestAnomalousRuntimeAPICommitTarget(t *testing.T) {
	cases := []struct {
		target string
		want   bool
	}{
		{filepath.Join("tmp", "choysum", "api", "base", "proto"), false},
		{filepath.Join("/Users/me/.choysum/api/auth/proto"), false},
		{filepath.Join("tmp", "choysum", "api"), true},
		{filepath.Join("tmp", "choysum", "api", "auth"), true},
		{filepath.Join("tmp", "choysum", "api", "auth", "proto", "extra"), true},
		{filepath.Join("tmp", "choysum", "dist", "bundles"), false},
		{filepath.Join("tmp", "choysum", "generated", "proto", "base"), false},
	}
	for _, tc := range cases {
		if got := anomalousRuntimeAPICommitTarget(tc.target); got != tc.want {
			t.Fatalf("anomalousRuntimeAPICommitTarget(%q)=%v, want %v", tc.target, got, tc.want)
		}
	}
}

func TestLogDirStagingCommit_Level(t *testing.T) {
	t.Parallel()

	t.Run("normal commit is debug", func(t *testing.T) {
		var buf bytes.Buffer
		logger := slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
		logDirStagingCommit(&DirStaging{
			TargetDir:  filepath.Join("tmp", "choysum", "dist", "bundles"),
			StagingDir: filepath.Join("tmp", "staging", "bundles"),
			BackupDir:  filepath.Join("tmp", "choysum", "dist", "bundles.old"),
			HadTarget:  true,
			logger:     logger,
		})
		logs := buf.String()
		if !strings.Contains(logs, `"level":"DEBUG"`) {
			t.Fatalf("expected DEBUG staging commit, got %q", logs)
		}
		if strings.Contains(logs, `"level":"INFO"`) {
			t.Fatalf("normal staging commit must not emit Info, got %q", logs)
		}
		if !strings.Contains(logs, `"msg":"staging dir commit"`) {
			t.Fatalf("expected staging dir commit message, got %q", logs)
		}
	})

	t.Run("anomalous target still warns", func(t *testing.T) {
		var buf bytes.Buffer
		logger := slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelInfo}))
		logDirStagingCommit(&DirStaging{
			TargetDir:  filepath.Join("tmp", "choysum", "api"),
			StagingDir: filepath.Join("tmp", "staging", "api"),
			BackupDir:  filepath.Join("tmp", "choysum", "api.old"),
			HadTarget:  true,
			logger:     logger,
		})
		logs := buf.String()
		if !strings.Contains(logs, `"level":"WARN"`) {
			t.Fatalf("expected WARN for anomalous target, got %q", logs)
		}
		if strings.Contains(logs, `"level":"INFO"`) {
			t.Fatalf("normal commit path must not emit Info, got %q", logs)
		}
	})
}

func TestWriteFileAtomic_ParentAsFile_I5(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	parent := filepath.Join(dir, "as-file")
	if err := os.WriteFile(parent, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(parent, "child.txt")
	if err := WriteFileAtomic(path, []byte("y"), 0o644); err == nil {
		t.Fatal("expected error when parent path is a file")
	}
	if data, err := os.ReadFile(path); err == nil {
		t.Fatalf("must not write through file parent, got %q", data)
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 || entries[0].Name() != "as-file" {
		t.Fatalf("temp file leaked in parent dir: %#v", entries)
	}
}

func TestSplitPathSegments_I5Residuals(t *testing.T) {
	t.Parallel()
	if got := splitPathSegments(""); len(got) != 1 || got[0] != "." {
		t.Fatalf("empty cleans to dot = %#v", got)
	}
	if got := splitPathSegments(string(filepath.Separator)); got != nil {
		t.Fatalf("root = %#v", got)
	}
	got := splitPathSegments(filepath.Join(".", "a", "b"))
	if len(got) != 2 || got[0] != "a" || got[1] != "b" {
		t.Fatalf("dot-prefixed = %#v", got)
	}
}

func TestDirStaging_RollbackNoPriorTarget_I5(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	target := filepath.Join(t.TempDir(), "dist", "app")
	ctx := WithTmpRoot(context.Background(), tmpRoot)
	s, err := PrepareDir(ctx, target)
	if err != nil {
		t.Fatalf("PrepareDir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(s.StagingDir, "out.txt"), []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("CommitKeepBackup: %v", err)
	}
	if raw, err := os.ReadFile(filepath.Join(target, "out.txt")); err != nil || string(raw) != "new" {
		t.Fatalf("target content after commit = %q %v", raw, err)
	}
	stagingDir := s.StagingDir
	if err := s.Rollback(); err != nil {
		t.Fatalf("Rollback: %v", err)
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatalf("no-prior-target rollback should remove target, stat=%v", err)
	}
	if _, err := os.Stat(stagingDir); !os.IsNotExist(err) {
		t.Fatalf("rollback should clean staging dir, stat=%v", err)
	}
}

func TestDirStaging_FinalizeAfterKeepBackup_I5(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	target := filepath.Join(t.TempDir(), "dist", "keep")
	if err := os.MkdirAll(target, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(target, "old.txt"), []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx := WithTmpRoot(context.Background(), tmpRoot)
	s, err := PrepareDir(ctx, target)
	if err != nil {
		t.Fatalf("PrepareDir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(s.StagingDir, "new.txt"), []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("CommitKeepBackup: %v", err)
	}
	if s.BackupDir == "" {
		t.Fatal("expected backup dir")
	}
	if raw, err := os.ReadFile(filepath.Join(s.BackupDir, "old.txt")); err != nil || string(raw) != "old" {
		t.Fatalf("backup should retain old target = %q %v", raw, err)
	}
	if err := s.Finalize(); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	if _, err := os.Stat(s.BackupDir); !os.IsNotExist(err) {
		t.Fatalf("Finalize should remove backup, stat=%v", err)
	}
	if raw, err := os.ReadFile(filepath.Join(target, "new.txt")); err != nil || string(raw) != "new" {
		t.Fatalf("target content = %q %v", raw, err)
	}
}

func TestWithStagingDir_Success_I5(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	target := filepath.Join(t.TempDir(), "dist", "cb")
	ctx := WithTmpRoot(context.Background(), tmpRoot)
	var saw string
	if err := WithStagingDir(ctx, target, func(dir string) error {
		saw = dir
		return os.WriteFile(filepath.Join(dir, "ok.txt"), []byte("1"), 0o644)
	}); err != nil {
		t.Fatalf("WithStagingDir: %v", err)
	}
	if strings.TrimSpace(saw) == "" {
		t.Fatal("expected staging dir callback")
	}
	if raw, err := os.ReadFile(filepath.Join(target, "ok.txt")); err != nil || string(raw) != "1" {
		t.Fatalf("committed = %q %v", raw, err)
	}
}

func TestNormalizeTmpRoot_RootRejected_I5(t *testing.T) {
	t.Parallel()
	if runtime.GOOS == "windows" {
		// Product check compares against filepath.Separator only; volume roots like C:\ are not rejected.
		t.Skip("normalizeTmpRoot root reject is POSIX Separator-based")
	}
	if _, err := normalizeTmpRoot(string(filepath.Separator)); err == nil {
		t.Fatal("root tmpRoot must be rejected")
	}
}

func TestDirStaging_AbortRemovesStaging_I5(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	target := filepath.Join(t.TempDir(), "dist", "abort")
	ctx := WithTmpRoot(context.Background(), tmpRoot)
	s, err := PrepareDir(ctx, target)
	if err != nil {
		t.Fatalf("PrepareDir: %v", err)
	}
	stagingDir := s.StagingDir
	if err := os.WriteFile(filepath.Join(stagingDir, "x.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.Abort(); err != nil {
		t.Fatalf("Abort: %v", err)
	}
	if _, err := os.Stat(stagingDir); !os.IsNotExist(err) {
		t.Fatalf("Abort should remove staging dir, stat=%v", err)
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatalf("Abort must not create target, stat=%v", err)
	}
}

func TestFileStaging_RollbackMissingBackup_I5(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	target := filepath.Join(t.TempDir(), "dist", "file.txt")
	if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(target, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx := WithTmpRoot(context.Background(), tmpRoot)
	s, err := PrepareFile(ctx, target)
	if err != nil {
		t.Fatalf("PrepareFile: %v", err)
	}
	if err := os.WriteFile(s.StagingPath, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("CommitKeepBackup: %v", err)
	}
	if !s.HadTarget || s.BackupPath == "" {
		t.Fatalf("expected backup after commit: %#v", s)
	}
	if err := os.Remove(s.BackupPath); err != nil {
		t.Fatal(err)
	}
	// Contract: missing backup makes Rollback a successful no-op; promoted target stays.
	if err := s.Rollback(); err != nil {
		t.Fatalf("missing backup should no-op: %v", err)
	}
	if raw, err := os.ReadFile(target); err != nil || string(raw) != "new" {
		t.Fatalf("target should remain promoted = %q %v", raw, err)
	}
}

func TestFileStaging_RollbackNoPriorTarget_I5(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	target := filepath.Join(t.TempDir(), "dist", "fresh.txt")
	ctx := WithTmpRoot(context.Background(), tmpRoot)
	s, err := PrepareFile(ctx, target)
	if err != nil {
		t.Fatalf("PrepareFile: %v", err)
	}
	if err := os.WriteFile(s.StagingPath, []byte("only"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := s.CommitKeepBackup(); err != nil {
		t.Fatalf("CommitKeepBackup: %v", err)
	}
	if s.HadTarget {
		t.Fatal("expected no prior target")
	}
	if err := s.Rollback(); err != nil {
		t.Fatalf("Rollback: %v", err)
	}
	if _, err := os.Stat(target); !os.IsNotExist(err) {
		t.Fatalf("rollback should remove new file, stat=%v", err)
	}
}

func TestWriteFileAtomic_EmptyPath(t *testing.T) {
	t.Parallel()

	if err := WriteFileAtomic("", []byte("x"), 0o644); err == nil || !strings.Contains(err.Error(), "path is empty") {
		t.Fatalf("expected empty path error, got %v", err)
	}
}

func TestWriteFileAtomic_OverwriteExisting(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	path := filepath.Join(dir, "out.txt")
	if err := os.WriteFile(path, []byte("old"), 0o644); err != nil {
		t.Fatalf("seed: %v", err)
	}
	if err := WriteFileAtomic(path, []byte("new"), 0o600); err != nil {
		t.Fatalf("WriteFileAtomic: %v", err)
	}
	body, err := os.ReadFile(path)
	if err != nil || string(body) != "new" {
		t.Fatalf("body=%q err=%v", body, err)
	}
	if runtime.GOOS != "windows" {
		info, err := os.Stat(path)
		if err != nil {
			t.Fatalf("stat: %v", err)
		}
		if info.Mode().Perm() != 0o600 {
			t.Fatalf("mode=%v, want 0o600", info.Mode().Perm())
		}
	}
}

func TestSanitizeStagingEntryAndNormalizeTmpRoot(t *testing.T) {
	t.Parallel()

	if got := sanitizeStagingEntry(""); got != "" {
		t.Fatalf("empty => %q", got)
	}
	if got := sanitizeStagingEntry("."); got != "" {
		t.Fatalf("dot => %q", got)
	}
	if got := sanitizeStagingEntry("App Name!v2"); got != "App_Name_v2" {
		t.Fatalf("sanitize = %q", got)
	}
	if got := sanitizeStagingEntry("___"); got != "" {
		t.Fatalf("trim-only => %q", got)
	}

	if _, err := normalizeTmpRoot(""); err == nil {
		t.Fatal("expected empty tmpRoot error")
	}
	if _, err := normalizeTmpRoot(" \t "); err == nil {
		t.Fatal("expected whitespace-only tmpRoot error")
	}
	root := t.TempDir()
	got, err := normalizeTmpRoot(root)
	if err != nil {
		t.Fatalf("normalizeTmpRoot: %v", err)
	}
	abs, _ := filepath.Abs(root)
	if got != filepath.Clean(abs) {
		t.Fatalf("normalizeTmpRoot = %q, want %q", got, filepath.Clean(abs))
	}

	name := stagingEntryName("dir", filepath.Join(root, "My App"))
	if !strings.HasPrefix(name, "My_App-") {
		t.Fatalf("stagingEntryName = %q", name)
	}
	nameEmpty := stagingEntryName("dir", "___")
	if !strings.HasPrefix(nameEmpty, "dir-") {
		t.Fatalf("stagingEntryName fallback = %q", nameEmpty)
	}
}

func TestSplitPathSegments(t *testing.T) {
	t.Parallel()

	got := splitPathSegments(filepath.Join("a", "b", "c"))
	if len(got) != 3 || got[0] != "a" || got[1] != "b" || got[2] != "c" {
		t.Fatalf("segments = %#v", got)
	}
	abs := splitPathSegments(filepath.Join(t.TempDir(), "a", "b"))
	if len(abs) < 2 || abs[len(abs)-2] != "a" || abs[len(abs)-1] != "b" {
		t.Fatalf("absolute segments = %#v", abs)
	}
}
