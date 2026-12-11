// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"bytes"
	"context"
	"errors"
	"strings"
	"testing"

	clicompat "github.com/choysum-dev/choysum/internal/cli/compat"
	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	internalorigin "github.com/choysum-dev/choysum/internal/module/origin"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/spf13/cobra"
)

func TestRunModuleInfoLocal_MarshalFailures(t *testing.T) {
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	env := &commandTestScope{cfg: cfg}
	envGetter := func() scope.Scope { return env }
	cmd := &cobra.Command{}
	var out bytes.Buffer
	cmd.SetOut(&out)

	prevPeek := moduleCoordinatorPeek
	t.Cleanup(func() { moduleCoordinatorPeek = prevPeek })
	moduleCoordinatorPeek = func(*internalorigin.Coordinator, context.Context, string) (*meta.Module, error) {
		return &meta.Module{Name: "app", Version: "1.0.0"}, nil
	}

	prevMarshal := moduleJSONMarshal
	t.Cleanup(func() { moduleJSONMarshal = prevMarshal })
	moduleJSONMarshal = func(any) ([]byte, error) {
		return nil, errors.New("marshal boom")
	}
	err := runModuleInfoLocal(cmd, envGetter, "app")
	if err == nil || !strings.Contains(err.Error(), "marshal module info") {
		t.Fatalf("marshal err = %v", err)
	}

	moduleJSONMarshal = func(any) ([]byte, error) {
		return []byte("{"), nil
	}
	err = runModuleInfoLocal(cmd, envGetter, "app")
	if err == nil || !strings.Contains(err.Error(), "decode module info payload") {
		t.Fatalf("unmarshal err = %v", err)
	}

	moduleJSONMarshal = prevMarshal
	prevIndent := moduleJSONMarshalIndent
	t.Cleanup(func() { moduleJSONMarshalIndent = prevIndent })
	moduleJSONMarshalIndent = func(any, string, string) ([]byte, error) {
		return nil, errors.New("indent boom")
	}
	err = runModuleInfoLocal(cmd, envGetter, "app")
	if err == nil || !strings.Contains(err.Error(), "marshal module info") {
		t.Fatalf("indent err = %v", err)
	}
}

func TestRunModuleInfoRemote_InvalidCompatVersion(t *testing.T) {
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
		Name: "auth", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"},
		VersionCLIRanges: map[string]string{"v1.0.0": ">=1.0.0 <2.0.0"},
	}})
	defer catalog.Close()
	catalogURL := catalog.URL + "/v1/index.json"
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{ModuleCatalogIndexURL: catalogURL}}
	runtimeOptions := cliruntime.Options{ModuleCatalogIndexURL: catalogURL}
	root := &cobra.Command{Use: "choysum", Version: "v1.0.0"}
	infoCmd := &cobra.Command{Use: "info"}
	root.AddCommand(infoCmd)

	err := runModuleInfoRemote(infoCmd, runtimeScope, runtimeOptions, "auth@v1.0.0", "not-a-semver", false)
	if err == nil || !strings.Contains(err.Error(), "ERR_CLI_COMPAT_VERSION_INVALID") {
		t.Fatalf("err = %v", err)
	}
}

func TestRunModuleInfoRemote_RemoteMarshalFailure(t *testing.T) {
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
		Name: "auth", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"},
		VersionCLIRanges: map[string]string{"v1.0.0": ">=1.0.0 <2.0.0"},
	}})
	defer catalog.Close()
	catalogURL := catalog.URL + "/v1/index.json"
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{ModuleCatalogIndexURL: catalogURL}}
	runtimeOptions := cliruntime.Options{ModuleCatalogIndexURL: catalogURL}
	root := &cobra.Command{Use: "choysum", Version: "v1.0.0"}
	infoCmd := &cobra.Command{Use: "info"}
	root.AddCommand(infoCmd)

	prev := moduleJSONMarshalIndent
	t.Cleanup(func() { moduleJSONMarshalIndent = prev })
	moduleJSONMarshalIndent = func(any, string, string) ([]byte, error) {
		return nil, errors.New("remote marshal boom")
	}
	err := runModuleInfoRemote(infoCmd, runtimeScope, runtimeOptions, "auth", "v1.0.0", false)
	if err == nil || !strings.Contains(err.Error(), "marshal remote module info") {
		t.Fatalf("err = %v", err)
	}
}

func TestModuleFetchCmd_NilModule(t *testing.T) {
	prevFetch := moduleCoordinatorFetch
	t.Cleanup(func() { moduleCoordinatorFetch = prevFetch })
	moduleCoordinatorFetch = func(*internalorigin.Coordinator, context.Context, string) (*meta.Module, error) {
		return nil, nil
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	cmd := newModuleFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"anything"})
	err := cmd.Execute()
	if err == nil || !strings.Contains(err.Error(), "source returned nil module") {
		t.Fatalf("err = %v", err)
	}
}

func TestModulePurgeCmd_CoordinatorError(t *testing.T) {
	prev := moduleCoordinatorForCommand
	t.Cleanup(func() { moduleCoordinatorForCommand = prev })
	moduleCoordinatorForCommand = func(func() scope.Scope, *cobra.Command) (*internalorigin.Coordinator, context.Context, error) {
		return nil, nil, errors.New("coord boom")
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	cmd := newModulePurgeCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	cmd.SetArgs([]string{"app"})
	err := cmd.Execute()
	if err == nil || !strings.Contains(err.Error(), "coord boom") {
		t.Fatalf("err = %v", err)
	}
}

func TestInstallCmd_CatalogIndexURLErrorExits(t *testing.T) {
	lockRunCommandHooks(t)
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	cfg.ModuleCatalogIndexURL = "https://bad.example/v1/catalog.json"
	env := &commandExitScope{commandTestScope: commandTestScope{ctx: context.Background(), cfg: cfg}}

	origExit := installExit
	installExit = func(c int) { panic(runExitPanic{code: c}) }
	t.Cleanup(func() { installExit = origExit })

	cmd := newInstallCmd(func() scope.Scope { return env })
	if err := cmd.Flags().Set("cli-compat-version", "v1.0.0"); err != nil {
		t.Fatal(err)
	}
	root := &cobra.Command{Use: "choysum", Version: "v1.0.0"}
	root.AddCommand(cmd)
	_, recovered := captureStderrWithPanic(t, func() { cmd.Run(cmd, []string{"auth@latest"}) })
	exitPanic, ok := recovered.(runExitPanic)
	if !ok || exitPanic.code != 1 {
		t.Fatalf("recovered = %#v", recovered)
	}
}

func TestUpgradeCmd_CompatibleLatestResolveErrorExits(t *testing.T) {
	lockRunCommandHooks(t)
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
		Name: "auth", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"},
		VersionCLIRanges: map[string]string{"v1.0.0": ">=9.0.0 <10.0.0"},
	}})
	defer catalog.Close()

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	cfg.ModuleCatalogIndexURL = catalog.URL + "/v1/index.json"
	env := &commandExitScope{commandTestScope: commandTestScope{ctx: context.Background(), cfg: cfg}}

	origExit := upgradeExit
	upgradeExit = func(c int) { panic(runExitPanic{code: c}) }
	t.Cleanup(func() { upgradeExit = origExit })

	cmd := newUpgradeCmd(func() scope.Scope { return env })
	if err := cmd.Flags().Set("cli-compat-version", "v1.0.0"); err != nil {
		t.Fatal(err)
	}
	root := &cobra.Command{Use: "choysum", Version: "v1.0.0"}
	root.AddCommand(cmd)
	_, recovered := captureStderrWithPanic(t, func() { cmd.Run(cmd, []string{"auth@latest"}) })
	exitPanic, ok := recovered.(runExitPanic)
	if !ok || exitPanic.code != 1 {
		t.Fatalf("recovered = %#v", recovered)
	}
}

func TestRunModuleInfoRemote_PinnedCompatRangeInvalid(t *testing.T) {
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
		Name: "auth", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"},
		VersionCLIRanges: map[string]string{"v1.0.0": "not a range"},
	}})
	defer catalog.Close()
	catalogURL := catalog.URL + "/v1/index.json"
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{ModuleCatalogIndexURL: catalogURL}}
	runtimeOptions := cliruntime.Options{ModuleCatalogIndexURL: catalogURL}
	root := &cobra.Command{Use: "choysum", Version: "v1.0.0"}
	infoCmd := &cobra.Command{Use: "info"}
	root.AddCommand(infoCmd)

	err := runModuleInfoRemote(infoCmd, runtimeScope, runtimeOptions, "auth@v1.0.0", "v1.0.0", false)
	if err == nil || !strings.Contains(err.Error(), "ERR_MODULE_CLI_RANGE_INVALID") {
		t.Fatalf("err = %v", err)
	}
}

func TestRunModuleInfoRemote_PinnedCoordinatorError(t *testing.T) {
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
		Name: "auth", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"},
		VersionCLIRanges: map[string]string{"v1.0.0": ">=1.0.0 <2.0.0"},
	}})
	defer catalog.Close()
	catalogURL := catalog.URL + "/v1/index.json"
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{ModuleCatalogIndexURL: catalogURL}}
	runtimeOptions := cliruntime.Options{ModuleCatalogIndexURL: catalogURL}
	root := &cobra.Command{Use: "choysum", Version: "v1.0.0"}
	infoCmd := &cobra.Command{Use: "info"}
	root.AddCommand(infoCmd)

	prev := moduleCoordinatorForCommand
	t.Cleanup(func() { moduleCoordinatorForCommand = prev })
	moduleCoordinatorForCommand = func(func() scope.Scope, *cobra.Command) (*internalorigin.Coordinator, context.Context, error) {
		return nil, nil, errors.New("pinned coord boom")
	}
	err := runModuleInfoRemote(infoCmd, runtimeScope, runtimeOptions, "auth@v1.0.0", "v1.0.0", true)
	if err == nil || !strings.Contains(err.Error(), "pinned coord boom") {
		t.Fatalf("err = %v", err)
	}
}

func TestRunModuleInfoRemote_PinnedMarshalFailure(t *testing.T) {
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
		Name: "auth", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"},
		VersionCLIRanges: map[string]string{"v1.0.0": ">=1.0.0 <2.0.0"},
	}})
	defer catalog.Close()
	catalogURL := catalog.URL + "/v1/index.json"
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{ModuleCatalogIndexURL: catalogURL}}
	runtimeOptions := cliruntime.Options{ModuleCatalogIndexURL: catalogURL}
	root := &cobra.Command{Use: "choysum", Version: "v1.0.0"}
	infoCmd := &cobra.Command{Use: "info"}
	root.AddCommand(infoCmd)

	prevPeek := moduleCoordinatorPeek
	prevIndent := moduleJSONMarshalIndent
	t.Cleanup(func() {
		moduleCoordinatorPeek = prevPeek
		moduleJSONMarshalIndent = prevIndent
	})
	moduleCoordinatorPeek = func(*internalorigin.Coordinator, context.Context, string) (*meta.Module, error) {
		return &meta.Module{Name: "auth", Version: "v1.0.0"}, nil
	}
	moduleJSONMarshalIndent = func(any, string, string) ([]byte, error) {
		return nil, errors.New("pinned marshal boom")
	}
	err := runModuleInfoRemote(infoCmd, runtimeScope, runtimeOptions, "auth@v1.0.0", "v1.0.0", true)
	if err == nil || !strings.Contains(err.Error(), "marshal module info") {
		t.Fatalf("err = %v", err)
	}
}

func TestUpgradeCmd_LocalValidateErrorExits(t *testing.T) {
	lockRunCommandHooks(t)
	t.Setenv(clicompat.CLICompatVersionEnv, "")
	modulesPath := t.TempDir()
	// Empty DefaultChoysumPath/TmpPath so Options.Validate fails on local input.
	cfg := &config.Config{ModulesPath: modulesPath}
	env := &commandExitScope{commandTestScope: commandTestScope{ctx: context.Background(), cfg: cfg}}

	origExit := upgradeExit
	upgradeExit = func(c int) { panic(runExitPanic{code: c}) }
	t.Cleanup(func() { upgradeExit = origExit })

	cmd := newUpgradeCmd(func() scope.Scope { return env })
	root := &cobra.Command{Use: "choysum", Version: "v1.0.0"}
	root.AddCommand(cmd)
	_, recovered := captureStderrWithPanic(t, func() { cmd.Run(cmd, []string{"localmod"}) })
	exitPanic, ok := recovered.(runExitPanic)
	if !ok || exitPanic.code != 1 {
		t.Fatalf("recovered = %#v", recovered)
	}
}
