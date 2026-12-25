// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package config

import (
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func TestNewDefaultAuthConfig(t *testing.T) {
	cfg := NewDefaultAuthConfig()
	if !cfg.Enabled || cfg.Type != "jwt" {
		t.Fatalf("unexpected auth top-level defaults: %#v", cfg)
	}
	if cfg.JWT == nil || cfg.HttpAuth == nil {
		t.Fatalf("expected nested auth defaults, got %#v", cfg)
	}
	if cfg.JWT.AccessTokenExpiry != 15*time.Minute || cfg.JWT.RefreshTokenExpiry != 7*24*time.Hour {
		t.Fatalf("unexpected jwt expiry defaults: %#v", cfg.JWT)
	}
	if filepath.Base(cfg.JWT.PrivateKeyFile) != "private.pem" || filepath.Base(cfg.JWT.PublicKeyFile) != "public.pem" {
		t.Fatalf("unexpected jwt key file defaults: private=%q public=%q", cfg.JWT.PrivateKeyFile, cfg.JWT.PublicKeyFile)
	}
	if filepath.Base(filepath.Dir(cfg.JWT.PrivateKeyFile)) != "jwtkeys" || filepath.Base(filepath.Dir(cfg.JWT.PublicKeyFile)) != "jwtkeys" {
		t.Fatalf("expected jwt keys to default under jwtkeys dir, got private=%q public=%q", cfg.JWT.PrivateKeyFile, cfg.JWT.PublicKeyFile)
	}
	if !cfg.JWT.AutoGenerateKeys || cfg.JWT.RevokeStore != "database" || cfg.JWT.IdentityCache == nil || !cfg.JWT.IdentityCache.Enabled || cfg.JWT.IdentityCache.Backend != "memory" || cfg.JWT.IdentityCache.Size != 10000 || cfg.JWT.IdentityCache.TTL != 5*time.Minute {
		t.Fatalf("unexpected jwt defaults: %#v", cfg.JWT)
	}
	if !cfg.HttpAuth.Enabled || cfg.HttpAuth.ResponseFormat != "json" || cfg.HttpAuth.CookieName != "auth_token" || cfg.HttpAuth.QueryParamName != "token" {
		t.Fatalf("unexpected http auth defaults: %#v", cfg.HttpAuth)
	}
	if !reflect.DeepEqual(cfg.HttpAuth.TokenExtractors, []string{"header", "cookie", "query"}) {
		t.Fatalf("unexpected token extractors: %#v", cfg.HttpAuth.TokenExtractors)
	}
	hasExcludedPath := func(paths []string, target string) bool {
		for _, p := range paths {
			if p == target {
				return true
			}
		}
		return false
	}
	if hasExcludedPath(cfg.HttpAuth.ExcludedPaths, "/bootstrap") || hasExcludedPath(cfg.HttpAuth.ExcludedPaths, "/bootstrap/") {
		t.Fatalf("did not expect /bootstrap paths in auth.httpAuth.excludedPaths, got %#v", cfg.HttpAuth.ExcludedPaths)
	}
	if !cfg.GrpcAuthentication || !cfg.GrpcMethodAccess || !cfg.GrpcRecordRule || !cfg.GrpcCompanyFilter || !cfg.GrpcFieldRule {
		t.Fatalf("expected grpc auth switches enabled, got %#v", cfg)
	}
	if !reflect.DeepEqual(cfg.JobTokenAllowedSANs, []string{"task.choysum.internal"}) {
		t.Fatalf("unexpected JobTokenAllowedSANs: %#v", cfg.JobTokenAllowedSANs)
	}

	register := cfg.GrpcEntryPolicy["auth.User/Register"]
	if register == nil || !register.SkipAuthentication || !register.SkipMethodAccess || !register.SkipCompanyFilter || !register.SkipFieldRule {
		t.Fatalf("unexpected register policy: %#v", register)
	}
	completeSetup := cfg.GrpcEntryPolicy["auth.User/CompleteInitialSetup"]
	if completeSetup == nil || !completeSetup.SkipAuthentication || !completeSetup.SkipMethodAccess || !completeSetup.SkipCompanyFilter || !completeSetup.SkipFieldRule {
		t.Fatalf("unexpected CompleteInitialSetup policy: %#v", completeSetup)
	}
	if !entryAllowsModelOp(completeSetup.RecordRuleAllow, "auth.AppSetting", "write") {
		t.Fatalf("expected CompleteInitialSetup recordRuleAllow to include auth.AppSetting:write, got %#v", completeSetup.RecordRuleAllow)
	}
	if !entryAllowsModelOp(completeSetup.RecordRuleAllow, "auth.Session", "write") {
		t.Fatalf("expected CompleteInitialSetup recordRuleAllow to include auth.Session:write, got %#v", completeSetup.RecordRuleAllow)
	}
	for _, want := range [][2]string{
		{"base.Company", "write"},
		{"base.Currency", "write"},
		{"base.Country", "read"},
		{"base.Language", "read"},
	} {
		if !entryAllowsModelOp(completeSetup.RecordRuleAllow, want[0], want[1]) {
			t.Fatalf("expected CompleteInitialSetup recordRuleAllow to include %s:%s, got %#v", want[0], want[1], completeSetup.RecordRuleAllow)
		}
	}
	if entryAllowsModelOp(completeSetup.RecordRuleAllow, "base.Country", "write") {
		t.Fatalf("CompleteInitialSetup must not write base.Country, got %#v", completeSetup.RecordRuleAllow)
	}
	setupOptions := cfg.GrpcEntryPolicy["base.Company/GetInitialSetupOptions"]
	if setupOptions == nil || !setupOptions.SkipAuthentication || !setupOptions.SkipMethodAccess || !setupOptions.SkipCompanyFilter || !setupOptions.SkipFieldRule || setupOptions.SkipRecordRule {
		t.Fatalf("unexpected GetInitialSetupOptions policy: %#v", setupOptions)
	}
	for _, model := range []string{"base.Company", "base.Country", "base.Currency", "base.Language", "meta.MetaModelData"} {
		if !entryAllowsModelOp(setupOptions.RecordRuleAllow, model, "read") {
			t.Fatalf("expected GetInitialSetupOptions recordRuleAllow to include %s:read, got %#v", model, setupOptions.RecordRuleAllow)
		}
	}
	for _, allow := range setupOptions.RecordRuleAllow {
		for _, op := range allow.Ops {
			if op != "read" {
				t.Fatalf("GetInitialSetupOptions must be read-only, got %s:%s", allow.Model, op)
			}
		}
	}
	if _, ok := cfg.GrpcEntryPolicy["base.Company/ApplyInitialSetup"]; ok {
		t.Fatal("base.Company/ApplyInitialSetup must not be an anonymous entry")
	}
	getSetupState := cfg.GrpcEntryPolicy["auth.User/GetInitialSetupState"]
	if getSetupState == nil || !getSetupState.SkipAuthentication || !getSetupState.SkipMethodAccess || !getSetupState.SkipCompanyFilter || !getSetupState.SkipFieldRule || !getSetupState.SkipRecordRule {
		t.Fatalf("unexpected GetInitialSetupState policy: %#v", getSetupState)
	}
	getPublicPolicy := cfg.GrpcEntryPolicy["auth.User/GetPublicAuthPolicy"]
	if getPublicPolicy == nil || !getPublicPolicy.SkipAuthentication || !getPublicPolicy.SkipMethodAccess || !getPublicPolicy.SkipCompanyFilter || !getPublicPolicy.SkipFieldRule || !getPublicPolicy.SkipRecordRule {
		t.Fatalf("unexpected GetPublicAuthPolicy policy: %#v", getPublicPolicy)
	}
	login := cfg.GrpcEntryPolicy["auth.User/Login"]
	if login == nil || !login.SkipAuthentication || !login.SkipMethodAccess || !login.SkipCompanyFilter || !login.SkipFieldRule {
		t.Fatalf("unexpected login policy: %#v", login)
	}
	if !entryAllowsModelOp(login.RecordRuleAllow, "base.Language", "read") {
		t.Fatalf("expected Login recordRuleAllow to include base.Language:read, got %#v", login.RecordRuleAllow)
	}
	if !entryAllowsModelOp(login.RecordRuleAllow, "auth.Token", "write") {
		t.Fatalf("expected Login recordRuleAllow to include auth.Token:write, got %#v", login.RecordRuleAllow)
	}
	refresh := cfg.GrpcEntryPolicy["auth.User/RefreshTokens"]
	if refresh == nil || !refresh.SkipAuthentication || !refresh.SkipMethodAccess || !refresh.SkipCompanyFilter || !refresh.SkipFieldRule {
		t.Fatalf("unexpected refresh policy: %#v", refresh)
	}
	if !entryAllowsModelOp(refresh.RecordRuleAllow, "base.Language", "read") {
		t.Fatalf("expected RefreshTokens recordRuleAllow to include base.Language:read, got %#v", refresh.RecordRuleAllow)
	}
	if !entryAllowsModelOp(refresh.RecordRuleAllow, "auth.Token", "write") {
		t.Fatalf("expected RefreshTokens recordRuleAllow to include auth.Token:write, got %#v", refresh.RecordRuleAllow)
	}
	if !entryAllowsModelOp(refresh.RecordRuleAllow, "auth.Session", "write") {
		t.Fatalf("expected RefreshTokens recordRuleAllow to include auth.Session:write, got %#v", refresh.RecordRuleAllow)
	}
	logout := cfg.GrpcEntryPolicy["auth.User/Logout"]
	if logout == nil || logout.SkipAuthentication || !logout.SkipMethodAccess || !logout.SkipCompanyFilter {
		t.Fatalf("unexpected logout policy: %#v", logout)
	}
	if logout.SkipRecordRule || logout.SkipFieldRule {
		t.Fatalf("logout must keep record and field rules: %#v", logout)
	}
	checkAccess := cfg.GrpcEntryPolicy["auth.User/CheckMethodAccess"]
	if checkAccess == nil || !checkAccess.SkipMethodAccess || !checkAccess.SkipCompanyFilter || !checkAccess.SkipFieldRule {
		t.Fatalf("unexpected CheckMethodAccess policy: %#v", checkAccess)
	}
	getRecordRule := cfg.GrpcEntryPolicy["auth.User/GetRecordRuleCondition"]
	if getRecordRule == nil || !getRecordRule.SkipMethodAccess || !getRecordRule.SkipCompanyFilter || !getRecordRule.SkipFieldRule {
		t.Fatalf("unexpected GetRecordRuleCondition policy: %#v", getRecordRule)
	}
	getActiveLanguages := cfg.GrpcEntryPolicy["base.Language/GetActiveLanguages"]
	if getActiveLanguages == nil || !getActiveLanguages.SkipAuthentication || !getActiveLanguages.SkipMethodAccess || !getActiveLanguages.SkipCompanyFilter || !getActiveLanguages.SkipFieldRule {
		t.Fatalf("unexpected GetActiveLanguages policy: %#v", getActiveLanguages)
	}
	if len(getActiveLanguages.RecordRuleAllow) == 0 || getActiveLanguages.RecordRuleAllow[0].Model != "base.Language" {
		t.Fatalf("unexpected GetActiveLanguages record rule allow: %#v", getActiveLanguages.RecordRuleAllow)
	}
	if _, ok := cfg.GrpcEntryPolicy["bootstrap.Workspace/Initialize"]; ok {
		t.Fatal("did not expect bootstrap.Workspace/Initialize in GrpcEntryPolicy")
	}
	if _, ok := cfg.GrpcEntryPolicy["bootstrap.Workspace/GetInitializationStatus"]; ok {
		t.Fatal("did not expect bootstrap.Workspace/GetInitializationStatus in GrpcEntryPolicy")
	}
	if len(register.RecordRuleAllow) == 0 || len(login.RecordRuleAllow) == 0 || len(refresh.RecordRuleAllow) == 0 {
		t.Fatal("expected default record rule allowlists to be populated")
	}
}

func entryAllowsModelOp(allow []EntryRecordRuleAllow, model, op string) bool {
	for _, item := range allow {
		if item.Model != model {
			continue
		}
		for _, got := range item.Ops {
			if got == op {
				return true
			}
		}
	}
	return false
}
