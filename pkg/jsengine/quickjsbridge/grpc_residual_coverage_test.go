// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsbridge

import (
	"context"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"github.com/choysum-dev/choysum/pkg/oerrors"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestWithGrpcRegisterProtoAndUnaryEarlyFailures(t *testing.T) {
	loader.ResetGlobalForTests()
	t.Cleanup(loader.ResetGlobalForTests)

	engine := newTestQuickjsEngine(t, WithGrpc(nil))
	if !evalBool(t, engine, `typeof $choysum.grpc.unary === "function" && typeof $choysum.grpc.registerProto === "function"`) {
		t.Fatal("expected $choysum.grpc.unary/registerProto")
	}

	evalThrows(t, engine, `$choysum.grpc.registerProto("only-path")`, "registerProto expects 2 arguments")

	ret := engine.Ctx.Eval(`$choysum.grpc.registerProto("demo/x.proto", "syntax = \"proto3\"; package demo; message M { string n = 1; }")`)
	defer ret.Free()
	if ret.IsException() {
		t.Fatalf("registerProto: %v", engine.Ctx.Exception())
	}
	if !ret.IsUndefined() {
		t.Fatalf("registerProto return type = %v", ret)
	}

	// Missing credentials: unary throws before creating the promise.
	evalThrows(t, engine, `$choysum.grpc.unary("demo.Svc", "Method", {})`, "missing access token")

	// Invalid authorization header path through unaryCallFunc.
	restore := engine.SwapExecContext(auth.ContextWithAccessToken(context.Background(), "bad\ntoken"))
	defer restore()
	evalThrows(t, engine, `$choysum.grpc.unary("demo.Svc", "Method", {})`, "authorization header")
}

func TestDoUnaryCallMissingDescriptor(t *testing.T) {
	loader.ResetGlobalForTests()
	t.Cleanup(loader.ResetGlobalForTests)
	pl := loader.New()
	_, err := doUnaryCall(context.Background(), pl, "demo.Svc", "demo.Svc.Missing", "/demo.Svc/Missing", map[string]interface{}{})
	if err == nil || !strings.Contains(err.Error(), "failed to load method descriptor") {
		t.Fatalf("doUnaryCall missing = %v", err)
	}
}

func TestAttachChoysumErrorInfoEdgeCases(t *testing.T) {
	engine := newTestQuickjsEngine(t)

	// Non-status error / empty fields / blank metadata keys.
	st, err := oerrors.New("  ", "  ", "msg").
		WithMetadata(" ", "ignored").
		WithMetadata("ok", "v").
		WithGrpcCode(0).
		ToGrpcStatus()
	if err != nil {
		t.Fatalf("ToGrpcStatus: %v", err)
	}
	errObj := engine.Ctx.Object()
	attachChoysumErrorInfo(engine.Ctx, errObj, st.Err())
	engine.Ctx.Globals().Set("__edgeErr", errObj)
	json := evalString(t, engine, `JSON.stringify(__edgeErr)`)
	if strings.Contains(json, `"domain"`) || strings.Contains(json, `"code"`) || strings.Contains(json, `"grpcCode"`) {
		t.Fatalf("blank domain/code/grpcCode0 should be omitted, got %s", json)
	}
	if !strings.Contains(json, `"ok":"v"`) {
		t.Fatalf("expected ok metadata, got %s", json)
	}

	// Status without ErrorInfo details is a no-op.
	plain := engine.Ctx.Object()
	attachChoysumErrorInfo(engine.Ctx, plain, status.Error(codes.Internal, "plain"))
	engine.Ctx.Globals().Set("__plainStatus", plain)
	if got := evalString(t, engine, `JSON.stringify(__plainStatus)`); got != "{}" {
		t.Fatalf("plain status = %s", got)
	}

	stWithID, err := oerrors.New("d", "C", "m").ToGrpcStatus()
	if err != nil {
		t.Fatalf("ToGrpcStatus errorId: %v", err)
	}
	withID := engine.Ctx.Object()
	attachChoysumErrorInfo(engine.Ctx, withID, stWithID.Err())
	engine.Ctx.Globals().Set("__idErr", withID)
	if got := evalString(t, engine, `JSON.stringify(__idErr)`); !strings.Contains(got, `"errorId":`) {
		t.Fatalf("expected errorId, got %s", got)
	}
}
