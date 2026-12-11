// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jwtauth

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"errors"
	"io"
	"os"
	"strings"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/auth/autherrors"
	"github.com/golang-jwt/jwt/v5"
)

func TestCreateTokensRefreshSignFailure(t *testing.T) {
	t.Cleanup(resetJWTAuthCoverageHookDefaults)

	var calls atomic.Int32
	jwtTokenSignedStringFn = func(token *jwt.Token, key interface{}) (string, error) {
		if calls.Add(1) == 2 {
			return "", errors.New("refresh sign boom")
		}
		return token.SignedString(key)
	}

	authn, _, _ := newManualAuthenticator(t, false)
	_, err := authn.CreateTokens(context.Background(), "user-1", nil)
	if err == nil || !autherrors.IsAuthError(err, autherrors.ErrTokenSigningFailed) || !strings.Contains(err.Error(), "failed to sign refresh token") {
		t.Fatalf("refresh sign error = %v", err)
	}
}

func TestFromTokenInvalidAndClaimTypeGuards(t *testing.T) {
	t.Cleanup(resetJWTAuthCoverageHookDefaults)

	jwtParseWithClaimsFn = func(string, jwt.Claims, jwt.Keyfunc, ...jwt.ParserOption) (*jwt.Token, error) {
		return &jwt.Token{Valid: false}, nil
	}
	_, err := FromToken("ignored", func(*jwt.Token) (interface{}, error) { return nil, nil })
	if err == nil || !autherrors.IsAuthError(err, autherrors.ErrInvalidAccessToken) {
		t.Fatalf("invalid token = %v", err)
	}

	jwtParseWithClaimsFn = func(string, jwt.Claims, jwt.Keyfunc, ...jwt.ParserOption) (*jwt.Token, error) {
		return &jwt.Token{Valid: true, Claims: jwt.MapClaims{"sub": "user"}}, nil
	}
	_, err = FromToken("ignored", func(*jwt.Token) (interface{}, error) { return nil, nil })
	if err == nil || !autherrors.IsAuthError(err, autherrors.ErrInvalidTokenClaims) {
		t.Fatalf("wrong claims type = %v", err)
	}
}

func TestIdentityCacheSetEncodeAndDeletePeekErrors(t *testing.T) {
	c := newTestIdentityCache(t, nil)
	badMeta := NewIdentity("user-1", "tid", map[string]interface{}{"bad": make(chan int)}, time.Now().Add(time.Hour), time.Now(), auth.AccessToken, "choysum")
	err := c.set("tok", &cachedIdentity{identity: badMeta, expiry: time.Now().Add(time.Minute)})
	if err == nil {
		t.Fatal("expected encode failure")
	}

	peekErr := &scriptedCache{tokenErr: errors.New("peek boom")}
	if err := (&identityCache{store: peekErr}).delete("tok"); err == nil || err.Error() != "peek boom" {
		t.Fatalf("delete peek error = %v", err)
	}
}

func TestWriteUserIndexLockedMarshalFailure(t *testing.T) {
	t.Cleanup(resetJWTAuthCoverageHookDefaults)

	jsonMarshalUserIndexEntryFn = func(userIndexEntry) ([]byte, error) {
		return nil, errors.New("marshal boom")
	}
	c := newTestIdentityCache(t, nil)
	err := c.writeUserIndexLocked("user-1", []userIndexToken{{
		CacheKey: "k1",
		TokenID:  "t1",
		Expiry:   time.Now().Add(time.Hour),
	}})
	if err == nil || err.Error() != "marshal boom" {
		t.Fatalf("marshal error = %v", err)
	}
}

func TestEnsureDirectoryMkdirExistRace(t *testing.T) {
	t.Cleanup(resetJWTAuthCoverageHookDefaults)

	root := t.TempDir()
	leaf := filepath.Join(root, "nested", "leaf")
	if err := os.MkdirAll(filepath.Dir(leaf), 0o700); err != nil {
		t.Fatal(err)
	}
	osMkdirJWTKeysFn = func(path string, perm os.FileMode) error {
		if path == leaf {
			if err := os.Mkdir(path, perm); err != nil && !os.IsExist(err) {
				return err
			}
			return os.ErrExist
		}
		return os.Mkdir(path, perm)
	}
	if err := ensureDirectory(leaf, 0o700); err != nil {
		t.Fatalf("ensureDirectory with exist mkdir: %v", err)
	}
}

func TestGenerateKeysFailures(t *testing.T) {
	t.Cleanup(resetJWTAuthCoverageHookDefaults)

	cfg := newKeysTestConfig(t)
	provider := &FileKeyProvider{config: cfg}

	rsaGenerateKeyFn = func(io.Reader, int) (*rsa.PrivateKey, error) {
		return nil, errors.New("generate boom")
	}
	if _, _, err := provider.generateKeys(cfg.PrivateKeyFile, cfg.PublicKeyFile); err == nil || !autherrors.IsAuthError(err, autherrors.ErrKeyGenerationFailed) {
		t.Fatalf("generate key error = %v", err)
	}

	resetJWTAuthCoverageHookDefaults()
	key, err := rsa.GenerateKey(rand.Reader, 1024)
	if err != nil {
		t.Fatal(err)
	}
	x509MarshalPKIXPublicKeyFn = func(interface{}) ([]byte, error) {
		return nil, errors.New("marshal boom")
	}
	rsaGenerateKeyFn = func(io.Reader, int) (*rsa.PrivateKey, error) { return key, nil }
	if _, _, err := provider.generateKeys(cfg.PrivateKeyFile, cfg.PublicKeyFile); err == nil || !autherrors.IsAuthError(err, autherrors.ErrKeyGenerationFailed) {
		t.Fatalf("marshal public key error = %v", err)
	}
}