// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"context"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/dynamicpb"
)

func TestServiceUnaryHandlerUsesDefaultTTLWhenUnset(t *testing.T) {
	methodDesc, err := MethodDesc()
	if err != nil {
		t.Fatalf("MethodDesc error: %v", err)
	}
	runtimeScope := newJobTokenScope("development")
	runtimeScope.cfg.Auth.InternalKey = "secret"
	fakeAuth := &fakeAuthenticator{issueToken: "default-ttl", issueExp: 321}
	handler := NewService(runtimeScope, fakeAuth).unaryHandler(methodDesc)
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))

	defaultTTLReq := dynamicpb.NewMessage(methodDesc.Input())
	if err := converter.MapToMessage(map[string]interface{}{
		"job_id":               "job-default-ttl",
		"target_app":           "auth",
		"full_method":          "/auth.Task/Run",
		"scheduler_user_id":    "u-def",
		"triggered_by_user_id": "u-def-2",
	}, defaultTTLReq); err != nil {
		t.Fatalf("MapToMessage default ttl: %v", err)
	}
	if _, err := handler(ctx, defaultTTLReq); err != nil {
		t.Fatalf("handler default ttl: %v", err)
	}
	if fakeAuth.lastTTL != 2*time.Minute {
		t.Fatalf("default ttl = %s, want 2m", fakeAuth.lastTTL)
	}
	if fakeAuth.lastMeta["ttlMs"] != int64(0) {
		t.Fatalf("ttlMs meta = %#v", fakeAuth.lastMeta["ttlMs"])
	}
}

func TestServiceMethodHandlerWithoutInterceptor(t *testing.T) {
	runtimeScope := newJobTokenScope("development")
	runtimeScope.cfg.Auth.InternalKey = "secret"
	svc := NewService(runtimeScope, &fakeAuthenticator{issueToken: "direct", issueExp: 11})
	desc, err := svc.ServiceDesc()
	if err != nil {
		t.Fatalf("ServiceDesc: %v", err)
	}
	raw := desc.Methods[0].Handler
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
	payload := map[string]interface{}{
		"job_id":               "job-direct",
		"target_app":           "auth",
		"full_method":          "/auth.Task/Run",
		"scheduler_user_id":    "u-dir",
		"triggered_by_user_id": "u-dir-2",
	}
	resp, err := raw(svc, ctx, func(out any) error {
		msg, ok := out.(*dynamicpb.Message)
		if !ok {
			return status.Error(codes.InvalidArgument, "unexpected decode target")
		}
		return converter.MapToMessage(payload, msg)
	}, nil)
	if err != nil {
		t.Fatalf("direct handler: %v", err)
	}
	if resp == nil {
		t.Fatal("expected response")
	}
}