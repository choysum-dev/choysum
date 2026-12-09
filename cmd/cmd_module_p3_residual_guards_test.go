// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/spf13/cobra"
)

func TestRunModuleSearchLocal_LockReadFailure(t *testing.T) {
	t.Parallel()
	work := t.TempDir()
	modulesPath := filepath.Join(work, "modules")
	if err := os.MkdirAll(modulesPath, 0o755); err != nil {
		t.Fatal(err)
	}
	// Point DefaultChoysumPath at a regular file so lock-store Read fails.
	lockBlocker := filepath.Join(work, "not-a-choysum-dir")
	if err := os.WriteFile(lockBlocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{ModulesPath: modulesPath, DefaultChoysumPath: lockBlocker}
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: cfg}
	opts := cliruntime.Options{DefaultChoysumPath: lockBlocker, ModulesPath: modulesPath, TmpPath: filepath.Join(work, "tmp")}

	var out bytes.Buffer
	cmd := &cobra.Command{}
	cmd.SetOut(&out)
	err := runModuleSearchLocal(cmd, runtimeScope, opts, "auth")
	if err == nil || !strings.Contains(err.Error(), "read modules lock") {
		t.Fatalf("err = %v", err)
	}
}

func TestRunModuleSearchRemote_SortsMultipleMatches(t *testing.T) {
	catalog := startRemoteRegistryCatalogServer(t, []remoteCatalogModule{
		{Name: "mod-zebra", LatestVersion: "v2.0.0", Description: "Z"},
		{Name: "mod-alpha", LatestVersion: "v1.0.0", Description: "A"},
	})
	defer catalog.Close()
	runtimeScope := &commandTestScope{ctx: context.Background(), cfg: &config.Config{}}
	opts := cliruntime.Options{ModuleCatalogIndexURL: catalog.URL + "/v1/index.json"}

	var out bytes.Buffer
	cmd := &cobra.Command{}
	cmd.SetOut(&out)
	if err := runModuleSearchRemote(cmd, runtimeScope, opts, "mod-"); err != nil {
		t.Fatal(err)
	}
	text := out.String()
	alphaIdx := strings.Index(text, "mod-alpha")
	zebraIdx := strings.Index(text, "mod-zebra")
	if alphaIdx < 0 || zebraIdx < 0 || alphaIdx > zebraIdx {
		t.Fatalf("expected mod-alpha before mod-zebra in sorted output, got %q", text)
	}
}

func TestNewModuleInfoCmd_NilScopeAndInvalidOptions(t *testing.T) {
	info := newModuleInfoCmd(func() scope.Scope { return nil }, func() cliruntime.Options { return cliruntime.Options{} })
	if _, err := executeCommandForTest(t, info, "auth"); err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("nil scope = %v", err)
	}

	infoRemote := newModuleInfoCmd(
		func() scope.Scope { return &commandTestScope{ctx: context.Background(), cfg: newCommandTestConfig(t.TempDir())} },
		func() cliruntime.Options { return cliruntime.Options{} },
	)
	if _, err := executeCommandForTest(t, infoRemote, "--remote", "auth"); err == nil || !strings.Contains(err.Error(), "invalid runtime options") {
		t.Fatalf("invalid options = %v", err)
	}
}

func TestNewModuleListCmd_NilScopeAndInvalidOptions(t *testing.T) {
	list := newModuleListCmd(func() scope.Scope { return nil }, func() cliruntime.Options { return cliruntime.Options{} })
	if _, err := executeCommandForTest(t, list); err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("nil scope = %v", err)
	}

	listBad := newModuleListCmd(
		func() scope.Scope { return &commandTestScope{ctx: context.Background(), cfg: newCommandTestConfig(t.TempDir())} },
		func() cliruntime.Options { return cliruntime.Options{} },
	)
	if _, err := executeCommandForTest(t, listBad); err == nil || !strings.Contains(err.Error(), "invalid runtime options") {
		t.Fatalf("invalid options = %v", err)
	}
}

func TestNewModulePurgeCmd_NilScopeAndBlankName(t *testing.T) {
	purge := newModulePurgeCmd(func() scope.Scope { return nil })
	if _, err := executeCommandForTest(t, purge, "auth"); err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("nil scope = %v", err)
	}

	modulesPath := t.TempDir()
	purgeBlank := newModulePurgeCmd(func() scope.Scope {
		return &commandTestScope{ctx: context.Background(), cfg: newCommandTestConfig(modulesPath)}
	})
	if _, err := executeCommandForTest(t, purgeBlank, "   "); err == nil || !strings.Contains(err.Error(), "module name is required") {
		t.Fatalf("blank name = %v", err)
	}
}

func TestEnsurePurgeModuleNotInstalled_QueryError(t *testing.T) {
	runtimeScope, db := newModuleQueryTestScope(t)
	// Incomplete table schema forces Count to fail.
	if err := db.Exec(`CREATE TABLE meta_module (id TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	err := ensurePurgeModuleNotInstalled(runtimeScope, "auth")
	if err == nil || !strings.Contains(err.Error(), "query module install state failed") {
		t.Fatalf("err = %v", err)
	}
}

func TestRunModuleListLocal_QueryError(t *testing.T) {
	runtimeScope, db := newModuleQueryTestScope(t)
	if err := db.Exec(`CREATE TABLE meta_module_source_snapshot (id TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	cmd := &cobra.Command{}
	cmd.SetOut(&out)
	err := runModuleListLocal(cmd, runtimeScope, cliruntime.Options{})
	if err == nil || !strings.Contains(err.Error(), "query module source snapshot failed") {
		t.Fatalf("err = %v", err)
	}
}
