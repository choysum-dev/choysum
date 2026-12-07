// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package authoptions

import (
	"strings"
	"testing"
)

func TestNormalizeAndMergeAuthConfigFillsTypeJWTHttpAndPolicy(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	cfg := &AuthConfig{
		Type: "  ",
		JWT: &JWTConfig{
			RevokeStore: "database",
		},
		GrpcEntryPolicy: map[string]*EntryMethodConfig{
			"custom.Method": {SkipAuthentication: true},
		},
		InternalKey: "keep-me",
	}

	merged, err := NormalizeAndMergeAuthConfig(cfg, root, "development")
	if err != nil {
		t.Fatalf("NormalizeAndMergeAuthConfig: %v", err)
	}
	if merged.Type != "jwt" {
		t.Fatalf("Type = %q, want jwt", merged.Type)
	}
	if merged.JWT == nil || merged.JWT.IdentityCache == nil {
		t.Fatalf("JWT identity cache must be filled from defaults: %#v", merged.JWT)
	}
	if merged.HttpAuth == nil {
		t.Fatal("HttpAuth must be filled from defaults")
	}
	if merged.InternalKey != "keep-me" {
		t.Fatalf("InternalKey = %q", merged.InternalKey)
	}
	if _, ok := merged.GrpcEntryPolicy["custom.Method"]; !ok {
		t.Fatalf("custom policy missing: %#v", merged.GrpcEntryPolicy)
	}
	if len(merged.GrpcEntryPolicy) < 2 {
		t.Fatalf("default grpc policies should be merged in, got %#v", merged.GrpcEntryPolicy)
	}
	foundSetup := false
	for _, p := range merged.HttpAuth.ExcludedPaths {
		if p == setupStatusExcludedPath {
			foundSetup = true
			break
		}
	}
	if !foundSetup {
		t.Fatalf("setup status exclusion missing: %#v", merged.HttpAuth.ExcludedPaths)
	}
}

func TestNormalizeAndMergeAuthConfigBadRoot(t *testing.T) {
	t.Parallel()
	_, err := NormalizeAndMergeAuthConfig(&AuthConfig{InternalKey: "k"}, "  ", "development")
	if err == nil || !strings.Contains(err.Error(), "choysumRoot is required") {
		t.Fatalf("bad root = %v", err)
	}
}
