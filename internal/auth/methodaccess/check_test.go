// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package methodaccess

import (
	"context"
	"errors"
	"net"
	"testing"

	grpcclient "github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"github.com/choysum-dev/choysum/pkg/jsengine"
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

const checkMethodAccessTestProto = `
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

type stubExecutor struct {
	result any
	err    error
	last   *jsengine.JsRequest
}

func (s *stubExecutor) Execute(_ context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	s.last = req
	if s.err != nil {
		return nil, s.err
	}
	return &jsengine.JsResponse{Result: s.result, Routing: &jsengine.JsExecutionRouting{ThreadID: 7}}, nil
}

func TestCheckLocalJSAllowDenyAndError(t *testing.T) {
	exec := &stubExecutor{result: map[string]any{
		"allowed":    true,
		"reason":     "js_allow",
		"hitRuleIds": []any{"r2", "r1", "r1"},
	}}
	got, err := Check(context.Background(), Options{
		JSExecutor:      exec,
		HasLocalMethod:  func() bool { return true },
		JSCtx:           map[string]interface{}{"identity": map[string]any{"userId": "u1"}},
		CompanyID:       "co-1",
		ServiceFullName: "/base.Company/Create",
	})
	if err != nil {
		t.Fatalf("Check: %v", err)
	}
	if !got.Allowed || !got.Local || got.Reason != "js_allow" {
		t.Fatalf("result = %+v", got)
	}
	if len(got.HitRuleIds) != 2 || got.HitRuleIds[0] != "r1" {
		t.Fatalf("hitRuleIds = %#v", got.HitRuleIds)
	}
	if got.Routing == nil || got.Routing.ThreadID != 7 {
		t.Fatalf("routing = %#v", got.Routing)
	}
	if exec.last == nil || exec.last.Service != LocalService {
		t.Fatalf("js request = %#v", exec.last)
	}

	denyExec := &stubExecutor{result: map[string]any{"allowed": false, "reason": "js_deny"}}
	got, err = Check(context.Background(), Options{
		JSExecutor:     denyExec,
		HasLocalMethod: func() bool { return true },
	})
	if err != nil {
		t.Fatalf("deny Check: %v", err)
	}
	if got.Allowed {
		t.Fatal("expected deny")
	}

	errExec := &stubExecutor{err: errors.New("js down")}
	_, err = Check(context.Background(), Options{
		JSExecutor:     errExec,
		HasLocalMethod: func() bool { return true },
	})
	if err == nil {
		t.Fatal("expected JS execution error")
	}
}

func TestCheckFallsBackWhenHasLocalMethodNil(t *testing.T) {
	loader.Global().RegisterProto("google/protobuf/struct.proto", googleProtobufStructProto)
	loader.Global().RegisterProto("auth/check_method_access.proto", checkMethodAccessTestProto)
	ctx := grpcclient.ContextWithServiceDialer(context.Background(), newFallbackDialer(t, true, "grpc_allow", []string{"rule-grpc"}))
	got, err := Check(ctx, Options{
		JSExecutor:      &stubExecutor{result: map[string]any{"allowed": false}},
		HasLocalMethod:  nil,
		CompanyID:       "co-1",
		ServiceFullName: "/base.Company/Create",
	})
	if err != nil {
		t.Fatalf("Check: %v", err)
	}
	if !got.Allowed || got.Local || got.Reason != "grpc_allow" {
		t.Fatalf("fallback result = %+v", got)
	}
}

func newFallbackDialer(t *testing.T, allowed bool, reason string, hitRuleIds []string) grpcclient.ServiceDialer {
	t.Helper()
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
							"allowed":    allowed,
							"reason":     reason,
							"hitRuleIds": hitRuleIds,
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
	return func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		return grpc.DialContext(ctx, "bufnet",
			grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
			grpc.WithTransportCredentials(insecure.NewCredentials()),
		)
	}
}
