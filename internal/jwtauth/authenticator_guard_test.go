// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jwtauth

import (
	"context"
	"crypto/rsa"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/auth/autherrors"
	"github.com/golang-jwt/jwt/v5"
)

type recordingRevokeStore struct {
	fakeRevokeStore
	expires time.Time
}

func (s *recordingRevokeStore) RevokeToken(ctx context.Context, tokenID string, userID string, tokenType auth.TokenType, expiresAt time.Time, reason string) error {
	s.expires = expiresAt
	return s.fakeRevokeStore.RevokeToken(ctx, tokenID, userID, tokenType, expiresAt, reason)
}

func TestCreateTokensSigningGuards(t *testing.T) {
	authn, _, _ := newManualAuthenticator(t, false)
	authn.keyProvider = &fakeKeyProvider{privateErr: errors.New("no key")}
	if _, err := authn.CreateTokens(context.Background(), "user-1", nil); err == nil || !autherrors.IsAuthError(err, autherrors.ErrTokenSigningFailed) || !strings.Contains(err.Error(), "failed to get private key") {
		t.Fatalf("private key error = %v", err)
	}

	authn.keyProvider = &fakeKeyProvider{privateKey: &rsa.PrivateKey{}}
	if _, err := authn.CreateTokens(context.Background(), "user-1", nil); err == nil || !autherrors.IsAuthError(err, autherrors.ErrTokenSigningFailed) || !strings.Contains(err.Error(), "failed to sign access token") {
		t.Fatalf("access sign error = %v", err)
	}
	if _, _, err := authn.CreateAccessTokenWithTTL(context.Background(), "user-1", nil, time.Minute); err == nil || !autherrors.IsAuthError(err, autherrors.ErrTokenSigningFailed) || !strings.Contains(err.Error(), "failed to sign access token") {
		t.Fatalf("ttl sign error = %v", err)
	}
}

func TestRefreshTokensReturnsValidateError(t *testing.T) {
	authn, _, _ := newManualAuthenticator(t, false)
	_, err := authn.RefreshTokens(context.Background(), "not-a-token", nil)
	if err == nil || !autherrors.IsAuthError(err, autherrors.ErrInvalidAccessToken) || !strings.Contains(err.Error(), "token format is invalid") {
		t.Fatalf("refresh error = %v", err)
	}
}

func unsignedToken(t *testing.T, claims jwt.MapClaims) string {
	t.Helper()
	token := jwt.NewWithClaims(jwt.SigningMethodNone, claims)
	raw, err := token.SignedString(jwt.UnsafeAllowNoneSignatureType)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestRevokeTokenClaimGuards(t *testing.T) {
	authn, _, _ := newManualAuthenticator(t, false)
	if err := authn.RevokeToken(context.Background(), unsignedToken(t, jwt.MapClaims{"sub": "user-1"}), "why"); err == nil || !autherrors.IsAuthError(err, autherrors.ErrInvalidTokenID) || !strings.Contains(err.Error(), "token ID is empty") {
		t.Fatalf("empty jti = %v", err)
	}

	store := &recordingRevokeStore{}
	authn.revokeStore = store
	before := time.Now()
	raw := unsignedToken(t, jwt.MapClaims{"sub": "user-1", "jti": "tid-1"})
	if err := authn.RevokeToken(context.Background(), raw, "manual"); err != nil {
		t.Fatal(err)
	}
	if store.lastTokenID != "tid-1" || store.lastUserID != "user-1" || store.lastTokenType != auth.AccessToken || store.lastReason != "manual" {
		t.Fatalf("revoke record = id %q user %q type %q reason %q", store.lastTokenID, store.lastUserID, store.lastTokenType, store.lastReason)
	}
	until := store.expires.Sub(before)
	if until < 29*24*time.Hour || until > 31*24*time.Hour {
		t.Fatalf("missing exp fallback = %s", until)
	}

	exp := time.Now().Add(2 * time.Hour).UTC().Truncate(time.Second)
	store.expires = time.Time{}
	raw = unsignedToken(t, jwt.MapClaims{"sub": "user-1", "jti": "tid-exp", "exp": exp.Unix()})
	if err := authn.RevokeToken(context.Background(), raw, "manual"); err != nil {
		t.Fatal(err)
	}
	if store.lastTokenID != "tid-exp" || !store.expires.Equal(exp) {
		t.Fatalf("explicit exp id=%q expires=%s want %s", store.lastTokenID, store.expires, exp)
	}
}

func TestAuthenticatorCloseReportsCacheError(t *testing.T) {
	authn, _, _ := newManualAuthenticator(t, false)
	authn.cache = &identityCache{store: &scriptedCache{closeErr: errors.New("close boom")}}
	err := authn.Close()
	if err == nil || !strings.Contains(err.Error(), "failed to close identity cache") || !strings.Contains(err.Error(), "close boom") {
		t.Fatalf("close error = %v", err)
	}
}
