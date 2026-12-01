// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsbridge

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/buke/quickjs-go"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/jsengine/quickjsengine"
)

type bridgeTestIdentity struct {
	userID   string
	tokenID  string
	metadata map[string]interface{}
	valid    bool
}

func (i bridgeTestIdentity) GetUserID() string                   { return i.userID }
func (i bridgeTestIdentity) GetTokenID() string                  { return i.tokenID }
func (i bridgeTestIdentity) GetMetadata() map[string]interface{} { return i.metadata }
func (i bridgeTestIdentity) IsValid() bool                       { return i.valid }

type bridgeTestAuthenticator struct {
	createErr           error
	refreshErr          error
	revokeErr           error
	revokeAllErr        error
	validateErr         error
	lastCreateUID       string
	lastCreateMeta      map[string]interface{}
	lastRefreshTok      string
	lastRefreshMeta     map[string]interface{}
	lastRevokeTok       string
	lastRevokeReason    string
	lastRevokeAllUID    string
	lastExceptID        string
	lastRevokeAllReason string
	lastValidateTok     string
	lastValidateType    auth.TokenType
	lastCheckRevoked    bool
	revokeAllCount      int
	identity            auth.Identity
}

func (a *bridgeTestAuthenticator) CreateTokens(_ context.Context, userID string, metadata map[string]interface{}) (*auth.TokenPair, error) {
	a.lastCreateUID = userID
	a.lastCreateMeta = metadata
	if a.createErr != nil {
		return nil, a.createErr
	}
	return &auth.TokenPair{
		AccessToken:      "access-" + userID,
		RefreshToken:     "refresh-" + userID,
		ExpiresAt:        100,
		RefreshExpiresAt: 200,
	}, nil
}

func (a *bridgeTestAuthenticator) RefreshTokens(_ context.Context, refreshToken string, metadata map[string]interface{}) (*auth.TokenPair, error) {
	a.lastRefreshTok = refreshToken
	a.lastRefreshMeta = metadata
	if a.refreshErr != nil {
		return nil, a.refreshErr
	}
	return &auth.TokenPair{
		AccessToken:      "access-new",
		RefreshToken:     "refresh-new",
		ExpiresAt:        110,
		RefreshExpiresAt: 210,
	}, nil
}

func (a *bridgeTestAuthenticator) RevokeToken(_ context.Context, token string, reason string) error {
	a.lastRevokeTok = token
	a.lastRevokeReason = reason
	return a.revokeErr
}

func (a *bridgeTestAuthenticator) RevokeAllUserTokens(_ context.Context, userID string, exceptTokenID string, reason string) (int, error) {
	a.lastRevokeAllUID = userID
	a.lastExceptID = exceptTokenID
	a.lastRevokeAllReason = reason
	if a.revokeAllErr != nil {
		return 0, a.revokeAllErr
	}
	if a.revokeAllCount != 0 {
		return a.revokeAllCount, nil
	}
	return 3, nil
}

func (a *bridgeTestAuthenticator) ValidateToken(_ context.Context, token string, tokenType auth.TokenType, checkRevoked bool) (auth.Identity, error) {
	a.lastValidateTok = token
	a.lastValidateType = tokenType
	a.lastCheckRevoked = checkRevoked
	if a.validateErr != nil {
		return nil, a.validateErr
	}
	if a.identity != nil {
		return a.identity, nil
	}
	return bridgeTestIdentity{
		userID:   "user-1",
		tokenID:  "tok-1",
		metadata: map[string]interface{}{"role": "admin"},
		valid:    true,
	}, nil
}

func (a *bridgeTestAuthenticator) Close() error { return nil }

func TestWithAuthNilIsNoop(t *testing.T) {
	engine := newTestQuickjsEngine(t, WithAuth(nil))
	if evalBool(t, engine, `typeof globalThis.$choysum !== "undefined" && typeof globalThis.$choysum.auth !== "undefined"`) {
		t.Fatal("WithAuth(nil) should not install $choysum.auth")
	}
}

func TestAuthJSHelpersNilAuthenticatorAndExecCtx(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	ctx := engine.Ctx
	authn := &bridgeTestAuthenticator{}

	// Nil authenticator: each helper throws "auth service is not enabled".
	for _, fn := range []func() *quickjs.Value{
		func() *quickjs.Value { return jsCreateTokens(ctx, nil, nil, context.Background(), nil) },
		func() *quickjs.Value { return jsRefreshTokens(ctx, nil, nil, context.Background(), nil) },
		func() *quickjs.Value { return jsRevokeToken(ctx, nil, nil, context.Background(), nil) },
		func() *quickjs.Value { return jsRevokeAllUserTokens(ctx, nil, nil, context.Background(), nil) },
		func() *quickjs.Value { return jsValidateToken(ctx, nil, nil, context.Background(), nil) },
	} {
		ret := fn()
		defer ret.Free()
		if !ret.IsException() {
			t.Fatal("expected exception for nil authenticator")
		}
		err := ctx.Exception()
		if err == nil || !strings.Contains(err.Error(), "auth service is not enabled") {
			t.Fatalf("nil authenticator exception = %v", err)
		}
	}

	// Nil execCtx falls back to Background while still invoking the authenticator.
	userArg := ctx.String("u-nil-ctx")
	defer userArg.Free()
	ret := jsCreateTokens(ctx, nil, []*quickjs.Value{userArg}, nil, authn)
	defer ret.Free()
	if ret.IsException() {
		t.Fatalf("createTokens(nil execCtx): %v", ctx.Exception())
	}
	if authn.lastCreateUID != "u-nil-ctx" {
		t.Fatalf("createTokens nil execCtx uid = %q", authn.lastCreateUID)
	}

	rtArg := ctx.String("rt-nil-ctx")
	defer rtArg.Free()
	ret = jsRefreshTokens(ctx, nil, []*quickjs.Value{rtArg}, nil, authn)
	defer ret.Free()
	if ret.IsException() {
		t.Fatalf("refreshTokens(nil execCtx): %v", ctx.Exception())
	}
	if authn.lastRefreshTok != "rt-nil-ctx" {
		t.Fatalf("refreshTokens nil execCtx tok = %q", authn.lastRefreshTok)
	}

	tokArg := ctx.String("tok-nil-ctx")
	defer tokArg.Free()
	ret = jsRevokeToken(ctx, nil, []*quickjs.Value{tokArg}, nil, authn)
	defer ret.Free()
	if ret.IsException() {
		t.Fatalf("revokeToken(nil execCtx): %v", ctx.Exception())
	}
	if authn.lastRevokeTok != "tok-nil-ctx" {
		t.Fatalf("revokeToken nil execCtx tok = %q", authn.lastRevokeTok)
	}

	ret = jsRevokeAllUserTokens(ctx, nil, []*quickjs.Value{userArg}, nil, authn)
	defer ret.Free()
	if ret.IsException() {
		t.Fatalf("revokeAllUserTokens(nil execCtx): %v", ctx.Exception())
	}
	if authn.lastRevokeAllUID != "u-nil-ctx" {
		t.Fatalf("revokeAllUserTokens nil execCtx uid = %q", authn.lastRevokeAllUID)
	}

	typeArg := ctx.String("access")
	defer typeArg.Free()
	ret = jsValidateToken(ctx, nil, []*quickjs.Value{tokArg, typeArg}, nil, authn)
	defer ret.Free()
	if ret.IsException() {
		t.Fatalf("validateToken(nil execCtx): %v", ctx.Exception())
	}
	if authn.lastValidateTok != "tok-nil-ctx" || authn.lastValidateType != auth.AccessToken {
		t.Fatalf("validateToken nil execCtx tok=%q type=%q", authn.lastValidateTok, authn.lastValidateType)
	}
}

func TestWithAuthCreateRefreshRevokeValidate(t *testing.T) {
	authn := &bridgeTestAuthenticator{}
	engine := newTestQuickjsEngine(t, quickjsengine.WithXid(), WithAuth(authn))

	if !evalBool(t, engine, `$choysum.auth.enabled === true`) {
		t.Fatal("expected auth.enabled")
	}

	access := evalString(t, engine, `$choysum.auth.createTokens("u1", {tenant: "acme"}).accessToken`)
	if access != "access-u1" {
		t.Fatalf("createTokens access = %q", access)
	}
	if authn.lastCreateUID != "u1" || authn.lastCreateMeta["tenant"] != "acme" {
		t.Fatalf("createTokens args = uid=%q meta=%#v", authn.lastCreateUID, authn.lastCreateMeta)
	}
	expires := evalInt64(t, engine, `$choysum.auth.createTokens("u1").expiresAt`)
	if expires != 100 || authn.lastCreateUID != "u1" || len(authn.lastCreateMeta) != 0 {
		t.Fatalf("expiresAt = %d uid=%q meta=%#v", expires, authn.lastCreateUID, authn.lastCreateMeta)
	}
	refreshExp := evalInt64(t, engine, `$choysum.auth.createTokens("u1").refreshExpiresAt`)
	if refreshExp != 200 || authn.lastCreateUID != "u1" || len(authn.lastCreateMeta) != 0 {
		t.Fatalf("refreshExpiresAt = %d uid=%q meta=%#v", refreshExp, authn.lastCreateUID, authn.lastCreateMeta)
	}

	// null/undefined metadata should skip unmarshal and yield empty metadata.
	_ = evalString(t, engine, `$choysum.auth.createTokens("u2", null).accessToken`)
	if authn.lastCreateUID != "u2" || len(authn.lastCreateMeta) != 0 {
		t.Fatalf("createTokens(null meta) uid=%q meta=%#v", authn.lastCreateUID, authn.lastCreateMeta)
	}
	_ = evalString(t, engine, `$choysum.auth.createTokens("u3", undefined).accessToken`)
	if authn.lastCreateUID != "u3" || len(authn.lastCreateMeta) != 0 {
		t.Fatalf("createTokens(undefined meta) uid=%q meta=%#v", authn.lastCreateUID, authn.lastCreateMeta)
	}

	newAccess := evalString(t, engine, `$choysum.auth.refreshTokens("rt-1", {via: "js"}).accessToken`)
	if newAccess != "access-new" || authn.lastRefreshTok != "rt-1" || authn.lastRefreshMeta["via"] != "js" {
		t.Fatalf("refreshTokens = %q tok=%q meta=%#v", newAccess, authn.lastRefreshTok, authn.lastRefreshMeta)
	}
	authn.lastRefreshMeta = map[string]interface{}{"stale": true}
	_ = evalString(t, engine, `$choysum.auth.refreshTokens("rt-2", null).refreshToken`)
	if authn.lastRefreshTok != "rt-2" || len(authn.lastRefreshMeta) != 0 {
		t.Fatalf("refreshTokens(null meta) tok=%q meta=%#v", authn.lastRefreshTok, authn.lastRefreshMeta)
	}

	if !evalBool(t, engine, `$choysum.auth.revokeToken("tok", "logout") === true`) {
		t.Fatal("revokeToken should return true")
	}
	if authn.lastRevokeTok != "tok" || authn.lastRevokeReason != "logout" {
		t.Fatalf("revokeToken args = %q %q", authn.lastRevokeTok, authn.lastRevokeReason)
	}
	if !evalBool(t, engine, `$choysum.auth.revokeToken("tok2", null) === true`) {
		t.Fatal("revokeToken(null reason) should return true")
	}
	if authn.lastRevokeTok != "tok2" || authn.lastRevokeReason != "" {
		t.Fatalf("revokeToken(null reason) tok=%q reason=%q", authn.lastRevokeTok, authn.lastRevokeReason)
	}

	authn.revokeAllCount = 7
	count := evalInt64(t, engine, `$choysum.auth.revokeAllUserTokens("u1", "keep", "rotate")`)
	if count != 7 || authn.lastRevokeAllUID != "u1" || authn.lastExceptID != "keep" || authn.lastRevokeAllReason != "rotate" {
		t.Fatalf("revokeAll = %d uid=%q except=%q reason=%q", count, authn.lastRevokeAllUID, authn.lastExceptID, authn.lastRevokeAllReason)
	}
	count = evalInt64(t, engine, `$choysum.auth.revokeAllUserTokens("u1", null, undefined)`)
	if count != 7 || authn.lastRevokeAllUID != "u1" || authn.lastExceptID != "" || authn.lastRevokeAllReason != "" {
		t.Fatalf("revokeAll null args = count=%d uid=%q except=%q reason=%q", count, authn.lastRevokeAllUID, authn.lastExceptID, authn.lastRevokeAllReason)
	}

	userID := evalString(t, engine, `$choysum.auth.validateToken("at", "access", true).userId`)
	if userID != "user-1" || authn.lastValidateTok != "at" || authn.lastValidateType != auth.AccessToken || !authn.lastCheckRevoked {
		t.Fatalf("validate access = %q tok=%q type=%q check=%v", userID, authn.lastValidateTok, authn.lastValidateType, authn.lastCheckRevoked)
	}
	role := evalString(t, engine, `$choysum.auth.validateToken("rt", "refresh").metadata.role`)
	if role != "admin" || authn.lastValidateTok != "rt" || authn.lastValidateType != auth.RefreshToken || authn.lastCheckRevoked {
		t.Fatalf("validate refresh role=%q tok=%q type=%q check=%v", role, authn.lastValidateTok, authn.lastValidateType, authn.lastCheckRevoked)
	}
	tokenID := evalString(t, engine, `$choysum.auth.validateToken("at", "access").tokenId`)
	if tokenID != "tok-1" || authn.lastValidateTok != "at" || authn.lastValidateType != auth.AccessToken || authn.lastCheckRevoked {
		t.Fatalf("tokenId = %q tok=%q type=%q check=%v", tokenID, authn.lastValidateTok, authn.lastValidateType, authn.lastCheckRevoked)
	}
	if !evalBool(t, engine, `$choysum.auth.validateToken("at", "access").isValid === true`) {
		t.Fatal("expected isValid")
	}
	if authn.lastValidateTok != "at" || authn.lastValidateType != auth.AccessToken {
		t.Fatalf("isValid path tok=%q type=%q", authn.lastValidateTok, authn.lastValidateType)
	}
}

func TestWithAuthErrorPaths(t *testing.T) {
	authn := &bridgeTestAuthenticator{}
	engine := newTestQuickjsEngine(t, WithAuth(authn))

	evalThrows(t, engine, `$choysum.auth.createTokens()`, "createTokens requires userID")
	evalThrows(t, engine, `$choysum.auth.refreshTokens()`, "refreshTokens requires refreshToken")
	evalThrows(t, engine, `$choysum.auth.revokeToken()`, "revokeToken requires token")
	evalThrows(t, engine, `$choysum.auth.revokeAllUserTokens()`, "revokeAllUserTokens requires userID")
	evalThrows(t, engine, `$choysum.auth.validateToken("t")`, "validateToken requires token and tokenType")
	evalThrows(t, engine, `$choysum.auth.validateToken("t", "other")`, "invalid token type")

	// JSONStringify(string) is a JSON string literal; Unmarshal into map fails.
	evalThrows(t, engine, `$choysum.auth.createTokens("u", "not-object")`, "invalid metadata format")
	evalThrows(t, engine, `$choysum.auth.refreshTokens("rt", "not-object")`, "invalid metadata format")

	authn.createErr = errors.New("create failed")
	evalThrows(t, engine, `$choysum.auth.createTokens("u")`, "create failed")
	authn.createErr = nil

	authn.refreshErr = errors.New("refresh failed")
	evalThrows(t, engine, `$choysum.auth.refreshTokens("rt")`, "refresh failed")
	authn.refreshErr = nil

	authn.revokeErr = errors.New("revoke failed")
	evalThrows(t, engine, `$choysum.auth.revokeToken("t")`, "revoke failed")
	authn.revokeErr = nil

	authn.revokeAllErr = errors.New("revoke-all failed")
	evalThrows(t, engine, `$choysum.auth.revokeAllUserTokens("u")`, "revoke-all failed")
	authn.revokeAllErr = nil

	authn.validateErr = errors.New("validate failed")
	evalThrows(t, engine, `$choysum.auth.validateToken("t", "access")`, "validate failed")
	authn.validateErr = nil

	authn.identity = bridgeTestIdentity{userID: "u", tokenID: "t", metadata: nil, valid: false}
	if evalBool(t, engine, `$choysum.auth.validateToken("t", "access").isValid`) {
		t.Fatal("expected isValid false with nil metadata")
	}
	authn.identity = bridgeTestIdentity{userID: "u", tokenID: "t", metadata: nil, valid: true}
	if !evalBool(t, engine, `$choysum.auth.validateToken("t", "access").isValid === true`) {
		t.Fatal("expected isValid true with nil metadata")
	}
	if evalBool(t, engine, `Object.prototype.hasOwnProperty.call($choysum.auth.validateToken("t", "access"), "metadata")`) {
		t.Fatal("nil metadata should omit metadata property")
	}

	// Metadata with a channel cannot be JSON-marshaled; validate still returns core fields.
	authn.identity = bridgeTestIdentity{
		userID:   "u",
		tokenID:  "t",
		metadata: map[string]interface{}{"ch": make(chan int)},
		valid:    true,
	}
	if evalString(t, engine, `$choysum.auth.validateToken("t", "access").userId`) != "u" {
		t.Fatal("expected validate to succeed when metadata marshal fails")
	}
	if !evalBool(t, engine, `$choysum.auth.validateToken("t", "access").isValid === true`) {
		t.Fatal("expected isValid true when metadata marshal fails")
	}
	if evalBool(t, engine, `Object.prototype.hasOwnProperty.call($choysum.auth.validateToken("t", "access"), "metadata")`) {
		t.Fatal("unmarshalable metadata should omit metadata property")
	}
}
