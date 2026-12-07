// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsbridge

import (
	"context"
	"net"
	"testing"

	"github.com/choysum-dev/choysum/pkg/grpc/client"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/test/bufconn"
	"google.golang.org/protobuf/types/dynamicpb"
)

func TestDoUnaryCallHappyPathViaBufconn(t *testing.T) {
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

	ctx := client.ContextWithServiceDialer(context.Background(), func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		if serviceName != "demo.Svc" {
			t.Fatalf("serviceName = %q", serviceName)
		}
		return grpc.DialContext(ctx, "bufnet",
			grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
			grpc.WithTransportCredentials(insecure.NewCredentials()),
		)
	})

	got, err := doUnaryCall(ctx, pl, "demo.Svc", "demo.Svc.Echo", "/demo.Svc/Echo", map[string]interface{}{
		"name": "wave-l9",
	})
	if err != nil {
		t.Fatalf("doUnaryCall: %v", err)
	}
	if got["name"] != "wave-l9" {
		t.Fatalf("resp = %#v", got)
	}
}
