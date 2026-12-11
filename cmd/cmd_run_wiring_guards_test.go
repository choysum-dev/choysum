// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/choysum-dev/choysum/pkg/server"
	"github.com/choysum-dev/choysum/pkg/server/defaultserver"
)

func TestRunCommand_StartupValidationFailureExits(t *testing.T) {
	lockRunCommandHooks(t)
	tmpDir := t.TempDir()
	cfgPath := filepath.Join(tmpDir, "config.yaml")
	body := fmt.Sprintf(`default_choysum_path: %q
modules_path: %q
dist_path: %q
compile:
  bundleMode: invalid
db:
  dialect: sqlite
  dsn: %q
`, filepath.Join(tmpDir, ".choysum"), filepath.Join(tmpDir, "modules"), filepath.Join(tmpDir, "dist"), filepath.Join(tmpDir, "app.db"))
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}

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

func TestRunCommand_DatabaseConnectFailureExits(t *testing.T) {
	lockRunCommandHooks(t)
	tmpDir := t.TempDir()
	modules := filepath.Join(tmpDir, "modules")
	dist := filepath.Join(tmpDir, "dist")
	if err := os.MkdirAll(modules, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(dist, 0o755); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(tmpDir, "config.yaml")
	body := fmt.Sprintf(`default_choysum_path: %q
modules_path: %q
dist_path: %q
db:
  dialect: postgres
  dsn: postgres://127.0.0.1:1/none?sslmode=disable
server:
  bindAddress: "127.0.0.1"
  port: 19527
`, filepath.Join(tmpDir, ".choysum"), modules, dist)
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}

	originalExit := runExit
	runExit = func(code int) { panic(runExitPanic{code: code}) }
	t.Cleanup(func() { runExit = originalExit })

	cmd := newRunCmd()
	cmd.Flags().String("config", "", "")
	if err := cmd.Flags().Set("config", cfgPath); err != nil {
		t.Fatal(err)
	}

	output, recovered := captureStderrWithPanic(t, func() { cmd.Run(cmd, nil) })
	exitPanic, ok := recovered.(runExitPanic)
	if !ok || exitPanic.code != 4 {
		t.Fatalf("recovered = %#v output=%q", recovered, output)
	}
	if !strings.Contains(output, "cannot connect to database") {
		t.Fatalf("stderr = %q", output)
	}
}

func TestRunCommand_ServerUnexpectedErrorExits(t *testing.T) {
	lockRunCommandHooks(t)
	configPath, _, _ := writeTempInitializedRunConfig(t, false)

	originalFactory := runServerFactory
	runServerFactory = func(scope.Scope, ...defaultserver.Option) server.Server {
		return &runCommandStubServer{serveErr: fmt.Errorf("listener boom")}
	}
	t.Cleanup(func() { runServerFactory = originalFactory })

	originalScopeFactory := runRuntimeScopeFactory
	runRuntimeScopeFactory = func(cliruntime.RunScopeInput, *config.LogConfig) (scope.Scope, error) {
		return &commandTestScope{}, nil
	}
	t.Cleanup(func() { runRuntimeScopeFactory = originalScopeFactory })

	originalExit := runExit
	runExit = func(code int) { panic(runExitPanic{code: code}) }
	t.Cleanup(func() { runExit = originalExit })

	cmd := newRunCmd()
	cmd.Flags().String("config", "", "")
	if err := cmd.Flags().Set("config", configPath); err != nil {
		t.Fatal(err)
	}

	output, recovered := captureStderrWithPanic(t, func() { cmd.Run(cmd, nil) })
	exitPanic, ok := recovered.(runExitPanic)
	if !ok || exitPanic.code != 1 {
		t.Fatalf("recovered = %#v", recovered)
	}
	if !strings.Contains(output, "server exited unexpectedly") {
		t.Fatalf("stderr = %q", output)
	}
}

func TestRunCommand_ResolveStartupOptionsFailureExits(t *testing.T) {
	lockRunCommandHooks(t)
	tmpDir := t.TempDir()
	cfgPath := filepath.Join(tmpDir, "config.yaml")
	// Empty modules_path fails CLI options Validate inside resolveRunStartupOptions.
	body := fmt.Sprintf(`default_choysum_path: %q
modules_path: ""
dist_path: %q
tmp_path: %q
db:
  dialect: sqlite
  dsn: %q
`, filepath.Join(tmpDir, ".choysum"), filepath.Join(tmpDir, "dist"), filepath.Join(tmpDir, "tmp"), filepath.Join(tmpDir, "app.db"))
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}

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

func TestRunCommand_PrepareDatabaseFailureExits(t *testing.T) {
	lockRunCommandHooks(t)
	tmpDir := t.TempDir()
	modules := filepath.Join(tmpDir, "modules")
	dist := filepath.Join(tmpDir, "dist")
	if err := os.MkdirAll(modules, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(dist, 0o755); err != nil {
		t.Fatal(err)
	}
	// Parent path is a file so sqlite Create parent fails in PrepareRunDatabase.
	blocker := filepath.Join(tmpDir, "not-a-dir")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(blocker, "app.db")
	cfgPath := filepath.Join(tmpDir, "config.yaml")
	body := fmt.Sprintf(`default_choysum_path: %q
modules_path: %q
dist_path: %q
tmp_path: %q
db:
  dialect: sqlite
  dsn: %q
`, filepath.Join(tmpDir, ".choysum"), modules, dist, filepath.Join(tmpDir, "tmp"), dbPath)
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}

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
	if !ok {
		t.Fatalf("recovered = %#v", recovered)
	}
	if exitPanic.code == 0 {
		t.Fatal("expected non-zero exit")
	}
}
