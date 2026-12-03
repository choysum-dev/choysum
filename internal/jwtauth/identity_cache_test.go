// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jwtauth

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/defaultcache"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/cache"
)

type faultInjectingCache struct {
	inner            cache.Cache
	failSetNamespace string
	failSetErr       error
}

func (c *faultInjectingCache) Get(ctx context.Context, namespace, key string) ([]byte, bool, error) {
	return c.inner.Get(ctx, namespace, key)
}

func (c *faultInjectingCache) Set(ctx context.Context, namespace, key string, value []byte, ttl time.Duration) error {
	if c.failSetNamespace != "" && namespace == c.failSetNamespace && c.failSetErr != nil {
		return c.failSetErr
	}
	return c.inner.Set(ctx, namespace, key, value, ttl)
}

func (c *faultInjectingCache) Delete(ctx context.Context, namespace, key string) error {
	return c.inner.Delete(ctx, namespace, key)
}

func (c *faultInjectingCache) Close() error {
	return c.inner.Close()
}

func newTestIdentityCache(t *testing.T, store cache.Cache) *identityCache {
	t.Helper()
	if store == nil {
		var err error
		store, err = defaultcache.NewInMemory(defaultcache.Options{MaxEntries: 64})
		if err != nil {
			t.Fatalf("NewInMemory: %v", err)
		}
	}
	return &identityCache{store: store}
}

func testCachedIdentity(userID, tokenID string, cacheExpiry time.Time) *cachedIdentity {
	now := time.Now()
	return &cachedIdentity{
		identity:  NewIdentity(userID, tokenID, map[string]interface{}{"k": "v"}, now.Add(time.Hour), now, auth.AccessToken, "choysum"),
		expiry:    cacheExpiry,
		cacheTime: now,
	}
}

func TestIdentityCachePeekSetDelete(t *testing.T) {
	t.Run("peek evicts corrupt payload", func(t *testing.T) {
		c := newTestIdentityCache(t, nil)
		if err := c.store.Set(context.Background(), jwtAccessIdentityNamespace, "bad-json", []byte("{"), time.Minute); err != nil {
			t.Fatalf("seed corrupt cache entry: %v", err)
		}
		_, found, err := c.peek("bad-json")
		if err == nil || found {
			t.Fatalf("expected decode error without cache hit, got found=%v err=%v", found, err)
		}
		_, stillThere, _ := c.store.Get(context.Background(), jwtAccessIdentityNamespace, "bad-json")
		if stillThere {
			t.Fatal("expected corrupt cache entry to be deleted")
		}
	})

	t.Run("set no-op for nil payload", func(t *testing.T) {
		c := newTestIdentityCache(t, nil)
		if err := c.set("token-nil", nil); err != nil {
			t.Fatalf("set nil: %v", err)
		}
		if err := c.set("token-nil", &cachedIdentity{}); err != nil {
			t.Fatalf("set missing identity: %v", err)
		}
	})

	t.Run("set rejects non-positive ttl", func(t *testing.T) {
		c := newTestIdentityCache(t, nil)
		err := c.set("token-expired", testCachedIdentity("user-1", "tok-1", time.Now().Add(-time.Second)))
		if !errors.Is(err, cache.ErrInvalidTTL) {
			t.Fatalf("expected invalid ttl, got %v", err)
		}
	})

	t.Run("set get delete maintains user index", func(t *testing.T) {
		c := newTestIdentityCache(t, nil)
		token := "access-token-a"
		cached := testCachedIdentity("user-index", "tid-a", time.Now().Add(10*time.Minute))
		if err := c.set(token, cached); err != nil {
			t.Fatalf("set: %v", err)
		}
		got, found, err := c.peek(token)
		if err != nil || !found || got.identity.GetTokenID() != "tid-a" {
			t.Fatalf("peek after set: found=%v err=%v identity=%#v", found, err, got)
		}
		gotGet, err := c.get(token)
		if err != nil || gotGet == nil || gotGet.identity.GetTokenID() != "tid-a" {
			t.Fatalf("get: err=%v identity=%#v", err, gotGet)
		}
		refs, err := c.loadUserIndexLocked("user-index")
		if err != nil || len(refs) != 1 || refs[0].CacheKey != token {
			t.Fatalf("user index after set: refs=%#v err=%v", refs, err)
		}
		if err := c.delete(token); err != nil {
			t.Fatalf("delete: %v", err)
		}
		_, found, err = c.peek(token)
		if err != nil || found {
			t.Fatalf("expected token removed after delete, found=%v err=%v", found, err)
		}
		refs, err = c.loadUserIndexLocked("user-index")
		if err != nil {
			t.Fatalf("load user index after delete: %v", err)
		}
		if len(refs) != 0 {
			t.Fatalf("expected empty user index, got %#v", refs)
		}
	})

	t.Run("delete tolerates missing entry", func(t *testing.T) {
		c := newTestIdentityCache(t, nil)
		if err := c.delete("missing-token"); err != nil {
			t.Fatalf("delete missing: %v", err)
		}
	})

	t.Run("set rolls back identity when user index write fails", func(t *testing.T) {
		inner, err := defaultcache.NewInMemory(defaultcache.Options{MaxEntries: 64})
		if err != nil {
			t.Fatalf("NewInMemory: %v", err)
		}
		store := &faultInjectingCache{
			inner:            inner,
			failSetNamespace: jwtUserIndexNamespace,
			failSetErr:       errors.New("index write failed"),
		}
		c := newTestIdentityCache(t, store)
		token := "rollback-token"
		if err := c.set(token, testCachedIdentity("user-rb", "tid-rb", time.Now().Add(time.Minute))); err == nil {
			t.Fatal("expected user index failure")
		}
		_, found, _ := c.store.Get(context.Background(), jwtAccessIdentityNamespace, token)
		if found {
			t.Fatal("expected identity entry rolled back")
		}
	})

	t.Run("set rolls back when user index is corrupt", func(t *testing.T) {
		c := newTestIdentityCache(t, nil)
		if err := c.store.Set(context.Background(), jwtUserIndexNamespace, "user-bad", []byte("not-json"), time.Hour); err != nil {
			t.Fatalf("seed corrupt user index: %v", err)
		}
		token := "token-bad-index"
		err := c.set(token, testCachedIdentity("user-bad", "tid-bad", time.Now().Add(time.Minute)))
		if err == nil {
			t.Fatal("expected load user index error")
		}
		_, found, _ := c.store.Get(context.Background(), jwtAccessIdentityNamespace, token)
		if found {
			t.Fatal("expected rolled back identity after corrupt user index")
		}
	})
}

func TestIdentityCacheUserIndexHelpers(t *testing.T) {
	t.Run("loadUserIndexLocked filters invalid references", func(t *testing.T) {
		c := newTestIdentityCache(t, nil)
		now := time.Now()
		payload, err := json.Marshal(userIndexEntry{Tokens: []userIndexToken{
			{CacheKey: "", TokenID: "skip-empty-key", Expiry: now.Add(time.Hour)},
			{CacheKey: "k1", TokenID: "", Expiry: now.Add(time.Hour)},
			{CacheKey: "k2", TokenID: "t2", Expiry: now.Add(-time.Second)},
			{CacheKey: "k3", TokenID: "t3", Expiry: now.Add(time.Hour)},
		}})
		if err != nil {
			t.Fatalf("marshal index: %v", err)
		}
		if err := c.store.Set(context.Background(), jwtUserIndexNamespace, "user-filter", payload, time.Hour); err != nil {
			t.Fatalf("seed index: %v", err)
		}
		refs, err := c.loadUserIndexLocked("user-filter")
		if err != nil || len(refs) != 1 || refs[0].TokenID != "t3" {
			t.Fatalf("filtered refs = %#v, err=%v", refs, err)
		}
	})

	t.Run("loadUserIndexLocked evicts corrupt index", func(t *testing.T) {
		c := newTestIdentityCache(t, nil)
		if err := c.store.Set(context.Background(), jwtUserIndexNamespace, "user-corrupt", []byte("{"), time.Hour); err != nil {
			t.Fatalf("seed corrupt index: %v", err)
		}
		_, err := c.loadUserIndexLocked("user-corrupt")
		if err == nil {
			t.Fatal("expected corrupt index error")
		}
		_, found, _ := c.store.Get(context.Background(), jwtUserIndexNamespace, "user-corrupt")
		if found {
			t.Fatal("expected corrupt user index deleted")
		}
	})

	t.Run("writeUserIndexLocked deletes empty index", func(t *testing.T) {
		c := newTestIdentityCache(t, nil)
		now := time.Now()
		if err := c.writeUserIndexLocked("user-empty", []userIndexToken{
			{CacheKey: "k", TokenID: "t", Expiry: now.Add(-time.Minute)},
		}); err != nil {
			t.Fatalf("write empty index: %v", err)
		}
		_, found, _ := c.store.Get(context.Background(), jwtUserIndexNamespace, "user-empty")
		if found {
			t.Fatal("expected user index namespace entry removed")
		}
	})

	t.Run("upsert replaces by token id", func(t *testing.T) {
		now := time.Now()
		refs := []userIndexToken{{CacheKey: "k-old", TokenID: "same", Expiry: now.Add(time.Hour)}}
		next := userIndexToken{CacheKey: "k-new", TokenID: "same", Expiry: now.Add(2 * time.Hour)}
		out := upsertUserIndexToken(refs, next)
		if len(out) != 1 || out[0].CacheKey != "k-new" {
			t.Fatalf("upsert by token id = %#v", out)
		}
	})

	t.Run("removeUserIndexToken drops token id matches", func(t *testing.T) {
		now := time.Now()
		refs := []userIndexToken{
			{CacheKey: "k1", TokenID: "keep", Expiry: now.Add(time.Hour)},
			{CacheKey: "k2", TokenID: "drop", Expiry: now.Add(time.Hour)},
		}
		out := removeUserIndexToken(refs, "missing-key", "drop")
		if len(out) != 1 || out[0].TokenID != "keep" {
			t.Fatalf("remove by token id = %#v", out)
		}
	})

	t.Run("decodeCachedIdentity rejects invalid json", func(t *testing.T) {
		if _, err := decodeCachedIdentity([]byte("[]")); err == nil {
			t.Fatal("expected decode error")
		}
	})
}

func TestIdentityCacheDeleteUserTokens(t *testing.T) {
	c := newTestIdentityCache(t, nil)
	keep := testCachedIdentity("user-del", "keep", time.Now().Add(time.Minute))
	drop := testCachedIdentity("user-del", "drop", time.Now().Add(time.Minute))
	if err := c.set("token-keep", keep); err != nil {
		t.Fatalf("set keep: %v", err)
	}
	if err := c.set("token-drop", drop); err != nil {
		t.Fatalf("set drop: %v", err)
	}
	if err := c.deleteUserTokens("user-del", "keep"); err != nil {
		t.Fatalf("deleteUserTokens: %v", err)
	}
	if _, found, _ := c.peek("token-keep"); !found {
		t.Fatal("expected except token to remain")
	}
	if _, found, _ := c.peek("token-drop"); found {
		t.Fatal("expected dropped token removed")
	}
}