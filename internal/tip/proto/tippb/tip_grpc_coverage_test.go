// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package tippb

import (
	"context"
	"net"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"
)

type immediateTipHub struct {
	UnimplementedTipHubServer
}

func (immediateTipHub) SubscribeThread(*SubscribeThreadReq, grpc.ServerStreamingServer[Tip]) error {
	return nil
}

func (immediateTipHub) SubscribeNotifications(*SubscribeNotificationsReq, grpc.ServerStreamingServer[Tip]) error {
	return nil
}

func (immediateTipHub) SubscribeModuleOp(*SubscribeModuleOpReq, grpc.ServerStreamingServer[Tip]) error {
	return nil
}

func TestUnimplementedTipHubServerMethods(t *testing.T) {
	t.Parallel()
	var stub UnimplementedTipHubServer
	stream := nopTipStream{}

	if err := stub.SubscribeThread(&SubscribeThreadReq{}, stream); status.Code(err) != codes.Unimplemented {
		t.Fatalf("SubscribeThread code = %v err=%v", status.Code(err), err)
	}
	if err := stub.SubscribeNotifications(&SubscribeNotificationsReq{}, stream); status.Code(err) != codes.Unimplemented {
		t.Fatalf("SubscribeNotifications code = %v err=%v", status.Code(err), err)
	}
	if err := stub.SubscribeModuleOp(&SubscribeModuleOpReq{}, stream); status.Code(err) != codes.Unimplemented {
		t.Fatalf("SubscribeModuleOp code = %v err=%v", status.Code(err), err)
	}
}

func TestTipHubGRPCBufconnClientStreams(t *testing.T) {
	lis := bufconn.Listen(1024 * 1024)
	server := grpc.NewServer()
	RegisterTipHubServer(server, immediateTipHub{})
	go func() { _ = server.Serve(lis) }()
	t.Cleanup(server.Stop)

	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	conn, err := grpc.DialContext(ctx, "bufnet",
		grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		t.Fatalf("DialContext: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	client := NewTipHubClient(conn)

	threadStream, err := client.SubscribeThread(ctx, &SubscribeThreadReq{Model: "m", ResId: "1"})
	if err != nil {
		t.Fatalf("SubscribeThread: %v", err)
	}
	if _, err := threadStream.Recv(); err == nil {
		t.Fatal("expected immediate EOF on empty stream")
	}

	notifStream, err := client.SubscribeNotifications(ctx, &SubscribeNotificationsReq{})
	if err != nil {
		t.Fatalf("SubscribeNotifications: %v", err)
	}
	if _, err := notifStream.Recv(); err == nil {
		t.Fatal("expected immediate EOF on empty stream")
	}

	moduleStream, err := client.SubscribeModuleOp(ctx, &SubscribeModuleOpReq{OperationId: "op-1"})
	if err != nil {
		t.Fatalf("SubscribeModuleOp: %v", err)
	}
	if _, err := moduleStream.Recv(); err == nil {
		t.Fatal("expected immediate EOF on empty stream")
	}
}

type nopTipStream struct{}

func (nopTipStream) Send(*Tip) error              { return nil }
func (nopTipStream) SendMsg(any) error            { return nil }
func (nopTipStream) RecvMsg(any) error            { return nil }
func (nopTipStream) SetHeader(metadata.MD) error  { return nil }
func (nopTipStream) SendHeader(metadata.MD) error { return nil }
func (nopTipStream) SetTrailer(metadata.MD)       {}
func (nopTipStream) Context() context.Context {
	return context.Background()
}
