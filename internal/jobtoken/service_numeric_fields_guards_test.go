// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"context"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"google.golang.org/grpc/metadata"
	"google.golang.org/protobuf/types/dynamicpb"
)

func TestServiceUnaryHandlerAcceptsIntNumericFields(t *testing.T) {
	methodDesc, err := MethodDesc()
	if err != nil {
		t.Fatalf("MethodDesc error: %v", err)
	}
	runtimeScope := newJobTokenScope("development")
	runtimeScope.cfg.Auth.InternalKey = "secret"
	fakeAuth := &fakeAuthenticator{issueToken: "int-fields", issueExp: 44}
	handler := NewService(runtimeScope, fakeAuth).unaryHandler(methodDesc)
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))

	req := dynamicpb.NewMessage(methodDesc.Input())
	if err := converter.MapToMessage(map[string]interface{}{
		"job_id":               "job-int",
		"target_app":           "auth",
		"full_method":          "/auth.Task/Run",
		"scheduler_user_id":    "u-int",
		"triggered_by_user_id": "u-int-2",
		"attempt":              9,
		"ttl_ms":               800,
	}, req); err != nil {
		t.Fatalf("MapToMessage: %v", err)
	}
	if _, err := handler(ctx, req); err != nil {
		t.Fatalf("handler: %v", err)
	}
	if fakeAuth.lastMeta["attempt"] != int64(9) || fakeAuth.lastMeta["ttlMs"] != int64(800) {
		t.Fatalf("meta = %#v", fakeAuth.lastMeta)
	}
	if fakeAuth.lastTTL != 800*time.Millisecond {
		t.Fatalf("ttl = %s", fakeAuth.lastTTL)
	}
}
