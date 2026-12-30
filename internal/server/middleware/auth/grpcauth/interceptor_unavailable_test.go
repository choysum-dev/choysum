// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package grpcauth

import (
	"context"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

func TestUnavailableInterceptorsFailClosedExceptPublicMethods(t *testing.T) {
	runtimeScope := newGRPCAuthScope()
	runtimeScope.cfg.Auth.InternalKey = "secret"

	unary := UnavailableUnaryInterceptorFromConfig(runtimeScope)
	stream := UnavailableStreamInterceptorFromConfig(runtimeScope)
	called := 0
	handler := func(ctx context.Context, req interface{}) (interface{}, error) {
		called++
		return "ok", nil
	}
	streamHandler := func(srv interface{}, ss grpc.ServerStream) error {
		called++
		return nil
	}

	called = 0
	resp, err := unary(context.Background(), nil, &grpc.UnaryServerInfo{FullMethod: "/svc.Private/Call"}, handler)
	if status.Code(err) != codes.Unauthenticated || called != 0 || resp != nil {
		t.Fatalf("protected unary resp=%v err=%v called=%d", resp, err, called)
	}

	called = 0
	err = stream(nil, &testServerStream{ctx: context.Background()}, &grpc.StreamServerInfo{FullMethod: "/svc.Private/Stream"}, streamHandler)
	if status.Code(err) != codes.Unauthenticated || called != 0 {
		t.Fatalf("protected stream err=%v called=%d", err, called)
	}

	called = 0
	resp, err = unary(metadata.NewIncomingContext(context.Background(), metadata.Pairs("x-choysum-depth", "1")), nil, &grpc.UnaryServerInfo{FullMethod: "/svc.Private/Call"}, handler)
	if status.Code(err) != codes.Unauthenticated || called != 0 {
		t.Fatalf("nonzero-depth protected unary err=%v called=%d", err, called)
	}

	called = 0
	resp, err = unary(context.Background(), nil, &grpc.UnaryServerInfo{FullMethod: "/grpc.health.v1.Health/Check"}, handler)
	if err != nil || resp != "ok" || called != 1 {
		t.Fatalf("system unary resp=%v err=%v called=%d", resp, err, called)
	}

	called = 0
	err = stream(nil, &testServerStream{ctx: context.Background()}, &grpc.StreamServerInfo{FullMethod: "/grpc.health.v1.Health/Check"}, streamHandler)
	if err != nil || called != 1 {
		t.Fatalf("system stream err=%v called=%d", err, called)
	}

	called = 0
	resp, err = unary(metadata.NewIncomingContext(context.Background(), metadata.Pairs("x-choysum-depth", "0")), nil, &grpc.UnaryServerInfo{FullMethod: "/auth.User/Login"}, handler)
	if err != nil || resp != "ok" || called != 1 {
		t.Fatalf("depth-zero login resp=%v err=%v called=%d", resp, err, called)
	}

	called = 0
	resp, err = unary(metadata.NewIncomingContext(context.Background(), metadata.Pairs("x-choysum-depth", "1")), nil, &grpc.UnaryServerInfo{FullMethod: "/auth.User/Login"}, handler)
	if status.Code(err) != codes.Unauthenticated || called != 0 {
		t.Fatalf("nonzero-depth login must fail closed, err=%v called=%d", err, called)
	}

	called = 0
	err = stream(nil, &testServerStream{ctx: metadata.NewIncomingContext(context.Background(), metadata.Pairs("x-choysum-depth", "0"))}, &grpc.StreamServerInfo{FullMethod: "/auth.User/Login"}, streamHandler)
	if err != nil || called != 1 {
		t.Fatalf("depth-zero login stream err=%v called=%d", err, called)
	}

	called = 0
	err = stream(nil, &testServerStream{ctx: metadata.NewIncomingContext(context.Background(), metadata.Pairs("x-choysum-depth", "1"))}, &grpc.StreamServerInfo{FullMethod: "/auth.User/Login"}, streamHandler)
	if status.Code(err) != codes.Unauthenticated || called != 0 {
		t.Fatalf("nonzero-depth login stream must fail closed, err=%v called=%d", err, called)
	}

	called = 0
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
	resp, err = unary(ctx, nil, &grpc.UnaryServerInfo{FullMethod: "/task.Schedule/Search"}, handler)
	if err != nil || resp != "ok" || called != 1 {
		t.Fatalf("internal-key unary resp=%v err=%v called=%d", resp, err, called)
	}

	called = 0
	resp, err = unary(context.Background(), nil, &grpc.UnaryServerInfo{FullMethod: "/task.Schedule/Search"}, handler)
	if status.Code(err) != codes.Unauthenticated || called != 0 {
		t.Fatalf("internal method without key must fail closed, err=%v called=%d", err, called)
	}
}

func TestUnavailableInterceptorsNoopWhenAuthDisabled(t *testing.T) {
	runtimeScope := newGRPCAuthScope()
	runtimeScope.cfg.Auth.Enabled = false
	called := 0
	resp, err := UnavailableUnaryInterceptorFromConfig(runtimeScope)(context.Background(), nil, &grpc.UnaryServerInfo{FullMethod: "/svc.Private/Call"}, func(ctx context.Context, req interface{}) (interface{}, error) {
		called++
		return "ok", nil
	})
	if err != nil || resp != "ok" || called != 1 {
		t.Fatalf("disabled unary resp=%v err=%v called=%d", resp, err, called)
	}

	called = 0
	err = UnavailableStreamInterceptorFromConfig(nil)(nil, &testServerStream{ctx: context.Background()}, &grpc.StreamServerInfo{FullMethod: "/svc.Private/Stream"}, func(srv interface{}, ss grpc.ServerStream) error {
		called++
		return nil
	})
	if err != nil || called != 1 {
		t.Fatalf("nil scope stream err=%v called=%d", err, called)
	}

	called = 0
	runtimeScope.cfg.Auth.Enabled = true
	runtimeScope.cfg.Auth.GrpcAuthentication = false
	resp, err = UnavailableUnaryInterceptorFromConfig(runtimeScope)(context.Background(), nil, &grpc.UnaryServerInfo{FullMethod: "/svc.Private/Call"}, func(ctx context.Context, req interface{}) (interface{}, error) {
		called++
		return "ok", nil
	})
	if err != nil || resp != "ok" || called != 1 {
		t.Fatalf("grpc auth disabled unary resp=%v err=%v called=%d", resp, err, called)
	}
}
