// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package authoptions

import (
	"github.com/spf13/viper"
	"reflect"
	"strings"
	"testing"
)

func TestApplyViperDefaultsSetsAuthKeys(t *testing.T) {
	v := viper.New()
	if err := ApplyViperDefaults(v); err != nil {
		t.Fatalf("ApplyViperDefaults() error = %v", err)
	}

	if !v.GetBool("auth.enabled") || v.GetString("auth.type") != "jwt" {
		t.Fatalf("unexpected auth defaults: enabled=%v type=%q", v.GetBool("auth.enabled"), v.GetString("auth.type"))
	}
	if !v.GetBool("auth.httpAuth.enabled") || v.GetString("auth.httpAuth.cookieName") != "auth_token" {
		t.Fatalf("unexpected http auth defaults: enabled=%v cookie=%q", v.GetBool("auth.httpAuth.enabled"), v.GetString("auth.httpAuth.cookieName"))
	}
	if v.GetString("auth.authzDecisionLog") != "" || v.GetBool("auth.authzDecisionAudit") {
		t.Fatalf("unexpected authz decision defaults: log=%q audit=%v", v.GetString("auth.authzDecisionLog"), v.GetBool("auth.authzDecisionAudit"))
	}
}

func TestNormalizeAndMergeAuthConfigBackfillsEmptyAllowedSANs(t *testing.T) {
	cfg := &AuthConfig{JobTokenAllowedSANs: []string{}}
	merged, err := NormalizeAndMergeAuthConfig(cfg, t.TempDir(), "development")
	if err != nil {
		t.Fatalf("NormalizeAndMergeAuthConfig() error = %v", err)
	}
	if !reflect.DeepEqual(merged.JobTokenAllowedSANs, []string{"task.choysum.internal"}) {
		t.Fatalf("JobTokenAllowedSANs = %#v, want default SAN", merged.JobTokenAllowedSANs)
	}
}

func TestNormalizeAndMergeAuthConfigAutoGeneratesInternalKeyOutsideProduction(t *testing.T) {
	first, err := NormalizeAndMergeAuthConfig(&AuthConfig{}, t.TempDir(), "development")
	if err != nil {
		t.Fatalf("NormalizeAndMergeAuthConfig() first call error = %v", err)
	}
	second, err := NormalizeAndMergeAuthConfig(&AuthConfig{}, t.TempDir(), "default")
	if err != nil {
		t.Fatalf("NormalizeAndMergeAuthConfig() second call error = %v", err)
	}
	if strings.TrimSpace(first.InternalKey) == "" {
		t.Fatal("expected non-empty generated auth.internalKey outside production")
	}
	if first.InternalKey != second.InternalKey {
		t.Fatalf("expected process fallback auth.internalKey to stay stable, first=%q second=%q", first.InternalKey, second.InternalKey)
	}
}

func TestNormalizeAndMergeAuthConfigKeepsSetupStatusExclusion(t *testing.T) {
	cfg := &AuthConfig{
		HttpAuth: &HttpAuthConfig{
			Enabled:       true,
			ExcludedPaths: []string{"/health", "/web/"},
		},
	}
	merged, err := NormalizeAndMergeAuthConfig(cfg, t.TempDir(), "development")
	if err != nil {
		t.Fatalf("NormalizeAndMergeAuthConfig() error = %v", err)
	}
	found := false
	for _, p := range merged.HttpAuth.ExcludedPaths {
		if p == setupStatusExcludedPath {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("ExcludedPaths=%v missing %s", merged.HttpAuth.ExcludedPaths, setupStatusExcludedPath)
	}

	ensureSetupStatusHTTPAuthExclusion(nil)
	ensureSetupStatusHTTPAuthExclusion(merged.HttpAuth)
	count := 0
	for _, p := range merged.HttpAuth.ExcludedPaths {
		if p == setupStatusExcludedPath {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("setup status exclusion count=%d, want 1", count)
	}
}

func TestNormalizeAndMergeAuthConfigRequiresExplicitInternalKeyInProduction(t *testing.T) {
	_, err := NormalizeAndMergeAuthConfig(&AuthConfig{}, t.TempDir(), "production")
	if err == nil {
		t.Fatal("expected production auth.internalKey validation error")
	}
	if !strings.Contains(err.Error(), "auth.internalKey must be explicitly configured") {
		t.Fatalf("unexpected error: %v", err)
	}

	merged, err := NormalizeAndMergeAuthConfig(&AuthConfig{InternalKey: "  prod-secret  "}, t.TempDir(), "production")
	if err != nil {
		t.Fatalf("expected explicit production auth.internalKey to pass, got %v", err)
	}
	if merged.InternalKey != "prod-secret" {
		t.Fatalf("internalKey = %q, want trimmed explicit key", merged.InternalKey)
	}

	_, err = NormalizeAndMergeAuthConfig(&AuthConfig{}, t.TempDir(), "prod")
	if err == nil {
		t.Fatal("expected prod auth.internalKey validation error")
	}
	if !strings.Contains(err.Error(), "auth.internalKey must be explicitly configured") {
		t.Fatalf("unexpected prod alias error: %v", err)
	}
}

func TestRejectLegacyJWTIdentityCacheKeys(t *testing.T) {
	t.Parallel()

	clean := viper.New()
	if err := RejectLegacyJWTIdentityCacheKeys(clean); err != nil {
		t.Fatalf("clean config: %v", err)
	}

	legacy := viper.New()
	legacy.SetConfigType("yaml")
	if err := legacy.ReadConfig(strings.NewReader(`
auth:
  jwt:
    cacheEnabled: true
    cacheSize: 10
    cacheTTL: 5m
`)); err != nil {
		t.Fatalf("ReadConfig: %v", err)
	}
	err := RejectLegacyJWTIdentityCacheKeys(legacy)
	if err == nil {
		t.Fatal("expected legacy key error")
	}
	msg := err.Error()
	for _, needle := range []string{
		"auth.jwt.cacheEnabled",
		"auth.jwt.cacheSize",
		"auth.jwt.cacheTTL",
		"identityCache.enabled",
		"identityCache.size",
		"identityCache.ttl",
	} {
		if !strings.Contains(msg, needle) {
			t.Fatalf("error missing %q: %s", needle, msg)
		}
	}
}

func TestNewDefaultAuthConfigWithChoysumRootRequiresPath(t *testing.T) {
	t.Parallel()

	cfg, err := NewDefaultAuthConfigWithChoysumRoot("  ")
	if err == nil || !strings.Contains(err.Error(), "choysumRoot is required") {
		t.Fatalf("empty root error = %v", err)
	}
	if cfg != nil {
		t.Fatalf("expected nil config on error, got %#v", cfg)
	}
}

func TestNormalizeAndMergeAuthConfigNilUsesDefaults(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	merged, err := NormalizeAndMergeAuthConfig(nil, root, "development")
	if err != nil {
		t.Fatalf("NormalizeAndMergeAuthConfig(nil): %v", err)
	}
	if merged == nil || merged.Type != "jwt" || merged.JWT == nil || merged.HttpAuth == nil {
		t.Fatalf("unexpected merged defaults: %#v", merged)
	}
	if strings.TrimSpace(merged.InternalKey) == "" {
		t.Fatal("expected generated internal key outside production")
	}
}

func TestIsProductionEnvironment(t *testing.T) {
	t.Parallel()

	if !isProductionEnvironment(" Production ") || !isProductionEnvironment("prod") {
		t.Fatal("expected production aliases")
	}
	if isProductionEnvironment("development") || isProductionEnvironment("") {
		t.Fatal("expected non-production")
	}
}
