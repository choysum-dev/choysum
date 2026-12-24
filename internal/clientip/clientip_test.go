// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package clientip

import (
	"context"
	"net"
	"testing"

	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/peer"
)

func TestNormalize(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"127.0.0.1:9527", "127.0.0.1"},
		{"  203.0.113.10  ", "203.0.113.10"},
		{"[2001:db8::1]:443", "2001:db8::1"},
		{"2001:db8::1", "2001:db8::1"},
		{"::ffff:192.0.2.1", "192.0.2.1"},
		{"", ""},
		{"not-an-ip", ""},
		{"127.0.0.1:9527\n", ""},
	}
	for _, tc := range cases {
		if got := Normalize(tc.in); got != tc.want {
			t.Fatalf("Normalize(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestResolveTrusted(t *testing.T) {
	loopbackPeer := peer.NewContext(context.Background(), &peer.Peer{
		Addr: &net.TCPAddr{IP: net.ParseIP("127.0.0.1"), Port: 54321},
	})
	remotePeer := peer.NewContext(context.Background(), &peer.Peer{
		Addr: &net.TCPAddr{IP: net.ParseIP("198.51.100.20"), Port: 4444},
	})

	t.Run("grpc-web loopback hop keeps stamped ip", func(t *testing.T) {
		ctx := metadata.NewIncomingContext(loopbackPeer, metadata.Pairs(
			Header, "203.0.113.10",
			grpcWebHeader, "1",
		))
		if got := ResolveTrusted(ctx); got != "203.0.113.10" {
			t.Fatalf("got %q", got)
		}
	})

	t.Run("remote peer ignores spoofed header", func(t *testing.T) {
		ctx := metadata.NewIncomingContext(remotePeer, metadata.Pairs(
			Header, "203.0.113.10",
			grpcWebHeader, "1",
		))
		if got := ResolveTrusted(ctx); got != "198.51.100.20" {
			t.Fatalf("got %q", got)
		}
	})

	t.Run("loopback without grpc-web uses peer", func(t *testing.T) {
		ctx := metadata.NewIncomingContext(loopbackPeer, metadata.Pairs(Header, "203.0.113.10"))
		if got := ResolveTrusted(ctx); got != "127.0.0.1" {
			t.Fatalf("got %q", got)
		}
	})
}

func TestAttachIncomingOverwritesHeader(t *testing.T) {
	ctx := peer.NewContext(context.Background(), &peer.Peer{
		Addr: &net.TCPAddr{IP: net.ParseIP("198.51.100.20"), Port: 9},
	})
	ctx = metadata.NewIncomingContext(ctx, metadata.Pairs(Header, "203.0.113.10"))
	ctx = AttachIncoming(ctx)
	md, _ := metadata.FromIncomingContext(ctx)
	if got := md.Get(Header); len(got) != 1 || got[0] != "198.51.100.20" {
		t.Fatalf("header = %#v", got)
	}
}
