// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"errors"
	"net"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth"
	grpcclient "github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/test/bufconn"
	"google.golang.org/protobuf/types/dynamicpb"
)

const googleProtobufStructProto = `syntax = "proto3";
package google.protobuf;

message Struct {
  map<string, Value> fields = 1;
}

message Value {
  oneof kind {
    NullValue null_value = 1;
    double number_value = 2;
    string string_value = 3;
    bool bool_value = 4;
    Struct struct_value = 5;
    ListValue list_value = 6;
  }
}

message ListValue {
  repeated Value values = 1;
}

enum NullValue {
  NULL_VALUE = 0;
}
`

const guardACLTestProto = `
syntax = "proto3";
package auth;
import "google/protobuf/struct.proto";

message MethodAccessDecision {
  bool allowed = 1;
  string reason = 2;
  repeated string hitRuleIds = 3;
}
message User_CheckMethodAccess_Req {
  google.protobuf.Value req = 1;
}
message User_CheckMethodAccess_Resp {
  MethodAccessDecision result = 1;
}
service User {
  rpc CheckMethodAccess (User_CheckMethodAccess_Req) returns (User_CheckMethodAccess_Resp);
}
`

func TestCheckMethodAccess_GRPCClientDecisionEnvelope(t *testing.T) {
	runtimeScope := newHelperScope(t.TempDir())
	runtimeScope.cfg.Auth.Enabled = true
	runtimeScope.cfg.Auth.GrpcMethodAccess = true
	runtimeScope.cfg.Auth.GrpcEntryPolicy = nil

	loader.Global().RegisterProto("google/protobuf/struct.proto", googleProtobufStructProto)
	loader.Global().RegisterProto("auth/check_method_access.proto", guardACLTestProto)
	md, err := loader.Global().GetMethodDescriptor("auth.User.CheckMethodAccess")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}

	lis := bufconn.Listen(1024 * 1024)
	grpcServer := grpc.NewServer()
	grpcServer.RegisterService(&grpc.ServiceDesc{
		ServiceName: "auth.User",
		Methods: []grpc.MethodDesc{{
			MethodName: "CheckMethodAccess",
			Handler: func(_ any, ctx context.Context, dec func(any) error, interceptor grpc.UnaryServerInterceptor) (any, error) {
				in := dynamicpb.NewMessage(md.Input())
				if err := dec(in); err != nil {
					return nil, err
				}
				handler := func(context.Context, any) (any, error) {
					out := dynamicpb.NewMessage(md.Output())
					if err := converter.MapToMessage(map[string]interface{}{
						"result": map[string]interface{}{
							"allowed":    true,
							"reason":     "grpc_allow",
							"hitRuleIds": []string{"rule-grpc"},
						},
					}, out); err != nil {
						return nil, err
					}
					return out, nil
				}
				if interceptor == nil {
					return handler(ctx, in)
				}
				return interceptor(ctx, in, &grpc.UnaryServerInfo{FullMethod: "/auth.User/CheckMethodAccess"}, handler)
			},
		}},
	}, nil)
	go func() { _ = grpcServer.Serve(lis) }()
	t.Cleanup(grpcServer.Stop)

	var conn *grpc.ClientConn
	t.Cleanup(func() {
		if conn != nil {
			_ = conn.Close()
		}
	})
	dialer := func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		if serviceName != "auth.User" {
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

	svc := &ApplicationService{
		runtimeScope:  runtimeScope,
		hasGrpcMethod: func(string) bool { return false }, // force dynamic gRPC fallback
	}
	ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u1", tokenID: "t1"})
	ctx = grpcclient.ContextWithServiceDialer(ctx, dialer)

	allowed, routing, diag, err := svc.guard().checkMethodAccess(
		ctx,
		runtimeScope,
		map[string]interface{}{"req": map[string]any{"depth": 0}},
		"/base.Company/Create",
		"co-1",
	)
	if err != nil {
		t.Fatalf("checkMethodAccess: %v", err)
	}
	if !allowed || routing != nil {
		t.Fatalf("allowed=%v routing=%#v", allowed, routing)
	}
	if diag.reason != "grpc_allow" || len(diag.hitRuleIds) != 1 || diag.hitRuleIds[0] != "rule-grpc" {
		t.Fatalf("diag = %+v", diag)
	}
}
