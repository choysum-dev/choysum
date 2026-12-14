// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package e2e

import (
	"testing"

	"github.com/choysum-dev/choysum/internal/config/snapshot"
	"github.com/choysum-dev/choysum/pkg/config"
)

func TestRuntimeScopeInputOptions_NilReceivers(t *testing.T) {
	// Not parallel: mutates package-level newConfigSnapshot.
	var o *runtimeScopeInputOptions
	if o.CopyCompileConfig() != nil || o.CopyAuthConfig() != nil || o.CopyServerConfig() != nil {
		t.Fatal("nil options object copies")
	}
	if o.CopyTaskConfig() != nil || o.CopyLogConfig() != nil || o.CopyFrontendEnv() != nil || o.CopyBackendEnv() != nil {
		t.Fatal("nil options env copies")
	}
	// Methods that call CopyAuthConfig first still need a non-nil receiver to avoid panic.
	o = &runtimeScopeInputOptions{}
	if o.CopyAuthHttpAuth() != nil || o.CopyAuthJobTokenAllowedSANs() != nil || o.CopyAuthGrpcEntryPolicy() != nil {
		t.Fatal("empty auth copies")
	}
	if o.CopyServerCSPConfig() != nil || o.CopyServerHSTSConfig() != nil || o.CopyServerCSRFConfig() != nil {
		t.Fatal("empty server security copies")
	}
	if o.CopyCompileConfig() != nil || o.CopyLogConfig() != nil {
		t.Fatal("empty compile/log")
	}
	if cloneRuntimeScopeAuthConfig(nil) != nil || cloneRuntimeScopeServerConfig(nil) != nil || cloneRuntimeScopeTaskConfig(nil) != nil {
		t.Fatal("nil clone helpers")
	}
	if cloneRuntimeScopeDbConfig(nil) != nil {
		t.Fatal("nil db clone")
	}
	_ = cloneRuntimeScopeFrontendEnv(nil)
	_ = cloneRuntimeScopeBackendEnv(nil)

	prev := newConfigSnapshot
	defer func() { newConfigSnapshot = prev }()
	newConfigSnapshot = func(*config.Config) *snapshot.ConfigSnapshot { return nil }
	if cloneRuntimeScopeAuthConfig(&config.AuthConfig{}) != nil {
		t.Fatal("nil snap auth")
	}
	if cloneRuntimeScopeServerConfig(&config.ServerConfig{}) != nil {
		t.Fatal("nil snap server")
	}
	if cloneRuntimeScopeTaskConfig(&config.TaskConfig{}) != nil {
		t.Fatal("nil snap task")
	}
	if cloneRuntimeScopeFrontendEnv(map[string]any{"a": 1}) != nil {
		t.Fatal("nil snap frontend")
	}
	if cloneRuntimeScopeBackendEnv(map[string]any{"b": 2}) != nil {
		t.Fatal("nil snap backend")
	}
}

func TestRuntimeScopeInput_NilAndPopulatedAccessors(t *testing.T) {
	// Not parallel: shares newConfigSnapshot with NilReceivers nil-snap branches.
	empty := runtimeScopeInput{}
	if empty.Environment() != "" || empty.ModulesPath() != "" || empty.DistPath() != "" || empty.TmpPath() != "" {
		t.Fatal("empty path accessors")
	}
	if empty.DefaultChoysumPath() != "" || empty.ConfigPath() != "" || empty.NpmRegistryURL() != "" || empty.ModuleCatalogIndexURL() != "" {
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

	cfg := &config.Config{
		ModulesPath:           "/m",
		DistPath:              "/d",
		TmpPath:               "/t",
		DefaultChoysumPath:    "/c",
		ConfigPath:            "/cfg.yaml",
		NPMRegistryURL:        "https://npm.example",
		ModuleCatalogIndexURL: "https://index.example",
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
			Environment:         "default",
			EnabledTLS:          true,
			BindAddress:         "127.0.0.1",
			Port:                9527,
			EnableGzip:          true,
			TLSCaFile:           "ca",
			TLSServerName:       "sn",
			TLSCertFile:         "cert",
			TLSKeyFile:          "key",
			EnableGrpcWebProxy:  true,
			HotReload:           true,
			GrpcClient:          &config.GrpcClientConfig{MaxCachedConns: 7},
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
	in := newRuntimeScopeInput(snapshot.New(cfg), e2eRuntimeOptions{modulesPath: "/override-modules"})
	if in.Environment() != "default" || in.ModulesPath() != "/override-modules" {
		t.Fatalf("env/modules = %q %q", in.Environment(), in.ModulesPath())
	}
	if in.DistPath() != "/d" || in.TmpPath() != "/t" || in.DefaultChoysumPath() != "/c" || in.ConfigPath() != "/cfg.yaml" {
		t.Fatal("paths")
	}
	if in.NpmRegistryURL() != "https://npm.example" || in.ModuleCatalogIndexURL() != "https://index.example" {
		t.Fatal("urls")
	}
	if in.CompileBundleMode() != "bundle" || in.CompileConfig() == nil || !in.AuthEnabled() || in.AuthConfig() == nil {
		t.Fatal("compile/auth enabled")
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

	// options present but nested nils
	partial := runtimeScopeInput{options: &runtimeScopeInputOptions{}}
	if partial.Environment() != "" || partial.CompileBundleMode() != "" || partial.AuthEnabled() || partial.AuthGrpcAuthentication() {
		t.Fatal("partial nested nils")
	}
	if partial.ModulesPath() != "" || partial.ServerPort() != 0 || partial.ServerGrpcClientMaxCachedConns() != 0 {
		t.Fatal("partial numeric")
	}
	if !partial.ServerSecurityMissing() {
		t.Fatal("expected security missing")
	}
	if newRuntimeScopeInputOptions(nil) != nil {
		t.Fatal("nil snapshot options")
	}
}
