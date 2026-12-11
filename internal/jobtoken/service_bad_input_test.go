// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/dynamicpb"
)

func TestServiceUnaryHandlerBadInputAndAuth(t *testing.T) {
	methodDesc, err := MethodDesc()
	if err != nil {
		t.Fatalf("MethodDesc error: %v", err)
	}
	runtimeScope := newJobTokenScope("development")
	runtimeScope.cfg.Auth.InternalKey = "secret"

	t.Run("rejects unauthenticated callers", func(t *testing.T) {
		handler := NewService(runtimeScope, &fakeAuthenticator{}).unaryHandler(methodDesc)
		_, err := handler(context.Background(), dynamicpb.NewMessage(methodDesc.Input()))
		if status.Code(err) != codes.Unauthenticated {
			t.Fatalf("expected unauthenticated, got %v", err)
		}
	})

	t.Run("rejects whitespace-only required fields", func(t *testing.T) {
		handler := NewService(runtimeScope, &fakeAuthenticator{}).unaryHandler(methodDesc)
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
		req := dynamicpb.NewMessage(methodDesc.Input())
		if err := converter.MapToMessage(map[string]interface{}{
			"job_id":               "   ",
			"target_app":           "auth",
			"full_method":          "/auth.Task/Run",
			"scheduler_user_id":    "u-1",
			"triggered_by_user_id": "u-2",
		}, req); err != nil {
			t.Fatalf("MapToMessage: %v", err)
		}
		_, err := handler(ctx, req)
		if status.Code(err) != codes.InvalidArgument {
			t.Fatalf("expected missing required fields, got %v", err)
		}
	})

	t.Run("parses numeric attempt and ttl_ms", func(t *testing.T) {
		fakeAuth := &fakeAuthenticator{issueToken: "parsed", issueExp: 555}
		handler := NewService(runtimeScope, fakeAuth).unaryHandler(methodDesc)
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
		req := dynamicpb.NewMessage(methodDesc.Input())
		if err := converter.MapToMessage(map[string]interface{}{
			"job_id":               "job-parse",
			"target_app":           "auth",
			"full_method":          "/auth.Task/Run",
			"scheduler_user_id":    "u-parse",
			"triggered_by_user_id": "u-parse-2",
			"attempt":              float64(4),
			"ttl_ms":               float64(1500),
		}, req); err != nil {
			t.Fatalf("MapToMessage: %v", err)
		}
		_, err := handler(ctx, req)
		if err != nil {
			t.Fatalf("handler: %v", err)
		}
		if fakeAuth.lastMeta["attempt"] != int64(4) {
			t.Fatalf("attempt meta = %#v", fakeAuth.lastMeta["attempt"])
		}
		if fakeAuth.lastMeta["ttlMs"] != int64(1500) {
			t.Fatalf("ttlMs meta = %#v", fakeAuth.lastMeta["ttlMs"])
		}
		if fakeAuth.lastTTL != 1500*time.Millisecond {
			t.Fatalf("lastTTL = %s, want 1500ms", fakeAuth.lastTTL)
		}
	})

	t.Run("returns internal error when createTokens fails", func(t *testing.T) {
		handler := NewService(runtimeScope, &createTokensErrAuthenticator{}).unaryHandler(methodDesc)
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
		req := dynamicpb.NewMessage(methodDesc.Input())
		if err := converter.MapToMessage(map[string]interface{}{
			"job_id":               "job-create-fail",
			"target_app":           "auth",
			"full_method":          "/auth.Task/Run",
			"scheduler_user_id":    "u-cf",
			"triggered_by_user_id": "u-cf-2",
		}, req); err != nil {
			t.Fatalf("MapToMessage: %v", err)
		}
		_, err := handler(ctx, req)
		if status.Code(err) != codes.Internal {
			t.Fatalf("expected internal error from CreateTokens, got %v", err)
		}
	})

	t.Run("returns internal error when issuer fails", func(t *testing.T) {
		fakeAuth := &fakeAuthenticator{issueErr: errors.New("issuer down")}
		handler := NewService(runtimeScope, fakeAuth).unaryHandler(methodDesc)
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
		req := dynamicpb.NewMessage(methodDesc.Input())
		if err := converter.MapToMessage(map[string]interface{}{
			"job_id":               "job-fail",
			"target_app":           "auth",
			"full_method":          "/auth.Task/Run",
			"scheduler_user_id":    "u-fail",
			"triggered_by_user_id": "u-fail-2",
		}, req); err != nil {
			t.Fatalf("MapToMessage: %v", err)
		}
		_, err := handler(ctx, req)
		if status.Code(err) != codes.Internal {
			t.Fatalf("expected internal error, got %v", err)
		}
	})

	t.Run("methodHandler rejects invalid decode payload", func(t *testing.T) {
		svc := NewService(runtimeScope, &fakeAuthenticator{})
		handler, err := svc.ServiceDesc()
		if err != nil {
			t.Fatalf("ServiceDesc: %v", err)
		}
		raw := handler.Methods[0].Handler
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
		_, err = raw(svc, ctx, func(any) error { return errors.New("bad payload") }, nil)
		if status.Code(err) != codes.InvalidArgument {
			t.Fatalf("expected invalid argument from decoder, got %v", err)
		}
	})

	t.Run("methodHandler runs unary interceptor", func(t *testing.T) {
		fakeAuth := &fakeAuthenticator{issueToken: "via-interceptor", issueExp: 42}
		svc := NewService(runtimeScope, fakeAuth)
		handler, err := svc.ServiceDesc()
		if err != nil {
			t.Fatalf("ServiceDesc: %v", err)
		}
		raw := handler.Methods[0].Handler
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
		called := false
		interceptor := func(ctx context.Context, req any, _ *grpc.UnaryServerInfo, inner grpc.UnaryHandler) (any, error) {
			called = true
			return inner(ctx, req)
		}
		payload := map[string]interface{}{
			"job_id":               "job-interceptor",
			"target_app":           "auth",
			"full_method":          "/auth.Task/Run",
			"scheduler_user_id":    "u-int",
			"triggered_by_user_id": "u-int-2",
		}
		resp, err := raw(svc, ctx, func(out any) error {
			msg, ok := out.(*dynamicpb.Message)
			if !ok {
				return errors.New("unexpected decode target")
			}
			return converter.MapToMessage(payload, msg)
		}, interceptor)
		if err != nil {
			t.Fatalf("handler with interceptor: %v", err)
		}
		if !called {
			t.Fatal("expected interceptor to run")
		}
		if fakeAuth.issueToken != "via-interceptor" {
			t.Fatalf("expected handler to run through interceptor, issueToken=%q", fakeAuth.issueToken)
		}
		if resp == nil {
			t.Fatal("expected non-nil response from interceptor path")
		}
	})
}

type createTokensErrAuthenticator struct{}

func (createTokensErrAuthenticator) ValidateToken(context.Context, string, auth.TokenType, bool) (auth.Identity, error) {
	return nil, nil
}
func (createTokensErrAuthenticator) CreateTokens(context.Context, string, map[string]interface{}) (*auth.TokenPair, error) {
	return nil, errors.New("create failed")
}
func (createTokensErrAuthenticator) RefreshTokens(context.Context, string, map[string]interface{}) (*auth.TokenPair, error) {
	return nil, nil
}
func (createTokensErrAuthenticator) RevokeToken(context.Context, string, string) error { return nil }
func (createTokensErrAuthenticator) RevokeAllUserTokens(context.Context, string, string, string) (int, error) {
	return 0, nil
}
func (createTokensErrAuthenticator) Close() error { return nil }

func TestRequiredStringTrimsValues(t *testing.T) {
	if got := requiredString(map[string]interface{}{"job_id": "  job-1  "}, "job_id"); got != "job-1" {
		t.Fatalf("requiredString trim = %q", got)
	}
	if got := requiredString(map[string]interface{}{"job_id": nil}, "job_id"); got != "" {
		t.Fatalf("requiredString nil = %q", got)
	}
}
