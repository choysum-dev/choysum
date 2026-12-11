// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package staging

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	"github.com/rs/xid"
	xfmt "golang.org/x/exp/errors/fmt"
)

type opIDKey struct{}
type tmpRootKey struct{}
type loggerKey struct{}

// NewOpID generates an operation id suitable for grouping staging operations.
func NewOpID() string {
	return xid.New().String()
}

// WithOpID associates an opid with ctx.
// When present, WithStagingDir will reuse this opid for its staging directory name.
func WithOpID(ctx context.Context, opid string) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	opid = filepath.Clean(opid)
	if opid == "." || opid == string(filepath.Separator) {
		opid = ""
	}
	if opid == "" {
		return ctx
	}
	return context.WithValue(ctx, opIDKey{}, opid)
}

// OpIDFromContext returns the opid associated with ctx.
func OpIDFromContext(ctx context.Context) (string, bool) {
	if ctx == nil {
		return "", false
	}
	v := ctx.Value(opIDKey{})
	s, ok := v.(string)
	if !ok || s == "" {
		return "", false
	}
	return s, true
}

// WithLogger associates a slog logger with ctx for staging commit diagnostics.
func WithLogger(ctx context.Context, logger *slog.Logger) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	if logger == nil {
		return ctx
	}
	return context.WithValue(ctx, loggerKey{}, logger)
}

func loggerFromContext(ctx context.Context) *slog.Logger {
	if ctx == nil {
		return nil
	}
	logger, _ := ctx.Value(loggerKey{}).(*slog.Logger)
	return logger
}

// WithTmpRoot associates a tmp root with ctx so staging helpers can place
// intermediate artifacts under a caller-provided root.
func WithTmpRoot(ctx context.Context, tmpRoot string) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	tmpRoot = strings.TrimSpace(tmpRoot)
	if tmpRoot == "" {
		return ctx
	}
	if absTmpRoot, err := filepathAbsFn(tmpRoot); err == nil {
		tmpRoot = absTmpRoot
	}
	tmpRoot = filepath.Clean(tmpRoot)
	if tmpRoot == "." || filepath.Dir(tmpRoot) == tmpRoot {
		return ctx
	}
	return context.WithValue(ctx, tmpRootKey{}, tmpRoot)
}

func tmpRootFromContext(ctx context.Context) (string, bool) {
	if ctx == nil {
		return "", false
	}
	v := ctx.Value(tmpRootKey{})
	s, ok := v.(string)
	if !ok {
		return "", false
	}
	s = strings.TrimSpace(s)
	if s == "" {
		return "", false
	}
	return s, true
}

// DirStaging represents a prepared staging directory for a targetDir.
// Call Commit() to atomically replace the target directory, or Abort() to clean up.
type DirStaging struct {
	TargetDir   string
	StagingDir  string
	BackupDir   string
	OpDir       string
	StagingRoot string
	OpID        string
	HadTarget   bool
	committed   bool
	logger      *slog.Logger
}

// PrepareDir creates a staging directory for targetDir but does NOT swap it into place.
// The staging directory layout matches WithStagingDir:
//
//	<tmpRoot>/staging/<opid>/<target-hash>
func PrepareDir(ctx context.Context, targetDir string) (*DirStaging, error) {
	if targetDir == "" {
		return nil, xfmt.Errorf("targetDir is empty")
	}
	if ctx == nil {
		ctx = context.Background()
	}
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	default:
	}

	tmpRoot, _ := tmpRootFromContext(ctx)
	stagingRoot, err := WorkspaceStagingRoot(filepath.Dir(targetDir), tmpRoot)
	if err != nil {
		return nil, xfmt.Errorf("resolve staging root: %w", err)
	}
	opid, ok := OpIDFromContext(ctx)
	if !ok {
		opid = NewOpID()
	}
	opDir := filepath.Join(stagingRoot, opid)
	stagingDir := filepath.Join(opDir, stagingEntryName("dir", targetDir))
	backupDir := targetDir + ".old." + opid

	_ = osRemoveAllFn(stagingDir)
	if err := osMkdirAllFn(stagingDir, 0o755); err != nil {
		return nil, xfmt.Errorf("create staging dir: %w", err)
	}

	return &DirStaging{
		TargetDir:   targetDir,
		StagingDir:  stagingDir,
		BackupDir:   backupDir,
		OpDir:       opDir,
		StagingRoot: stagingRoot,
		OpID:        opid,
		logger:      loggerFromContext(ctx),
	}, nil
}

func (s *DirStaging) Abort() error {
	if s == nil {
		return nil
	}
	if s.committed {
		return nil
	}
	if s.StagingDir != "" {
		_ = osRemoveAllFn(s.StagingDir)
	}
	if s.OpDir != "" {
		_ = osRemoveFn(s.OpDir) // only removes if empty
	}
	if s.StagingRoot != "" {
		_ = osRemoveFn(s.StagingRoot) // only removes if empty
	}
	return nil
}

func (s *DirStaging) Commit() error {
	if s == nil {
		return nil
	}
	if s.committed {
		return nil
	}
	if err := s.CommitKeepBackup(); err != nil {
		return err
	}
	return s.Finalize()
}

// CommitKeepBackup atomically replaces the target directory with the staging directory,
// but keeps the backup (if any) so callers can rollback if a later step fails.
//
// Use Finalize() after all related commits succeed, or Rollback() on failure.
func (s *DirStaging) CommitKeepBackup() error {
	if s == nil {
		return nil
	}
	if s.committed {
		return nil
	}

	if err := osMkdirAllFn(filepath.Dir(s.TargetDir), 0o755); err != nil {
		return xfmt.Errorf("mkdir target parent: %w", err)
	}

	if _, err := osStatFn(s.TargetDir); err == nil {
		s.HadTarget = true
	} else if os.IsNotExist(err) {
		s.HadTarget = false
	} else {
		return xfmt.Errorf("stat target dir: %w", err)
	}

	logDirStagingCommit(s)

	if err := atomicReplaceDir(s.StagingDir, s.TargetDir, s.BackupDir); err != nil {
		return err
	}
	s.committed = true
	return nil
}

func logDirStagingCommit(s *DirStaging) {
	if s == nil {
		return
	}
	logger := s.logger
	if logger == nil {
		logger = slog.Default()
	}
	attrs := []any{
		"target", s.TargetDir,
		"staging", s.StagingDir,
		"backup", s.BackupDir,
		"had_target", s.HadTarget,
	}
	// Debug: default Info stays quiet; raise log level when debugging staging paths.
	logger.Debug("staging dir commit", attrs...)
	if anomalousRuntimeAPICommitTarget(s.TargetDir) {
		logger.Warn("staging dir commit target looks anomalous for runtime api layout", attrs...)
	}
}

// anomalousRuntimeAPICommitTarget flags commits whose target sits under an "api"
// path segment but is not the expected .../api/<app>/proto leaf. Those are the
// only shapes that can wipe sibling app trees in one rename.
func anomalousRuntimeAPICommitTarget(target string) bool {
	target = filepath.Clean(strings.TrimSpace(target))
	if target == "" || target == "." {
		return false
	}
	parts := splitPathSegments(target)
	apiIdx := -1
	for i, part := range parts {
		if part == "api" {
			apiIdx = i
			break
		}
	}
	if apiIdx < 0 {
		return false
	}
	// Expected: .../api/<app>/proto  (exactly two segments after "api")
	rest := parts[apiIdx+1:]
	if len(rest) == 2 && rest[1] == "proto" && rest[0] != "" && rest[0] != "." {
		return false
	}
	return true
}

func splitPathSegments(path string) []string {
	cleaned := filepath.Clean(path)
	vol := filepathVolumeNameFn(cleaned)
	if vol != "" {
		cleaned = strings.TrimPrefix(cleaned, vol)
	}
	cleaned = strings.TrimPrefix(cleaned, string(filepath.Separator))
	if cleaned == "" {
		return nil
	}
	return strings.Split(cleaned, string(filepath.Separator))
}

// Finalize removes any backup created by CommitKeepBackup and cleans up empty staging dirs.
// It is safe to call multiple times.
func (s *DirStaging) Finalize() error {
	if s == nil {
		return nil
	}
	if !s.committed {
		return nil
	}
	if s.BackupDir != "" {
		_ = osRemoveAllFn(s.BackupDir)
	}
	if s.OpDir != "" {
		_ = osRemoveFn(s.OpDir) // only removes if empty
	}
	if s.StagingRoot != "" {
		_ = osRemoveFn(s.StagingRoot) // only removes if empty
	}
	return nil
}

// Rollback restores the target directory from the backup kept by CommitKeepBackup.
// If the target did not exist prior to the commit, rollback removes the target.
// It is best-effort and safe to call multiple times.
func (s *DirStaging) Rollback() error {
	if s == nil {
		return nil
	}
	if !s.committed {
		return nil
	}

	// If there was no prior target, simply remove the new target.
	if !s.HadTarget {
		_ = osRemoveAllFn(s.TargetDir)
		return nil
	}

	if _, err := osStatFn(s.BackupDir); err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return xfmt.Errorf("stat backup dir: %w", err)
	}

	failedNew := s.TargetDir + ".failed." + s.OpID
	_ = osRemoveAllFn(failedNew)

	if _, err := osStatFn(s.TargetDir); err == nil {
		if err := osRenameFn(s.TargetDir, failedNew); err != nil {
			return xfmt.Errorf("rollback move new target: %w", err)
		}
	} else if !os.IsNotExist(err) {
		return xfmt.Errorf("stat target dir for rollback: %w", err)
	}

	if err := osRenameFn(s.BackupDir, s.TargetDir); err != nil {
		// Best-effort restore the new target back.
		if _, st := osStatFn(failedNew); st == nil {
			_ = osRenameFn(failedNew, s.TargetDir)
		}
		return xfmt.Errorf("rollback restore backup: %w", err)
	}

	_ = osRemoveAllFn(failedNew)
	if s.OpDir != "" {
		_ = osRemoveFn(s.OpDir) // only removes if empty
	}
	if s.StagingRoot != "" {
		_ = osRemoveFn(s.StagingRoot) // only removes if empty
	}
	return nil
}

// WriteFileAtomic writes data to path using a temporary file in the same
// directory and then renames it into place.
//
// On POSIX filesystems, rename is atomic and replaces the target if it exists.
func WriteFileAtomic(path string, data []byte, perm os.FileMode) error {
	if path == "" {
		return xfmt.Errorf("path is empty")
	}

	dir := filepath.Dir(path)
	if err := osMkdirAllFn(dir, 0o755); err != nil {
		return xfmt.Errorf("mkdir parent: %w", err)
	}

	tmp, err := osCreateTempFn(dir, ".tmp.*")
	if err != nil {
		return xfmt.Errorf("create temp file: %w", err)
	}
	tmpName := tmp.Name()
	defer func() {
		_ = osRemoveFn(tmpName)
	}()

	if _, err := writeFileAtomicWriteFn(tmp, data); err != nil {
		_ = writeFileAtomicCloseFn(tmp)
		return xfmt.Errorf("write temp file: %w", err)
	}
	if err := writeFileAtomicChmodFn(tmp, perm); err != nil {
		_ = writeFileAtomicCloseFn(tmp)
		return xfmt.Errorf("chmod temp file: %w", err)
	}
	if err := writeFileAtomicCloseFn(tmp); err != nil {
		return xfmt.Errorf("close temp file: %w", err)
	}

	if err := osRenameFn(tmpName, path); err != nil {
		// Windows won't overwrite an existing file. Best-effort fallback.
		if rmErr := osRemoveFn(path); rmErr == nil {
			if err2 := osRenameFn(tmpName, path); err2 == nil {
				return nil
			}
		}
		return xfmt.Errorf("rename into place: %w", err)
	}

	return nil
}

// WithStagingDir runs fn in a centralized staging directory and then atomically
// replaces targetDir with the staged directory via rename.
//
// Layout:
//
//	<tmpRoot>/staging/<opid>/<target-hash>  (stagingDir)
//
// tmpRoot is provided via WithTmpRoot(ctx, ...) and usually comes from
// runtime tmpPath (which defaults to <defaultChoysumPath>/tmp).
//
// The swap is best-effort atomic and uses rename to promote stagingDir.
func WithStagingDir(ctx context.Context, targetDir string, fn func(stagingDir string) error) error {
	if targetDir == "" {
		return xfmt.Errorf("targetDir is empty")
	}
	if fn == nil {
		return xfmt.Errorf("fn is nil")
	}

	select {
	case <-ctx.Done():
		return ctx.Err()
	default:
	}

	s, err := PrepareDir(ctx, targetDir)
	if err != nil {
		return err
	}
	defer func() { _ = s.Abort() }()

	if err := fn(s.StagingDir); err != nil {
		return err
	}

	select {
	case <-ctx.Done():
		return ctx.Err()
	default:
	}

	if err := s.Commit(); err != nil {
		return err
	}
	return nil
}

func atomicReplaceDir(stagingDir, targetDir, backupDir string) error {
	if stagingDir == "" || targetDir == "" || backupDir == "" {
		return xfmt.Errorf("atomicReplaceDir: empty path")
	}

	if _, err := osStatFn(targetDir); err == nil {
		if err := osRenameFn(targetDir, backupDir); err != nil {
			return xfmt.Errorf("backup target dir: %w", err)
		}
	} else if !os.IsNotExist(err) {
		return xfmt.Errorf("stat target dir: %w", err)
	}

	if err := osRenameFn(stagingDir, targetDir); err != nil {
		// Best-effort rollback.
		if _, st := osStatFn(backupDir); st == nil {
			_ = osRenameFn(backupDir, targetDir)
		}
		return xfmt.Errorf("promote staging dir: %w", err)
	}

	return nil
}
