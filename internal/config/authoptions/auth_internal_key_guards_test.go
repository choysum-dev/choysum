// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package authoptions

import (
	"errors"
	"strings"
	"sync"
	"testing"
)

func resetProcessFallbackInternalKey(t *testing.T) {
	t.Helper()
	processFallbackInternalKeyOnce = sync.Once{}
	processFallbackInternalKey = ""
	processFallbackInternalKeyErr = nil
}

func TestFallbackInternalKeyForProcessRandFailure(t *testing.T) {
	resetProcessFallbackInternalKey(t)
	prev := authRandRead
	authRandRead = func([]byte) (int, error) { return 0, errors.New("rand failed") }
	t.Cleanup(func() {
		authRandRead = prev
		resetProcessFallbackInternalKey(t)
	})

	if _, err := fallbackInternalKeyForProcess(); err == nil || !strings.Contains(err.Error(), "rand failed") {
		t.Fatalf("fallbackInternalKeyForProcess() = %v", err)
	}
}

func TestNormalizeAndMergeAuthConfigRandFailure(t *testing.T) {
	resetProcessFallbackInternalKey(t)
	prev := authRandRead
	authRandRead = func([]byte) (int, error) { return 0, errors.New("rand failed") }
	t.Cleanup(func() {
		authRandRead = prev
		resetProcessFallbackInternalKey(t)
	})

	_, err := NormalizeAndMergeAuthConfig(&AuthConfig{}, t.TempDir(), "development")
	if err == nil || !strings.Contains(err.Error(), "generate development auth.internalKey fallback") {
		t.Fatalf("NormalizeAndMergeAuthConfig(rand failure) = %v", err)
	}
}

func TestNormalizeAndMergeAuthConfigCopiesDefaultsForNilJWTAndHttpAuth(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	cfg := &AuthConfig{InternalKey: "explicit"}
	merged, err := NormalizeAndMergeAuthConfig(cfg, root, "development")
	if err != nil {
		t.Fatalf("NormalizeAndMergeAuthConfig() = %v", err)
	}
	if merged.JWT == nil || merged.HttpAuth == nil {
		t.Fatalf("expected JWT/HttpAuth backfill, got JWT=%#v HttpAuth=%#v", merged.JWT, merged.HttpAuth)
	}
	if merged.Type != "jwt" {
		t.Fatalf("Type = %q, want jwt", merged.Type)
	}
}