// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package authoptions

import (
	"strings"
	"testing"

	"github.com/spf13/viper"
)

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
