// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backend

import (
	"context"
	"testing"

	"github.com/choysum-dev/choysum/internal/config/snapshot"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func backendScopeInputFullConfig() *config.Config {
	return &config.Config{
		ModulesPath:           "/m",
		DistPath:              "/d",
		TmpPath:               "/t",
		DefaultChoysumPath:    "/c",
		ConfigPath:            "/cfg.yaml",
		NPMRegistryURL:        "https://npm.example",
		ModuleCatalogIndexURL: "https://index.example",
		ESMUpstreamURL:        "https://esm.example",
		Log:                   &config.LogConfig{},
		Compile:               &config.CompileConfig{BundleMode: "bundle"},
		Auth: &config.AuthConfig{
			Enabled:             true,
			GrpcAuthentication:  true,
			InternalKey:         "ikey",
			JobTokenAllowedSANs: []string{"san"},
			HttpAuth:            &config.HttpAuthConfig{Enabled: true},
			GrpcEntryPolicy:     map[string]*config.EntryMethodConfig{"a.B/C": {}},
		},
		Server: &config.ServerConfig{
			Environment:        "default",
			EnabledTLS:         true,
			BindAddress:        "127.0.0.1",
			Port:               9527,
			EnableGzip:         true,
			TLSCaFile:          "ca",
			TLSServerName:      "sn",
			TLSCertFile:        "cert",
			TLSKeyFile:         "key",
			EnableGrpcWebProxy: true,
			HotReload:          true,
			GrpcClient:         &config.GrpcClientConfig{MaxCachedConns: 7},
			Security: &config.SecurityConfig{
				CSP:  &config.CSPConfig{},
				HSTS: &config.HSTSConfig{},
				CSRF: &config.CSRFConfig{},
			},
		},
		Task:        &config.TaskConfig{},
		FrontendEnv: map[string]any{"f": 1},
		BackendEnv:  map[string]any{"b": 2},
		Db:          &config.DbConfig{Dialect: "sqlite", DSN: "file:x", MaxOpenConns: 3, MaxIdleConns: 1, ConnMaxLifetime: 9},
	}
}

func TestTestRuntimeScopeInputEmptyAccessors(t *testing.T) {
	if newTestScopeConfigSnapshot(nil) != nil {
		t.Fatal("newTestScopeConfigSnapshot(nil) should be nil")
	}
	for name, empty := range map[string]testRuntimeScopeInput{
		"zero":        {},
		"nil config":  newTestRuntimeScopeInput(nil),
		"empty input": newTestRuntimeScopeInputFromScope(nil, scope.DatabaseRuntimeOptions{}),
	} {
		t.Run(name, func(t *testing.T) {
			if empty.Environment() != "" || empty.ModulesPath() != "" || empty.DistPath() != "" || empty.TmpPath() != "" {
				t.Fatal("empty path accessors")
			}
			if empty.DefaultChoysumPath() != "" || empty.ConfigPath() != "" || empty.ESMUpstreamURL() != "" || empty.NpmRegistryURL() != "" || empty.ModuleCatalogIndexURL() != "" {
				t.Fatal("empty url accessors")
			}
			if empty.CompileBundleMode() != "" || empty.CompileConfig() != nil || empty.AuthEnabled() || empty.AuthConfig() != nil {
				t.Fatal("empty compile/auth")
			}
			if empty.AuthHttpAuth() != nil || empty.AuthGrpcAuthentication() || empty.AuthInternalKey() != "" {
				t.Fatal("empty auth details")
			}
			if empty.AuthJobTokenAllowedSANs() != nil || empty.AuthGrpcEntryPolicy() != nil {
				t.Fatal("empty auth maps")
			}
			if empty.ServerEnabledTLS() || empty.ServerConfig() != nil || empty.ServerBindAddress() != "" || empty.ServerPort() != 0 {
				t.Fatal("empty server basics")
			}
			if empty.ServerEnableGzip() || empty.ServerTLSCaFile() != "" || empty.ServerTLSServerName() != "" {
				t.Fatal("empty tls")
			}
			if empty.ServerTLSCertFile() != "" || empty.ServerTLSKeyFile() != "" || empty.ServerEnableGrpcWebProxy() || empty.ServerHotReload() {
				t.Fatal("empty server flags")
			}
			if empty.ServerGrpcClientMaxCachedConns() != 0 || empty.ServerCSPConfig() != nil || empty.ServerHSTSConfig() != nil || empty.ServerCSRFConfig() != nil {
				t.Fatal("empty server security accessors")
			}
			if !empty.ServerSecurityMissing() || empty.TaskConfig() != nil || empty.LogConfig() != nil {
				t.Fatal("empty task/log")
			}
			if empty.FrontendEnv() != nil || empty.BackendEnv() != nil {
				t.Fatal("empty envs")
			}
			if empty.DatabaseDialect() != "" || empty.DatabaseDSN() != "" || empty.DatabaseMaxOpenConns() != 0 || empty.DatabaseMaxIdleConns() != 0 || empty.DatabaseConnMaxLifetimeSeconds() != 0 {
				t.Fatal("empty db")
			}
		})
	}

	partial := testRuntimeScopeInput{cfg: snapshot.New(&config.Config{})}
	if partial.Environment() != "" || partial.CompileBundleMode() != "" || partial.AuthGrpcAuthentication() || partial.AuthInternalKey() != "" {
		t.Fatal("partial nested nils")
	}
	if partial.ServerPort() != 0 || partial.ServerGrpcClientMaxCachedConns() != 0 || !partial.ServerSecurityMissing() || partial.DatabaseDSN() != "" {
		t.Fatal("partial server/db")
	}
	partialServer := testRuntimeScopeInput{cfg: snapshot.New(&config.Config{Server: &config.ServerConfig{}})}
	if partialServer.ServerGrpcClientMaxCachedConns() != 0 || !partialServer.ServerSecurityMissing() {
		t.Fatal("server without grpc client/security")
	}
}

func TestTestRuntimeScopeInputPopulatedAccessorsFromSnapshot(t *testing.T) {
	in := testRuntimeScopeInput{cfg: snapshot.New(backendScopeInputFullConfig())}
	if in.Environment() != "default" || in.ModulesPath() != "/m" || in.DistPath() != "/d" || in.TmpPath() != "/t" {
		t.Fatalf("paths = %q %q %q %q", in.Environment(), in.ModulesPath(), in.DistPath(), in.TmpPath())
	}
	if in.DefaultChoysumPath() != "/c" || in.ConfigPath() != "/cfg.yaml" || in.ESMUpstreamURL() != "https://esm.example" {
		t.Fatal("home/config/esm")
	}
	if in.NpmRegistryURL() != "https://npm.example" || in.ModuleCatalogIndexURL() != "https://index.example" {
		t.Fatal("urls")
	}
	if in.CompileBundleMode() != "bundle" || in.CompileConfig() == nil || in.AuthEnabled() || in.AuthConfig() == nil {
		t.Fatal("compile/auth from snapshot without runtime options")
	}
	if in.AuthHttpAuth() == nil || !in.AuthGrpcAuthentication() || in.AuthInternalKey() != "ikey" {
		t.Fatal("auth details")
	}
	if len(in.AuthJobTokenAllowedSANs()) != 1 || in.AuthGrpcEntryPolicy()["a.B/C"] == nil {
		t.Fatal("auth maps")
	}
	if !in.ServerEnabledTLS() || in.ServerConfig() == nil || in.ServerBindAddress() != "127.0.0.1" || in.ServerPort() != 9527 {
		t.Fatal("server basics")
	}
	if !in.ServerEnableGzip() || in.ServerTLSCaFile() != "ca" || in.ServerTLSServerName() != "sn" {
		t.Fatal("tls fields")
	}
	if in.ServerTLSCertFile() != "cert" || in.ServerTLSKeyFile() != "key" || !in.ServerEnableGrpcWebProxy() || !in.ServerHotReload() {
		t.Fatal("server flags")
	}
	if in.ServerGrpcClientMaxCachedConns() != 7 || in.ServerCSPConfig() == nil || in.ServerHSTSConfig() == nil || in.ServerCSRFConfig() == nil {
		t.Fatal("server security")
	}
	if in.ServerSecurityMissing() || in.TaskConfig() == nil || in.LogConfig() == nil {
		t.Fatal("task/log/security missing")
	}
	if in.FrontendEnv()["f"] != 1 || in.BackendEnv()["b"] != 2 {
		t.Fatal("envs")
	}
	if in.DatabaseDialect() != "sqlite" || in.DatabaseDSN() != "file:x" || in.DatabaseMaxOpenConns() != 3 || in.DatabaseMaxIdleConns() != 1 || in.DatabaseConnMaxLifetimeSeconds() != 9 {
		t.Fatal("db")
	}

	withRuntime := newTestRuntimeScopeInput(snapshot.New(&config.Config{Compile: &config.CompileConfig{BundleMode: "application"}}))
	if withRuntime.CompileBundleMode() != "application" {
		t.Fatalf("CompileBundleMode() = %q, want runtime option application", withRuntime.CompileBundleMode())
	}
}

func TestTestRuntimeScopeInputPathOverrides(t *testing.T) {
	in := testRuntimeScopeInput{cfg: snapshot.New(&config.Config{DistPath: "/d", DefaultChoysumPath: "/c"})}
	if got := in.withDistPath("  "); got.DistPath() != "/d" {
		t.Fatalf("blank withDistPath changed DistPath to %q", got.DistPath())
	}
	if got := in.withDefaultChoysumPath(""); got.DefaultChoysumPath() != "/c" {
		t.Fatalf("blank withDefaultChoysumPath changed DefaultChoysumPath to %q", got.DefaultChoysumPath())
	}

	var noCfg testRuntimeScopeInput
	if got := noCfg.withDistPath("/isolated/dist"); got.DistPath() != "/isolated/dist" || got.cfg != nil {
		t.Fatalf("withDistPath without cfg = %q cfg=%v", got.DistPath(), got.cfg)
	}
	if got := noCfg.withDefaultChoysumPath("/home"); got.DefaultChoysumPath() != "" || got.cfg != nil {
		t.Fatalf("withDefaultChoysumPath without cfg should stay empty, got %q", got.DefaultChoysumPath())
	}
}

func TestNewTestRuntimeScopeInputFromScopeCopiesServerTaskAndSecurity(t *testing.T) {
	runtimeScope := &testStubScope{ctx: context.Background(), cfg: backendScopeInputFullConfig()}
	input := newTestRuntimeScopeInputFromScope(runtimeScope, scope.DatabaseRuntimeOptions{})

	if got := input.ServerGrpcClientMaxCachedConns(); got != 7 {
		t.Fatalf("ServerGrpcClientMaxCachedConns() = %d, want 7", got)
	}
	if input.ServerSecurityMissing() || input.ServerCSPConfig() == nil || input.ServerHSTSConfig() == nil || input.ServerCSRFConfig() == nil {
		t.Fatal("expected server security copied from scope")
	}
	if input.TaskConfig() == nil {
		t.Fatal("expected task config copied from scope")
	}
	if input.FrontendEnv()["f"] != 1 || input.BackendEnv()["b"] != 2 {
		t.Fatal("expected runtime env copied from scope")
	}
	if input.CompileBundleMode() != "bundle" || input.ESMUpstreamURL() != "https://esm.example" {
		t.Fatalf("compile/esm = %q %q", input.CompileBundleMode(), input.ESMUpstreamURL())
	}
	if input.DatabaseDialect() != "" {
		t.Fatalf("DatabaseDialect() = %q, want empty without db options", input.DatabaseDialect())
	}
}
