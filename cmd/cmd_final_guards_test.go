// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"os"
	"strings"
	"testing"

	clicompat "github.com/choysum-dev/choysum/internal/cli/compat"
	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	"github.com/choysum-dev/choysum/internal/esmresolver"
	internalorigin "github.com/choysum-dev/choysum/internal/module/origin"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/spf13/cobra"
)

func TestRunModuleInfoLocal_CoordinatorError(t *testing.T) {
	prev := moduleCoordinatorForCommand
	t.Cleanup(func() { moduleCoordinatorForCommand = prev })
	moduleCoordinatorForCommand = func(func() scope.Scope, *cobra.Command) (*internalorigin.Coordinator, context.Context, error) {
		return nil, nil, errors.New("local coord boom")
	}
	err := runModuleInfoLocal(&cobra.Command{}, func() scope.Scope { return &commandTestScope{} }, "app")
	if err == nil || !strings.Contains(err.Error(), "local coord boom") {
		t.Fatalf("err = %v", err)
	}
}

func TestRunModuleInfoRemote_PinnedPeekSuccess(t *testing.T) {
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
	var out bytes.Buffer
	infoCmd.SetOut(&out)

	prevPeek := moduleCoordinatorPeek
	t.Cleanup(func() { moduleCoordinatorPeek = prevPeek })
	moduleCoordinatorPeek = func(*internalorigin.Coordinator, context.Context, string) (*meta.Module, error) {
		return &meta.Module{Name: "auth", Version: "v1.0.0"}, nil
	}
	err := runModuleInfoRemote(infoCmd, runtimeScope, runtimeOptions, "auth@v1.0.0", "v1.0.0", true)
	if err != nil {
		t.Fatalf("err = %v", err)
	}
	if !strings.Contains(out.String(), "auth") {
		t.Fatalf("out = %q", out.String())
	}
}

func TestRunModuleInfoRemote_FilterCatalogError(t *testing.T) {
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{{
		Name: "auth", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"},
		VersionCLIRanges: map[string]string{"v1.0.0": "not-a-range"},
	}})
	defer catalog.Close()
	catalogURL := catalog.URL + "/v1/index.json"
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{ModuleCatalogIndexURL: catalogURL}}
	runtimeOptions := cliruntime.Options{ModuleCatalogIndexURL: catalogURL}
	root := &cobra.Command{Use: "choysum", Version: "v1.0.0"}
	infoCmd := &cobra.Command{Use: "info"}
	root.AddCommand(infoCmd)

	err := runModuleInfoRemote(infoCmd, runtimeScope, runtimeOptions, "auth", "v1.0.0", false)
	if err == nil || !strings.Contains(err.Error(), "ERR_MODULE_CLI_RANGE_INVALID") {
		t.Fatalf("err = %v", err)
	}
}

func TestTypeFetchCmd_CancelBetweenToolingTargets(t *testing.T) {
	prevFetch := fetchTypeDefinitionContext
	prevPkgs := ideToolingTypePackages
	t.Cleanup(func() {
		fetchTypeDefinitionContext = prevFetch
		ideToolingTypePackages = prevPkgs
	})
	ideToolingTypePackages = func() []string { return []string{"tool-a", "tool-b"} }

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	n := 0
	fetchTypeDefinitionContext = func(ctx context.Context, _ *http.Client, _, _, pkg, _ string) (*esmresolver.TypeFetchResult, []esmresolver.TypeFetchResult, error) {
		if strings.HasPrefix(pkg, "tool-") {
			n++
			if n == 1 {
				// First tooling target succeeds; cancel before the next loop-head check.
				cancel()
				return &esmresolver.TypeFetchResult{Package: pkg, Version: "1.0.0", FromCache: true, CachedPath: "c"}, nil, nil
			}
		}
		return &esmresolver.TypeFetchResult{Package: pkg, Version: "1.0.0", FromCache: true, CachedPath: "c"}, nil, nil
	}

	cmd.SetContext(ctx)
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--offline", "--with-depends=false"})
	err := cmd.Execute()
	if err == nil || !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v out=%q", err, out.String())
	}
}

func TestTypeFetchCmd_CancelBetweenApps(t *testing.T) {
	prevFetch := fetchTypeDefinitionContext
	prevPkgs := ideToolingTypePackages
	prevStats := typeFetchModuleWithStats
	t.Cleanup(func() {
		fetchTypeDefinitionContext = prevFetch
		ideToolingTypePackages = prevPkgs
		typeFetchModuleWithStats = prevStats
	})
	ideToolingTypePackages = func() []string { return nil }
	typeFetchModuleWithStats = func(_ *esmresolver.TypeFetchSession, ctx context.Context, _ *http.Client, _, _, moduleDir string) ([]esmresolver.TypeFetchResult, esmresolver.TypeFetchModuleStats, error) {
		if strings.HasSuffix(moduleDir, "a") {
			return nil, esmresolver.TypeFetchModuleStats{}, nil
		}
		return nil, esmresolver.TypeFetchModuleStats{}, nil
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "a", `{}`)
	writeCommandPackage(t, modulesPath, "b", `{}`)

	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	calls := 0
	typeFetchModuleWithStats = func(_ *esmresolver.TypeFetchSession, ctx context.Context, _ *http.Client, _, _, moduleDir string) ([]esmresolver.TypeFetchResult, esmresolver.TypeFetchModuleStats, error) {
		calls++
		if calls == 1 {
			cancel()
		}
		return nil, esmresolver.TypeFetchModuleStats{}, nil
	}

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	cmd.SetContext(ctx)
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"--all", "--offline", "--with-depends=false"})
	err := cmd.Execute()
	if err == nil || !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v out=%q", err, out.String())
	}
}

func TestResolveTypeFetchCompilerTypePackage_EmptySplitName(t *testing.T) {
	prev := typeFetchSplitNameAndVersion
	t.Cleanup(func() { typeFetchSplitNameAndVersion = prev })
	typeFetchSplitNameAndVersion = func(string) (string, string) { return "", "" }
	pkg, ver, ok := resolveTypeFetchCompilerTypePackage("node")
	if ok || pkg != "" || ver != "" {
		t.Fatalf("got (%q,%q,%v), want empty/false", pkg, ver, ok)
	}
}

func TestResolveTypeFetchDependsClosure_EmptyQueueNameContinues(t *testing.T) {
	prev := typeFetchDependsInitialQueue
	t.Cleanup(func() { typeFetchDependsInitialQueue = prev })
	typeFetchDependsInitialQueue = func(root string) []string { return []string{"  ", root} }

	modulesPath := t.TempDir()
	writeCommandPackage(t, modulesPath, "root", `{}`)
	closure, missing, err := resolveTypeFetchDependsClosure(modulesPath, "root")
	if err != nil {
		t.Fatalf("err = %v", err)
	}
	if len(closure) != 1 || closure[0] != "root" || len(missing) != 0 {
		t.Fatalf("closure=%#v missing=%#v", closure, missing)
	}
}

func TestResolveTypeFetchDependsClosure_ReadNotExistContinue(t *testing.T) {
	prev := typeFetchReadModulePackage
	t.Cleanup(func() { typeFetchReadModulePackage = prev })

	modulesPath := t.TempDir()
	writeCommandPackage(t, modulesPath, "root", `{"choysum":{"depends":["ghost"]}}`)
	writeCommandPackage(t, modulesPath, "ghost", `{}`)

	typeFetchReadModulePackage = func(path string) (typeFetchModulePackage, error) {
		if strings.Contains(path, "ghost") {
			return typeFetchModulePackage{}, os.ErrNotExist
		}
		return readTypeFetchModulePackage(path)
	}

	closure, missing, err := resolveTypeFetchDependsClosure(modulesPath, "root")
	if err != nil {
		t.Fatalf("err = %v", err)
	}
	if len(closure) != 1 || closure[0] != "root" {
		t.Fatalf("closure = %#v", closure)
	}
	if len(missing) != 1 || missing[0] != "ghost" {
		t.Fatalf("missing = %#v", missing)
	}
}

func TestInstallCmd_CompatLatestIndexURLErrorExits(t *testing.T) {
	lockRunCommandHooks(t)
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	// Valid URL so Options.Validate (direct cliruntime resolve) succeeds.
	cfg.ModuleCatalogIndexURL = "https://example.invalid/v1/index.json"
	env := &commandExitScope{commandTestScope: commandTestScope{ctx: context.Background(), cfg: cfg}}

	prevResolve := resolveModuleCatalogIndexURL
	t.Cleanup(func() { resolveModuleCatalogIndexURL = prevResolve })
	resolveModuleCatalogIndexURL = func(cliruntime.Options) (string, error) {
		return "", errors.New("index boom")
	}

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

func TestUpgradeCmd_LocalRegistryIndexURLErrorExits(t *testing.T) {
	lockRunCommandHooks(t)
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	cfg.ModuleCatalogIndexURL = "https://example.invalid/v1/index.json"
	env := &commandExitScope{commandTestScope: commandTestScope{ctx: context.Background(), cfg: cfg}}

	prevBind := hasRegistryOriginBinding
	prevResolve := resolveModuleCatalogIndexURL
	t.Cleanup(func() {
		hasRegistryOriginBinding = prevBind
		resolveModuleCatalogIndexURL = prevResolve
	})
	hasRegistryOriginBinding = func(scope.Scope, string, string) (bool, error) {
		return true, nil
	}
	resolveModuleCatalogIndexURL = func(cliruntime.Options) (string, error) {
		return "", errors.New("index boom")
	}

	origExit := upgradeExit
	upgradeExit = func(c int) { panic(runExitPanic{code: c}) }
	t.Cleanup(func() { upgradeExit = origExit })

	cmd := newUpgradeCmd(func() scope.Scope { return env })
	if err := cmd.Flags().Set("cli-compat-version", "v1.0.0"); err != nil {
		t.Fatal(err)
	}
	root := &cobra.Command{Use: "choysum", Version: "v1.0.0"}
	root.AddCommand(cmd)
	_, recovered := captureStderrWithPanic(t, func() { cmd.Run(cmd, []string{"localmod"}) })
	exitPanic, ok := recovered.(runExitPanic)
	if !ok || exitPanic.code != 1 {
		t.Fatalf("recovered = %#v", recovered)
	}
}

func TestInstallCmd_CompatLatestResolveErrorExits(t *testing.T) {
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

func TestUpgradeCmd_LocalBindingLookupErrorExits(t *testing.T) {
	lockRunCommandHooks(t)
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	// Valid options, but empty DefaultChoysumPath replaced after OptionsFromScope via hook.
	env := &commandExitScope{commandTestScope: commandTestScope{ctx: context.Background(), cfg: cfg}}

	prev := hasRegistryOriginBinding
	t.Cleanup(func() { hasRegistryOriginBinding = prev })
	hasRegistryOriginBinding = func(scope.Scope, string, string) (bool, error) {
		return false, errors.New("bind boom")
	}

	origExit := upgradeExit
	upgradeExit = func(c int) { panic(runExitPanic{code: c}) }
	t.Cleanup(func() { upgradeExit = origExit })

	cmd := newUpgradeCmd(func() scope.Scope { return env })
	if err := cmd.Flags().Set("cli-compat-version", "v1.0.0"); err != nil {
		t.Fatal(err)
	}
	root := &cobra.Command{Use: "choysum", Version: "v1.0.0"}
	root.AddCommand(cmd)
	_, recovered := captureStderrWithPanic(t, func() { cmd.Run(cmd, []string{"localmod"}) })
	exitPanic, ok := recovered.(runExitPanic)
	if !ok || exitPanic.code != 1 {
		t.Fatalf("recovered = %#v", recovered)
	}
}

// Silence unused import if clicompat only used via hook type.
var _ = clicompat.CLICompatVersionEnv
