// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	"github.com/choysum-dev/choysum/internal/config/snapshot"
)

func writeRunnableConfig(t *testing.T) string {
	t.Helper()
	tmpDir := t.TempDir()
	modules := filepath.Join(tmpDir, "modules")
	dist := filepath.Join(tmpDir, "dist")
	state := filepath.Join(tmpDir, ".choysum")
	tmpPath := filepath.Join(tmpDir, "tmp")
	for _, dir := range []string{modules, dist, state, tmpPath} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	dbPath := filepath.Join(state, "choysum.sqlite")
	if err := os.WriteFile(dbPath, []byte{}, 0o644); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(tmpDir, "config.yaml")
	body := fmt.Sprintf(`default_choysum_path: %q
modules_path: %q
dist_path: %q
tmp_path: %q
db:
  dialect: sqlite
  dsn: %q
server:
  bindAddress: "127.0.0.1"
  port: 19528
`, state, modules, dist, tmpPath, dbPath)
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	return cfgPath
}

func TestRunCommand_ResolveStartupOptionsHookExits(t *testing.T) {
	lockRunCommandHooks(t)
	cfgPath := writeRunnableConfig(t)

	prev := runResolveStartupOptions
	runResolveStartupOptions = func(*cliruntime.RunScopeInput) *runError {
		return &runError{exitCode: 3, errMsg: "invalid config", reason: "startup blocked", next: "fix"}
	}
	t.Cleanup(func() { runResolveStartupOptions = prev })

	originalExit := runExit
	runExit = func(code int) { panic(runExitPanic{code: code}) }
	t.Cleanup(func() { runExit = originalExit })

	cmd := newRunCmd()
	cmd.Flags().String("config", "", "")
	if err := cmd.Flags().Set("config", cfgPath); err != nil {
		t.Fatal(err)
	}
	_, recovered := captureStderrWithPanic(t, func() { cmd.Run(cmd, nil) })
	exitPanic, ok := recovered.(runExitPanic)
	if !ok || exitPanic.code != 3 {
		t.Fatalf("recovered = %#v", recovered)
	}
}

func TestRunCommand_PrepareDatabaseHookExits(t *testing.T) {
	lockRunCommandHooks(t)
	cfgPath := writeRunnableConfig(t)

	prev := runPrepareDatabase
	runPrepareDatabase = func(cliruntime.RunDBOptions) *cliruntime.RunValidationError {
		return &cliruntime.RunValidationError{ExitCode: 3, ErrMsg: "invalid sqlite path", Reason: "permission denied or not accessible", Next: "fix path"}
	}
	t.Cleanup(func() { runPrepareDatabase = prev })

	originalExit := runExit
	runExit = func(code int) { panic(runExitPanic{code: code}) }
	t.Cleanup(func() { runExit = originalExit })

	cmd := newRunCmd()
	cmd.Flags().String("config", "", "")
	if err := cmd.Flags().Set("config", cfgPath); err != nil {
		t.Fatal(err)
	}
	_, recovered := captureStderrWithPanic(t, func() { cmd.Run(cmd, nil) })
	exitPanic, ok := recovered.(runExitPanic)
	if !ok || exitPanic.code != 3 {
		t.Fatalf("recovered = %#v", recovered)
	}
}

func TestResolveRunConfigPath_AbsFailure(t *testing.T) {
	prev := runFilepathAbs
	t.Cleanup(func() { runFilepathAbs = prev })
	runFilepathAbs = func(string) (string, error) {
		return "", errors.New("abs blocked")
	}

	cmd := newRunCmd()
	cmd.Flags().String("config", "", "")
	if err := cmd.Flags().Set("config", "relative.yaml"); err != nil {
		t.Fatal(err)
	}
	_, runErr := resolveRunConfigPath(cmd)
	if runErr == nil || runErr.reason != "invalid config path" {
		t.Fatalf("runErr = %#v", runErr)
	}
}

func TestLoadRunConfig_NilScopeOptions(t *testing.T) {
	prev := runNewScopeInputConfigOptions
	t.Cleanup(func() { runNewScopeInputConfigOptions = prev })
	runNewScopeInputConfigOptions = func(*snapshot.ConfigSnapshot) *cliruntime.ScopeInputConfigOptions {
		return nil
	}

	cfgPath := writeRunnableConfig(t)
	_, runErr := loadRunConfig(cfgPath)
	if runErr == nil || runErr.reason != "failed to parse config options" {
		t.Fatalf("runErr = %#v", runErr)
	}
}
