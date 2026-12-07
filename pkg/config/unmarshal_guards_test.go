// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package config

import (
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"github.com/spf13/viper"
)

func TestUnmarshalFillsBlankRegistryAndMissingCompile(t *testing.T) {
	root := t.TempDir()
	cfgPath := writeTestConfig(t, fmt.Sprintf(`
default_choysum_path: %s
npm_registry_url: "   "
auth:
  internalKey: dev-internal-key
db:
  dialect: postgres
  dsn: postgres://db.example/choysum
`, root))

	cfg := &Config{}
	if err := cfg.unmarshal(cfgPath); err != nil {
		t.Fatalf("unmarshal() error = %v", err)
	}
	if cfg.Compile == nil || cfg.Compile.BundleMode != NewDefaultCompileConfig().BundleMode {
		t.Fatalf("compile = %#v, want default bundle mode", cfg.Compile)
	}
	if cfg.NPMRegistryURL != DefaultNPMRegistryURL {
		t.Fatalf("npm_registry_url = %q, want %q", cfg.NPMRegistryURL, DefaultNPMRegistryURL)
	}
}

func TestUnmarshalRejectsInvalidJWTDuration(t *testing.T) {
	root := t.TempDir()
	cfgPath := writeTestConfig(t, fmt.Sprintf(`
default_choysum_path: %s
auth:
  internalKey: dev-internal-key
  jwt:
    accessTokenExpiry: not-a-duration
`, root))

	cfg := &Config{Compile: NewDefaultCompileConfig()}
	err := cfg.unmarshal(cfgPath)
	if err == nil || !IsLoadStage(err, LoadStageDecode) || !strings.Contains(err.Error(), "unmarshal config failed") || !strings.Contains(err.Error(), "accessTokenExpiry") || !strings.Contains(err.Error(), "invalid duration") {
		t.Fatalf("unmarshal() err = %v", err)
	}
}

func TestUnmarshalApplyStageRejectsRootTmpIntroducedByPostHook(t *testing.T) {
	root := t.TempDir()
	cfgPath := writeTestConfig(t, fmt.Sprintf(`
default_choysum_path: %s
tmp_path: %s
modules_path: %s
dist_path: %s
auth:
  internalKey: dev-internal-key
db:
  dialect: postgres
  dsn: postgres://db.example/choysum
`, root, filepath.Join(root, "tmp"), filepath.Join(root, "modules"), filepath.Join(root, "dist")))

	_, err := NewConfig(cfgPath, AfterUnmarshal(func(_ *viper.Viper, cfg *Config) error {
		cfg.TmpPath = string(filepath.Separator)
		return nil
	}))
	if err == nil || !IsLoadStage(err, LoadStageApply) || !strings.Contains(err.Error(), "tmp_path must be a non-root directory") {
		t.Fatalf("NewConfig() err = %v", err)
	}
}

func TestUnmarshalLeavesRelativeDistEmptyWhenCwdIsUnsearchable(t *testing.T) {
	root := t.TempDir()
	makeWorkingDirectoryUnsearchable(t)

	cfg := &Config{
		DefaultChoysumPath:                   root,
		TmpPath:                              filepath.Join(root, "tmp"),
		ModulesPath:                          filepath.Join(root, "modules"),
		DistPath:                             "rel-dist",
		Compile:                              NewDefaultCompileConfig(),
		NPMRegistryURL:                       DefaultNPMRegistryURL,
		ModuleCatalogIndexURL:                DefaultModuleCatalogIndexURL,
		BootstrapModuleInstallTimeoutSeconds: DefaultBootstrapModuleInstallTimeoutSeconds,
		Auth:                                 &AuthConfig{InternalKey: "dev-internal-key"},
		Db:                                   &DbConfig{Dialect: "postgres", DSN: "postgres://db.example/choysum"},
		Server:                               NewDefaultServerConfig(),
	}
	if err := cfg.unmarshal(""); err != nil {
		t.Fatalf("unmarshal() error = %v", err)
	}
	if cfg.DistPath != "" {
		t.Fatalf("dist_path = %q, want empty after the ignored abs failure", cfg.DistPath)
	}
	if cfg.DefaultChoysumPath != root {
		t.Fatalf("default_choysum_path = %q, want %q", cfg.DefaultChoysumPath, root)
	}
}
