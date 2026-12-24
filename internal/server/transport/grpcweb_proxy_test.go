// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package transport

import (
	"context"
	"net"
	"testing"

	"github.com/choysum-dev/choysum/internal/clientip"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/peer"
)

func TestStampGRPCWebClientIP(t *testing.T) {
	ctx := clientip.ContextWithIP(context.Background(), "203.0.113.10:51234")
	ctx = metadata.NewIncomingContext(ctx, metadata.Pairs(clientip.Header, "198.51.100.1"))
	md := metadata.MD{}
	stampGRPCWebClientIP(ctx, md)
	if got := md.Get(clientip.Header); len(got) != 1 || got[0] != "203.0.113.10" {
		t.Fatalf("client ip = %#v", got)
	}
	if got := md.Get("x-grpc-web"); len(got) != 1 || got[0] != "1" {
		t.Fatalf("x-grpc-web = %#v", got)
	}

	peerCtx := peer.NewContext(context.Background(), &peer.Peer{
		Addr: &net.TCPAddr{IP: net.ParseIP("192.0.2.8"), Port: 4000},
	})
	md = metadata.Pairs(clientip.Header, "198.51.100.1")
	stampGRPCWebClientIP(peerCtx, md)
	if got := md.Get(clientip.Header); len(got) != 1 || got[0] != "192.0.2.8" {
		t.Fatalf("peer client ip = %#v", got)
	}
}
