// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"strings"
	"testing"

	internalorigin "github.com/choysum-dev/choysum/internal/module/origin"
	"github.com/choysum-dev/choysum/pkg/scope"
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
