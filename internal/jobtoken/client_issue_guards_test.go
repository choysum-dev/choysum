// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"context"
	"errors"
	"net"
	"sync"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
	"google.golang.org/protobuf/types/dynamicpb"
)

func setupIssueTaskJobTokenBufconn(t *testing.T, environment string, internalKey string, authenticator *fakeAuthenticator) (func(context.Context, string) (*grpc.ClientConn, error), *config.AuthConfig) {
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

	var (
		conn   *grpc.ClientConn
		connMu sync.Mutex
	)
	dialer := func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		if serviceName != ServiceFullName() {
			return nil, errors.New("unexpected service")
		}
		connMu.Lock()
		defer connMu.Unlock()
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
	t.Cleanup(func() {
		server.Stop()
		connMu.Lock()
		if conn != nil {
			_ = conn.Close()
		}
		connMu.Unlock()
		_ = lis.Close()
	})
	return dialer, runtimeScope.cfg.Auth
}

type issueTaskJobTokenCapture struct {
	mu       sync.Mutex
	incoming metadata.MD
	invoke   map[string]interface{}
}

func (c *issueTaskJobTokenCapture) snapshot() (metadata.MD, map[string]interface{}) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.incoming, c.invoke
}

func setupIssueTaskJobTokenCaptureBufconn(t *testing.T) (func(context.Context, string) (*grpc.ClientConn, error), *issueTaskJobTokenCapture) {
	t.Helper()
	capture := &issueTaskJobTokenCapture{}
	reqDesc, err := ReqDesc()
	if err != nil {
		t.Fatalf("ReqDesc: %v", err)
	}
	methodDesc, err := MethodDesc()
	if err != nil {
		t.Fatalf("MethodDesc: %v", err)
	}

	lis := bufconn.Listen(1024 * 1024)
	server := grpc.NewServer()
	serviceDesc := &grpc.ServiceDesc{
		ServiceName: ServiceFullName(),
		Methods: []grpc.MethodDesc{{
			MethodName: string(methodDesc.Name()),
			Handler: func(srv any, ctx context.Context, dec func(any) error, interceptor grpc.UnaryServerInterceptor) (any, error) {
				incoming, _ := metadata.FromIncomingContext(ctx)
				msg := dynamicpb.NewMessage(reqDesc)
				if err := dec(msg); err != nil {
					return nil, err
				}
				invoke, err := converter.MessageToMap(msg)
				if err != nil {
					return nil, err
				}
				capture.mu.Lock()
				capture.incoming = incoming
				capture.invoke = invoke
				capture.mu.Unlock()
				return nil, errors.New("captured invoke")
			},
		}},
	}
	server.RegisterService(serviceDesc, nil)
	go func() { _ = server.Serve(lis) }()

	var (
		conn   *grpc.ClientConn
		connMu sync.Mutex
	)
	dialer := func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		if serviceName != ServiceFullName() {
			return nil, errors.New("unexpected service")
		}
		connMu.Lock()
		defer connMu.Unlock()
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
	t.Cleanup(func() {
		server.Stop()
		connMu.Lock()
		if conn != nil {
			_ = conn.Close()
		}
		connMu.Unlock()
		_ = lis.Close()
	})
	return dialer, capture
}

func TestIssueTaskJobTokenAttachesInternalKeyInProduction(t *testing.T) {
	dialer, capture := setupIssueTaskJobTokenCaptureBufconn(t)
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
	incoming, invoke := capture.snapshot()
	if invoke == nil {
		t.Fatal("expected invoke payload to be captured")
	}
	if got := invoke["job_id"]; got != "job-prod" {
		t.Fatalf("job_id = %#v, want job-prod", got)
	}
	if got := invoke["target_app"]; got != "auth" {
		t.Fatalf("target_app = %#v, want auth", got)
	}
	if vals := incoming.Get(internalKeyHeader); len(vals) != 1 || vals[0] != "secret" {
		t.Fatalf("production must attach internal key header, metadata=%#v", incoming)
	}
}

func TestIssueTaskJobTokenPreservesExistingOutgoingMetadata(t *testing.T) {
	dialer, capture := setupIssueTaskJobTokenCaptureBufconn(t)
	authCfg := &config.AuthConfig{InternalKey: "secret"}
	ctx := metadata.NewOutgoingContext(context.Background(), metadata.Pairs(
		"traceparent", "00-abc",
		"x-choysum-depth", "1",
	))
	_, err := IssueTaskJobToken(ctx, authCfg, "production", dialer, IssueRequest{
		JobId:             "job-preserve-md",
		TargetApp:         "auth",
		FullMethod:        "/auth.Task/Run",
		SchedulerUserId:   "u-prod",
		TriggeredByUserId: "u-prod-2",
	})
	if err == nil {
		t.Fatal("expected invoke to stop after metadata capture")
	}
	incoming, _ := capture.snapshot()
	if got := incoming.Get(internalKeyHeader); len(got) != 1 || got[0] != "secret" {
		t.Fatalf("internal key = %#v", got)
	}
	if got := incoming.Get("traceparent"); len(got) != 1 || got[0] != "00-abc" {
		t.Fatalf("traceparent = %#v, want preserved", got)
	}
	if got := incoming.Get("x-choysum-depth"); len(got) != 1 || got[0] != "1" {
		t.Fatalf("x-choysum-depth = %#v, want preserved", got)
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
			dialer, capture := setupIssueTaskJobTokenCaptureBufconn(t)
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
			incoming, invoke := capture.snapshot()
			if invoke == nil {
				t.Fatal("expected invoke payload to be captured")
			}
			if got := invoke["job_id"]; got != "job-meta" {
				t.Fatalf("job_id = %#v, want job-meta", got)
			}
			if got := invoke["target_app"]; got != "auth" {
				t.Fatalf("target_app = %#v, want auth", got)
			}
			if vals := incoming.Get(internalKeyHeader); len(vals) != 0 {
				t.Fatalf("must not attach internal key header, metadata=%#v", incoming)
			}
		})
	}
}

func TestIssueTaskJobTokenTrimsAccessTokenFromResponse(t *testing.T) {
	dialer, authCfg := setupIssueTaskJobTokenBufconn(t, "development", "secret", &fakeAuthenticator{
		issueToken: "  trimmed-token  ",
		issueExp:   42,
	})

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
	dialer, authCfg := setupIssueTaskJobTokenBufconn(t, "development", "secret", nil)

	_, err := IssueTaskJobToken(context.Background(), authCfg, "development", dialer, IssueRequest{
		JobId:      "job-bad",
		TargetApp:  "auth",
		FullMethod: "/auth.Task/Run",
		Attempt:    1,
	})
	if err == nil {
		t.Fatal("expected missing required fields to fail at server")
	}
	if status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v, want InvalidArgument", err)
	}
}
