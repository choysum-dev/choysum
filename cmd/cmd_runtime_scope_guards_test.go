// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	"github.com/choysum-dev/choysum/internal/config/snapshot"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestNewCommandRuntimeScope_RejectsMissingConfig(t *testing.T) {
	t.Parallel()
	_, _, err := newCommandRuntimeScope(context.Background(), filepath.Join(t.TempDir(), "missing.yaml"), false)
	if err == nil || !strings.Contains(err.Error(), "error reading config file") {
		t.Fatalf("missing config = %v", err)
	}
}

func TestNewCommandRuntimeScope_RejectsInvalidModuleCatalogURL(t *testing.T) {
	t.Parallel()
	cfgPath := filepath.Join(t.TempDir(), "config.yaml")
	body := strings.Join([]string{
		"default_choysum_path: ./.choysum",
		"modules_path: ./modules",
		"module_catalog_index_url: https://index.example.dev/v1/catalog.json",
		"db:",
		"  dialect: sqlite",
		"  dsn: " + filepath.Join(t.TempDir(), "app.db"),
	}, "\n") + "\n"
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	_, _, err := newCommandRuntimeScope(context.Background(), cfgPath, false)
	if err == nil || !strings.Contains(err.Error(), "invalid module_catalog_index_url") {
		t.Fatalf("invalid catalog url = %v", err)
	}
}

func TestNewCommandRuntimeScope_LightweightScope(t *testing.T) {
	t.Parallel()
	work := t.TempDir()
	modules := filepath.Join(work, "modules")
	if err := os.MkdirAll(modules, 0o755); err != nil {
		t.Fatal(err)
	}
	dbPath := filepath.Join(work, "app.db")
	cfgPath := filepath.Join(work, "config.yaml")
	body := strings.Join([]string{
		"default_choysum_path: " + filepath.Join(work, ".choysum"),
		"modules_path: " + modules,
		"db:",
		"  dialect: sqlite",
		"  dsn: " + dbPath,
	}, "\n") + "\n"
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}

	runtimeScope, opts, err := newCommandRuntimeScope(context.Background(), cfgPath, true)
	if err != nil {
		t.Fatalf("lightweight scope: %v", err)
	}
	if runtimeScope == nil {
		t.Fatal("expected lightweight scope")
	}
	if strings.TrimSpace(opts.ModulesPath) == "" {
		t.Fatalf("runtime options = %#v", opts)
	}
	if err := opts.Validate(); err != nil {
		t.Fatalf("validate options: %v", err)
	}
	_ = cliruntime.OptionsFromScope(runtimeScope)
}

func TestCommanderPersistentPreRun_ReportsDefaultConfigPathStatFailure(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("permission bits do not constrain root")
	}
	work := t.TempDir()
	t.Chdir(work)
	if err := os.Chmod(work, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(work, 0o700) })
	if _, err := os.Open(work); err == nil {
		t.Skip("filesystem ignores directory permission bits")
	}

	c := NewCommander(context.Background(), "test-version")
	sub, _, err := c.rootCmd.Find([]string{"install"})
	if err != nil {
		t.Fatalf("find install: %v", err)
	}
	err = c.rootCmd.PersistentPreRunE(sub, nil)
	if err == nil || !strings.Contains(err.Error(), "resolve default config file failed") {
		t.Fatalf("PersistentPreRunE = %v", err)
	}
}

func TestNewCommander_PersistentPreRun_InvalidExplicitConfig(t *testing.T) {
	c := NewCommander(context.Background(), "test-version")
	bad := filepath.Join(t.TempDir(), "nope.yaml")
	if err := c.rootCmd.PersistentFlags().Set("config", bad); err != nil {
		t.Fatal(err)
	}
	sub, _, err := c.rootCmd.Find([]string{"install"})
	if err != nil {
		t.Fatal(err)
	}
	err = c.rootCmd.PersistentPreRunE(sub, nil)
	if err == nil || !strings.Contains(err.Error(), "error reading config file") {
		t.Fatalf("invalid explicit config = %v", err)
	}
}

func TestNewCommander_DefaultConfigPathUsesBuiltinsWhenMissing(t *testing.T) {
	work := t.TempDir()
	modules := filepath.Join(work, "modules")
	if err := os.MkdirAll(modules, 0o755); err != nil {
		t.Fatal(err)
	}
	t.Chdir(work)
	t.Setenv("HOME", t.TempDir())
	t.Setenv("CHOYSUM_DB_DIALECT", "sqlite")
	t.Setenv("CHOYSUM_DB_DSN", filepath.Join(work, "app.db"))
	t.Setenv("CHOYSUM_AUTH_INTERNAL_KEY", "dev-internal-key")

	c := NewCommander(context.Background(), "test-version")
	sub, _, err := c.rootCmd.Find([]string{"i18n", "extract"})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.rootCmd.PersistentPreRunE(sub, nil); err != nil {
		t.Fatalf("PersistentPreRunE = %v", err)
	}
	if c.runtimeScope == nil {
		t.Fatal("expected runtime scope")
	}
}

func TestNewCommandRuntimeScope_FullScopeWithSQLite(t *testing.T) {
	work := t.TempDir()
	modules := filepath.Join(work, "modules")
	if err := os.MkdirAll(modules, 0o755); err != nil {
		t.Fatal(err)
	}
	cfgPath := filepath.Join(work, "config.yaml")
	body := strings.Join([]string{
		"default_choysum_path: " + filepath.Join(work, ".choysum"),
		"modules_path: " + modules,
		"db:",
		"  dialect: sqlite",
		"  dsn: " + filepath.Join(work, "app.db"),
	}, "\n") + "\n"
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	runtimeScope, _, err := newCommandRuntimeScope(context.Background(), cfgPath, false)
	if err != nil {
		t.Fatalf("full scope: %v", err)
	}
	if runtimeScope == nil {
		t.Fatal("expected initialized scope")
	}
	t.Cleanup(func() {
		if db, ok := scope.DBForScope(context.Background(), runtimeScope); ok && db != nil {
			if sqlDB, sqlErr := db.DB(); sqlErr == nil {
				_ = sqlDB.Close()
			}
		}
	})
	input := cliruntime.NewScopeInputConfigOptions(snapshot.New(&config.Config{
		ModulesPath: modules,
	}))
	if input == nil || filepath.Clean(input.ModulesPath) != filepath.Clean(modules) {
		t.Fatalf("modules path = %q want %q", input.ModulesPath, modules)
	}
}
