// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package snapshot

import (
	"testing"
)

func TestConfigSnapshotCopyGettersReturnIsolatedCopies(t *testing.T) {
	snapshot := New(snapshotFixtureConfig())
	if snapshot == nil {
		t.Fatal("expected non-nil snapshot")
	}

	authCopy := snapshot.CopyAuthConfig()
	authCopy.JobTokenAllowedSANs[0] = "mutated-san"
	authCopy.GrpcEntryPolicy["auth.User/Login"].RecordRuleAllow[0].Ops[0] = "write"
	if got := snapshot.Auth.JobTokenAllowedSANs[0]; got != "task.choysum.internal" {
		t.Fatalf("snapshot JobTokenAllowedSANs mutated: got %q", got)
	}
	if got := snapshot.Auth.GrpcEntryPolicy["auth.User/Login"].RecordRuleAllow[0].Ops[0]; got != "read" {
		t.Fatalf("snapshot auth grpcEntryPolicy mutated via getter: got %q", got)
	}

	serverCopy := snapshot.CopyServerConfig()
	serverCopy.Security.CSP.Development.ScriptSrc[0] = "'unsafe-inline'"
	if got := snapshot.Server.Security.CSP.Development.ScriptSrc[0]; got != "'self'" {
		t.Fatalf("snapshot CSP mutated via getter: got %q", got)
	}

	taskCopy := snapshot.CopyTaskConfig()
	taskCopy.Retention.TaskJob.Overrides["auth.User"].SucceededDays = 999
	if got := snapshot.Task.Retention.TaskJob.Overrides["auth.User"].SucceededDays; got != 1 {
		t.Fatalf("snapshot task retention override mutated via getter: got %d", got)
	}

	frontendEnvCopy := snapshot.CopyFrontendEnv()
	frontendEnvCopy["APP_NAME"] = "mutated"
	frontendEnvCopy["NESTED"].(map[string]any)["k"] = "mutated"
	if got := snapshot.FrontendEnv["APP_NAME"]; got != "demo" {
		t.Fatalf("snapshot frontend env mutated via getter: got %v", got)
	}
	if got := snapshot.FrontendEnv["NESTED"].(map[string]any)["k"]; got != "v" {
		t.Fatalf("snapshot frontend nested env mutated via getter: got %v", got)
	}

	backendEnvCopy := snapshot.CopyBackendEnv()
	backendEnvCopy["NESTED_LIST"].([]any)[0].(map[string]any)["k"] = "mutated"
	if got := snapshot.BackendEnv["NESTED_LIST"].([]any)[0].(map[string]any)["k"]; got != "v" {
		t.Fatalf("snapshot backend nested env mutated via getter: got %v", got)
	}
}

func TestConfigSnapshotNilReceiverCopyHelpers(t *testing.T) {
	t.Parallel()
	var s *ConfigSnapshot
	if s.CopyLogConfig() != nil ||
		s.CopyCompileConfig() != nil ||
		s.CopyAuthConfig() != nil ||
		s.CopyAuthHttpAuth() != nil ||
		s.CopyAuthJobTokenAllowedSANs() != nil ||
		s.CopyAuthGrpcEntryPolicy() != nil ||
		s.CopyServerConfig() != nil ||
		s.CopyServerCSPConfig() != nil ||
		s.CopyServerHSTSConfig() != nil ||
		s.CopyServerCSRFConfig() != nil ||
		s.CopyTaskConfig() != nil ||
		s.CopyFrontendEnv() != nil ||
		s.CopyBackendEnv() != nil {
		t.Fatal("nil snapshot copy helpers must return nil")
	}
}

func TestConfigSnapshotNestedCopyHelpersIsolation(t *testing.T) {
	t.Parallel()
	snapshot := New(snapshotFixtureConfig())
	if snapshot == nil {
		t.Fatal("expected non-nil snapshot")
	}

	logCfg := snapshot.CopyLogConfig()
	if logCfg == nil || logCfg.Level != "info" || !logCfg.Access {
		t.Fatalf("CopyLogConfig = %#v", logCfg)
	}
	logCfg.Level = "debug"
	if snapshot.Log.Level != "info" {
		t.Fatal("Log mutated via CopyLogConfig")
	}

	compile := snapshot.CopyCompileConfig()
	if compile == nil || !compile.Production {
		t.Fatalf("CopyCompileConfig = %#v", compile)
	}
	compile.Production = false
	if !snapshot.Compile.Production {
		t.Fatal("Compile mutated via CopyCompileConfig")
	}

	authCopy := snapshot.CopyAuthConfig()
	if authCopy == nil || authCopy.JWT == nil || authCopy.JWT.IdentityCache == nil {
		t.Fatalf("CopyAuthConfig JWT = %#v", authCopy)
	}
	if authCopy.JWT.IdentityCache.Size != 128 {
		t.Fatalf("CopyAuthConfig identity cache size = %d, want 128", authCopy.JWT.IdentityCache.Size)
	}
	authCopy.JWT.IdentityCache.Size = 1
	if authCopy.JWT.IdentityCache.Size != 1 {
		t.Fatal("authCopy identity cache size should reflect mutation")
	}
	if snapshot.Auth.JWT == nil || snapshot.Auth.JWT.IdentityCache == nil || snapshot.Auth.JWT.IdentityCache.Size != 128 {
		t.Fatal("JWT identity cache mutated via CopyAuthConfig")
	}

	httpAuth := snapshot.CopyAuthHttpAuth()
	if httpAuth == nil || len(httpAuth.ExcludedPaths) == 0 {
		t.Fatalf("CopyAuthHttpAuth = %#v", httpAuth)
	}
	httpAuth.ExcludedPaths[0] = "/mutated"
	if snapshot.Auth.HttpAuth.ExcludedPaths[0] != "/health" {
		t.Fatal("HttpAuth mutated via CopyAuthHttpAuth")
	}

	sans := snapshot.CopyAuthJobTokenAllowedSANs()
	if len(sans) != 1 || sans[0] != "task.choysum.internal" {
		t.Fatalf("CopyAuthJobTokenAllowedSANs = %#v", sans)
	}
	sans[0] = "mutated"
	if snapshot.Auth.JobTokenAllowedSANs[0] != "task.choysum.internal" {
		t.Fatal("JobTokenAllowedSANs mutated via copy")
	}

	policy := snapshot.CopyAuthGrpcEntryPolicy()
	if policy == nil {
		t.Fatal("CopyAuthGrpcEntryPolicy returned nil")
	}
	entry := policy["auth.User/Login"]
	if entry == nil || len(entry.RecordRuleAllow) == 0 || len(entry.RecordRuleAllow[0].Ops) == 0 {
		t.Fatalf("CopyAuthGrpcEntryPolicy = %#v", policy)
	}
	entry.RecordRuleAllow[0].Ops[0] = "write"
	origEntry := snapshot.Auth.GrpcEntryPolicy["auth.User/Login"]
	if origEntry == nil || len(origEntry.RecordRuleAllow) == 0 || origEntry.RecordRuleAllow[0].Ops[0] != "read" {
		t.Fatal("GrpcEntryPolicy mutated via copy")
	}

	csp := snapshot.CopyServerCSPConfig()
	if csp == nil {
		t.Fatal("CopyServerCSPConfig returned nil")
	}
	if len(csp.Development.ScriptSrc) == 0 {
		t.Fatalf("CopyServerCSPConfig = %#v", csp)
	}
	csp.Development.ScriptSrc[0] = "'unsafe-inline'"
	if snapshot.Server.Security.CSP.Development.ScriptSrc[0] != "'self'" {
		t.Fatal("CSP mutated via CopyServerCSPConfig")
	}

	hsts := snapshot.CopyServerHSTSConfig()
	if hsts == nil || !hsts.Enabled {
		t.Fatalf("CopyServerHSTSConfig = %#v", hsts)
	}
	hsts.Enabled = false
	if !snapshot.Server.Security.HSTS.Enabled {
		t.Fatal("HSTS mutated via CopyServerHSTSConfig")
	}

	csrf := snapshot.CopyServerCSRFConfig()
	if csrf == nil || !csrf.Enabled || len(csrf.ExcludedPaths) == 0 {
		t.Fatalf("CopyServerCSRFConfig = %#v", csrf)
	}
	csrf.Enabled = false
	csrf.ExcludedPaths[0] = "/mutated"
	if !snapshot.Server.Security.CSRF.Enabled {
		t.Fatal("CSRF Enabled mutated via CopyServerCSRFConfig")
	}
	if snapshot.Server.Security.CSRF.ExcludedPaths[0] != "/health" {
		t.Fatal("CSRF ExcludedPaths mutated via CopyServerCSRFConfig")
	}
}

func TestConfigSnapshotNestedCopyHelpersWhenAuthOrServerNil(t *testing.T) {
	t.Parallel()
	s := &ConfigSnapshot{}
	if s.CopyAuthHttpAuth() != nil ||
		s.CopyAuthJobTokenAllowedSANs() != nil ||
		s.CopyAuthGrpcEntryPolicy() != nil ||
		s.CopyServerCSPConfig() != nil ||
		s.CopyServerHSTSConfig() != nil ||
		s.CopyServerCSRFConfig() != nil {
		t.Fatal("nested copies with nil Auth/Server must return nil")
	}
}
