// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"context"
	"strings"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

func TestServiceUnaryHandlerRejectsUnexpectedRequestType(t *testing.T) {
	t.Parallel()
	methodDesc, err := MethodDesc()
	if err != nil {
		t.Fatalf("MethodDesc: %v", err)
	}
	runtimeScope := newJobTokenScope("development")
	runtimeScope.cfg.Auth.InternalKey = "secret"
	handler := NewService(runtimeScope, &fakeAuthenticator{issueToken: "t", issueExp: 1}).unaryHandler(methodDesc)
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
	_, err = handler(ctx, "not-a-dynamic-message")
	if status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), "unexpected request type") {
		t.Fatalf("err = %v", err)
	}
}
