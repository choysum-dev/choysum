// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"context"
	"errors"
	"net"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/test/bufconn"
)

func setupIssueTaskJobTokenBufconn(t *testing.T, environment string, internalKey string, authenticator *fakeAuthenticator) (func(context.Context, string) (*grpc.ClientConn, error), *config.AuthConfig, func()) {
	t.Helper()
	if authenticator == nil {
		authenticator = &fakeAuthenticator{issueToken: "issued-token", issueExp: 1700000000}
	}
	runtimeScope := newJobTokenScope(environment)
	runtimeScope.cfg.Auth.InternalKey = internalKey
	service := NewService(runtimeScope, authenticator)
	desc, err := service.ServiceDesc()
	if err != nil {
		t.Fatalf("ServiceDesc error: %v", err)
	}

	lis := bufconn.Listen(1024 * 1024)
	server := grpc.NewServer()
	server.RegisterService(desc, service)
	go func() { _ = server.Serve(lis) }()

	var conn *grpc.ClientConn
	dialer := func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		if serviceName != ServiceFullName() {
			return nil, errors.New("unexpected service")
		}
		if conn != nil {
			return conn, nil
		}
		c, err := grpc.DialContext(ctx, "bufnet",
			grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
			grpc.WithTransportCredentials(insecure.NewCredentials()),
		)
		if err != nil {
			return nil, err
		}
		conn = c
		return conn, nil
	}
	return dialer, runtimeScope.cfg.Auth, func() {
		server.Stop()
		if conn != nil {
			_ = conn.Close()
		}
	}
}

func TestIssueTaskJobTokenDoesNotAttachInternalKeyInProduction(t *testing.T) {
	var outgoing metadata.MD
	dialer := func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		if serviceName != ServiceFullName() {
			return nil, errors.New("unexpected service")
		}
		return grpc.DialContext(ctx, "capture",
			grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) {
				return nil, errors.New("no network required")
			}),
			grpc.WithUnaryInterceptor(func(ctx context.Context, method string, req, reply interface{}, cc *grpc.ClientConn, invoker grpc.UnaryInvoker, opts ...grpc.CallOption) error {
				outgoing, _ = metadata.FromOutgoingContext(ctx)
				return errors.New("captured outgoing metadata")
			}),
		)
	}
	authCfg := &config.AuthConfig{InternalKey: "secret"}
	_, err := IssueTaskJobToken(context.Background(), authCfg, "production", dialer, IssueRequest{
		JobId:             "job-prod",
		TargetApp:         "auth",
		FullMethod:        "/auth.Task/Run",
		SchedulerUserId:   "u-prod",
		TriggeredByUserId: "u-prod-2",
	})
	if err == nil {
		t.Fatal("expected invoke to stop after metadata capture")
	}
	if vals := outgoing.Get(internalKeyHeader); len(vals) != 0 {
		t.Fatalf("production must not attach internal key header, metadata=%#v", outgoing)
	}
}

func TestIssueTaskJobTokenSkipsAttachingBlankOrNilAuthInternalKey(t *testing.T) {
	for _, tc := range []struct {
		name string
		cfg  *config.AuthConfig
	}{
		{name: "blank internal key", cfg: &config.AuthConfig{InternalKey: "   "}},
		{name: "nil auth config", cfg: nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var outgoing metadata.MD
			dialer := func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
				if serviceName != ServiceFullName() {
					return nil, errors.New("unexpected service")
				}
				return grpc.DialContext(ctx, "capture",
					grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) {
						return nil, errors.New("no network required")
					}),
					grpc.WithUnaryInterceptor(func(ctx context.Context, method string, req, reply interface{}, cc *grpc.ClientConn, invoker grpc.UnaryInvoker, opts ...grpc.CallOption) error {
						outgoing, _ = metadata.FromOutgoingContext(ctx)
						return errors.New("captured outgoing metadata")
					}),
				)
			}
			_, err := IssueTaskJobToken(context.Background(), tc.cfg, "development", dialer, IssueRequest{
				JobId:             "job-meta",
				TargetApp:         "auth",
				FullMethod:        "/auth.Task/Run",
				SchedulerUserId:   "u-1",
				TriggeredByUserId: "u-2",
				TTL:               time.Second,
			})
			if err == nil {
				t.Fatal("expected invoke to stop after metadata capture")
			}
			if vals := outgoing.Get(internalKeyHeader); len(vals) != 0 {
				t.Fatalf("must not attach internal key header, metadata=%#v", outgoing)
			}
		})
	}
}

func TestIssueTaskJobTokenTrimsAccessTokenFromResponse(t *testing.T) {
	dialer, authCfg, cleanup := setupIssueTaskJobTokenBufconn(t, "development", "secret", &fakeAuthenticator{
		issueToken: "  trimmed-token  ",
		issueExp:   42,
	})
	defer cleanup()

	resp, err := IssueTaskJobToken(context.Background(), authCfg, "development", dialer, IssueRequest{
		JobId:             "job-trim",
		TargetApp:         "auth",
		FullMethod:        "/auth.Task/Run",
		SchedulerUserId:   "u-trim",
		TriggeredByUserId: "u-trim-2",
	})
	if err != nil {
		t.Fatalf("IssueTaskJobToken: %v", err)
	}
	if resp.AccessToken != "trimmed-token" || resp.ExpiresAt != 42 {
		t.Fatalf("resp = %#v", resp)
	}
}

func TestIssueTaskJobTokenRejectsInvalidPayload(t *testing.T) {
	dialer, authCfg, cleanup := setupIssueTaskJobTokenBufconn(t, "development", "secret", nil)
	defer cleanup()

	_, err := IssueTaskJobToken(context.Background(), authCfg, "development", dialer, IssueRequest{
		JobId:      "job-bad",
		TargetApp:  "auth",
		FullMethod: "/auth.Task/Run",
		Attempt:    1,
	})
	if err == nil {
		t.Fatal("expected missing required fields to fail at server")
	}
}