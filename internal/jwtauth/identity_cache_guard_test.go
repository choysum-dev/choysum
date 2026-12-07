// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jwtauth

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/auth/autherrors"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type scriptedCache struct {
	token    []byte
	tokenErr error
	index    []byte
	indexErr error
	setErr   error
	delErr   error
	closeErr error
	sets     int
	dels     int
}

func (s *scriptedCache) Get(_ context.Context, namespace, _ string) ([]byte, bool, error) {
	switch namespace {
	case jwtAccessIdentityNamespace:
		if s.tokenErr != nil {
			return nil, false, s.tokenErr
		}
		if s.token == nil {
			return nil, false, nil
		}
		return s.token, true, nil
	case jwtUserIndexNamespace:
		if s.indexErr != nil {
			return nil, false, s.indexErr
		}
		if s.index == nil {
			return nil, false, nil
		}
		return s.index, true, nil
	default:
		return nil, false, nil
	}
}

func (s *scriptedCache) Set(context.Context, string, string, []byte, time.Duration) error {
	s.sets++
	return s.setErr
}

func (s *scriptedCache) Delete(context.Context, string, string) error {
	s.dels++
	return s.delErr
}

func (s *scriptedCache) Close() error { return s.closeErr }

func TestNewIdentityCacheConfigGuards(t *testing.T) {
	missing := newFakeScope()
	missing.cfg.Auth.JWT = nil
	if _, err := newIdentityCache(missing); err == nil || !autherrors.IsAuthError(err, autherrors.ErrMissingConfiguration) {
		t.Fatalf("nil jwt = %v", err)
	}

	noCache := newFakeScope()
	noCache.cfg.Auth.JWT.IdentityCache = nil
	if _, err := newIdentityCache(noCache); err == nil || !autherrors.IsAuthError(err, autherrors.ErrMissingConfiguration) {
		t.Fatalf("nil identity cache = %v", err)
	}

	blank := newFakeScope()
	blank.cfg.Auth.JWT.IdentityCache.Backend = "   "
	cache, err := newIdentityCache(blank)
	if err != nil || cache == nil || cache.store == nil {
		t.Fatalf("blank backend = (%v, %v)", cache, err)
	}
}

func TestIdentityCacheStoreErrors(t *testing.T) {
	authn, _, _ := newManualAuthenticator(t, true)
	readErr := &scriptedCache{tokenErr: errors.New("read boom")}
	authn.cache = &identityCache{store: readErr}
	if got := authn.getFromCache("tok"); got != nil {
		t.Fatalf("getFromCache = %#v", got)
	}

	past := &scriptedCache{}
	authn.cache = &identityCache{store: past}
	expired := NewIdentity("user-1", "tid", nil, time.Now().Add(-time.Second), time.Now().Add(-time.Minute), auth.AccessToken, "choysum")
	authn.addToCache("tok", expired)
	if past.sets != 0 {
		t.Fatalf("expired identity set calls = %d", past.sets)
	}

	setFail := &scriptedCache{setErr: errors.New("set boom")}
	authn.cache = &identityCache{store: setFail}
	live := NewIdentity("user-1", "tid", nil, time.Now().Add(time.Hour), time.Now(), auth.AccessToken, "choysum")
	authn.addToCache("tok", live)
	if setFail.sets != 1 {
		t.Fatalf("set calls = %d", setFail.sets)
	}

	delFail := &scriptedCache{delErr: errors.New("delete boom")}
	authn.cache = &identityCache{store: delFail}
	authn.removeFromCache("tok")
	if delFail.dels != 1 {
		t.Fatalf("delete calls = %d", delFail.dels)
	}

	indexErr := &scriptedCache{indexErr: errors.New("index boom")}
	authn.cache = &identityCache{store: indexErr}
	authn.clearUserCache("user-1", "")
	if indexErr.dels != 0 {
		t.Fatalf("index read error deleted %d tokens", indexErr.dels)
	}

	blob, err := encodeCachedIdentity(&cachedIdentity{
		identity:  live,
		expiry:    live.expiresAt,
		cacheTime: time.Now(),
	})
	if err != nil {
		t.Fatal(err)
	}
	index := userIndexEntry{Tokens: []userIndexToken{{
		CacheKey: "tok",
		TokenID:  "tid",
		Expiry:   time.Now().Add(time.Hour),
	}}}
	indexBytes, err := json.Marshal(index)
	if err != nil {
		t.Fatal(err)
	}
	afterDelete := &scriptedCache{token: blob, indexErr: errors.New("index boom")}
	if err := (&identityCache{store: afterDelete}).delete("tok"); err == nil || err.Error() != "index boom" {
		t.Fatalf("delete index error = %v", err)
	}
	userDelete := &scriptedCache{index: indexBytes, delErr: errors.New("delete boom")}
	if err := (&identityCache{store: userDelete}).deleteUserTokens("user-1", ""); err == nil || err.Error() != "delete boom" {
		t.Fatalf("deleteUserTokens = %v", err)
	}
}

func TestRuntimeOptionsNilAndExplicitJWT(t *testing.T) {
	if got := runtimeOptionsFromScope(nil); got.authJWT != nil {
		t.Fatalf("nil scope jwt = %#v", got.authJWT)
	}
	if got := newRuntimeOptions(scope.AuthRuntimeOptions{}, false); got.authJWT != nil {
		t.Fatalf("missing auth opts jwt = %#v", got.authJWT)
	}
	jwt := newFakeScope().cfg.Auth.JWT
	got := newRuntimeOptions(scope.AuthRuntimeOptions{JWT: jwt}, true)
	if got.authJWT != jwt {
		t.Fatalf("explicit jwt = %p, want %p", got.authJWT, jwt)
	}
	fromScope := runtimeOptionsFromScope(newFakeScope())
	if fromScope.authJWT == nil || fromScope.authJWT.RevokeStore != "memory" {
		t.Fatalf("scope jwt = %#v", fromScope.authJWT)
	}
}
