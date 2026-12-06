// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsbridge

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
)

func demoEchoLoader(t *testing.T) *loader.ProtoLoader {
	t.Helper()
	loader.ResetGlobalForTests()
	t.Cleanup(loader.ResetGlobalForTests)
	pl := loader.New()
	pl.RegisterProto("demo/echo.proto", `
syntax = "proto3";
package demo;
message Req { string name = 1; }
message Resp { string name = 1; }
service Svc { rpc Echo(Req) returns (Resp); }
`)
	return pl
}

func TestDoUnaryCallMissingDialer(t *testing.T) {
	pl := demoEchoLoader(t)
	_, err := doUnaryCall(context.Background(), pl, "demo.Svc", "demo.Svc.Echo", "/demo.Svc/Echo", map[string]interface{}{
		"name": "a",
	})
	if err == nil || status.Code(err) == codes.OK || !strings.Contains(err.Error(), "dialer") {
		t.Fatalf("missing dialer = %v", err)
	}
}

func TestDoUnaryCallInvokeError(t *testing.T) {
	pl := demoEchoLoader(t)
	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()
	ctx = client.ContextWithServiceDialer(ctx, func(context.Context, string) (*grpc.ClientConn, error) {
		return grpc.NewClient("passthrough:///127.0.0.1:1", grpc.WithTransportCredentials(insecure.NewCredentials()))
	})
	_, err := doUnaryCall(ctx, pl, "demo.Svc", "demo.Svc.Echo", "/demo.Svc/Echo", map[string]interface{}{
		"name": "a",
	})
	if err == nil || status.Code(err) == codes.OK {
		t.Fatalf("invoke error = %v", err)
	}
	if errors.Is(err, context.Canceled) {
		t.Fatal("invoke canceled before the call")
	}
}
