// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtime

import (
	"reflect"
	"testing"

	"github.com/choysum-dev/choysum/internal/config/snapshot"
	"github.com/choysum-dev/choysum/pkg/config"
)

func scopeInputFixtureConfig() *config.Config {
	return &config.Config{
		Compile: &config.CompileConfig{BundleMode: "bundle"},
		Auth: &config.AuthConfig{
			Enabled:             true,
			JobTokenAllowedSANs: []string{"task.choysum.internal"},
			HttpAuth:            &config.HttpAuthConfig{Enabled: true, ExcludedPaths: []string{"/health"}},
			GrpcEntryPolicy: map[string]*config.EntryMethodConfig{
				"auth.User/Login": {
					RecordRuleAllow: []config.EntryRecordRuleAllow{{Model: "auth.User", Ops: []string{"read"}}},
				},
			},
		},
		Server: &config.ServerConfig{
			Security: &config.SecurityConfig{
				CSP: &config.CSPConfig{
					Development: config.CSPDirectives{ScriptSrc: []string{"'self'"}},
				},
			},
		},
		Task: &config.TaskConfig{
			Retention: &config.TaskRetentionConfig{
				TaskJob: &config.TaskRetentionEntry{
					Overrides: map[string]*config.TaskRetentionPolicy{
						"auth.User": {SucceededDays: 1, FailedDays: 2, CancelledDays: 3},
					},
				},
			},
		},
		FrontendEnv: map[string]any{
			"APP_NAME": "demo",
			"NESTED":   map[string]any{"k": "v"},
		},
		BackendEnv: map[string]any{
			"NESTED_LIST": []any{map[string]any{"k": "v"}},
		},
	}
}

func TestCommandScopeInputPathPriorityAndNilOptions(t *testing.T) {
	input := NewCommandScopeInput(
		&ScopeInputConfigOptions{
			ModulesPath:                          "/options/modules",
			DistPath:                             "/options/dist",
			TmpPath:                              "/options/tmp",
			DefaultChoysumPath:                   "/options/default",
			ConfigPath:                           "/options/config.yaml",
			NPMRegistryURL:                       "https://registry.example.com",
			ModuleCatalogIndexURL:                "https://index.example.com/v1/index.json",
			BootstrapModuleInstallTimeoutSeconds: 333,
			Server:                               &config.ServerConfig{Environment: "production"},
		},
		Options{
			ModulesPath:           "/runtime/modules",
			TmpPath:               "/runtime/tmp",
			DefaultChoysumPath:    "/runtime/default",
			ModuleCatalogIndexURL: "https://index.runtime.example.com/v1/index.json",
		},
	)

	if got := input.Environment(); got != "production" {
		t.Fatalf("Environment() = %q, want %q", got, "production")
	}
	if got := input.ModulesPath(); got != "/runtime/modules" {
		t.Fatalf("ModulesPath() runtime override = %q, want %q", got, "/runtime/modules")
	}
	if got := input.TmpPath(); got != "/runtime/tmp" {
		t.Fatalf("TmpPath() runtime override = %q, want %q", got, "/runtime/tmp")
	}
	if got := input.DistPath(); got != "/options/dist" {
		t.Fatalf("DistPath() = %q, want %q", got, "/options/dist")
	}
	if got := input.DefaultChoysumPath(); got != "/runtime/default" {
		t.Fatalf("DefaultChoysumPath() runtime override = %q, want %q", got, "/runtime/default")
	}
	if got := input.ConfigPath(); got != "/options/config.yaml" {
		t.Fatalf("ConfigPath() = %q, want %q", got, "/options/config.yaml")
	}
	if got := input.NpmRegistryURL(); got != "https://registry.example.com" {
		t.Fatalf("NpmRegistryURL() = %q, want %q", got, "https://registry.example.com")
	}
	if got := input.ModuleCatalogIndexURL(); got != "https://index.runtime.example.com/v1/index.json" {
		t.Fatalf("ModuleCatalogIndexURL() runtime override = %q, want %q", got, "https://index.runtime.example.com/v1/index.json")
	}
	if got := input.BootstrapModuleInstallTimeoutSeconds(); got != 333 {
		t.Fatalf("BootstrapModuleInstallTimeoutSeconds() = %d, want %d", got, 333)
	}

	fallback := NewCommandScopeInput(
		&ScopeInputConfigOptions{ModulesPath: "/fallback/modules", TmpPath: "/fallback/tmp", DefaultChoysumPath: "/fallback/default", ModuleCatalogIndexURL: "https://index.fallback.example/v1/index.json"},
		Options{},
	)
	if got := fallback.ModulesPath(); got != "/fallback/modules" {
		t.Fatalf("ModulesPath() fallback = %q, want %q", got, "/fallback/modules")
	}
	if got := fallback.TmpPath(); got != "/fallback/tmp" {
		t.Fatalf("TmpPath() fallback = %q, want %q", got, "/fallback/tmp")
	}
	if got := fallback.DefaultChoysumPath(); got != "/fallback/default" {
		t.Fatalf("DefaultChoysumPath() fallback = %q, want %q", got, "/fallback/default")
	}
	if got := fallback.ModuleCatalogIndexURL(); got != "https://index.fallback.example/v1/index.json" {
		t.Fatalf("ModuleCatalogIndexURL() fallback = %q, want %q", got, "https://index.fallback.example/v1/index.json")
	}

	nilOptionsInput := NewCommandScopeInput(nil, Options{ModulesPath: "/runtime/modules", TmpPath: "/runtime/tmp"})
	if got := nilOptionsInput.ModulesPath(); got != "/runtime/modules" {
		t.Fatalf("ModulesPath() with nil options = %q, want %q", got, "/runtime/modules")
	}
	if got := nilOptionsInput.TmpPath(); got != "/runtime/tmp" {
		t.Fatalf("TmpPath() with nil options = %q, want %q", got, "/runtime/tmp")
	}
	if got := nilOptionsInput.Environment(); got != "" {
		t.Fatalf("Environment() with nil options = %q, want empty", got)
	}
	if got := nilOptionsInput.DistPath(); got != "" {
		t.Fatalf("DistPath() with nil options = %q, want empty", got)
	}
	if got := nilOptionsInput.NpmRegistryURL(); got != "" {
		t.Fatalf("NpmRegistryURL() with nil options = %q, want empty", got)
	}
	if got := nilOptionsInput.ModuleCatalogIndexURL(); got != "" {
		t.Fatalf("ModuleCatalogIndexURL() with nil options = %q, want empty", got)
	}
	if got := nilOptionsInput.BootstrapModuleInstallTimeoutSeconds(); got != 0 {
		t.Fatalf("BootstrapModuleInstallTimeoutSeconds() with nil options = %d, want 0", got)
	}
}

func TestRunScopeInputPathFallbackAndRegistryURL(t *testing.T) {
	input := NewRunScopeInput(
		&ScopeInputConfigOptions{
			ModulesPath:                          "/options/modules",
			TmpPath:                              "/options/tmp",
			DefaultChoysumPath:                   "/options/default",
			NPMRegistryURL:                       "https://registry.options.example",
			ModuleCatalogIndexURL:                "https://index.options.example/v1/index.json",
			BootstrapModuleInstallTimeoutSeconds: 444,
			Server:                               &config.ServerConfig{BindAddress: "127.0.0.1", Port: 8080},
			Db:                                   &config.DbConfig{Dialect: "sqlite", DSN: "/options/db.sqlite"},
		},
		Options{DefaultChoysumPath: "/runtime/default", ModuleCatalogIndexURL: "https://index.runtime.example/v1/index.json"},
		RunServerOptions{BindAddress: "0.0.0.0", Port: 9000},
		RunDBOptions{Dialect: "mysql", DSN: "mysql://runtime"},
	)

	if got := input.ModulesPath(); got != "/options/modules" {
		t.Fatalf("ModulesPath() fallback = %q, want %q", got, "/options/modules")
	}
	if got := input.DefaultChoysumPath(); got != "/runtime/default" {
		t.Fatalf("DefaultChoysumPath() runtime override = %q, want %q", got, "/runtime/default")
	}
	if got := input.NpmRegistryURL(); got != "https://registry.options.example" {
		t.Fatalf("NpmRegistryURL() fallback = %q, want %q", got, "https://registry.options.example")
	}
	if got := input.ModuleCatalogIndexURL(); got != "https://index.runtime.example/v1/index.json" {
		t.Fatalf("ModuleCatalogIndexURL() runtime override = %q, want %q", got, "https://index.runtime.example/v1/index.json")
	}
	if got := input.BootstrapModuleInstallTimeoutSeconds(); got != 444 {
		t.Fatalf("BootstrapModuleInstallTimeoutSeconds() fallback = %d, want %d", got, 444)
	}
	if got := input.ServerBindAddress(); got != "0.0.0.0" {
		t.Fatalf("ServerBindAddress() resolved options = %q, want %q", got, "0.0.0.0")
	}
	if got := input.ServerPort(); got != 9000 {
		t.Fatalf("ServerPort() resolved options = %d, want %d", got, 9000)
	}
	if got := input.DatabaseDialect(); got != "mysql" {
		t.Fatalf("DatabaseDialect() resolved options = %q, want %q", got, "mysql")
	}
	if got := input.DatabaseDSN(); got != "mysql://runtime" {
		t.Fatalf("DatabaseDSN() resolved options = %q, want %q", got, "mysql://runtime")
	}

	nilOptions := NewRunScopeInput(nil, Options{}, RunServerOptions{}, RunDBOptions{})
	if got := nilOptions.ModulesPath(); got != "" {
		t.Fatalf("ModulesPath() with nil options = %q, want empty", got)
	}
	if got := nilOptions.NpmRegistryURL(); got != "" {
		t.Fatalf("NpmRegistryURL() with nil options = %q, want empty", got)
	}
	if got := nilOptions.ModuleCatalogIndexURL(); got != "" {
		t.Fatalf("ModuleCatalogIndexURL() with nil options = %q, want empty", got)
	}
	if got := nilOptions.BootstrapModuleInstallTimeoutSeconds(); got != 0 {
		t.Fatalf("BootstrapModuleInstallTimeoutSeconds() with nil options = %d, want 0", got)
	}
}

func TestRunScopeInputResolvedGetterFallbacks(t *testing.T) {
	input := NewRunScopeInput(
		&ScopeInputConfigOptions{
			DefaultChoysumPath:    "/options/default",
			ModuleCatalogIndexURL: "https://index.options.example/v1/index.json",
			Server:                &config.ServerConfig{BindAddress: "127.0.0.1", Port: 8081},
			Db:                    &config.DbConfig{Dialect: "sqlite", DSN: "/options/fallback.sqlite"},
		},
		Options{},
		RunServerOptions{},
		RunDBOptions{},
	)

	if got := input.DefaultChoysumPath(); got != "/options/default" {
		t.Fatalf("DefaultChoysumPath() fallback = %q, want %q", got, "/options/default")
	}
	if got := input.ModuleCatalogIndexURL(); got != "https://index.options.example/v1/index.json" {
		t.Fatalf("ModuleCatalogIndexURL() fallback = %q, want %q", got, "https://index.options.example/v1/index.json")
	}
	if got := input.ServerBindAddress(); got != "127.0.0.1" {
		t.Fatalf("ServerBindAddress() fallback = %q, want %q", got, "127.0.0.1")
	}
	if got := input.ServerPort(); got != 8081 {
		t.Fatalf("ServerPort() fallback = %d, want %d", got, 8081)
	}
	if got := input.DatabaseDSN(); got != "/options/fallback.sqlite" {
		t.Fatalf("DatabaseDSN() fallback = %q, want %q", got, "/options/fallback.sqlite")
	}
}

func TestRunScopeOptionsValidation(t *testing.T) {
	t.Run("run server options defaults and validate", func(t *testing.T) {
		opts := NewRunServerOptions(nil)
		if opts.BindAddress == "" || opts.Port <= 0 {
			t.Fatalf("NewRunServerOptions(nil) = %#v, expected default bindAddress and positive port", opts)
		}
		if err := opts.Validate(); err != nil {
			t.Fatalf("RunServerOptions.Validate() error = %v", err)
		}
	})

	t.Run("run server options invalid", func(t *testing.T) {
		if err := (RunServerOptions{}).Validate(); err == nil {
			t.Fatal("RunServerOptions.Validate() expected error for empty bindAddress/port")
		}
	})

	t.Run("run db options validate", func(t *testing.T) {
		if err := (RunDBOptions{Dialect: "sqlite"}).Validate(); err != nil {
			t.Fatalf("RunDBOptions.Validate() error = %v", err)
		}
		if err := (RunDBOptions{}).Validate(); err == nil {
			t.Fatal("RunDBOptions.Validate() expected error for empty dialect")
		}
	})
}

func TestCommandScopeInputMutationIsolation(t *testing.T) {
	input := NewCommandScopeInput(NewScopeInputConfigOptions(snapshot.New(scopeInputFixtureConfig())), Options{})

	compileCopy := input.CompileConfig()
	compileCopy.BundleMode = "application"
	if got := input.CompileConfig().BundleMode; got != "bundle" {
		t.Fatalf("CompileConfig leaked mutation, got %q", got)
	}

	authCopy := input.AuthConfig()
	authCopy.JobTokenAllowedSANs[0] = "mutated"
	authCopy.GrpcEntryPolicy["auth.User/Login"].RecordRuleAllow[0].Ops[0] = "write"
	if got := input.AuthConfig().JobTokenAllowedSANs[0]; got != "task.choysum.internal" {
		t.Fatalf("AuthConfig leaked SAN mutation, got %q", got)
	}
	if got := input.AuthConfig().GrpcEntryPolicy["auth.User/Login"].RecordRuleAllow[0].Ops[0]; got != "read" {
		t.Fatalf("AuthConfig leaked grpcEntryPolicy mutation, got %q", got)
	}

	cspCopy := input.ServerCSPConfig()
	cspCopy.Development.ScriptSrc[0] = "'unsafe-inline'"
	if got := input.ServerCSPConfig().Development.ScriptSrc[0]; got != "'self'" {
		t.Fatalf("ServerCSPConfig leaked mutation, got %q", got)
	}

	taskCopy := input.TaskConfig()
	taskCopy.Retention.TaskJob.Overrides["auth.User"].SucceededDays = 999
	if got := input.TaskConfig().Retention.TaskJob.Overrides["auth.User"].SucceededDays; got != 1 {
		t.Fatalf("TaskConfig leaked overrides mutation, got %d", got)
	}

	frontendCopy := input.FrontendEnv()
	frontendCopy["APP_NAME"] = "mutated"
	frontendCopy["NESTED"].(map[string]any)["k"] = "mutated"
	if got := input.FrontendEnv()["APP_NAME"]; got != "demo" {
		t.Fatalf("FrontendEnv leaked top-level mutation, got %v", got)
	}
	if got := input.FrontendEnv()["NESTED"].(map[string]any)["k"]; got != "v" {
		t.Fatalf("FrontendEnv leaked nested mutation, got %v", got)
	}

	backendCopy := input.BackendEnv()
	backendCopy["NESTED_LIST"].([]any)[0].(map[string]any)["k"] = "mutated"
	if got := input.BackendEnv()["NESTED_LIST"].([]any)[0].(map[string]any)["k"]; got != "v" {
		t.Fatalf("BackendEnv leaked nested list/map mutation, got %v", got)
	}
}

func TestCommandScopeInputComprehensiveGetters(t *testing.T) {
	cfg := scopeInputFixtureConfig()
	cfg.ModulesPath = "/cfg/modules"
	cfg.DistPath = "/cfg/dist"
	cfg.TmpPath = "/cfg/tmp"
	cfg.DefaultChoysumPath = "/cfg/choysum"
	cfg.ConfigPath = "/cfg/config.yaml"
	cfg.NPMRegistryURL = "https://registry.cfg.example"
	cfg.ModuleCatalogIndexURL = "https://index.cfg.example/v1/index.json"
	cfg.BootstrapModuleInstallTimeoutSeconds = 777
	cfg.ESMUpstreamURL = "https://esm.cfg.example"
	cfg.Log = &config.LogConfig{Format: "json", Level: "debug"}
	cfg.Db = &config.DbConfig{
		Dialect:         "sqlite",
		DSN:             "/cfg/choysum.sqlite",
		MaxOpenConns:    21,
		MaxIdleConns:    12,
		ConnMaxLifetime: 345,
	}
	cfg.Server = &config.ServerConfig{
		Environment:        "development",
		BindAddress:        "127.0.0.1",
		Port:               8080,
		EnableGzip:         true,
		EnabledTLS:         true,
		TLSCaFile:          "/cfg/ca.pem",
		TLSServerName:      "cfg.local",
		TLSCertFile:        "/cfg/cert.pem",
		TLSKeyFile:         "/cfg/key.pem",
		EnableGrpcWebProxy: true,
		HotReload:          true,
		GrpcClient:         &config.GrpcClientConfig{MaxCachedConns: 55},
		Security:           config.NewDefaultSecurityConfig(),
	}
	cfg.Auth.InternalKey = "internal-key"
	cfg.Auth.GrpcAuthentication = true

	input := NewCommandScopeInput(
		NewScopeInputConfigOptions(snapshot.New(cfg)),
		Options{
			ModulesPath:           "/runtime/modules",
			TmpPath:               "/runtime/tmp",
			DefaultChoysumPath:    "/runtime/choysum",
			ModuleCatalogIndexURL: "https://index.runtime.example/v1/index.json",
		},
	)

	if got := input.Environment(); got != "development" {
		t.Fatalf("Environment() = %q, want %q", got, "development")
	}
	if got := input.ModulesPath(); got != "/runtime/modules" {
		t.Fatalf("ModulesPath() = %q, want %q", got, "/runtime/modules")
	}
	if got := input.DistPath(); got != "/cfg/dist" {
		t.Fatalf("DistPath() = %q, want %q", got, "/cfg/dist")
	}
	if got := input.TmpPath(); got != "/runtime/tmp" {
		t.Fatalf("TmpPath() = %q, want %q", got, "/runtime/tmp")
	}
	if got := input.DefaultChoysumPath(); got != "/runtime/choysum" {
		t.Fatalf("DefaultChoysumPath() = %q, want %q", got, "/runtime/choysum")
	}
	if got := input.ConfigPath(); got != "/cfg/config.yaml" {
		t.Fatalf("ConfigPath() = %q, want %q", got, "/cfg/config.yaml")
	}
	if got := input.ESMUpstreamURL(); got != "https://esm.cfg.example" {
		t.Fatalf("ESMUpstreamURL() = %q, want %q", got, "https://esm.cfg.example")
	}
	if got := input.NpmRegistryURL(); got != "https://registry.cfg.example" {
		t.Fatalf("NpmRegistryURL() = %q, want %q", got, "https://registry.cfg.example")
	}
	if got := input.ModuleCatalogIndexURL(); got != "https://index.runtime.example/v1/index.json" {
		t.Fatalf("ModuleCatalogIndexURL() = %q, want %q", got, "https://index.runtime.example/v1/index.json")
	}
	if got := input.BootstrapModuleInstallTimeoutSeconds(); got != 777 {
		t.Fatalf("BootstrapModuleInstallTimeoutSeconds() = %d, want 777", got)
	}
	if got := input.CompileBundleMode(); got != "bundle" {
		t.Fatalf("CompileBundleMode() = %q, want %q", got, "bundle")
	}
	if !input.AuthEnabled() {
		t.Fatal("AuthEnabled() expected true")
	}
	if !input.AuthGrpcAuthentication() {
		t.Fatal("AuthGrpcAuthentication() expected true")
	}
	if got := input.AuthInternalKey(); got != "internal-key" {
		t.Fatalf("AuthInternalKey() = %q, want %q", got, "internal-key")
	}
	if !input.ServerEnabledTLS() {
		t.Fatal("ServerEnabledTLS() expected true")
	}
	if got := input.ServerBindAddress(); got != "127.0.0.1" {
		t.Fatalf("ServerBindAddress() = %q, want %q", got, "127.0.0.1")
	}
	if got := input.ServerPort(); got != 8080 {
		t.Fatalf("ServerPort() = %d, want %d", got, 8080)
	}
	if !input.ServerEnableGzip() {
		t.Fatal("ServerEnableGzip() expected true")
	}
	if got := input.ServerTLSCaFile(); got != "/cfg/ca.pem" {
		t.Fatalf("ServerTLSCaFile() = %q, want %q", got, "/cfg/ca.pem")
	}
	if got := input.ServerTLSServerName(); got != "cfg.local" {
		t.Fatalf("ServerTLSServerName() = %q, want %q", got, "cfg.local")
	}
	if got := input.ServerTLSCertFile(); got != "/cfg/cert.pem" {
		t.Fatalf("ServerTLSCertFile() = %q, want %q", got, "/cfg/cert.pem")
	}
	if got := input.ServerTLSKeyFile(); got != "/cfg/key.pem" {
		t.Fatalf("ServerTLSKeyFile() = %q, want %q", got, "/cfg/key.pem")
	}
	if !input.ServerEnableGrpcWebProxy() {
		t.Fatal("ServerEnableGrpcWebProxy() expected true")
	}
	if !input.ServerHotReload() {
		t.Fatal("ServerHotReload() expected true")
	}
	if got := input.ServerGrpcClientMaxCachedConns(); got != 55 {
		t.Fatalf("ServerGrpcClientMaxCachedConns() = %d, want %d", got, 55)
	}
	if input.ServerSecurityMissing() {
		t.Fatal("ServerSecurityMissing() expected false")
	}
	if got := input.DatabaseDialect(); got != "sqlite" {
		t.Fatalf("DatabaseDialect() = %q, want %q", got, "sqlite")
	}
	if got := input.DatabaseDSN(); got != "/cfg/choysum.sqlite" {
		t.Fatalf("DatabaseDSN() = %q, want %q", got, "/cfg/choysum.sqlite")
	}
	if got := input.DatabaseMaxOpenConns(); got != 21 {
		t.Fatalf("DatabaseMaxOpenConns() = %d, want %d", got, 21)
	}
	if got := input.DatabaseMaxIdleConns(); got != 12 {
		t.Fatalf("DatabaseMaxIdleConns() = %d, want %d", got, 12)
	}
	if got := input.DatabaseConnMaxLifetimeSeconds(); got != 345 {
		t.Fatalf("DatabaseConnMaxLifetimeSeconds() = %d, want %d", got, 345)
	}
	if got := input.AuthHttpAuth(); got == nil || !got.Enabled || len(got.ExcludedPaths) == 0 || got.ExcludedPaths[0] != "/health" {
		t.Fatalf("AuthHttpAuth() = %#v, want Enabled with /health excluded", got)
	}
	if got := input.AuthConfig(); got == nil || !got.Enabled || !got.GrpcAuthentication || got.InternalKey != "internal-key" {
		t.Fatalf("AuthConfig() = %#v", got)
	}
	wantSANs := []string{"task.choysum.internal"}
	sans := input.AuthJobTokenAllowedSANs()
	if !reflect.DeepEqual(sans, wantSANs) {
		t.Fatalf("AuthJobTokenAllowedSANs() = %#v, want %#v", sans, wantSANs)
	}
	sans[0] = "mutated"
	if got := input.AuthJobTokenAllowedSANs()[0]; got == "mutated" {
		t.Fatal("AuthJobTokenAllowedSANs leaked slice mutation")
	}
	policy := input.AuthGrpcEntryPolicy()
	if policy == nil || policy["auth.User/Login"] == nil || len(policy["auth.User/Login"].RecordRuleAllow) == 0 {
		t.Fatalf("AuthGrpcEntryPolicy() = %#v", policy)
	}
	if got := policy["auth.User/Login"].RecordRuleAllow[0]; got.Model != "auth.User" || len(got.Ops) == 0 || got.Ops[0] != "read" {
		t.Fatalf("AuthGrpcEntryPolicy entry = %#v", got)
	}
	policy["auth.User/Login"].RecordRuleAllow[0].Ops[0] = "write"
	if got := input.AuthGrpcEntryPolicy()["auth.User/Login"].RecordRuleAllow[0].Ops[0]; got == "write" {
		t.Fatal("AuthGrpcEntryPolicy leaked nested mutation")
	}
	if got := input.ServerConfig(); got == nil || got.Environment != "development" || got.Port != 8080 {
		t.Fatalf("ServerConfig() = %#v", got)
	}
	if got := input.ServerCSPConfig(); got == nil || !got.Enabled || len(got.Development.DefaultSrc) == 0 {
		t.Fatalf("ServerCSPConfig() = %#v, want default enabled CSP", got)
	}
	if got := input.ServerHSTSConfig(); got == nil || got.MaxAge == 0 {
		t.Fatalf("ServerHSTSConfig() = %#v, want default max-age", got)
	}
	if got := input.ServerCSRFConfig(); got == nil || !got.Enabled {
		t.Fatalf("ServerCSRFConfig() = %#v, want default enabled", got)
	}
	taskCfg := input.TaskConfig()
	if taskCfg == nil || taskCfg.Retention == nil || taskCfg.Retention.TaskJob == nil {
		t.Fatalf("TaskConfig() = %#v", taskCfg)
	}
	if ov := taskCfg.Retention.TaskJob.Overrides["auth.User"]; ov == nil || ov.SucceededDays != 1 {
		t.Fatalf("TaskConfig retention override = %#v", ov)
	}
	taskCfg.Retention.TaskJob.Overrides["auth.User"].SucceededDays = 99
	if got := input.TaskConfig().Retention.TaskJob.Overrides["auth.User"].SucceededDays; got == 99 {
		t.Fatal("TaskConfig leaked nested override mutation")
	}
	if got := input.LogConfig(); got == nil || got.Format != "json" || got.Level != "debug" {
		t.Fatalf("LogConfig() = %#v", got)
	}
	frontend := input.FrontendEnv()
	if frontend == nil || frontend["APP_NAME"] != "demo" {
		t.Fatalf("FrontendEnv() = %#v", frontend)
	}
	frontend["APP_NAME"] = "mutated"
	if got := input.FrontendEnv()["APP_NAME"]; got == "mutated" {
		t.Fatal("FrontendEnv leaked map mutation")
	}
	if got := input.BackendEnv(); got == nil || got["NESTED_LIST"] == nil {
		t.Fatalf("BackendEnv() = %#v", got)
	}
	compileCfg := input.CompileConfig()
	if compileCfg == nil || compileCfg.BundleMode != "bundle" {
		t.Fatalf("CompileConfig() = %#v", compileCfg)
	}
	compileCfg.BundleMode = "mutated"
	if got := input.CompileConfig().BundleMode; got == "mutated" {
		t.Fatal("CompileConfig leaked pointer mutation")
	}
}

func TestCommandScopeInputNilBranches(t *testing.T) {
	input := NewCommandScopeInput(nil, Options{})

	if got := input.Environment(); got != "" {
		t.Fatalf("Environment() = %q, want empty", got)
	}
	if got := input.ModulesPath(); got != "" {
		t.Fatalf("ModulesPath() = %q, want empty", got)
	}
	if got := input.DistPath(); got != "" {
		t.Fatalf("DistPath() = %q, want empty", got)
	}
	if got := input.TmpPath(); got != "" {
		t.Fatalf("TmpPath() = %q, want empty", got)
	}
	if got := input.DefaultChoysumPath(); got != "" {
		t.Fatalf("DefaultChoysumPath() = %q, want empty", got)
	}
	if got := input.ConfigPath(); got != "" {
		t.Fatalf("ConfigPath() = %q, want empty", got)
	}
	if got := input.ESMUpstreamURL(); got != "" {
		t.Fatalf("ESMUpstreamURL() = %q, want empty", got)
	}
	if got := input.NpmRegistryURL(); got != "" {
		t.Fatalf("NpmRegistryURL() = %q, want empty", got)
	}
	if got := input.ModuleCatalogIndexURL(); got != "" {
		t.Fatalf("ModuleCatalogIndexURL() = %q, want empty", got)
	}
	if got := input.BootstrapModuleInstallTimeoutSeconds(); got != 0 {
		t.Fatalf("BootstrapModuleInstallTimeoutSeconds() = %d, want 0", got)
	}
	if got := input.CompileBundleMode(); got != "" {
		t.Fatalf("CompileBundleMode() = %q, want empty", got)
	}
	if got := input.CompileConfig(); got != nil {
		t.Fatalf("CompileConfig() = %#v, want nil", got)
	}
	if input.AuthEnabled() {
		t.Fatal("AuthEnabled() should be false")
	}
	if got := input.AuthConfig(); got != nil {
		t.Fatalf("AuthConfig() = %#v, want nil", got)
	}
	if got := input.AuthHttpAuth(); got != nil {
		t.Fatalf("AuthHttpAuth() = %#v, want nil", got)
	}
	if input.AuthGrpcAuthentication() {
		t.Fatal("AuthGrpcAuthentication() should be false")
	}
	if got := input.AuthInternalKey(); got != "" {
		t.Fatalf("AuthInternalKey() = %q, want empty", got)
	}
	if got := input.AuthJobTokenAllowedSANs(); got != nil {
		t.Fatalf("AuthJobTokenAllowedSANs() = %#v, want nil", got)
	}
	if got := input.AuthGrpcEntryPolicy(); got != nil {
		t.Fatalf("AuthGrpcEntryPolicy() = %#v, want nil", got)
	}
	if input.ServerEnabledTLS() {
		t.Fatal("ServerEnabledTLS() should be false")
	}
	if got := input.ServerConfig(); got != nil {
		t.Fatalf("ServerConfig() = %#v, want nil", got)
	}
	if got := input.ServerBindAddress(); got != "" {
		t.Fatalf("ServerBindAddress() = %q, want empty", got)
	}
	if got := input.ServerPort(); got != 0 {
		t.Fatalf("ServerPort() = %d, want 0", got)
	}
	if input.ServerEnableGzip() {
		t.Fatal("ServerEnableGzip() should be false")
	}
	if got := input.ServerTLSCaFile(); got != "" {
		t.Fatalf("ServerTLSCaFile() = %q, want empty", got)
	}
	if got := input.ServerTLSServerName(); got != "" {
		t.Fatalf("ServerTLSServerName() = %q, want empty", got)
	}
	if got := input.ServerTLSCertFile(); got != "" {
		t.Fatalf("ServerTLSCertFile() = %q, want empty", got)
	}
	if got := input.ServerTLSKeyFile(); got != "" {
		t.Fatalf("ServerTLSKeyFile() = %q, want empty", got)
	}
	if input.ServerEnableGrpcWebProxy() {
		t.Fatal("ServerEnableGrpcWebProxy() should be false")
	}
	if input.ServerHotReload() {
		t.Fatal("ServerHotReload() should be false")
	}
	if got := input.ServerGrpcClientMaxCachedConns(); got != 0 {
		t.Fatalf("ServerGrpcClientMaxCachedConns() = %d, want 0", got)
	}
	if got := input.ServerCSPConfig(); got != nil {
		t.Fatalf("ServerCSPConfig() = %#v, want nil", got)
	}
	if got := input.ServerHSTSConfig(); got != nil {
		t.Fatalf("ServerHSTSConfig() = %#v, want nil", got)
	}
	if got := input.ServerCSRFConfig(); got != nil {
		t.Fatalf("ServerCSRFConfig() = %#v, want nil", got)
	}
	if !input.ServerSecurityMissing() {
		t.Fatal("ServerSecurityMissing() should be true")
	}
	if got := input.TaskConfig(); got != nil {
		t.Fatalf("TaskConfig() = %#v, want nil", got)
	}
	if got := input.LogConfig(); got != nil {
		t.Fatalf("LogConfig() = %#v, want nil", got)
	}
	if got := input.FrontendEnv(); got != nil {
		t.Fatalf("FrontendEnv() = %#v, want nil", got)
	}
	if got := input.BackendEnv(); got != nil {
		t.Fatalf("BackendEnv() = %#v, want nil", got)
	}
	if got := input.DatabaseDialect(); got != "" {
		t.Fatalf("DatabaseDialect() = %q, want empty", got)
	}
	if got := input.DatabaseDSN(); got != "" {
		t.Fatalf("DatabaseDSN() = %q, want empty", got)
	}
	if got := input.DatabaseMaxOpenConns(); got != 0 {
		t.Fatalf("DatabaseMaxOpenConns() = %d, want 0", got)
	}
	if got := input.DatabaseMaxIdleConns(); got != 0 {
		t.Fatalf("DatabaseMaxIdleConns() = %d, want 0", got)
	}
	if got := input.DatabaseConnMaxLifetimeSeconds(); got != 0 {
		t.Fatalf("DatabaseConnMaxLifetimeSeconds() = %d, want 0", got)
	}
}

func TestCommandScopeInputPathWhitespaceRuntimeFallback(t *testing.T) {
	input := NewCommandScopeInput(
		&ScopeInputConfigOptions{
			ModulesPath:           "/cfg/modules",
			TmpPath:               "/cfg/tmp",
			DefaultChoysumPath:    "/cfg/choysum",
			DistPath:              "/cfg/dist",
			ConfigPath:            "/cfg/config.yaml",
			ESMUpstreamURL:        "https://esm.cfg.example",
			NPMRegistryURL:        "https://registry.cfg.example",
			ModuleCatalogIndexURL: "https://index.cfg.example/v1/index.json",
		},
		Options{
			ModulesPath:           " ",
			TmpPath:               "\t",
			DefaultChoysumPath:    "",
			ModuleCatalogIndexURL: " ",
		},
	)
	if got := input.ModulesPath(); got != "/cfg/modules" {
		t.Fatalf("ModulesPath() whitespace runtime = %q, want config", got)
	}
	if got := input.TmpPath(); got != "/cfg/tmp" {
		t.Fatalf("TmpPath() whitespace runtime = %q, want config", got)
	}
	if got := input.DefaultChoysumPath(); got != "/cfg/choysum" {
		t.Fatalf("DefaultChoysumPath() empty runtime = %q, want config", got)
	}
	if got := input.ModuleCatalogIndexURL(); got != "https://index.cfg.example/v1/index.json" {
		t.Fatalf("ModuleCatalogIndexURL() whitespace runtime = %q, want config", got)
	}
	// DistPath / ConfigPath / ESMUpstreamURL / NpmRegistryURL are config-only
	// (runtime Options has no override fields for them).
	if got := input.DistPath(); got != "/cfg/dist" {
		t.Fatalf("DistPath() = %q, want config", got)
	}
	if got := input.ConfigPath(); got != "/cfg/config.yaml" {
		t.Fatalf("ConfigPath() = %q, want config", got)
	}
	if got := input.ESMUpstreamURL(); got != "https://esm.cfg.example" {
		t.Fatalf("ESMUpstreamURL() = %q, want config", got)
	}
	if got := input.NpmRegistryURL(); got != "https://registry.cfg.example" {
		t.Fatalf("NpmRegistryURL() = %q, want config", got)
	}
}

func TestScopeInputConfigOptionsCopyNilBranches(t *testing.T) {
	if got := NewScopeInputConfigOptions(nil); got != nil {
		t.Fatalf("NewScopeInputConfigOptions(nil) = %#v, want nil", got)
	}

	var nilOpts *ScopeInputConfigOptions
	if got := nilOpts.CopyCompileConfig(); got != nil {
		t.Fatalf("nil CopyCompileConfig = %#v", got)
	}
	if got := nilOpts.CopyAuthConfig(); got != nil {
		t.Fatalf("nil CopyAuthConfig = %#v", got)
	}
	if got := nilOpts.CopyAuthHttpAuth(); got != nil {
		t.Fatalf("nil CopyAuthHttpAuth = %#v", got)
	}
	if got := nilOpts.CopyAuthJobTokenAllowedSANs(); got != nil {
		t.Fatalf("nil CopyAuthJobTokenAllowedSANs = %#v", got)
	}
	if got := nilOpts.CopyAuthGrpcEntryPolicy(); got != nil {
		t.Fatalf("nil CopyAuthGrpcEntryPolicy = %#v", got)
	}
	if got := nilOpts.CopyServerConfig(); got != nil {
		t.Fatalf("nil CopyServerConfig = %#v", got)
	}
	if got := nilOpts.CopyServerCSPConfig(); got != nil {
		t.Fatalf("nil CopyServerCSPConfig = %#v", got)
	}
	if got := nilOpts.CopyServerHSTSConfig(); got != nil {
		t.Fatalf("nil CopyServerHSTSConfig = %#v", got)
	}
	if got := nilOpts.CopyServerCSRFConfig(); got != nil {
		t.Fatalf("nil CopyServerCSRFConfig = %#v", got)
	}
	if got := nilOpts.CopyTaskConfig(); got != nil {
		t.Fatalf("nil CopyTaskConfig = %#v", got)
	}
	if got := nilOpts.CopyLogConfig(); got != nil {
		t.Fatalf("nil CopyLogConfig = %#v", got)
	}
	if got := nilOpts.CopyFrontendEnv(); got != nil {
		t.Fatalf("nil CopyFrontendEnv = %#v", got)
	}
	if got := nilOpts.CopyBackendEnv(); got != nil {
		t.Fatalf("nil CopyBackendEnv = %#v", got)
	}

	partial := &ScopeInputConfigOptions{
		Server: &config.ServerConfig{Environment: "test"}, // no Security
	}
	if got := partial.CopyCompileConfig(); got != nil {
		t.Fatalf("nil Compile CopyCompileConfig = %#v", got)
	}
	if got := partial.CopyAuthConfig(); got != nil {
		t.Fatalf("nil Auth CopyAuthConfig = %#v", got)
	}
	if got := partial.CopyLogConfig(); got != nil {
		t.Fatalf("nil Log CopyLogConfig = %#v", got)
	}
	if got := partial.CopyTaskConfig(); got != nil {
		t.Fatalf("nil Task CopyTaskConfig = %#v", got)
	}
	if got := partial.CopyServerCSPConfig(); got != nil {
		t.Fatalf("no Security CopyServerCSPConfig = %#v", got)
	}
	if got := partial.CopyServerHSTSConfig(); got != nil {
		t.Fatalf("no Security CopyServerHSTSConfig = %#v", got)
	}
	if got := partial.CopyServerCSRFConfig(); got != nil {
		t.Fatalf("no Security CopyServerCSRFConfig = %#v", got)
	}
	if got := partial.CopyFrontendEnv(); got != nil {
		t.Fatalf("nil FrontendEnv = %#v", got)
	}
	if got := partial.CopyBackendEnv(); got != nil {
		t.Fatalf("nil BackendEnv = %#v", got)
	}

	// Server without GrpcClient still returns 0 for max cached conns.
	input := NewCommandScopeInput(partial, Options{})
	if got := input.ServerGrpcClientMaxCachedConns(); got != 0 {
		t.Fatalf("ServerGrpcClientMaxCachedConns() without GrpcClient = %d, want 0", got)
	}
	if !input.ServerSecurityMissing() {
		t.Fatal("ServerSecurityMissing() expected true when Security is nil")
	}
}
