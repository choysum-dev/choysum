// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jwtauth

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth/autherrors"
)

func TestNewMemoryIdentityCacheStore(t *testing.T) {
	t.Run("creates in-memory store from scope config", func(t *testing.T) {
		runtimeScope := newFakeScope()
		runtimeScope.cfg.Auth.JWT.IdentityCache.Size = 16
		store, err := newMemoryIdentityCacheStore(runtimeScope)
		if err != nil {
			t.Fatalf("newMemoryIdentityCacheStore: %v", err)
		}
		if store == nil {
			t.Fatal("expected cache store")
		}
		if err := store.Close(); err != nil {
			t.Fatalf("Close: %v", err)
		}
	})

	t.Run("rejects missing identity cache config", func(t *testing.T) {
		runtimeScope := newFakeScope()
		runtimeScope.cfg.Auth.JWT.IdentityCache = nil
		_, err := newMemoryIdentityCacheStore(runtimeScope)
		if err == nil || !autherrors.IsAuthError(err, autherrors.ErrMissingConfiguration) {
			t.Fatalf("expected missing configuration error, got %v", err)
		}
		if !strings.Contains(err.Error(), "JWT identity cache config is missing") {
			t.Fatalf("unexpected error text: %v", err)
		}
	})
}