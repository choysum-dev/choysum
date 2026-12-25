// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package hub

import (
	"context"
	"errors"
	"net"
	"testing"

	"github.com/choysum-dev/choysum/internal/auth/methodaccess"
	"github.com/choysum-dev/choysum/pkg/auth"
	grpcclient "github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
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

func authCtx(t *testing.T) context.Context {
	t.Helper()
	return authCtxWithGRPCDecision(t, true, nil)
}

func authCtxDenied(t *testing.T) context.Context {
	t.Helper()
	return authCtxWithGRPCDecision(t, false, nil)
}

func authCtxError(t *testing.T) context.Context {
	t.Helper()
	return authCtxWithGRPCDecision(t, false, errors.New("auth rpc down"))
}

func authCtxWithGRPCDecision(t *testing.T, allowed bool, rpcErr error) context.Context {
	t.Helper()
	registerCheckMethodAccessProto(t)
	md, err := loader.Global().GetMethodDescriptor(methodaccess.LocalService)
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
					if rpcErr != nil {
						return nil, rpcErr
					}
					out := dynamicpb.NewMessage(md.Output())
					if err := converter.MapToMessage(map[string]interface{}{
						"result": map[string]interface{}{
							"allowed": allowed,
							"reason":  "test",
						},
					}, out); err != nil {
						return nil, err
					}
					return out, nil
				}
				if interceptor == nil {
					return handler(ctx, in)
				}
				return interceptor(ctx, in, &grpc.UnaryServerInfo{FullMethod: methodaccess.FullMethod}, handler)
			},
		}},
	}, nil)
	go func() { _ = grpcServer.Serve(lis) }()
	t.Cleanup(grpcServer.Stop)
	dialer := func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		if serviceName != "auth.User" {
			return nil, errors.New("unexpected service")
		}
		return grpc.DialContext(ctx, "bufnet",
			grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
			grpc.WithTransportCredentials(insecure.NewCredentials()),
		)
	}
	ctx := auth.ContextWithIdentity(context.Background(), stubIdentity{})
	return grpcclient.ContextWithServiceDialer(ctx, dialer)
}

type aclJSExecutor struct {
	inner   jsexecutor.JsExecutor
	allowed bool
	err     error
}

func (e aclJSExecutor) AppendJsScripts(scripts ...*jsengine.JsScript) {
	if e.inner != nil {
		e.inner.AppendJsScripts(scripts...)
	}
}
func (e aclJSExecutor) Start() error {
	if e.inner != nil {
		return e.inner.Start()
	}
	return nil
}
func (e aclJSExecutor) Stop() error {
	if e.inner != nil {
		return e.inner.Stop()
	}
	return nil
}
func (e aclJSExecutor) Execute(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	if req != nil && req.Service == methodaccess.LocalService {
		if e.err != nil {
			return nil, e.err
		}
		return &jsengine.JsResponse{Result: map[string]any{
			"allowed":    e.allowed,
			"reason":     "test",
			"hitRuleIds": []any{},
		}}, nil
	}
	if e.inner != nil {
		return e.inner.Execute(ctx, req)
	}
	return &jsengine.JsResponse{}, nil
}
func (e aclJSExecutor) GetJsScripts() []*jsengine.JsScript {
	if e.inner != nil {
		return e.inner.GetJsScripts()
	}
	return nil
}
func (e aclJSExecutor) SetJsScripts(scripts []*jsengine.JsScript) {
	if e.inner != nil {
		e.inner.SetJsScripts(scripts)
	}
}
func (e aclJSExecutor) Reload(scripts ...*jsengine.JsScript) error {
	if e.inner != nil {
		return e.inner.Reload(scripts...)
	}
	return nil
}

func withAllowACL(deps Deps) Deps {
	deps.HasGrpcMethod = func(method string) bool { return method == methodaccess.FullMethod }
	deps.JSExecutor = aclJSExecutor{inner: deps.JSExecutor, allowed: true}
	return deps
}

func withDenyACL(deps Deps) Deps {
	deps.HasGrpcMethod = func(method string) bool { return method == methodaccess.FullMethod }
	deps.JSExecutor = aclJSExecutor{inner: deps.JSExecutor, allowed: false}
	return deps
}

func withErrorACL(deps Deps) Deps {
	deps.HasGrpcMethod = func(method string) bool { return method == methodaccess.FullMethod }
	deps.JSExecutor = aclJSExecutor{inner: deps.JSExecutor, err: errors.New("js acl down")}
	return deps
}

func TestCheckModelImportAccessLocalJS(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	ctx := auth.ContextWithIdentity(context.Background(), stubIdentity{})
	if err := checkModelImportAccess(ctx, withAllowACL(Deps{RuntimeScope: runtimeScope}), "base.Country", ""); err != nil {
		t.Fatalf("allow: %v", err)
	}
	if err := checkModelImportAccess(ctx, withDenyACL(Deps{RuntimeScope: runtimeScope}), "base.Country", ""); err == nil || status.Code(err) != codes.PermissionDenied {
		t.Fatalf("deny: %v", err)
	}
	if err := checkModelImportAccess(ctx, withErrorACL(Deps{RuntimeScope: runtimeScope}), "base.Country", ""); err == nil {
		t.Fatal("expected JS ACL error")
	}
}

func TestCheckModelImportAccessGRPCFallback(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	ctx := authCtx(t)
	if err := checkModelImportAccess(ctx, Deps{RuntimeScope: runtimeScope}, "base.Country", ""); err != nil {
		t.Fatalf("fallback allow: %v", err)
	}
	if err := checkModelImportAccess(authCtxDenied(t), Deps{RuntimeScope: runtimeScope}, "base.Country", ""); err == nil {
		t.Fatal("expected fallback deny")
	}
}
