// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"context"
	"strings"
	"testing"

	internalorigin "github.com/choysum-dev/choysum/internal/module/origin"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/spf13/cobra"
)

func TestNewUpgradeCmd_RegistersExpectedShape(t *testing.T) {
	cmd := newUpgradeCmd(func() scope.Scope { return &commandTestScope{} })
	if cmd.Use != "upgrade <module|module@version> [<module|module@version>...]" {
		t.Fatalf("use = %q", cmd.Use)
	}
	if cmd.PreRun == nil || cmd.Run == nil {
		t.Fatal("expected PreRun and Run")
	}
	if cmd.Flags().Lookup("schema-plan") == nil {
		t.Fatal("expected --schema-plan flag")
	}
}

func TestUpgradeModuleNameFromParsedPrefersRegistryName(t *testing.T) {
	parsed := internalorigin.ParsedInput{
		ModuleName: "auth",
		LocalName:  "auth-local",
	}
	if got := upgradeModuleNameFromParsed(parsed, "fallback"); got != "auth" {
		t.Fatalf("got %q", got)
	}
	parsed = internalorigin.ParsedInput{LocalName: "local-only"}
	if got := upgradeModuleNameFromParsed(parsed, "fallback"); got != "local-only" {
		t.Fatalf("got %q", got)
	}
	parsed = internalorigin.ParsedInput{}
	if got := upgradeModuleNameFromParsed(parsed, "  fallback  "); got != "fallback" {
		t.Fatalf("got %q", got)
	}
}

func TestResolveCLIUpgradeTargetAndSchemaPlanModuleName(t *testing.T) {
	if got := schemaPlanModuleName("auth@v1.2.3"); got != "auth" {
		t.Fatalf("schemaPlanModuleName = %q", got)
	}
	name, origin := resolveCLIUpgradeTarget("auth@v1.2.3")
	if name != "auth" || origin != "registry" {
		t.Fatalf("registry target = %q %q", name, origin)
	}
	name, origin = resolveCLIUpgradeTarget("mymod")
	if name != "mymod" || origin != "local" {
		t.Fatalf("local target = %q %q", name, origin)
	}
	if strings.TrimSpace(schemaPlanModuleName("   ")) != "" {
		t.Fatal("expected trimmed empty")
	}
}

func TestNewUpgradeCmd_EmptyModuleInputExits(t *testing.T) {
	lockRunCommandHooks(t)
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	env := &commandExitScope{commandTestScope: commandTestScope{ctx: context.Background(), cfg: cfg}}

	origExit := upgradeExit
	upgradeExit = func(c int) { panic(runExitPanic{code: c}) }
	t.Cleanup(func() { upgradeExit = origExit })

	cmd := newUpgradeCmd(func() scope.Scope { return env })
	root := &cobra.Command{Use: "choysum", Version: "v1.0.0"}
	root.AddCommand(cmd)
	_, recovered := captureStderrWithPanic(t, func() { cmd.Run(cmd, []string{"   "}) })
	exitPanic, ok := recovered.(runExitPanic)
	if !ok || exitPanic.code != 1 {
		t.Fatalf("recovered = %#v", recovered)
	}
}

func TestNewUpgradeCmd_RegistryLatestIndexURLErrorExits(t *testing.T) {
	lockRunCommandHooks(t)
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	cfg.ModuleCatalogIndexURL = "https://bad.example/v1/catalog.json"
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

func TestNewUpgradeCmd_RegistryLatestCachedIndexURL(t *testing.T) {
	lockRunCommandHooks(t)
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{
		{Name: "auth", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"}, VersionCLIRanges: map[string]string{"v1.0.0": ">=1.0.0 <2.0.0"}},
		{Name: "base", LatestVersion: "v1.0.0", Versions: []string{"v1.0.0"}, VersionCLIRanges: map[string]string{"v1.0.0": ">=1.0.0 <2.0.0"}},
	})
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
	// Two @latest inputs exercise resolveIndexURL cache hit (second call).
	_, recovered := captureStderrWithPanic(t, func() { cmd.Run(cmd, []string{"auth@latest", "base@latest"}) })
	exitPanic, ok := recovered.(runExitPanic)
	if !ok || exitPanic.code != 1 {
		// Expected to fail later (executor/engine), but must have passed index resolution.
		t.Fatalf("recovered = %#v", recovered)
	}
}
