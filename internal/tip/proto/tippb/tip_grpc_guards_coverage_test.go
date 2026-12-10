// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package tippb

import (
	"context"
	"errors"
	"io"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"
)

func TestUnimplementedTipHubEmbedGuards(t *testing.T) {
	t.Parallel()
	var stub UnimplementedTipHubServer
	stub.mustEmbedUnimplementedTipHubServer()
	stub.testEmbeddedByValue()
}

func TestTipHubClientSubscribeThreadErrorBranches(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	client := NewTipHubClient(&scriptedClientConn{
		newStreamErr: errors.New("new stream failed"),
	})
	if _, err := client.SubscribeThread(ctx, &SubscribeThreadReq{}); err == nil {
		t.Fatal("expected NewStream error")
	}

	client = NewTipHubClient(&scriptedClientConn{
		stream: &scriptedClientStream{sendMsgErr: errors.New("send failed")},
	})
	if _, err := client.SubscribeThread(ctx, &SubscribeThreadReq{}); err == nil {
		t.Fatal("expected SendMsg error")
	}

	client = NewTipHubClient(&scriptedClientConn{
		stream: &scriptedClientStream{closeSendErr: errors.New("close failed")},
	})
	if _, err := client.SubscribeThread(ctx, &SubscribeThreadReq{}); err == nil {
		t.Fatal("expected CloseSend error")
	}
}

func TestTipHubClientSubscribeNotificationsErrorBranches(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	client := NewTipHubClient(&scriptedClientConn{newStreamErr: errors.New("boom")})
	if _, err := client.SubscribeNotifications(ctx, &SubscribeNotificationsReq{}); err == nil {
		t.Fatal("expected error")
	}

	client = NewTipHubClient(&scriptedClientConn{
		stream: &scriptedClientStream{sendMsgErr: errors.New("send failed")},
	})
	if _, err := client.SubscribeNotifications(ctx, &SubscribeNotificationsReq{}); err == nil {
		t.Fatal("expected SendMsg error")
	}

	client = NewTipHubClient(&scriptedClientConn{
		stream: &scriptedClientStream{closeSendErr: errors.New("close failed")},
	})
	if _, err := client.SubscribeNotifications(ctx, &SubscribeNotificationsReq{}); err == nil {
		t.Fatal("expected CloseSend error")
	}
}

func TestTipHubClientSubscribeModuleOpErrorBranches(t *testing.T) {
	t.Parallel()
	ctx := context.Background()

	client := NewTipHubClient(&scriptedClientConn{newStreamErr: errors.New("boom")})
	if _, err := client.SubscribeModuleOp(ctx, &SubscribeModuleOpReq{}); err == nil {
		t.Fatal("expected error")
	}

	client = NewTipHubClient(&scriptedClientConn{
		stream: &scriptedClientStream{sendMsgErr: errors.New("send failed")},
	})
	if _, err := client.SubscribeModuleOp(ctx, &SubscribeModuleOpReq{}); err == nil {
		t.Fatal("expected SendMsg error")
	}

	client = NewTipHubClient(&scriptedClientConn{
		stream: &scriptedClientStream{closeSendErr: errors.New("close failed")},
	})
	if _, err := client.SubscribeModuleOp(ctx, &SubscribeModuleOpReq{}); err == nil {
		t.Fatal("expected CloseSend error")
	}
}

func TestTipHubStreamHandlersRecvErrors(t *testing.T) {
	t.Parallel()
	stream := recvFailServerStream{}
	if err := _TipHub_SubscribeThread_Handler(immediateTipHub{}, stream); err == nil {
		t.Fatal("expected RecvMsg error")
	}
	if err := _TipHub_SubscribeNotifications_Handler(immediateTipHub{}, stream); err == nil {
		t.Fatal("expected RecvMsg error")
	}
	if err := _TipHub_SubscribeModuleOp_Handler(immediateTipHub{}, stream); err == nil {
		t.Fatal("expected RecvMsg error")
	}
}

type scriptedClientConn struct {
	grpc.ClientConnInterface
	newStreamErr error
	stream       grpc.ClientStream
}

func (c *scriptedClientConn) Invoke(context.Context, string, any, any, ...grpc.CallOption) error {
	return errors.New("unexpected invoke")
}

func (c *scriptedClientConn) NewStream(context.Context, *grpc.StreamDesc, string, ...grpc.CallOption) (grpc.ClientStream, error) {
	if c.newStreamErr != nil {
		return nil, c.newStreamErr
	}
	return c.stream, nil
}

type scriptedClientStream struct {
	grpc.ClientStream
	sendMsgErr   error
	closeSendErr error
}

func (s *scriptedClientStream) Header() (metadata.MD, error) { return nil, nil }
func (s *scriptedClientStream) Trailer() metadata.MD         { return nil }
func (s *scriptedClientStream) Context() context.Context     { return context.Background() }
func (s *scriptedClientStream) SendMsg(any) error {
	if s.sendMsgErr != nil {
		return s.sendMsgErr
	}
	return nil
}
func (s *scriptedClientStream) RecvMsg(any) error { return io.EOF }
func (s *scriptedClientStream) CloseSend() error {
	if s.closeSendErr != nil {
		return s.closeSendErr
	}
	return nil
}

type recvFailServerStream struct {
	grpc.ServerStream
}

func (recvFailServerStream) RecvMsg(any) error { return errors.New("recv failed") }
func (recvFailServerStream) Context() context.Context {
	return context.Background()
}
