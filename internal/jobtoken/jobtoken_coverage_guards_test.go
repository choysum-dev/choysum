// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

func restoreJobTokenConverterHooks(t *testing.T) {
	t.Helper()
	origReq := jobTokenReqDescFn
	origResp := jobTokenRespDescFn
	origMap := jobTokenMapToMessage
	origClientToMap := jobTokenClientMessageToMap
	origServiceToMap := jobTokenServiceMessageToMap
	t.Cleanup(func() {
		jobTokenReqDescFn = origReq
		jobTokenRespDescFn = origResp
		jobTokenMapToMessage = origMap
		jobTokenClientMessageToMap = origClientToMap
		jobTokenServiceMessageToMap = origServiceToMap
	})
}

func TestJobTokenProtoInitFailureGuards(t *testing.T) {
	cases := []struct {
		name   string
		source string
	}{
		{name: "invalid syntax", source: `syntax = "proto3"; package auth; message Broken {`},
		{name: "missing service", source: `syntax = "proto3"; package auth; message M {}`},
		{name: "missing rpc", source: `syntax = "proto3"; package auth; service JobTokenService {}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			restore := setJobTokenProtoSourceForTest(tc.source)
			defer restore()
			if _, err := MethodDesc(); err == nil {
				t.Fatal("expected MethodDesc error")
			}
			if _, err := ReqDesc(); err == nil {
				t.Fatal("expected ReqDesc error")
			}
			if _, err := RespDesc(); err == nil {
				t.Fatal("expected RespDesc error")
			}
			svc := NewService(newJobTokenScope("development"), &fakeAuthenticator{})
			if _, err := svc.ServiceDesc(); err == nil {
				t.Fatal("expected ServiceDesc error")
			}
		})
	}
}

func TestIssueTaskJobTokenConverterAndDescriptorGuards(t *testing.T) {
	restoreJobTokenConverterHooks(t)

	jobTokenReqDescFn = func() (protoreflect.MessageDescriptor, error) {
		return nil, errors.New("req desc down")
	}
	if _, err := IssueTaskJobToken(context.Background(), nil, "development", nil, IssueRequest{}); err == nil {
		t.Fatal("expected ReqDesc failure")
	}

	jobTokenReqDescFn = ReqDesc
	jobTokenRespDescFn = func() (protoreflect.MessageDescriptor, error) {
		return nil, errors.New("resp desc down")
	}
	if _, err := IssueTaskJobToken(context.Background(), nil, "development", nil, IssueRequest{}); err == nil {
		t.Fatal("expected RespDesc failure")
	}

	jobTokenRespDescFn = RespDesc
	jobTokenMapToMessage = func(map[string]interface{}, *dynamicpb.Message) error { return errors.New("map to message") }
	if _, err := IssueTaskJobToken(context.Background(), nil, "development", func(context.Context, string) (*grpc.ClientConn, error) {
		return nil, errors.New("unused")
	}, IssueRequest{
		JobId: "j", TargetApp: "a", FullMethod: "/m", SchedulerUserId: "s", TriggeredByUserId: "t",
	}); err == nil {
		t.Fatal("expected MapToMessage failure")
	}
}

func TestIssueTaskJobTokenResponseCoercionGuards(t *testing.T) {
	dialer, authCfg := setupIssueTaskJobTokenBufconn(t, "development", "secret", &fakeAuthenticator{
		issueToken: "coerced",
		issueExp:   88,
	})
	restoreJobTokenConverterHooks(t)
	jobTokenClientMessageToMap = func(protoreflect.Message) (map[string]interface{}, error) {
		return map[string]interface{}{
			"access_token": 42,
			"expires_at":   "77",
		}, nil
	}

	for _, tc := range []struct {
		name      string
		outMap    map[string]interface{}
		wantToken string
		wantExp   int64
	}{
		{
			name:      "non-string token and string expires",
			outMap:    map[string]interface{}{"access_token": 42, "expires_at": "77"},
			wantToken: "42",
			wantExp:   77,
		},
		{
			name:      "int64 expires",
			outMap:    map[string]interface{}{"access_token": "tok", "expires_at": int64(5)},
			wantToken: "tok",
			wantExp:   5,
		},
		{
			name:      "float64 expires",
			outMap:    map[string]interface{}{"access_token": "tok", "expires_at": float64(6)},
			wantToken: "tok",
			wantExp:   6,
		},
		{
			name:      "int expires",
			outMap:    map[string]interface{}{"access_token": "tok", "expires_at": 7},
			wantToken: "tok",
			wantExp:   7,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			jobTokenClientMessageToMap = func(protoreflect.Message) (map[string]interface{}, error) {
				return tc.outMap, nil
			}
			resp, err := IssueTaskJobToken(context.Background(), authCfg, "development", dialer, IssueRequest{
				JobId: "job-coerce", TargetApp: "auth", FullMethod: "/auth.Task/Run",
				SchedulerUserId: "u", TriggeredByUserId: "u2",
			})
			if err != nil {
				t.Fatalf("IssueTaskJobToken: %v", err)
			}
			if resp.AccessToken != tc.wantToken || resp.ExpiresAt != tc.wantExp {
				t.Fatalf("resp = %#v", resp)
			}
		})
	}

	jobTokenClientMessageToMap = func(protoreflect.Message) (map[string]interface{}, error) {
		return nil, errors.New("to map failed")
	}
	if _, err := IssueTaskJobToken(context.Background(), authCfg, "development", dialer, IssueRequest{
		JobId: "job-map-fail", TargetApp: "auth", FullMethod: "/auth.Task/Run",
		SchedulerUserId: "u", TriggeredByUserId: "u2",
	}); err == nil {
		t.Fatal("expected MessageToMap failure")
	}
}

func TestIssueTaskJobTokenAttachesInternalKeyInDevelopment(t *testing.T) {
	dialer, capture := setupIssueTaskJobTokenCaptureBufconn(t)
	authCfg := &config.AuthConfig{InternalKey: "dev-secret"}
	_, err := IssueTaskJobToken(context.Background(), authCfg, "development", dialer, IssueRequest{
		JobId: "job-dev-key", TargetApp: "auth", FullMethod: "/auth.Task/Run",
		SchedulerUserId: "u", TriggeredByUserId: "u2",
	})
	if err == nil {
		t.Fatal("expected capture invoke error")
	}
	incoming, _ := capture.snapshot()
	if got := incoming.Get(internalKeyHeader); len(got) != 1 || got[0] != "dev-secret" {
		t.Fatalf("incoming metadata = %#v", incoming)
	}
}

func TestServiceUnaryHandlerNumericCoercionGuards(t *testing.T) {
	methodDesc, err := MethodDesc()
	if err != nil {
		t.Fatalf("MethodDesc: %v", err)
	}
	runtimeScope := newJobTokenScope("development")
	runtimeScope.cfg.Auth.InternalKey = "secret"
	fakeAuth := &fakeAuthenticator{issueToken: "nums", issueExp: 1}
	handler := NewService(runtimeScope, fakeAuth).unaryHandler(methodDesc)
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))

	baseMap := map[string]interface{}{
		"job_id": "job-coerce", "target_app": "auth", "full_method": "/auth.Task/Run",
		"scheduler_user_id": "u", "triggered_by_user_id": "u2",
	}
	for _, tc := range []struct {
		name    string
		payload map[string]interface{}
		wantTTL time.Duration
	}{
		{name: "int64 fields", payload: mergeJobTokenFieldMaps(baseMap, map[string]interface{}{
			"attempt": int64(7), "ttl_ms": int64(900),
		}), wantTTL: 900 * time.Millisecond},
		{name: "string fields", payload: mergeJobTokenFieldMaps(baseMap, map[string]interface{}{
			"attempt": "8", "ttl_ms": "1100",
		}), wantTTL: 1100 * time.Millisecond},
		{name: "int fields", payload: mergeJobTokenFieldMaps(baseMap, map[string]interface{}{
			"attempt": 9, "ttl_ms": 1200,
		}), wantTTL: 1200 * time.Millisecond},
		{name: "float64 fields", payload: mergeJobTokenFieldMaps(baseMap, map[string]interface{}{
			"attempt": float64(10), "ttl_ms": float64(1300),
		}), wantTTL: 1300 * time.Millisecond},
	} {
		t.Run(tc.name, func(t *testing.T) {
			restoreJobTokenConverterHooks(t)
			jobTokenServiceMessageToMap = func(protoreflect.Message) (map[string]interface{}, error) {
				return tc.payload, nil
			}
			req := dynamicpb.NewMessage(methodDesc.Input())
			if _, err := handler(ctx, req); err != nil {
				t.Fatalf("handler: %v", err)
			}
			if fakeAuth.lastTTL != tc.wantTTL {
				t.Fatalf("lastTTL = %s, want %s", fakeAuth.lastTTL, tc.wantTTL)
			}
		})
	}
}

func mergeJobTokenFieldMaps(base, extra map[string]interface{}) map[string]interface{} {
	out := make(map[string]interface{}, len(base)+len(extra))
	for k, v := range base {
		out[k] = v
	}
	for k, v := range extra {
		out[k] = v
	}
	return out
}

func TestServiceUnaryHandlerMessageToMapGuard(t *testing.T) {
	methodDesc, err := MethodDesc()
	if err != nil {
		t.Fatalf("MethodDesc: %v", err)
	}
	runtimeScope := newJobTokenScope("development")
	runtimeScope.cfg.Auth.InternalKey = "secret"
	restoreJobTokenConverterHooks(t)
	jobTokenServiceMessageToMap = func(protoreflect.Message) (map[string]interface{}, error) {
		return nil, errors.New("parse failed")
	}
	handler := NewService(runtimeScope, &fakeAuthenticator{issueToken: "t", issueExp: 1}).unaryHandler(methodDesc)
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
	req := dynamicpb.NewMessage(methodDesc.Input())
	if err := converter.MapToMessage(map[string]interface{}{
		"job_id": "job-parse", "target_app": "auth", "full_method": "/auth.Task/Run",
		"scheduler_user_id": "u", "triggered_by_user_id": "u2",
	}, req); err != nil {
		t.Fatalf("MapToMessage: %v", err)
	}
	_, err = handler(ctx, req)
	if status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "failed to parse request") {
		t.Fatalf("err = %v", err)
	}
}
