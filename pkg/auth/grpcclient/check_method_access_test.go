// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package grpcclient

import (
	"context"
	"errors"
	"net"
	"testing"

	grpcclient "github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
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

func registerCheckMethodAccessProto(t *testing.T) {
	t.Helper()
	loader.Global().RegisterProto("google/protobuf/struct.proto", googleProtobufStructProto)
	loader.Global().RegisterProto("auth/check_method_access.proto", checkMethodAccessTestProto)
}

func TestCloneMetadata(t *testing.T) {
	t.Run("nil becomes empty metadata", func(t *testing.T) {
		got := cloneMetadata(nil)
		if got == nil {
			t.Fatal("expected empty metadata map")
		}
		if len(got) != 0 {
			t.Fatalf("expected empty metadata, got %#v", got)
		}
	})

	t.Run("copies slices", func(t *testing.T) {
		original := metadata.MD{
			"x-trace": {"trace-1", "trace-2"},
		}

		cloned := cloneMetadata(original)
		original["x-trace"][0] = "mutated"

		if cloned["x-trace"][0] != "trace-1" {
			t.Fatalf("expected cloned metadata to keep original value, got %#v", cloned)
		}
		cloned["x-trace"][1] = "changed-copy"
		if original["x-trace"][1] != "trace-2" {
			t.Fatalf("expected original metadata to stay unchanged, got %#v", original)
		}
	})
}

func TestDecisionFromMap(t *testing.T) {
	if got := decisionFromMap(nil); got.Allowed || got.Reason != "" || len(got.HitRuleIds) != 0 {
		t.Fatalf("nil result: %+v", got)
	}
	got := decisionFromMap(map[string]interface{}{
		"allowed":    true,
		"reason":     "global_allow",
		"hitRuleIds": []any{"r1", "r2"},
	})
	if !got.Allowed || got.Reason != "global_allow" || len(got.HitRuleIds) != 2 || got.HitRuleIds[0] != "r1" {
		t.Fatalf("decisionFromMap: %+v", got)
	}
}

func TestHitRuleIdsFromAny(t *testing.T) {
	if got := hitRuleIdsFromAny(nil); got != nil {
		t.Fatalf("nil: %#v", got)
	}
	got := hitRuleIdsFromAny([]string{" r1 ", "", "r2"})
	if len(got) != 2 || got[0] != "r1" || got[1] != "r2" {
		t.Fatalf("[]string: %#v", got)
	}
	if got := hitRuleIdsFromAny(7); got != nil {
		t.Fatalf("default: %#v", got)
	}
}

func TestCheckMethodAccess(t *testing.T) {
	t.Run("returns grpc result and forwards incoming metadata", func(t *testing.T) {
		registerCheckMethodAccessProto(t)
		server := &recordingDynamicUserServer{
			allowed:    true,
			reason:     "allow_rule",
			hitRuleIds: []string{"rule-1"},
		}
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(
			"x-choysum-trace", "trace-1",
			"x-choysum-trace", "trace-2",
			"x-company", "c-9",
		))
		ctx = grpcclient.ContextWithServiceDialer(ctx, newDynamicUserServiceDialer(t, server))

		decision, err := CheckMethodAccess(ctx, "company-1", "/sales.Order/Read")
		if err != nil {
			t.Fatalf("CheckMethodAccess returned error: %v", err)
		}
		if !decision.Allowed || decision.Reason != "allow_rule" || len(decision.HitRuleIds) != 1 || decision.HitRuleIds[0] != "rule-1" {
			t.Fatalf("unexpected decision: %+v", decision)
		}
		if server.lastCompany != "company-1" || server.lastMethod != "/sales.Order/Read" {
			t.Fatalf("unexpected request: company=%q method=%q", server.lastCompany, server.lastMethod)
		}
		if got := server.lastMD.Get("x-choysum-trace"); len(got) != 2 || got[0] != "trace-1" || got[1] != "trace-2" {
			t.Fatalf("unexpected forwarded trace metadata: %#v", server.lastMD)
		}
		if got := server.lastMD.Get("x-company"); len(got) != 1 || got[0] != "c-9" {
			t.Fatalf("unexpected forwarded company metadata: %#v", server.lastMD)
		}
	})

	t.Run("nil result is deny decision", func(t *testing.T) {
		registerCheckMethodAccessProto(t)
		server := &recordingDynamicUserServer{omitResult: true}
		ctx := grpcclient.ContextWithServiceDialer(context.Background(), newDynamicUserServiceDialer(t, server))
		decision, err := CheckMethodAccess(ctx, "company-1", "/sales.Order/Read")
		if err != nil {
			t.Fatalf("CheckMethodAccess returned error: %v", err)
		}
		if decision.Allowed {
			t.Fatalf("expected deny on nil result, got %+v", decision)
		}
	})

	t.Run("returns missing descriptor errors", func(t *testing.T) {
		loader.ResetGlobalForTests()
		_, err := CheckMethodAccess(context.Background(), "company-1", "/sales.Order/Read")
		if err == nil {
			t.Fatal("expected missing descriptor error")
		}
	})

	t.Run("returns dial errors", func(t *testing.T) {
		registerCheckMethodAccessProto(t)
		_, err := CheckMethodAccess(context.Background(), "company-1", "/sales.Order/Read")
		if err == nil {
			t.Fatal("expected dial error")
		}
		var missingDialer *grpcclient.MissingServiceDialerError
		if !errors.As(err, &missingDialer) {
			t.Fatalf("expected MissingServiceDialerError, got %T (%v)", err, err)
		}
	})

	t.Run("returns request convert errors", func(t *testing.T) {
		loader.ResetGlobalForTests()
		loader.Global().RegisterProto("google/protobuf/struct.proto", googleProtobufStructProto)
		loader.Global().RegisterProto("auth/check_method_access.proto", `
syntax = "proto3";
package auth;
message User_CheckMethodAccess_Req {
  string request = 1;
}
message User_CheckMethodAccess_Resp {
  string result = 1;
}
service User {
  rpc CheckMethodAccess (User_CheckMethodAccess_Req) returns (User_CheckMethodAccess_Resp);
}
`)
		_, err := CheckMethodAccess(context.Background(), "company-1", "/sales.Order/Read")
		if err == nil {
			t.Fatal("expected request convert error")
		}
	})

	t.Run("returns response convert errors", func(t *testing.T) {
		registerCheckMethodAccessProto(t)
		loader.Global().RegisterProto("auth/check_method_access.proto", `
syntax = "proto3";
package auth;
import "google/protobuf/struct.proto";
message User_CheckMethodAccess_Req {
  google.protobuf.Value req = 1;
}
service User {
  rpc CheckMethodAccess (User_CheckMethodAccess_Req) returns (google.protobuf.Value);
}
`)
		server := &recordingDynamicUserServer{omitResult: true}
		ctx := grpcclient.ContextWithServiceDialer(context.Background(), newDynamicUserServiceDialer(t, server))
		_, err := CheckMethodAccess(ctx, "company-1", "/sales.Order/Read")
		if err == nil {
			t.Fatal("expected response convert error")
		}
	})

	t.Run("returns rpc errors", func(t *testing.T) {
		registerCheckMethodAccessProto(t)
		server := &recordingDynamicUserServer{
			err: status.Error(codes.PermissionDenied, "denied"),
		}
		ctx := grpcclient.ContextWithServiceDialer(context.Background(), newDynamicUserServiceDialer(t, server))

		decision, err := CheckMethodAccess(ctx, "company-1", "/sales.Order/Delete")
		if err == nil {
			t.Fatal("expected rpc error")
		}
		if decision.Allowed {
			t.Fatal("expected fail-closed false result on rpc error")
		}
		if status.Code(err) != codes.PermissionDenied {
			t.Fatalf("expected permission denied, got %v", err)
		}
	})
}

type recordingDynamicUserServer struct {
	allowed     bool
	reason      string
	hitRuleIds  []string
	omitResult  bool
	err         error
	lastCompany string
	lastMethod  string
	lastMD      metadata.MD
}

func newDynamicUserServiceDialer(t *testing.T, server *recordingDynamicUserServer) grpcclient.ServiceDialer {
	t.Helper()

	md, err := loader.Global().GetMethodDescriptor(checkMethodAccessDescKey)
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
				handler := func(ctx context.Context, req any) (any, error) {
					msg := req.(*dynamicpb.Message)
					reqMap, convErr := converter.MessageToMap(msg)
					if convErr != nil {
						return nil, convErr
					}
					if fields, ok := reqMap["req"].(map[string]interface{}); ok {
						server.lastCompany, _ = fields["CompanyId"].(string)
						server.lastMethod, _ = fields["ServiceFullName"].(string)
					}
					if incoming, ok := metadata.FromIncomingContext(ctx); ok {
						server.lastMD = incoming
					} else {
						server.lastMD = metadata.MD{}
					}
					if server.err != nil {
						return nil, server.err
					}
					out := dynamicpb.NewMessage(md.Output())
					if server.omitResult {
						return out, nil
					}
					if err := converter.MapToMessage(map[string]interface{}{
						"result": map[string]interface{}{
							"allowed":    server.allowed,
							"reason":     server.reason,
							"hitRuleIds": server.hitRuleIds,
						},
					}, out); err != nil {
						return nil, err
					}
					return out, nil
				}
				if interceptor == nil {
					return handler(ctx, in)
				}
				info := &grpc.UnaryServerInfo{FullMethod: checkMethodAccessInvoke}
				return interceptor(ctx, in, info, handler)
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

	return func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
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
}
