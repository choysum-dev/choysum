// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package revocation

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestRuntimeOptionsNilScopeAndEmptyStoreType(t *testing.T) {
	if got := runtimeOptionsFromScope(nil); got.authJWT != nil {
		t.Fatalf("nil scope jwt = %#v", got.authJWT)
	}
	if got := newRuntimeOptions(scope.AuthRuntimeOptions{}, false); got.authJWT != nil {
		t.Fatalf("missing auth opts jwt = %#v", got.authJWT)
	}
	jwt := &config.JWTConfig{RevokeStore: "memory"}
	if got := newRuntimeOptions(scope.AuthRuntimeOptions{JWT: jwt}, true); got.authJWT != jwt {
		t.Fatalf("explicit jwt = %p, want %p", got.authJWT, jwt)
	}
}

func TestGetDriverWithErrorReturnsFactory(t *testing.T) {
	withDriversSnapshot(t)
	RegisterDriver("lookup", func(scope.Scope) (Store, error) { return fakeStore{}, nil })
	factory, err := GetDriverWithError("lookup")
	if err != nil || factory == nil {
		t.Fatalf("GetDriverWithError = (%v, %v)", factory, err)
	}
	store, err := factory(nil)
	if err != nil || store == nil {
		t.Fatalf("factory = (%v, %v)", store, err)
	}
	if _, ok := store.(fakeStore); !ok {
		t.Fatalf("store type = %T", store)
	}
}

func TestNewStoreDefaultsBlankDriverToMemory(t *testing.T) {
	withDriversSnapshot(t)
	var gotScope scope.Scope
	RegisterDriver("memory", func(runtimeScope scope.Scope) (Store, error) {
		gotScope = runtimeScope
		return fakeStore{}, nil
	})
	runtimeScope := newRevocationScope()
	runtimeScope.cfg.Auth.JWT.RevokeStore = ""
	store, err := NewStore(runtimeScope)
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := store.(fakeStore); !ok {
		t.Fatalf("store = %T", store)
	}
	if gotScope != runtimeScope {
		t.Fatalf("factory scope = %#v, want the supplied scope", gotScope)
	}
}
