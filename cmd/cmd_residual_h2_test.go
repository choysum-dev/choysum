// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	"github.com/choysum-dev/choysum/internal/config/snapshot"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestResolveRunStartupOptions_Residuals(t *testing.T) {
	t.Parallel()

	if err := resolveRunStartupOptions(nil); err == nil || err.exitCode != 3 || err.reason != "missing required fields" {
		t.Fatalf("nil scopeInput = %#v", err)
	}

	root := t.TempDir()
	cfg := &config.Config{
		ModulesPath:        filepath.Join(root, "modules"),
		DefaultChoysumPath: filepath.Join(root, ".choysum"),
		TmpPath:            filepath.Join(root, "tmp"),
		Db: &config.DbConfig{
			Dialect: "sqlite",
			DSN:     "file:run_startup_h2?mode=memory&cache=shared",
		},
	}
	cfgOptions := cliruntime.NewScopeInputConfigOptions(snapshot.New(cfg))
	valid := cliruntime.NewRunScopeInput(
		cfgOptions,
		cliruntime.Options{
			DefaultChoysumPath:    cfgOptions.DefaultChoysumPath,
			ModulesPath:           cfgOptions.ModulesPath,
			TmpPath:               cfgOptions.TmpPath,
			ModuleCatalogIndexURL: strings.TrimSpace(cfgOptions.ModuleCatalogIndexURL),
		},
		cliruntime.NewRunServerOptions(cfg.Server),
		cliruntime.NewRunDBOptions(cfg),
	)
	if err := resolveRunStartupOptions(&valid); err != nil {
		t.Fatalf("valid = %#v", err)
	}

	// Empty CLI paths fail Options.Validate → invalid config values.
	badCLI := cliruntime.NewRunScopeInput(
		cfgOptions,
		cliruntime.Options{},
		cliruntime.NewRunServerOptions(cfg.Server),
		cliruntime.NewRunDBOptions(cfg),
	)
	if err := resolveRunStartupOptions(&badCLI); err == nil || err.reason != "invalid config values" {
		t.Fatalf("bad cli = %#v", err)
	}

	cliOK := cliruntime.Options{
		DefaultChoysumPath: cfg.DefaultChoysumPath,
		ModulesPath:        cfg.ModulesPath,
		TmpPath:            cfg.TmpPath,
	}

	// Port 0 fails Server Validate after CLI passes.
	badServer := cliruntime.NewRunScopeInput(
		cfgOptions,
		cliOK,
		cliruntime.RunServerOptions{BindAddress: "127.0.0.1", Port: 0},
		cliruntime.NewRunDBOptions(cfg),
	)
	if err := resolveRunStartupOptions(&badServer); err == nil || err.reason != "invalid config values" {
		t.Fatalf("bad server = %#v", err)
	}

	// Empty dialect fails DB Validate after CLI/server pass.
	badDBCfg := &config.Config{
		ModulesPath:        cfg.ModulesPath,
		DefaultChoysumPath: cfg.DefaultChoysumPath,
		TmpPath:            cfg.TmpPath,
		Db:                 &config.DbConfig{Dialect: "", DSN: "file:x?mode=memory"},
	}
	badDBOpts := cliruntime.NewScopeInputConfigOptions(snapshot.New(badDBCfg))
	badDB := cliruntime.NewRunScopeInput(
		badDBOpts,
		cliOK,
		cliruntime.NewRunServerOptions(badDBCfg.Server),
		cliruntime.NewRunDBOptions(badDBCfg),
	)
	if err := resolveRunStartupOptions(&badDB); err == nil || err.reason != "invalid config values" {
		t.Fatalf("bad db = %#v", err)
	}
}

func TestEnsureInstallModulesTsconfig_Residuals(t *testing.T) {
	t.Parallel()

	var buf bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	env := &commandBufferLoggerScope{
		commandTestScope: &commandTestScope{cfg: &config.Config{}},
		logger:           logger,
	}

	ensureInstallModulesTsconfig(env, "  ")
	if buf.Len() != 0 {
		t.Fatalf("empty modulesPath should be no-op, log=%q", buf.String())
	}

	modulesPath := t.TempDir()
	ensureInstallModulesTsconfig(env, modulesPath)
	tsconfigPath := filepath.Join(modulesPath, "tsconfig.json")
	raw, err := os.ReadFile(tsconfigPath)
	if err != nil {
		t.Fatalf("expected tsconfig created: %v", err)
	}
	var tsconfig map[string]any
	if err := json.Unmarshal(raw, &tsconfig); err != nil {
		t.Fatalf("tsconfig json: %v", err)
	}
	compilerOptions, _ := tsconfig["compilerOptions"].(map[string]any)
	if compilerOptions == nil {
		t.Fatalf("missing compilerOptions: %s", raw)
	}
	if _, ok := compilerOptions["paths"].(map[string]any); !ok {
		t.Fatalf("missing compilerOptions.paths object: %s", raw)
	}
	if !strings.Contains(buf.String(), "ensured modules tsconfig") {
		t.Fatalf("expected debug log, got %q", buf.String())
	}

	// Parent path is a file → UpdateTsconfigPaths fails → warn log.
	buf.Reset()
	blocker := filepath.Join(t.TempDir(), "not-a-dir")
	if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
		t.Fatalf("write blocker: %v", err)
	}
	ensureInstallModulesTsconfig(env, blocker)
	if !strings.Contains(buf.String(), "ensure modules tsconfig failed") {
		t.Fatalf("expected warn log, got %q", buf.String())
	}
}

func TestI18nSyncStatusArgs_Residuals(t *testing.T) {
	t.Parallel()

	root := newI18nCmd(func() scope.Scope { return nil })

	sync := findI18nSub(t, root, "sync")
	_ = sync.Flags().Set("lang", "zh_CN")
	_ = sync.Flags().Set("all", "true")
	if err := sync.Args(sync, []string{"auth"}); err == nil || !strings.Contains(err.Error(), "--all cannot be used") {
		t.Fatalf("sync --all+args: %v", err)
	}
	_ = sync.Flags().Set("all", "false")
	if err := sync.Args(sync, nil); err == nil || !strings.Contains(err.Error(), "provide module name") {
		t.Fatalf("sync no modules: %v", err)
	}
	if err := sync.Args(sync, []string{"auth"}); err != nil {
		t.Fatalf("sync valid: %v", err)
	}

	status := findI18nSub(t, root, "status")
	_ = status.Flags().Set("lang", "en_US")
	_ = status.Flags().Set("all", "true")
	if err := status.Args(status, []string{"auth"}); err == nil || !strings.Contains(err.Error(), "--all cannot be used") {
		t.Fatalf("status --all+args: %v", err)
	}
	_ = status.Flags().Set("all", "false")
	if err := status.Args(status, nil); err == nil || !strings.Contains(err.Error(), "provide module name") {
		t.Fatalf("status no modules: %v", err)
	}
	_ = status.Flags().Set("lang", "not a lang")
	if err := status.Args(status, []string{"auth"}); err == nil || !strings.Contains(err.Error(), "invalid lang") {
		t.Fatalf("status bad lang: %v", err)
	}
}

func TestEnsurePurgeModuleNotInstalled_Residuals(t *testing.T) {
	t.Parallel()

	if err := ensurePurgeModuleNotInstalled(&commandTestScope{}, "  "); err == nil || !strings.Contains(err.Error(), "module name is required") {
		t.Fatalf("empty name: %v", err)
	}
	// Lightweight scopes without a DB session skip the installed-state check
	// (same contract as other filesystem-only CLI helpers).
	if err := ensurePurgeModuleNotInstalled(&commandTestScope{}, "demo"); err != nil {
		t.Fatalf("nil session skip path: %v", err)
	}
}
