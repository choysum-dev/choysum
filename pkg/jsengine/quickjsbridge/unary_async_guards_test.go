// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsbridge

import (
	"context"
	"errors"
	"net"
	"strings"
	"testing"

	"github.com/buke/quickjs-go"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/test/bufconn"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

func TestUnaryCallFuncPromiseHappyPath(t *testing.T) {
	pl := demoEchoLoader(t)

	lis := bufconn.Listen(1024 * 1024)
	server := grpc.NewServer()
	md, err := pl.GetMethodDescriptor("demo.Svc.Echo")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	server.RegisterService(&grpc.ServiceDesc{
		ServiceName: "demo.Svc",
		Methods: []grpc.MethodDesc{{
			MethodName: "Echo",
			Handler: func(srv any, ctx context.Context, dec func(any) error, interceptor grpc.UnaryServerInterceptor) (any, error) {
				in := dynamicpb.NewMessage(md.Input())
				if err := dec(in); err != nil {
					return nil, err
				}
				out := dynamicpb.NewMessage(md.Output())
				out.Set(md.Output().Fields().ByName("name"), in.Get(md.Input().Fields().ByName("name")))
				return out, nil
			},
		}},
	}, nil)
	go func() { _ = server.Serve(lis) }()
	t.Cleanup(func() {
		server.Stop()
		_ = lis.Close()
	})

	engine := newTestQuickjsEngine(t, WithGrpc(nil))
	proto := `
syntax = "proto3";
package demo;
message Req { string name = 1; }
message Resp { string name = 1; }
service Svc { rpc Echo(Req) returns (Resp); }
`
	if err := engine.Load([]*jsengine.JsScript{{
		FileName: "grpc-unary-happy.js",
		Content: `
			$choysum.grpc.registerProto("demo/echo.proto", ` + "`" + proto + "`" + `);
			globalThis.$choysum.__rpc__ = async function(req) {
				const resp = await $choysum.grpc.unary("demo.Svc", "Echo", { name: req.id });
				return { id: req.id, result: resp, context: {} };
			};
		`,
	}}); err != nil {
		t.Fatalf("Load: %v", err)
	}

	execCtx := auth.ContextWithAccessToken(context.Background(), "access-token")
	execCtx = client.ContextWithServiceDialer(execCtx, func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		if serviceName != "demo.Svc" {
			t.Fatalf("serviceName = %q", serviceName)
		}
		return grpc.DialContext(ctx, "bufnet",
			grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
			grpc.WithTransportCredentials(insecure.NewCredentials()),
		)
	})

	resp, err := engine.Execute(execCtx, &jsengine.JsRequest{Id: "wave-grpc", Service: "demo"})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	result, ok := resp.Result.(map[string]interface{})
	if !ok {
		t.Fatalf("result type = %T", resp.Result)
	}
	if result["name"] != "wave-grpc" {
		t.Fatalf("result = %#v", result)
	}
}

func TestUnaryCallFuncPromiseRejectsBadMethod(t *testing.T) {
	loader.ResetGlobalForTests()
	t.Cleanup(loader.ResetGlobalForTests)

	engine := newTestQuickjsEngine(t, WithGrpc(nil))
	if err := engine.Load([]*jsengine.JsScript{{
		FileName: "grpc-unary-bad-method.js",
		Content: `
			globalThis.$choysum.__rpc__ = async function(req) {
				try {
					await $choysum.grpc.unary("demo.Svc", " ", { name: "x" });
					return { id: req.id, result: { ok: true }, context: {} };
				} catch (err) {
					return { id: req.id, result: { error: String(err) }, context: {} };
				}
			};
		`,
	}}); err != nil {
		t.Fatalf("Load: %v", err)
	}

	execCtx := auth.ContextWithAccessToken(context.Background(), "access-token")
	resp, err := engine.Execute(execCtx, &jsengine.JsRequest{Id: "bad-method", Service: "demo"})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	result, ok := resp.Result.(map[string]interface{})
	if !ok {
		t.Fatalf("result type = %T", resp.Result)
	}
	msg, _ := result["error"].(string)
	if !strings.Contains(msg, "method name cannot be empty") {
		t.Fatalf("error = %#v", result)
	}
}

func TestUnaryCallFuncPromiseRejectsBadPayload(t *testing.T) {
	loader.ResetGlobalForTests()
	t.Cleanup(loader.ResetGlobalForTests)

	engine := newTestQuickjsEngine(t, WithGrpc(nil))
	if err := engine.Load([]*jsengine.JsScript{{
		FileName: "grpc-unary-bad-payload.js",
		Content: `
			globalThis.$choysum.__rpc__ = async function(req) {
				try {
					await $choysum.grpc.unary("demo.Svc", "Echo", 42);
					return { id: req.id, result: { ok: true }, context: {} };
				} catch (err) {
					return { id: req.id, result: { error: String(err) }, context: {} };
				}
			};
		`,
	}}); err != nil {
		t.Fatalf("Load: %v", err)
	}

	execCtx := auth.ContextWithAccessToken(context.Background(), "access-token")
	resp, err := engine.Execute(execCtx, &jsengine.JsRequest{Id: "bad-payload", Service: "demo"})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	result, ok := resp.Result.(map[string]interface{})
	if !ok {
		t.Fatalf("result type = %T", resp.Result)
	}
	msg, _ := result["error"].(string)
	if msg == "" {
		t.Fatalf("expected reject error, got %#v", result)
	}
}

func TestDoUnaryCallResponseMapFailure(t *testing.T) {
	pl := demoEchoLoader(t)

	lis := bufconn.Listen(1024 * 1024)
	server := grpc.NewServer()
	md, err := pl.GetMethodDescriptor("demo.Svc.Echo")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	server.RegisterService(&grpc.ServiceDesc{
		ServiceName: "demo.Svc",
		Methods: []grpc.MethodDesc{{
			MethodName: "Echo",
			Handler: func(srv any, ctx context.Context, dec func(any) error, interceptor grpc.UnaryServerInterceptor) (any, error) {
				in := dynamicpb.NewMessage(md.Input())
				if err := dec(in); err != nil {
					return nil, err
				}
				out := dynamicpb.NewMessage(md.Output())
				out.Set(md.Output().Fields().ByName("name"), in.Get(md.Input().Fields().ByName("name")))
				return out, nil
			},
		}},
	}, nil)
	go func() { _ = server.Serve(lis) }()
	t.Cleanup(func() {
		server.Stop()
		_ = lis.Close()
	})

	prev := grpcMessageToMap
	t.Cleanup(func() { grpcMessageToMap = prev })
	grpcMessageToMap = func(protoreflect.Message) (map[string]interface{}, error) {
		return nil, errors.New("map boom")
	}

	ctx := client.ContextWithServiceDialer(context.Background(), func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		return grpc.DialContext(ctx, "bufnet",
			grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
			grpc.WithTransportCredentials(insecure.NewCredentials()),
		)
	})
	_, err = doUnaryCall(ctx, pl, "demo.Svc", "demo.Svc.Echo", "/demo.Svc/Echo", map[string]interface{}{"name": "x"})
	if err == nil || !strings.Contains(err.Error(), "failed to convert response") {
		t.Fatalf("doUnaryCall = %v", err)
	}
}

func TestUnaryCallFuncPromiseRejectsMarshalFailure(t *testing.T) {
	pl := demoEchoLoader(t)

	lis := bufconn.Listen(1024 * 1024)
	server := grpc.NewServer()
	md, err := pl.GetMethodDescriptor("demo.Svc.Echo")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	server.RegisterService(&grpc.ServiceDesc{
		ServiceName: "demo.Svc",
		Methods: []grpc.MethodDesc{{
			MethodName: "Echo",
			Handler: func(srv any, ctx context.Context, dec func(any) error, interceptor grpc.UnaryServerInterceptor) (any, error) {
				in := dynamicpb.NewMessage(md.Input())
				if err := dec(in); err != nil {
					return nil, err
				}
				out := dynamicpb.NewMessage(md.Output())
				out.Set(md.Output().Fields().ByName("name"), in.Get(md.Input().Fields().ByName("name")))
				return out, nil
			},
		}},
	}, nil)
	go func() { _ = server.Serve(lis) }()
	t.Cleanup(func() {
		server.Stop()
		_ = lis.Close()
	})

	prev := quickjsContextMarshal
	t.Cleanup(func() { quickjsContextMarshal = prev })
	quickjsContextMarshal = func(*quickjs.Context, any) (*quickjs.Value, error) {
		return nil, errors.New("marshal boom")
	}

	engine := newTestQuickjsEngine(t, WithGrpc(nil))
	proto := `
syntax = "proto3";
package demo;
message Req { string name = 1; }
message Resp { string name = 1; }
service Svc { rpc Echo(Req) returns (Resp); }
`
	if err := engine.Load([]*jsengine.JsScript{{
		FileName: "grpc-unary-marshal-fail.js",
		Content: `
			$choysum.grpc.registerProto("demo/echo.proto", ` + "`" + proto + "`" + `);
			globalThis.$choysum.__rpc__ = async function(req) {
				try {
					await $choysum.grpc.unary("demo.Svc", "Echo", { name: "x" });
					return { id: req.id, result: { ok: true }, context: {} };
				} catch (err) {
					return { id: req.id, result: { error: String(err) }, context: {} };
				}
			};
		`,
	}}); err != nil {
		t.Fatalf("Load: %v", err)
	}

	execCtx := auth.ContextWithAccessToken(context.Background(), "access-token")
	execCtx = client.ContextWithServiceDialer(execCtx, func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		return grpc.DialContext(ctx, "bufnet",
			grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
			grpc.WithTransportCredentials(insecure.NewCredentials()),
		)
	})
	resp, err := engine.Execute(execCtx, &jsengine.JsRequest{Id: "marshal-fail", Service: "demo"})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	result, ok := resp.Result.(map[string]interface{})
	if !ok {
		t.Fatalf("result type = %T", resp.Result)
	}
	msg, _ := result["error"].(string)
	if !strings.Contains(msg, "convert result") && !strings.Contains(msg, "marshal") {
		t.Fatalf("error = %#v", result)
	}
}

func TestUnaryCallFuncPromiseRejectsDialFailure(t *testing.T) {
	loader.ResetGlobalForTests()
	t.Cleanup(loader.ResetGlobalForTests)

	engine := newTestQuickjsEngine(t, WithGrpc(nil))
	proto := `
syntax = "proto3";
package demo;
message Req { string name = 1; }
message Resp { string name = 1; }
service Svc { rpc Echo(Req) returns (Resp); }
`
	if err := engine.Load([]*jsengine.JsScript{{
		FileName: "grpc-unary-dial-fail.js",
		Content: `
			$choysum.grpc.registerProto("demo/echo.proto", ` + "`" + proto + "`" + `);
			globalThis.$choysum.__rpc__ = async function(req) {
				try {
					await $choysum.grpc.unary("demo.Svc", "Echo", { name: "x" });
					return { id: req.id, result: { ok: true }, context: {} };
				} catch (err) {
					return { id: req.id, result: { error: String(err) }, context: {} };
				}
			};
		`,
	}}); err != nil {
		t.Fatalf("Load: %v", err)
	}

	// Access token present but no service dialer → doUnaryCall fails inside Schedule.
	execCtx := auth.ContextWithAccessToken(context.Background(), "access-token")
	resp, err := engine.Execute(execCtx, &jsengine.JsRequest{Id: "dial-fail", Service: "demo"})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	result, ok := resp.Result.(map[string]interface{})
	if !ok {
		t.Fatalf("result type = %T", resp.Result)
	}
	msg, _ := result["error"].(string)
	if msg == "" {
		t.Fatalf("expected dial/call error, got %#v", result)
	}
}
