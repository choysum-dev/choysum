// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scope

import (
	"context"
	"log/slog"
	"reflect"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
)

type envOnlyInput struct {
	env string
}

func (e envOnlyInput) Environment() string { return e.env }

// Extra FactoryInput surface on factoryTestInput for FromInput mapping tests.
func (i factoryTestInput) DefaultChoysumPath() string {
	if i.cfg == nil {
		return ""
	}
	return i.cfg.DefaultChoysumPath
}

func (i factoryTestInput) ConfigPath() string {
	if i.cfg == nil {
		return ""
	}
	return i.cfg.ConfigPath
}

func (i factoryTestInput) NpmRegistryURL() string {
	if i.cfg == nil {
		return ""
	}
	return i.cfg.NPMRegistryURL
}

func (i factoryTestInput) ESMUpstreamURL() string {
	if i.cfg == nil {
		return ""
	}
	return i.cfg.ESMUpstreamURL
}

func (i factoryTestInput) CompileConfig() *config.CompileConfig {
	if i.cfg == nil {
		return nil
	}
	return i.cfg.Compile
}

func (i factoryTestInput) AuthConfig() *config.AuthConfig {
	if i.cfg == nil {
		return nil
	}
	return i.cfg.Auth
}

func (i factoryTestInput) AuthHttpAuth() *config.HttpAuthConfig {
	if i.cfg == nil || i.cfg.Auth == nil {
		return nil
	}
	return i.cfg.Auth.HttpAuth
}

func (i factoryTestInput) AuthGrpcAuthentication() bool {
	if i.cfg == nil || i.cfg.Auth == nil {
		return false
	}
	return i.cfg.Auth.GrpcAuthentication
}

func (i factoryTestInput) AuthInternalKey() string {
	if i.cfg == nil || i.cfg.Auth == nil {
		return ""
	}
	return i.cfg.Auth.InternalKey
}

func (i factoryTestInput) AuthJobTokenAllowedSANs() []string {
	if i.cfg == nil || i.cfg.Auth == nil {
		return nil
	}
	return i.cfg.Auth.JobTokenAllowedSANs
}

func (i factoryTestInput) AuthGrpcEntryPolicy() map[string]*config.EntryMethodConfig {
	if i.cfg == nil || i.cfg.Auth == nil {
		return nil
	}
	return i.cfg.Auth.GrpcEntryPolicy
}

func (i factoryTestInput) ServerConfig() *config.ServerConfig {
	if i.cfg == nil {
		return nil
	}
	return i.cfg.Server
}

func (i factoryTestInput) ServerBindAddress() string {
	if i.cfg == nil || i.cfg.Server == nil {
		return ""
	}
	return i.cfg.Server.BindAddress
}

func (i factoryTestInput) ServerPort() int {
	if i.cfg == nil || i.cfg.Server == nil {
		return 0
	}
	return i.cfg.Server.Port
}

func (i factoryTestInput) ServerEnableGzip() bool {
	if i.cfg == nil || i.cfg.Server == nil {
		return false
	}
	return i.cfg.Server.EnableGzip
}

func (i factoryTestInput) ServerEnabledTLS() bool {
	if i.cfg == nil || i.cfg.Server == nil {
		return false
	}
	return i.cfg.Server.EnabledTLS
}

func (i factoryTestInput) ServerTLSCaFile() string {
	if i.cfg == nil || i.cfg.Server == nil {
		return ""
	}
	return i.cfg.Server.TLSCaFile
}

func (i factoryTestInput) ServerTLSServerName() string {
	if i.cfg == nil || i.cfg.Server == nil {
		return ""
	}
	return i.cfg.Server.TLSServerName
}

func (i factoryTestInput) ServerTLSCertFile() string {
	if i.cfg == nil || i.cfg.Server == nil {
		return ""
	}
	return i.cfg.Server.TLSCertFile
}

func (i factoryTestInput) ServerTLSKeyFile() string {
	if i.cfg == nil || i.cfg.Server == nil {
		return ""
	}
	return i.cfg.Server.TLSKeyFile
}

func (i factoryTestInput) ServerEnableGrpcWebProxy() bool {
	if i.cfg == nil || i.cfg.Server == nil {
		return false
	}
	return i.cfg.Server.EnableGrpcWebProxy
}

func (i factoryTestInput) ServerHotReload() bool {
	if i.cfg == nil || i.cfg.Server == nil {
		return false
	}
	return i.cfg.Server.HotReload
}

func (i factoryTestInput) ServerGrpcClientMaxCachedConns() int {
	if i.cfg == nil || i.cfg.Server == nil || i.cfg.Server.GrpcClient == nil {
		return 0
	}
	return i.cfg.Server.GrpcClient.MaxCachedConns
}

func (i factoryTestInput) ServerCSPConfig() *config.CSPConfig {
	if i.cfg == nil || i.cfg.Server == nil || i.cfg.Server.Security == nil {
		return nil
	}
	return i.cfg.Server.Security.CSP
}

func (i factoryTestInput) ServerHSTSConfig() *config.HSTSConfig {
	if i.cfg == nil || i.cfg.Server == nil || i.cfg.Server.Security == nil {
		return nil
	}
	return i.cfg.Server.Security.HSTS
}

func (i factoryTestInput) ServerCSRFConfig() *config.CSRFConfig {
	if i.cfg == nil || i.cfg.Server == nil || i.cfg.Server.Security == nil {
		return nil
	}
	return i.cfg.Server.Security.CSRF
}

func (i factoryTestInput) ServerSecurityMissing() bool {
	return i.cfg != nil && i.cfg.Server != nil && i.cfg.Server.Security == nil
}

func (i factoryTestInput) TaskConfig() *config.TaskConfig {
	if i.cfg == nil {
		return nil
	}
	return i.cfg.Task
}

func (i factoryTestInput) LogConfig() *config.LogConfig {
	if i.cfg == nil {
		return nil
	}
	return i.cfg.Log
}

func (i factoryTestInput) FrontendEnv() map[string]any {
	if i.cfg == nil {
		return nil
	}
	return i.cfg.FrontendEnv
}

func (i factoryTestInput) BackendEnv() map[string]any {
	if i.cfg == nil {
		return nil
	}
	return i.cfg.BackendEnv
}

func (i factoryTestInput) DocumentConfig() *config.DocumentConfig {
	if i.cfg == nil {
		return nil
	}
	return i.cfg.Document
}

func richFactoryTestConfig() *config.Config {
	return &config.Config{
		ConfigPath:            "/tmp/choysum.yaml",
		ModulesPath:           "/tmp/modules",
		DistPath:              "/tmp/dist",
		TmpPath:               "/tmp/tmp",
		DefaultChoysumPath:    "/tmp/.choysum",
		NPMRegistryURL:        "https://npm.example",
		ModuleCatalogIndexURL: "https://index.example/v1",
		ESMUpstreamURL:        "https://esm.example",
		FrontendEnv:           map[string]any{"BASE_URL": "https://app.example"},
		BackendEnv:            map[string]any{"HOOK": "1"},
		Compile: &config.CompileConfig{
			BundleMode:  "development",
			SourceMap:   true,
			Minify:      false,
			TreeShaking: true,
		},
		Auth: &config.AuthConfig{
			Enabled:             true,
			Type:                "jwt",
			GrpcAuthentication:  true,
			GrpcMethodAccess:    true,
			GrpcRecordRule:      true,
			GrpcCompanyFilter:   true,
			GrpcFieldRule:       true,
			InternalKey:         "internal-key",
			JobTokenAllowedSANs: []string{"worker.example"},
			AuthzDecisionLog:    "debug",
			AuthzDecisionAudit:  true,
			JWT: &config.JWTConfig{
				AccessTokenExpiry:  time.Minute,
				RefreshTokenExpiry: time.Hour,
				PrivateKeyFile:     "/tmp/private.pem",
				PublicKeyFile:      "/tmp/public.pem",
				IdentityCache: &config.JWTIdentityCacheConfig{
					Enabled: true,
					Backend: "memory",
					Size:    32,
					TTL:     time.Minute,
				},
			},
			HttpAuth: &config.HttpAuthConfig{
				Enabled:         true,
				ExcludedPaths:   []string{"/health"},
				ExcludedRegex:   []string{"^/public/"},
				TokenExtractors: []string{"header", "cookie"},
				CookieName:      "sid",
			},
			GrpcEntryPolicy: map[string]*config.EntryMethodConfig{
				"auth.User/Register": {
					SkipAuthentication: true,
					RecordRuleAllow: []config.EntryRecordRuleAllow{{
						Model: "auth.User",
						Ops:   []string{"read", "create"},
					}},
				},
				"nil.Entry": nil,
			},
		},
		Server: &config.ServerConfig{
			BindAddress:        "127.0.0.1",
			Port:               9527,
			EnableGzip:         true,
			Register:           "mdns",
			Environment:        "default",
			EnabledTLS:         true,
			TLSCaFile:          "/tmp/ca.pem",
			TLSServerName:      "localhost",
			TLSCertFile:        "/tmp/cert.pem",
			TLSKeyFile:         "/tmp/key.pem",
			EnableGrpcWebProxy: true,
			HotReload:          true,
			HotReloadQueueSize: 8,
			WebBaseURL:         "https://web.example",
			RootRedirectURL:    "/web/",
			JsEngineFactory:    "quickjs",
			JsExecutorFactory:  "default",
			GrpcClient:         &config.GrpcClientConfig{MaxCachedConns: 4},
			Security: &config.SecurityConfig{
				CSP: &config.CSPConfig{
					Enabled:       true,
					ExcludedPaths: []string{"/static"},
					Development:   config.CSPDirectives{DefaultSrc: []string{"'self'"}},
					Production:    config.CSPDirectives{ScriptSrc: []string{"'self'"}},
				},
				HSTS: &config.HSTSConfig{Enabled: true, MaxAge: 3600},
				CSRF: &config.CSRFConfig{Enabled: true, ExcludedPaths: []string{"/api"}},
			},
		},
		Task: &config.TaskConfig{
			Dispatch: &config.TaskDispatchConfig{MaxConcurrency: 2},
			Schedule: &config.TaskScheduleConfig{MaxScheduleEnqueuesPerMinute: 10},
			Worker:   &config.TaskWorkerConfig{LeaseDurationMs: 1000},
			Sanitize: &config.TaskSanitizeConfig{PayloadMaxBytes: 1024},
			Retention: &config.TaskRetentionConfig{
				GCIntervalMs: 1000,
				TaskJob: &config.TaskRetentionEntry{
					TaskRetentionPolicy: config.TaskRetentionPolicy{SucceededDays: 7},
					Overrides: map[string]*config.TaskRetentionPolicy{
						"demo.Job": {SucceededDays: 1},
						"nil.Job":  nil,
					},
				},
				TaskExecution: &config.TaskRetentionEntry{
					TaskRetentionPolicy: config.TaskRetentionPolicy{FailedDays: 3},
					Overrides:           map[string]*config.TaskRetentionPolicy{},
				},
			},
		},
		Document: &config.DocumentConfig{
			Attachment: &config.AttachmentConfig{
				Backend:        "s3",
				MaxUploadBytes: 1024,
				S3: &config.AttachmentS3Config{
					Endpoint: "localhost:9000",
					Bucket:   "attachments",
					UseTLS:   false,
				},
			},
		},
		Db: &config.DbConfig{
			Dialect:         "sqlite",
			DSN:             "file:test.db",
			MaxOpenConns:    4,
			MaxIdleConns:    2,
			ConnMaxLifetime: 60,
		},
		Log: &config.LogConfig{Level: "info"},
	}
}

func TestRuntimeOptionsFromInputNilAndEnvOnly(t *testing.T) {
	if _, ok := PathsRuntimeOptionsFromInput(nil); ok {
		t.Fatal("PathsRuntimeOptionsFromInput(nil) ok = true")
	}
	if _, ok := CompileRuntimeOptionsFromInput(nil); ok {
		t.Fatal("CompileRuntimeOptionsFromInput(nil) ok = true")
	}
	if _, ok := AuthRuntimeOptionsFromInput(nil); ok {
		t.Fatal("AuthRuntimeOptionsFromInput(nil) ok = true")
	}
	if _, ok := ServerRuntimeOptionsFromInput(nil); ok {
		t.Fatal("ServerRuntimeOptionsFromInput(nil) ok = true")
	}
	if _, ok := TaskRuntimeOptionsFromInput(nil); ok {
		t.Fatal("TaskRuntimeOptionsFromInput(nil) ok = true")
	}
	if _, ok := RuntimeEnvironmentOptionsFromInput(nil); ok {
		t.Fatal("RuntimeEnvironmentOptionsFromInput(nil) ok = true")
	}
	if _, ok := DocumentRuntimeOptionsFromInput(nil); ok {
		t.Fatal("DocumentRuntimeOptionsFromInput(nil) ok = true")
	}
	if _, ok := DatabaseRuntimeOptionsFromInput(nil); ok {
		t.Fatal("DatabaseRuntimeOptionsFromInput(nil) ok = true")
	}
	if LogConfigFromInput(nil) != nil {
		t.Fatal("LogConfigFromInput(nil) != nil")
	}

	onlyEnv := envOnlyInput{env: "default"}
	if _, ok := PathsRuntimeOptionsFromInput(onlyEnv); ok {
		t.Fatal("PathsRuntimeOptionsFromInput(envOnly) ok = true")
	}
	if _, ok := CompileRuntimeOptionsFromInput(onlyEnv); ok {
		t.Fatal("CompileRuntimeOptionsFromInput(envOnly) ok = true")
	}
	if _, ok := AuthRuntimeOptionsFromInput(onlyEnv); ok {
		t.Fatal("AuthRuntimeOptionsFromInput(envOnly) ok = true")
	}
	if _, ok := ServerRuntimeOptionsFromInput(onlyEnv); ok {
		t.Fatal("ServerRuntimeOptionsFromInput(envOnly) ok = true")
	}
	if _, ok := TaskRuntimeOptionsFromInput(onlyEnv); ok {
		t.Fatal("TaskRuntimeOptionsFromInput(onlyEnv) ok = true")
	}
	if _, ok := RuntimeEnvironmentOptionsFromInput(onlyEnv); ok {
		t.Fatal("RuntimeEnvironmentOptionsFromInput(envOnly) ok = true")
	}
	if _, ok := DocumentRuntimeOptionsFromInput(onlyEnv); ok {
		t.Fatal("DocumentRuntimeOptionsFromInput(envOnly) ok = true")
	}
	if _, ok := DatabaseRuntimeOptionsFromInput(onlyEnv); ok {
		t.Fatal("DatabaseRuntimeOptionsFromInput(envOnly) ok = true")
	}
	if LogConfigFromInput(onlyEnv) != nil {
		t.Fatal("LogConfigFromInput(envOnly) != nil")
	}
}

func TestPathsCompileAuthServerFromInputRichConfig(t *testing.T) {
	cfg := richFactoryTestConfig()
	input := factoryTestInput{environment: "default", cfg: cfg}

	paths, ok := PathsRuntimeOptionsFromInput(input)
	if !ok {
		t.Fatal("PathsRuntimeOptionsFromInput() ok = false")
	}
	if paths.DefaultChoysumPath != cfg.DefaultChoysumPath || paths.ConfigPath != cfg.ConfigPath {
		t.Fatalf("paths defaults/config = %#v", paths)
	}
	if paths.NpmRegistryURL != cfg.NPMRegistryURL || paths.ESMUpstreamURL != cfg.ESMUpstreamURL {
		t.Fatalf("paths registry/esm = %#v", paths)
	}

	compile, ok := CompileRuntimeOptionsFromInput(input)
	if !ok {
		t.Fatal("CompileRuntimeOptionsFromInput() ok = false")
	}
	if compile.BundleMode != "development" || !compile.SourceMap || !compile.TreeShaking || compile.Minify {
		t.Fatalf("compile = %#v", compile)
	}

	auth, ok := AuthRuntimeOptionsFromInput(input)
	if !ok {
		t.Fatal("AuthRuntimeOptionsFromInput() ok = false")
	}
	if !auth.Enabled || auth.Type != "jwt" || auth.InternalKey != "internal-key" {
		t.Fatalf("auth = %#v", auth)
	}
	if auth.JWT == nil || auth.JWT.IdentityCache == nil || !auth.JWT.IdentityCache.Enabled {
		t.Fatalf("auth.JWT = %#v", auth.JWT)
	}
	if auth.HttpAuth == nil || !reflect.DeepEqual(auth.HttpAuth.ExcludedPaths, []string{"/health"}) {
		t.Fatalf("auth.HttpAuth = %#v", auth.HttpAuth)
	}
	if got := auth.GrpcEntryPolicy["auth.User/Register"]; got == nil || len(got.RecordRuleAllow) != 1 {
		t.Fatalf("auth.GrpcEntryPolicy = %#v", auth.GrpcEntryPolicy)
	}
	if val, exists := auth.GrpcEntryPolicy["nil.Entry"]; !exists || val != nil {
		t.Fatalf("expected nil.Entry to remain nil, got exists=%v val=%#v", exists, val)
	}
	// Clone: mutating mapped HttpAuth must not mutate source config.
	auth.HttpAuth.ExcludedPaths[0] = "/mutated"
	if cfg.Auth.HttpAuth.ExcludedPaths[0] != "/health" {
		t.Fatal("AuthRuntimeOptionsFromInput should clone HttpAuth.ExcludedPaths")
	}

	server, ok := ServerRuntimeOptionsFromInput(input)
	if !ok {
		t.Fatal("ServerRuntimeOptionsFromInput() ok = false")
	}
	if server.BindAddress != "127.0.0.1" || server.Port != 9527 || server.Environment != "default" {
		t.Fatalf("server basic = %#v", server)
	}
	if server.GrpcClientMaxCachedConns != 4 || server.SecurityMissing {
		t.Fatalf("server grpc/security = %#v", server)
	}
	if server.CSP == nil || server.HSTS == nil || server.CSRF == nil {
		t.Fatalf("server security clones = %#v", server)
	}
	server.CSP.ExcludedPaths[0] = "/mutated-csp"
	server.CSRF.ExcludedPaths[0] = "/mutated-csrf"
	if cfg.Server.Security.CSP.ExcludedPaths[0] != "/static" {
		t.Fatal("ServerRuntimeOptionsFromInput should clone CSP.ExcludedPaths")
	}
	if cfg.Server.Security.CSRF.ExcludedPaths[0] != "/api" {
		t.Fatal("ServerRuntimeOptionsFromInput should clone CSRF.ExcludedPaths")
	}
}

func TestServerFromInputSecurityMissingAndEmptyEnvironment(t *testing.T) {
	cfg := &config.Config{
		Server: &config.ServerConfig{
			BindAddress: "0.0.0.0",
			Port:        1,
			Environment: "",
			Security:    nil,
		},
	}
	input := factoryTestInput{environment: "from-input", cfg: cfg}
	opts, ok := ServerRuntimeOptionsFromInput(input)
	if !ok {
		t.Fatal("ServerRuntimeOptionsFromInput() ok = false")
	}
	if !opts.SecurityMissing {
		t.Fatal("expected SecurityMissing")
	}
	if opts.Environment != "from-input" {
		t.Fatalf("Environment = %q, want from-input", opts.Environment)
	}
}

func TestTaskDocumentDatabaseLogAndEnvFromInput(t *testing.T) {
	cfg := richFactoryTestConfig()
	input := factoryTestInput{environment: "default", cfg: cfg}

	task, ok := TaskRuntimeOptionsFromInput(input)
	if !ok || task.Task == nil || task.Task.Dispatch == nil || task.Task.Dispatch.MaxConcurrency != 2 {
		t.Fatalf("task = %#v ok=%v", task, ok)
	}
	if task.Task.Retention == nil || task.Task.Retention.TaskJob == nil {
		t.Fatalf("task retention = %#v", task.Task.Retention)
	}
	if got := task.Task.Retention.TaskJob.Overrides["demo.Job"]; got == nil || got.SucceededDays != 1 {
		t.Fatalf("task retention override = %#v", task.Task.Retention.TaskJob.Overrides)
	}

	doc, ok := DocumentRuntimeOptionsFromInput(input)
	if !ok || doc.Attachment == nil || doc.Attachment.Backend != "s3" || doc.Attachment.S3 == nil {
		t.Fatalf("document = %#v ok=%v", doc, ok)
	}

	db, ok := DatabaseRuntimeOptionsFromInput(input)
	if !ok || db.Dialect != "sqlite" || db.MaxOpenConns != 4 || db.ConnMaxLifetimeSeconds != 60 {
		t.Fatalf("database = %#v ok=%v", db, ok)
	}

	env, ok := RuntimeEnvironmentOptionsFromInput(input)
	if !ok || env.FrontendEnv["BASE_URL"] != "https://app.example" || env.BackendEnv["HOOK"] != "1" {
		t.Fatalf("env = %#v ok=%v", env, ok)
	}

	logCfg := LogConfigFromInput(input)
	if logCfg == nil || logCfg.Level != "info" {
		t.Fatalf("log = %#v", logCfg)
	}
	logCfg.Level = "debug"
	if cfg.Log.Level != "info" {
		t.Fatal("LogConfigFromInput should clone")
	}
}

func TestFromInputNilNestedConfigsReturnFalse(t *testing.T) {
	input := factoryTestInput{environment: "default", cfg: &config.Config{}}
	// factoryTestInput always implements CompileInput; empty bundle mode still yields ok.
	if opts, ok := CompileRuntimeOptionsFromInput(input); !ok || opts.BundleMode != "" {
		t.Fatalf("CompileRuntimeOptionsFromInput empty compile = %#v ok=%v", opts, ok)
	}
	if _, ok := TaskRuntimeOptionsFromInput(input); ok {
		t.Fatal("TaskRuntimeOptionsFromInput nil task ok = true")
	}
	if _, ok := DocumentRuntimeOptionsFromInput(input); ok {
		t.Fatal("DocumentRuntimeOptionsFromInput nil document ok = true")
	}
	if LogConfigFromInput(input) != nil {
		t.Fatal("LogConfigFromInput nil log != nil")
	}

	// AuthInput alone (Enabled false) still counts as options.
	authOnly := factoryTestInput{environment: "default", cfg: &config.Config{}}
	if opts, ok := AuthRuntimeOptionsFromInput(authOnly); !ok || opts.Enabled {
		t.Fatalf("AuthRuntimeOptionsFromInput empty auth = %#v ok=%v", opts, ok)
	}
}

type noCarrierScope struct{}

func (noCarrierScope) Run(func(Scope) error) error { return nil }
func (noCarrierScope) Session() *Session           { return nil }
func (noCarrierScope) Transactor() Transactor      { return nil }
func (s noCarrierScope) WithContext(ctx context.Context) Scope {
	return s
}
func (noCarrierScope) Context() context.Context { return context.Background() }
func (noCarrierScope) Logger() *slog.Logger     { return nil }

func TestRuntimeOptionsFromScope(t *testing.T) {
	if _, ok := PathsRuntimeOptionsFromScope(nil); ok {
		t.Fatal("PathsRuntimeOptionsFromScope(nil) ok = true")
	}
	if LogConfigFromScope(nil) != nil {
		t.Fatal("LogConfigFromScope(nil) != nil")
	}

	plain := noCarrierScope{}
	if _, ok := PathsRuntimeOptionsFromScope(plain); ok {
		t.Fatal("PathsRuntimeOptionsFromScope(plain) ok = true")
	}
	if FactoryInputFromScope(nil) != nil {
		t.Fatal("FactoryInputFromScope(nil) != nil")
	}
	if FactoryInputFromScope(plain) != nil {
		t.Fatal("FactoryInputFromScope(plain) != nil")
	}

	cfg := richFactoryTestConfig()
	carrier := &stubScope{cfg: cfg}
	if input := FactoryInputFromScope(carrier); input == nil {
		t.Fatal("FactoryInputFromScope(carrier) = nil")
	}

	if opts, ok := PathsRuntimeOptionsFromScope(carrier); !ok || opts.ModulesPath != cfg.ModulesPath {
		t.Fatalf("PathsRuntimeOptionsFromScope = %#v ok=%v", opts, ok)
	}
	if opts, ok := CompileRuntimeOptionsFromScope(carrier); !ok || opts.BundleMode != "development" {
		t.Fatalf("CompileRuntimeOptionsFromScope = %#v ok=%v", opts, ok)
	}
	if opts, ok := AuthRuntimeOptionsFromScope(carrier); !ok || !opts.Enabled {
		t.Fatalf("AuthRuntimeOptionsFromScope = %#v ok=%v", opts, ok)
	}
	if opts, ok := ServerRuntimeOptionsFromScope(carrier); !ok || opts.Port != 9527 {
		t.Fatalf("ServerRuntimeOptionsFromScope = %#v ok=%v", opts, ok)
	}
	if opts, ok := TaskRuntimeOptionsFromScope(carrier); !ok || opts.Task == nil {
		t.Fatalf("TaskRuntimeOptionsFromScope = %#v ok=%v", opts, ok)
	}
	if opts, ok := RuntimeEnvironmentOptionsFromScope(carrier); !ok || opts.FrontendEnv == nil {
		t.Fatalf("RuntimeEnvironmentOptionsFromScope = %#v ok=%v", opts, ok)
	}
	if opts, ok := DocumentRuntimeOptionsFromScope(carrier); !ok || opts.Attachment == nil {
		t.Fatalf("DocumentRuntimeOptionsFromScope = %#v ok=%v", opts, ok)
	}
	if opts, ok := DatabaseRuntimeOptionsFromScope(carrier); !ok || opts.Dialect != "sqlite" {
		t.Fatalf("DatabaseRuntimeOptionsFromScope = %#v ok=%v", opts, ok)
	}
	if logCfg := LogConfigFromScope(carrier); logCfg == nil || logCfg.Level != "info" {
		t.Fatalf("LogConfigFromScope = %#v", logCfg)
	}

	// Carrier whose FactoryInput is env-only: From*Scope keep false / nil paths.
	envOnlyCarrier := envOnlyCarrierScope{}
	if _, ok := CompileRuntimeOptionsFromScope(envOnlyCarrier); ok {
		t.Fatal("CompileRuntimeOptionsFromScope(envOnly) ok = true")
	}
	if _, ok := AuthRuntimeOptionsFromScope(envOnlyCarrier); ok {
		t.Fatal("AuthRuntimeOptionsFromScope(envOnly) ok = true")
	}
	if _, ok := ServerRuntimeOptionsFromScope(envOnlyCarrier); ok {
		t.Fatal("ServerRuntimeOptionsFromScope(envOnly) ok = true")
	}
	if _, ok := TaskRuntimeOptionsFromScope(envOnlyCarrier); ok {
		t.Fatal("TaskRuntimeOptionsFromScope(envOnly) ok = true")
	}
	if _, ok := RuntimeEnvironmentOptionsFromScope(envOnlyCarrier); ok {
		t.Fatal("RuntimeEnvironmentOptionsFromScope(envOnly) ok = true")
	}
	if _, ok := DocumentRuntimeOptionsFromScope(envOnlyCarrier); ok {
		t.Fatal("DocumentRuntimeOptionsFromScope(envOnly) ok = true")
	}
	if _, ok := DatabaseRuntimeOptionsFromScope(envOnlyCarrier); ok {
		t.Fatal("DatabaseRuntimeOptionsFromScope(envOnly) ok = true")
	}
	if LogConfigFromScope(envOnlyCarrier) != nil {
		t.Fatal("LogConfigFromScope(envOnly) != nil")
	}

	emptyNested := &stubScope{cfg: &config.Config{}}
	if opts, ok := CompileRuntimeOptionsFromScope(emptyNested); !ok || opts.BundleMode != "" {
		t.Fatalf("CompileRuntimeOptionsFromScope(empty nested) = %#v ok=%v", opts, ok)
	}
	if _, ok := TaskRuntimeOptionsFromScope(emptyNested); ok {
		t.Fatal("TaskRuntimeOptionsFromScope(empty nested) ok = true")
	}
	if _, ok := DocumentRuntimeOptionsFromScope(emptyNested); ok {
		t.Fatal("DocumentRuntimeOptionsFromScope(empty nested) ok = true")
	}
	if LogConfigFromScope(emptyNested) != nil {
		t.Fatal("LogConfigFromScope(empty nested) != nil")
	}
}

type envOnlyCarrierScope struct{}

func (envOnlyCarrierScope) Run(func(Scope) error) error { return nil }
func (envOnlyCarrierScope) Session() *Session           { return nil }
func (envOnlyCarrierScope) Transactor() Transactor      { return nil }
func (s envOnlyCarrierScope) WithContext(ctx context.Context) Scope {
	return s
}
func (envOnlyCarrierScope) Context() context.Context { return context.Background() }
func (envOnlyCarrierScope) Logger() *slog.Logger     { return nil }
func (envOnlyCarrierScope) FactoryInput() FactoryInput {
	return envOnlyInput{env: "default"}
}
