// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"io"
	"log/slog"
	"net"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"go.opentelemetry.io/otel/baggage"
	"go.opentelemetry.io/otel/trace"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/peer"
	"google.golang.org/grpc/status"
)

func TestBuildJsContext_SpanMetadataAndCompanyGuards(t *testing.T) {
	svc := &ApplicationService{runtimeScope: &helperScope{
		ctx:    context.Background(),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}}

	t.Run("valid span grpc-web depth and meta lang", func(t *testing.T) {
		spanCtx := trace.NewSpanContext(trace.SpanContextConfig{
			TraceID:    trace.TraceID{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16},
			SpanID:     trace.SpanID{8, 7, 6, 5, 4, 3, 2, 1},
			TraceFlags: trace.FlagsSampled,
		})
		ctx := trace.ContextWithSpanContext(context.Background(), spanCtx)
		ctx = metadata.NewIncomingContext(ctx, metadata.Pairs(
			"x-grpc-web", "1",
			"x-choysum-depth", "4",
		))
		ctx = auth.ContextWithIdentity(ctx, &testIdentity{
			userID: "u1", tokenID: "t1",
			meta: map[string]any{"lang": "zh-CN"},
		})

		jsCtx := svc.buildJsContext(ctx)
		reqMeta := jsCtx["req"].(map[string]any)
		if reqMeta["kind"] != "grpc-web" || reqMeta["depth"] != 4 {
			t.Fatalf("req meta = %#v", reqMeta)
		}
		if reqMeta["traceId"] != spanCtx.TraceID().String() || reqMeta["spanId"] != spanCtx.SpanID().String() {
			t.Fatalf("trace meta = %#v, want trace %s span %s", reqMeta, spanCtx.TraceID(), spanCtx.SpanID())
		}
		if got := jsCtx["ctx"].(map[string]any)["lang"]; got != "zh-CN" {
			t.Fatalf("lang = %#v", got)
		}
	})

	t.Run("invalid depth stays zero and language alias fills lang", func(t *testing.T) {
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs("x-choysum-depth", "nope"))
		ctx = auth.ContextWithIdentity(ctx, &testIdentity{
			userID: "u1", tokenID: "t1",
			meta: map[string]any{"language": "en-US"},
		})
		jsCtx := svc.buildJsContext(ctx)
		reqMeta := jsCtx["req"].(map[string]any)
		if reqMeta["kind"] != "grpc" || reqMeta["depth"] != 0 {
			t.Fatalf("req meta = %#v", reqMeta)
		}
		if got := jsCtx["ctx"].(map[string]any)["lang"]; got != "en-US" {
			t.Fatalf("lang = %#v", got)
		}
	})

	t.Run("negative depth is ignored", func(t *testing.T) {
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs("x-choysum-depth", "-3"))
		jsCtx := svc.buildJsContext(ctx)
		if got := jsCtx["req"].(map[string]any)["depth"]; got != 0 {
			t.Fatalf("depth = %#v", got)
		}
	})

	t.Run("client ip metadata is normalized onto req", func(t *testing.T) {
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(
			"x-choysum-client-ip", "203.0.113.10:443",
		))
		jsCtx := svc.buildJsContext(ctx)
		if got := jsCtx["req"].(map[string]any)["clientIp"]; got != "203.0.113.10" {
			t.Fatalf("clientIp = %#v", got)
		}
	})

	t.Run("client ip falls back to grpc peer", func(t *testing.T) {
		ctx := peer.NewContext(context.Background(), &peer.Peer{
			Addr: &net.TCPAddr{IP: net.ParseIP("198.51.100.20"), Port: 9},
		})
		jsCtx := svc.buildJsContext(ctx)
		if got := jsCtx["req"].(map[string]any)["clientIp"]; got != "198.51.100.20" {
			t.Fatalf("clientIp = %#v", got)
		}
	})

	t.Run("any company ids drop blanks and disallowed active", func(t *testing.T) {
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{
			userID: "u1", tokenID: "t1",
			meta: map[string]any{
				"allowedCompanyIds": []any{"A", "", 7, "B"},
				"activeCompanyId":   "Z",
				"enabledCompanyIds": []any{"A", "A", " ", "Z", "B"},
			},
		})
		jsCtx := svc.buildJsContext(ctx)
		ctxMap := jsCtx["ctx"].(map[string]any)
		if ctxMap["activeCompanyId"] != "A" {
			t.Fatalf("activeCompanyId = %#v", ctxMap["activeCompanyId"])
		}
		enabled, ok := ctxMap["enabledCompanyIds"].([]string)
		if !ok || len(enabled) != 2 || enabled[0] != "A" || enabled[1] != "B" {
			t.Fatalf("enabledCompanyIds = %#v", ctxMap["enabledCompanyIds"])
		}
		identity := jsCtx["identity"].(map[string]any)
		allowed, ok := identity["allowedCompanyIds"].([]string)
		if !ok || len(allowed) != 2 || allowed[0] != "A" || allowed[1] != "B" {
			t.Fatalf("allowedCompanyIds = %#v", identity["allowedCompanyIds"])
		}
	})

	t.Run("empty active adopts first enabled company", func(t *testing.T) {
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{
			userID: "u1", tokenID: "t1",
			meta: map[string]any{"enabledCompanyIds": []string{"B", "C"}},
		})
		ctxMap := svc.buildJsContext(ctx)["ctx"].(map[string]any)
		if ctxMap["activeCompanyId"] != "B" {
			t.Fatalf("activeCompanyId = %#v", ctxMap["activeCompanyId"])
		}
		enabled := ctxMap["enabledCompanyIds"].([]string)
		if len(enabled) != 2 || enabled[0] != "B" || enabled[1] != "C" {
			t.Fatalf("enabledCompanyIds = %#v", enabled)
		}
	})

	t.Run("allowed list refills active when nothing else is set", func(t *testing.T) {
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{
			userID: "u1", tokenID: "t1",
			meta: map[string]any{"allowedCompanyIds": []string{"A", "B"}},
		})
		ctxMap := svc.buildJsContext(ctx)["ctx"].(map[string]any)
		if ctxMap["activeCompanyId"] != "A" {
			t.Fatalf("activeCompanyId = %#v", ctxMap["activeCompanyId"])
		}
		enabled := ctxMap["enabledCompanyIds"].([]string)
		if len(enabled) != 1 || enabled[0] != "A" {
			t.Fatalf("enabledCompanyIds = %#v", enabled)
		}
	})

	t.Run("disallowed companies fall back to the first allowed id", func(t *testing.T) {
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{
			userID: "u1", tokenID: "t1",
			meta: map[string]any{
				"allowedCompanyIds": []string{"A"},
				"activeCompanyId":   "Z",
				"enabledCompanyIds": []string{"Z", "Z"},
			},
		})
		ctxMap := svc.buildJsContext(ctx)["ctx"].(map[string]any)
		if ctxMap["activeCompanyId"] != "A" {
			t.Fatalf("activeCompanyId = %#v", ctxMap["activeCompanyId"])
		}
		enabled := ctxMap["enabledCompanyIds"].([]string)
		if len(enabled) != 1 || enabled[0] != "A" {
			t.Fatalf("enabledCompanyIds = %#v", enabled)
		}
	})

	t.Run("active company is prepended when it is missing from enabled", func(t *testing.T) {
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{
			userID: "u1", tokenID: "t1",
			meta: map[string]any{
				"activeCompanyId":   "A",
				"enabledCompanyIds": []string{"B"},
			},
		})
		ctxMap := svc.buildJsContext(ctx)["ctx"].(map[string]any)
		enabled := ctxMap["enabledCompanyIds"].([]string)
		if ctxMap["activeCompanyId"] != "A" || len(enabled) != 2 || enabled[0] != "A" || enabled[1] != "B" {
			t.Fatalf("ctx = %#v", ctxMap)
		}
	})

	t.Run("non context baggage and blank values are ignored", func(t *testing.T) {
		debugMember, err := baggage.NewMember("debug", "1")
		if err != nil {
			t.Fatalf("debug member: %v", err)
		}
		blankLang, err := baggage.NewMember("ctx.lang", "")
		if err != nil {
			t.Fatalf("blank lang member: %v", err)
		}
		tzMember, err := baggage.NewMember("ctx.tz", "Europe/Berlin")
		if err != nil {
			t.Fatalf("tz member: %v", err)
		}
		bag, err := baggage.New(debugMember, blankLang, tzMember)
		if err != nil {
			t.Fatalf("baggage: %v", err)
		}
		ctx := baggage.ContextWithBaggage(context.Background(), bag)
		ctxMap := svc.buildJsContext(ctx)["ctx"].(map[string]any)
		if _, ok := ctxMap["lang"]; ok {
			t.Fatalf("blank baggage lang should be ignored, got %#v", ctxMap["lang"])
		}
		if ctxMap["tz"] != "Europe/Berlin" || ctxMap["clientTz"] != "Europe/Berlin" {
			t.Fatalf("tz = %#v", ctxMap)
		}
	})

	t.Run("client baggage cannot inject sudo", func(t *testing.T) {
		sudoMember, err := baggage.NewMember("ctx.sudo", "true")
		if err != nil {
			t.Fatalf("sudo member: %v", err)
		}
		bag, err := baggage.New(sudoMember)
		if err != nil {
			t.Fatalf("baggage: %v", err)
		}
		ctx := baggage.ContextWithBaggage(context.Background(), bag)
		ctxMap := svc.buildJsContext(ctx)["ctx"].(map[string]any)
		if _, ok := ctxMap["sudo"]; ok {
			t.Fatalf("client baggage must not inject ctx.sudo, got %#v", ctxMap)
		}
	})
}

func TestInvokeTargetMethod_InvalidPayload(t *testing.T) {
	loader.Global().RegisterProto("payloadguard/echo.proto", `syntax = "proto3";
package payloadguard;

service Echo {
  rpc Run(RunReq) returns (RunResp);
}

message RunReq { int32 count = 1; }
message RunResp { string result = 1; }
`)
	runtimeScope := newHelperScope(t.TempDir())
	svc := &ApplicationService{runtimeScope: runtimeScope}
	_, err := svc.invokeTargetMethod(context.Background(), runtimeScope, map[string]interface{}{}, nil, &executeJobRequest{
		FullMethod: "payloadguard.Echo/Run",
		Payload:    map[string]interface{}{"count": "nope"},
	})
	if status.Code(err) != codes.InvalidArgument || status.Convert(err).Message() != "invalid payload format" {
		t.Fatalf("invalid payload = %v", err)
	}
}
