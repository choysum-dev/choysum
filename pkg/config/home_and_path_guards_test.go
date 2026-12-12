// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package config

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// processWorkingDirMu serializes tests that change the process working directory
// or depend on os.Getwd / filepath.Abs while other package tests call t.Parallel.
var processWorkingDirMu sync.Mutex

func lockProcessWorkingDir(t *testing.T) {
	t.Helper()
	processWorkingDirMu.Lock()
	t.Cleanup(processWorkingDirMu.Unlock)
}

// makeWorkingDirectoryUnsearchable removes search permission on the process
// working directory so os.Getwd and filepath.Abs of relative paths fail.
// Callers must not use t.Parallel: t.Chdir changes the process working directory.
func makeWorkingDirectoryUnsearchable(t *testing.T) {
	t.Helper()
	lockProcessWorkingDir(t)
	if os.Geteuid() == 0 {
		t.Skip("root bypasses directory permission checks")
	}

	dir := t.TempDir()
	t.Chdir(dir)
	if err := os.Chmod(dir, 0); err != nil {
		t.Fatalf("chmod cwd: %v", err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
	if _, err := os.Getwd(); err == nil {
		t.Skip("filesystem ignores mode 000")
	}
}

func TestResolveDefaultPathsFailWithoutHome(t *testing.T) {
	t.Setenv("HOME", "")

	checks := []struct {
		name string
		fn   func() (string, error)
	}{
		{name: "choysum", fn: ResolveDefaultChoysumPaths},
		{name: "tmp", fn: ResolveDefaultTmpPath},
		{name: "dist", fn: ResolveDefaultDistPath},
	}
	for _, check := range checks {
		t.Run(check.name, func(t *testing.T) {
			_, err := check.fn()
			if err == nil || !strings.Contains(err.Error(), "HOME") {
				t.Fatalf("%s err = %v", check.name, err)
			}
		})
	}
}

func TestResolveDefaultChoysumPathsFailsWhenHomeCannotBeAbsoluted(t *testing.T) {
	t.Setenv("HOME", "relative-home")
	makeWorkingDirectoryUnsearchable(t)

	_, err := ResolveDefaultChoysumPaths()
	if err == nil || !strings.Contains(err.Error(), "permission denied") {
		t.Fatalf("ResolveDefaultChoysumPaths() err = %v", err)
	}
}

func TestNewDefaultAuthConfigPanicsWithoutHome(t *testing.T) {
	t.Setenv("HOME", "")

	defer func() {
		rec := recover()
		if rec == nil {
			t.Fatal("expected panic")
		}
		if !strings.Contains(fmt.Sprint(rec), "HOME") {
			t.Fatalf("panic = %v", rec)
		}
	}()
	_ = NewDefaultAuthConfig()
}

func TestApplyPathInvariantsFailsWithoutHome(t *testing.T) {
	t.Setenv("HOME", "")

	cfg := &Config{Db: &DbConfig{Dialect: "postgres", DSN: "postgres://db.example/choysum"}}
	err := cfg.applyPathInvariants()
	if err == nil || !strings.Contains(err.Error(), "resolve default_choysum_path failed") || !strings.Contains(err.Error(), "HOME") {
		t.Fatalf("applyPathInvariants() err = %v", err)
	}
}

func TestNormalizePathUsesDotForBlankConfigDirectory(t *testing.T) {
	lockProcessWorkingDir(t)
	if _, err := os.Getwd(); err != nil {
		// A previous test may have left the process in a removed directory.
		t.Chdir(t.TempDir())
	}
	got := normalizePathRelativeToConfig(" /config.yaml", "rel/path")
	want, err := filepath.Abs(filepath.Join(".", "rel/path"))
	if err != nil {
		t.Fatalf("Abs: %v", err)
	}
	if got != want {
		t.Fatalf("normalizePathRelativeToConfig() = %q, want %q", got, want)
	}
	if strings.HasPrefix(got, " ") {
		t.Fatalf("blank config directory leaked into %q", got)
	}
}

func TestNormalizePathCleansRelativePathWhenCwdIsUnsearchable(t *testing.T) {
	makeWorkingDirectoryUnsearchable(t)

	got := normalizePathRelativeToConfig("config.yaml", "rel/path")
	if got != filepath.Clean("rel/path") {
		t.Fatalf("normalizePathRelativeToConfig() = %q, want cleaned relative path", got)
	}
	if filepath.IsAbs(got) {
		t.Fatalf("expected a relative path, got %q", got)
	}
}

func TestApplyPathInvariantsCollapsesRelativePathsWhenCwdIsUnsearchable(t *testing.T) {
	makeWorkingDirectoryUnsearchable(t)

	cfg := &Config{
		DefaultChoysumPath: "rel-choysum",
		TmpPath:            "rel-tmp",
		ModulesPath:        "rel-modules",
		DistPath:           "rel-dist",
		Db:                 &DbConfig{Dialect: "postgres", DSN: "postgres://db.example/choysum"},
	}
	if err := cfg.applyPathInvariants(); err != nil {
		t.Fatalf("applyPathInvariants() error = %v", err)
	}
	for name, got := range map[string]string{
		"default_choysum_path": cfg.DefaultChoysumPath,
		"tmp_path":             cfg.TmpPath,
		"modules_path":         cfg.ModulesPath,
		"dist_path":            cfg.DistPath,
	} {
		if got != "." {
			t.Fatalf("%s = %q, want .", name, got)
		}
	}
}

func TestDefaultConfigPathReportsUnsearchableWorkingDirectory(t *testing.T) {
	lockProcessWorkingDir(t)
	if os.Geteuid() == 0 {
		t.Skip("root bypasses directory permission checks")
	}
	dir := t.TempDir()
	t.Chdir(dir)
	if err := os.Chmod(dir, 0); err != nil {
		t.Fatalf("chmod cwd: %v", err)
	}
	t.Cleanup(func() { _ = os.Chmod(dir, 0o755) })
	if _, err := os.Stat("config.yaml"); err == nil || os.IsNotExist(err) {
		t.Skip("filesystem ignores mode 000")
	}

	_, err := DefaultConfigPath()
	if err == nil || os.IsNotExist(err) || !strings.Contains(err.Error(), "stat config file failed") || !strings.Contains(err.Error(), "permission denied") {
		t.Fatalf("DefaultConfigPath() err = %v", err)
	}
}
