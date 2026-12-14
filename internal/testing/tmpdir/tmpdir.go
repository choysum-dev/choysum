// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package tmpdir

import (
	"context"
	"crypto/rand"
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	xfmt "golang.org/x/exp/errors/fmt"
)

// Test seams for hard-to-reach OS failure paths.
var (
	randRead    = rand.Read
	osGetwd     = os.Getwd
	osMkdirAll  = os.MkdirAll
	filepathAbs = filepath.Abs
	osRemove    = os.Remove
	osRemoveAll = os.RemoveAll
	osSymlink   = os.Symlink
	osReadlink  = os.Readlink
	osLstat     = os.Lstat
	osRename    = os.Rename
	osReadDir   = os.ReadDir
	ioCopy      = io.Copy
)

type testingRunIDContextKey struct{}

// ContextWithTestingRunID stores a testing run-id in context so callers in the
// same command can share one tmp subtree.
func ContextWithTestingRunID(ctx context.Context, runID string) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	runID = strings.TrimSpace(runID)
	if runID == "" {
		return ctx
	}
	return context.WithValue(ctx, testingRunIDContextKey{}, runID)
}

// TestingRunIDFromContext reads the testing run-id from context.
func TestingRunIDFromContext(ctx context.Context) string {
	if ctx == nil {
		return ""
	}
	v, _ := ctx.Value(testingRunIDContextKey{}).(string)
	return strings.TrimSpace(v)
}

// NewTestingRunID generates a filename-safe run-id for testing temp paths.
func NewTestingRunID() string {
	ts := time.Now().UTC().Format("060102-150405")
	buf := make([]byte, 3)
	if _, err := randRead(buf); err != nil {
		return fmt.Sprintf("%s-r%x", ts, time.Now().Unix()%0x1000000)
	}
	return fmt.Sprintf("%s-r%s", ts, hex.EncodeToString(buf))
}

func normalizeTestingRunID(runID string) (string, error) {
	runID = strings.TrimSpace(runID)
	if runID == "" {
		return "", nil
	}
	runID = filepath.Clean(runID)
	if runID == "." || runID == ".." || runID == string(filepath.Separator) {
		return "", xfmt.Errorf("runID is invalid")
	}
	if strings.Contains(runID, "/") || strings.Contains(runID, "\\") {
		return "", xfmt.Errorf("runID must be a single path segment")
	}
	return runID, nil
}

func normalizeWorkspaceRoot(workspaceRoot string) string {
	workspaceRoot = strings.TrimSpace(workspaceRoot)
	if workspaceRoot == "" || workspaceRoot == "." {
		if cwd, err := osGetwd(); err == nil {
			workspaceRoot = cwd
		}
	}
	if abs, err := filepathAbs(workspaceRoot); err == nil {
		workspaceRoot = abs
	}
	if workspaceRoot == "" {
		workspaceRoot = "."
	}
	return workspaceRoot
}

func workspaceKey(workspaceRoot string) string {
	workspaceRoot = normalizeWorkspaceRoot(workspaceRoot)
	hash := sha1.Sum([]byte(workspaceRoot))
	return hex.EncodeToString(hash[:5])
}

func normalizeTmpRoot(tmpRoot string) (string, error) {
	tmpRoot = strings.TrimSpace(tmpRoot)
	if tmpRoot == "" {
		return "", xfmt.Errorf("tmpRoot is required")
	}
	if absTmpRoot, err := filepathAbs(tmpRoot); err == nil {
		tmpRoot = absTmpRoot
	}
	tmpRoot = filepath.Clean(tmpRoot)
	if tmpRoot == "." || filepath.Dir(tmpRoot) == tmpRoot {
		return "", xfmt.Errorf("tmpRoot must be a non-root directory")
	}
	return tmpRoot, nil
}

// ResolveWorkspaceTmpDir returns a workspace-scoped tmp directory under
// <tmp-root>/workspaces/<workspace-key>.
func ResolveWorkspaceTmpDir(workspaceRoot string, tmpRoot string) (string, error) {
	normalizedTmpRoot, err := normalizeTmpRoot(tmpRoot)
	if err != nil {
		return "", err
	}
	return filepath.Join(normalizedTmpRoot, "workspaces", workspaceKey(workspaceRoot)), nil
}

// ResolveTestingTmpDir returns a testing-scoped tmp directory under
// <tmp-root>/testing/<workspace-key>/<kind>.
func ResolveTestingTmpDir(workspaceRoot string, tmpRoot string, kind string) (string, error) {
	return ResolveTestingTmpDirWithRunID(workspaceRoot, tmpRoot, kind, "")
}

// ResolveTestingTmpDirWithRunID returns a testing-scoped tmp directory under
// <tmp-root>/testing/<workspace-key>/<run-id>/<kind> when run-id is
// provided; otherwise it falls back to <...>/testing/<workspace-key>/<kind>.
func ResolveTestingTmpDirWithRunID(workspaceRoot string, tmpRoot string, kind string, runID string) (string, error) {
	kind = filepath.Clean(strings.TrimSpace(kind))
	if kind == "" || kind == "." || kind == string(filepath.Separator) {
		return "", xfmt.Errorf("kind is required")
	}
	if strings.HasPrefix(kind, ".."+string(filepath.Separator)) || kind == ".." {
		return "", xfmt.Errorf("kind must stay within testing root")
	}

	runID, err := normalizeTestingRunID(runID)
	if err != nil {
		return "", err
	}

	normalizedTmpRoot, err := normalizeTmpRoot(tmpRoot)
	if err != nil {
		return "", err
	}
	if runID == "" {
		return filepath.Join(normalizedTmpRoot, "testing", workspaceKey(workspaceRoot), kind), nil
	}
	return filepath.Join(normalizedTmpRoot, "testing", workspaceKey(workspaceRoot), runID, kind), nil
}

// ResolveTestingTmpDirFromContext resolves a testing tmp directory using
// run-id from context when available.
func ResolveTestingTmpDirFromContext(ctx context.Context, workspaceRoot string, tmpRoot string, kind string) (string, error) {
	runID := TestingRunIDFromContext(ctx)
	return ResolveTestingTmpDirWithRunID(workspaceRoot, tmpRoot, kind, runID)
}

const (
	// EnvCLITestTMP overrides the CLI test temporary root.
	EnvCLITestTMP = "CHOYSUM_TEST_TMP"
	// defaultCLITestTmpDirName is the directory name under os.TempDir() used
	// when CHOYSUM_TEST_TMP is unset.
	defaultCLITestTmpDirName = "choysum-testing"
	// CLITestingRunHomeKind is the testing kind for the shared DefaultChoysumPath
	// of one CLI test invocation (per-run home; pkg is linked to the persistent cache).
	CLITestingRunHomeKind = "home"
	// CLITestingPkgCacheDirName is the stable pkg cache directory under the CLI
	// test tmp root: <tmpRoot>/cache/pkg. It intentionally omits run-id so
	// ESM/types downloads warm across CLI test invocations.
	CLITestingPkgCacheDirName = "cache"
	CLITestingPkgName         = "pkg"
)

// CLITestTmpRoot returns the temporary root for CLI test commands
// (unit / e2e / typecheck). Prefer CHOYSUM_TEST_TMP; otherwise use
// <os.TempDir()>/choysum-testing. This intentionally does not use the
// production config TmpPath (~/.choysum/tmp).
func CLITestTmpRoot() (string, error) {
	root := strings.TrimSpace(os.Getenv(EnvCLITestTMP))
	if root == "" {
		root = filepath.Join(os.TempDir(), defaultCLITestTmpDirName)
	}
	normalized, err := normalizeTmpRoot(root)
	if err != nil {
		return "", err
	}
	if err := osMkdirAll(normalized, 0o755); err != nil {
		return "", xfmt.Errorf("create CLI test tmp root: %w", err)
	}
	return normalized, nil
}

// ResolveCLITestingPkgCache returns the persistent pkg cache directory:
// <tmpRoot>/cache/pkg. Callers should link <DefaultChoysumPath>/pkg here.
func ResolveCLITestingPkgCache(tmpRoot string) (string, error) {
	normalizedTmpRoot, err := normalizeTmpRoot(tmpRoot)
	if err != nil {
		return "", err
	}
	pkgCache := filepath.Join(normalizedTmpRoot, CLITestingPkgCacheDirName, CLITestingPkgName)
	if err := osMkdirAll(pkgCache, 0o755); err != nil {
		return "", xfmt.Errorf("create CLI testing pkg cache: %w", err)
	}
	return pkgCache, nil
}

// EnsureCLITestingPkgLink makes choysumHome/pkg a symlink to pkgCache so per-run
// homes share one durable ESM/types cache. pkgCache is created if missing.
func EnsureCLITestingPkgLink(choysumHome, pkgCache string) error {
	choysumHome = strings.TrimSpace(choysumHome)
	pkgCache = strings.TrimSpace(pkgCache)
	if choysumHome == "" || pkgCache == "" {
		return nil
	}
	absCache, err := filepathAbs(pkgCache)
	if err != nil {
		return xfmt.Errorf("abs pkg cache: %w", err)
	}
	if err := osMkdirAll(absCache, 0o755); err != nil {
		return xfmt.Errorf("create pkg cache: %w", err)
	}
	if err := osMkdirAll(choysumHome, 0o755); err != nil {
		return xfmt.Errorf("create choysum home: %w", err)
	}

	linkPath := filepath.Join(choysumHome, CLITestingPkgName)
	if st, err := osLstat(linkPath); err == nil {
		if st.Mode()&os.ModeSymlink != 0 {
			target, readErr := osReadlink(linkPath)
			if readErr == nil {
				if !filepath.IsAbs(target) {
					target = filepath.Join(filepath.Dir(linkPath), target)
				}
				if filepath.Clean(target) == filepath.Clean(absCache) {
					return nil
				}
			}
			if err := osRemove(linkPath); err != nil {
				return xfmt.Errorf("replace pkg symlink: %w", err)
			}
		} else if st.IsDir() {
			if err := mergeDirInto(linkPath, absCache); err != nil {
				return xfmt.Errorf("migrate pkg dir into cache: %w", err)
			}
			if err := osRemoveAll(linkPath); err != nil {
				return xfmt.Errorf("replace pkg dir: %w", err)
			}
		} else {
			if err := osRemove(linkPath); err != nil {
				return xfmt.Errorf("replace pkg path: %w", err)
			}
		}
	} else if !os.IsNotExist(err) {
		return xfmt.Errorf("stat pkg path: %w", err)
	}

	if err := osSymlink(absCache, linkPath); err != nil {
		return xfmt.Errorf("link %s -> %s: %w", linkPath, absCache, err)
	}
	return nil
}

// LinkCLITestingPkgCache resolves <tmpRoot>/cache/pkg and links it at choysumHome/pkg.
// Empty choysumHome or tmpRoot is a no-op.
func LinkCLITestingPkgCache(choysumHome, tmpRoot string) error {
	choysumHome = strings.TrimSpace(choysumHome)
	tmpRoot = strings.TrimSpace(tmpRoot)
	if choysumHome == "" || tmpRoot == "" {
		return nil
	}
	pkgCache, err := ResolveCLITestingPkgCache(tmpRoot)
	if err != nil {
		return err
	}
	return EnsureCLITestingPkgLink(choysumHome, pkgCache)
}

// mergeDirInto moves entries from src into dst when the destination name is absent.
// Existing destination directories are merged recursively so nested cache trees
// (e.g. esm/, types/) are not skipped wholesale. Falls back to copy+remove when
// os.Rename fails (e.g. EXDEV across filesystems).
func mergeDirInto(src, dst string) error {
	entries, err := osReadDir(src)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		from := filepath.Join(src, entry.Name())
		to := filepath.Join(dst, entry.Name())
		st, err := osLstat(to)
		if err == nil {
			if entry.IsDir() && st.IsDir() {
				if err := mergeDirInto(from, to); err != nil {
					return err
				}
			}
			continue
		} else if !os.IsNotExist(err) {
			return err
		}
		if err := osRename(from, to); err != nil {
			if err := copyAndRemove(from, to); err != nil {
				return err
			}
		}
	}
	return nil
}

// copyAndRemove copies from → to (file, directory, or symlink), then removes from.
func copyAndRemove(from, to string) error {
	if err := copyPath(from, to); err != nil {
		return err
	}
	return osRemoveAll(from)
}

func copyPath(from, to string) error {
	info, err := osLstat(from)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		target, err := osReadlink(from)
		if err != nil {
			return err
		}
		return osSymlink(target, to)
	}
	if info.IsDir() {
		if err := osMkdirAll(to, info.Mode().Perm()); err != nil {
			return err
		}
		entries, err := osReadDir(from)
		if err != nil {
			return err
		}
		for _, entry := range entries {
			if err := copyPath(filepath.Join(from, entry.Name()), filepath.Join(to, entry.Name())); err != nil {
				return err
			}
		}
		return nil
	}
	return copyFile(from, to, info.Mode().Perm())
}

func copyFile(from, to string, perm os.FileMode) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()

	out, err := os.OpenFile(to, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, perm)
	if err != nil {
		return err
	}
	defer func() { _ = out.Close() }()

	if _, err := ioCopy(out, in); err != nil {
		return err
	}
	return out.Close()
}

// ResolveCLITestingRunHome returns the shared DefaultChoysumPath for one CLI
// test run: <tmpRoot>/testing/<workspace>/<run-id>/home.
// home/pkg is linked to the persistent <tmpRoot>/cache/pkg.
func ResolveCLITestingRunHome(ctx context.Context, workspaceRoot string, tmpRoot string) (string, error) {
	home, err := ResolveTestingTmpDirFromContext(ctx, workspaceRoot, tmpRoot, CLITestingRunHomeKind)
	if err != nil {
		return "", err
	}
	if err := osMkdirAll(home, 0o755); err != nil {
		return "", xfmt.Errorf("create CLI testing run home: %w", err)
	}
	if err := LinkCLITestingPkgCache(home, tmpRoot); err != nil {
		return "", err
	}
	return home, nil
}
