// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtime

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestValidateRunModulesPathOsBranches(t *testing.T) {
	dir := t.TempDir()

	t.Run("lstat permission denied", func(t *testing.T) {
		prev := runValidationLstat
		runValidationLstat = func(string) (fs.FileInfo, error) { return nil, os.ErrPermission }
		t.Cleanup(func() { runValidationLstat = prev })

		_, err := ValidateRunModulesPath(dir)
		assertRunValidationReason(t, err, "permission denied or not accessible")
	})

	t.Run("mkdir exists then lstat fails", func(t *testing.T) {
		missing := filepath.Join(t.TempDir(), "missing-modules")
		calls := 0
		prevLstat := runValidationLstat
		prevMkdir := runValidationMkdirAll
		runValidationMkdirAll = func(string, os.FileMode) error { return nil }
		runValidationLstat = func(path string) (fs.FileInfo, error) {
			calls++
			if calls == 1 {
				return nil, fs.ErrNotExist
			}
			return nil, os.ErrPermission
		}
		t.Cleanup(func() {
			runValidationLstat = prevLstat
			runValidationMkdirAll = prevMkdir
		})

		_, err := ValidateRunModulesPath(missing)
		assertRunValidationReason(t, err, "permission denied or not accessible")
	})

	t.Run("readdir fails", func(t *testing.T) {
		prevLstat := runValidationLstat
		prevReadDir := runValidationReadDir
		runValidationLstat = func(string) (fs.FileInfo, error) { return os.Stat(dir) }
		runValidationReadDir = func(string) ([]os.DirEntry, error) { return nil, os.ErrPermission }
		t.Cleanup(func() {
			runValidationLstat = prevLstat
			runValidationReadDir = prevReadDir
		})

		_, err := ValidateRunModulesPath(dir)
		assertRunValidationReason(t, err, "permission denied or not accessible")
	})

	t.Run("mkdir failure on missing path", func(t *testing.T) {
		missing := filepath.Join(t.TempDir(), "brand-new-modules")
		prevMkdir := runValidationMkdirAll
		runValidationMkdirAll = func(string, os.FileMode) error { return os.ErrPermission }
		t.Cleanup(func() { runValidationMkdirAll = prevMkdir })

		_, err := ValidateRunModulesPath(missing)
		if err == nil || !strings.Contains(err.Reason, "cannot be created") {
			t.Fatalf("mkdir failure = %#v", err)
		}
	})
}

func TestHasParentSymlinkAbsErrorReturnsFalse(t *testing.T) {
	t.Parallel()
	prev := runValidationFilepathAbs
	runValidationFilepathAbs = func(string) (string, error) { return "", errors.New("abs failed") }
	t.Cleanup(func() { runValidationFilepathAbs = prev })

	if HasParentSymlink("relative/db.sqlite") {
		t.Fatal("expected false when abs fails")
	}
}

func TestValidateRunSQLiteLstatPermissionDenied(t *testing.T) {
	t.Parallel()
	validPath := filepath.Join(t.TempDir(), "app.db")
	if err := os.WriteFile(validPath, []byte("sqlite"), 0o644); err != nil {
		t.Fatalf("write sqlite: %v", err)
	}
	prev := runValidationLstat
	runValidationLstat = func(string) (fs.FileInfo, error) { return nil, os.ErrPermission }
	t.Cleanup(func() { runValidationLstat = prev })

	err := ValidateRunSQLite(validPath, false, nil)
	assertRunValidationReason(t, err, "permission denied or not accessible")
}

func TestValidateRunSQLiteControlCharacters(t *testing.T) {
	t.Parallel()
	err := ValidateRunSQLite("/tmp/db\n.sqlite", false, nil)
	assertRunValidationReason(t, err, "path contains NUL (\\x00) or newline (\\n/\\r)")
}

func TestValidateRunDBWithWarningMissingDialect(t *testing.T) {
	t.Parallel()
	err := ValidateRunDBWithWarning(RunDBOptions{Dialect: "  ", DSN: "postgres://localhost/app"}, nil)
	assertRunValidationReason(t, err, "missing required fields")
}

func TestValidateRunSQLiteNonRegularFile(t *testing.T) {
	t.Parallel()
	dsn := "file:/dev/null?mode=rwc&_fk=1&_busy_timeout=60000&_journal_mode=WAL"
	err := ValidateRunSQLite(dsn, false, nil)
	assertRunValidationReason(t, err, "path is not a regular file")
}

func TestValidateRunSQLiteSkipsWarningWhenCallbackNil(t *testing.T) {
	tmpDir := t.TempDir()
	realDir := filepath.Join(tmpDir, "real")
	linkDir := filepath.Join(tmpDir, "link")
	if err := os.MkdirAll(realDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.Symlink(realDir, linkDir); err != nil {
		t.Skipf("symlink: %v", err)
	}
	dbPath := filepath.Join(linkDir, "app.db")
	if err := os.WriteFile(dbPath, []byte("sqlite"), 0o644); err != nil {
		t.Fatalf("write db: %v", err)
	}
	dsn := "file:" + dbPath + "?mode=rwc&_fk=1&_busy_timeout=60000&_journal_mode=WAL"
	if err := ValidateRunSQLite(dsn, false, nil); err != nil {
		t.Fatalf("ValidateRunSQLite(nil warn) = %#v", err)
	}
}

func TestValidateRunSQLiteAllowCreateMissingFile(t *testing.T) {
	t.Parallel()
	missing := filepath.Join(t.TempDir(), "new.sqlite")
	dsn := "file:" + missing + "?mode=rwc&_fk=1&_busy_timeout=60000&_journal_mode=WAL"
	if err := ValidateRunSQLite(dsn, true, nil); err != nil {
		t.Fatalf("allow create missing file = %#v", err)
	}
}

func TestValidateRunSQLiteRejectsSymlinkDatabaseFile(t *testing.T) {
	tmpDir := t.TempDir()
	realDB := filepath.Join(tmpDir, "real.db")
	linkDB := filepath.Join(tmpDir, "link.db")
	if err := os.WriteFile(realDB, []byte("sqlite"), 0o644); err != nil {
		t.Fatalf("write db: %v", err)
	}
	if err := os.Symlink(realDB, linkDB); err != nil {
		t.Skipf("symlink: %v", err)
	}
	dsn := "file:" + linkDB + "?mode=rwc&_fk=1&_busy_timeout=60000&_journal_mode=WAL"
	err := ValidateRunSQLite(dsn, false, nil)
	assertRunValidationReason(t, err, "path is a symlink")
}

func TestValidateRunSQLiteAllowCreateMissingPragmas(t *testing.T) {
	t.Parallel()
	missing := filepath.Join(t.TempDir(), "pragma-less.sqlite")
	err := ValidateRunSQLite(missing, true, nil)
	if err == nil || !strings.Contains(err.Reason, "missing required params") {
		t.Fatalf("pragma-less allow create = %#v", err)
	}
}

func TestValidateRunSQLiteParsedPathGuards(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name   string
		dsn    string
		reason string
	}{
		{name: "empty parsed path", dsn: "file:", reason: "sqlite dsn must not be empty or whitespace"},
		{name: "memory in parsed path", dsn: "file::memory:", reason: "sqlite dsn must not be :memory:"},
		{name: "parsed path whitespace", dsn: "file:path.db ?mode=rwc&_fk=1&_busy_timeout=60000&_journal_mode=WAL", reason: "path has leading or trailing whitespace"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := ValidateRunSQLite(tc.dsn, false, nil)
			assertRunValidationReason(t, err, tc.reason)
		})
	}
}