// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package clientip

import (
	"context"
	"net"
	"testing"

	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/peer"
)

type stubAddr string

func (a stubAddr) Network() string { return "tcp" }
func (a stubAddr) String() string  { return string(a) }

type fakeServerStream struct {
	grpc.ServerStream
	ctx context.Context
}

func (s fakeServerStream) Context() context.Context { return s.ctx }

func TestNormalize(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"127.0.0.1:9527", "127.0.0.1"},
		{"  203.0.113.10  ", "203.0.113.10"},
		{"[2001:db8::1]:443", "2001:db8::1"},
		{"[2001:db8::1]", "2001:db8::1"},
		{"2001:db8::1", "2001:db8::1"},
		{"ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff", "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"},
		{"[ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff]", "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"},
		{"ffff:ffff:ffff:ffff:ffff:ffff:255.255.255.255", "ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff"},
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

func TestFromAddrAndPeer(t *testing.T) {
	if got := FromAddr(nil); got != "" {
		t.Fatalf("nil addr = %q", got)
	}
	if got := FromAddr(stubAddr("203.0.113.10:443")); got != "203.0.113.10" {
		t.Fatalf("FromAddr = %q", got)
	}
	if got := FromPeer(context.Background()); got != "" {
		t.Fatalf("missing peer = %q", got)
	}
}

func TestContextWithIPAndFromContext(t *testing.T) {
	if got := ContextWithIP(nil, "127.0.0.1"); got != nil {
		t.Fatalf("nil ctx = %#v", got)
	}
	base := context.Background()
	if got := ContextWithIP(base, "not-an-ip"); got != base {
		t.Fatal("invalid ip must leave ctx unchanged")
	}
	ctx := ContextWithIP(base, " 203.0.113.10:9 ")
	if got := FromContext(ctx); got != "203.0.113.10" {
		t.Fatalf("FromContext = %q", got)
	}
	if got := FromContext(nil); got != "" {
		t.Fatalf("nil ctx FromContext = %q", got)
	}
	if got := FromContext(base); got != "" {
		t.Fatalf("empty FromContext = %q", got)
	}
}

func TestResolveTrustedWithoutMetadataOrPeer(t *testing.T) {
	peerCtx := peer.NewContext(context.Background(), &peer.Peer{
		Addr: &net.TCPAddr{IP: net.ParseIP("198.51.100.20"), Port: 9},
	})
	if got := ResolveTrusted(peerCtx); got != "198.51.100.20" {
		t.Fatalf("peer only = %q", got)
	}
	if got := ResolveTrusted(context.Background()); got != "" {
		t.Fatalf("empty ctx = %q", got)
	}
	mdOnly := metadata.NewIncomingContext(context.Background(), metadata.Pairs(Header, "203.0.113.10"))
	if got := ResolveTrusted(mdOnly); got != "" {
		t.Fatalf("metadata without peer = %q", got)
	}
}

func TestAttachIncomingNilMissingAndEmptyIP(t *testing.T) {
	if got := AttachIncoming(nil); got != nil {
		t.Fatalf("nil ctx = %#v", got)
	}
	peerCtx := peer.NewContext(context.Background(), &peer.Peer{
		Addr: &net.TCPAddr{IP: net.ParseIP("198.51.100.20"), Port: 9},
	})
	attached := AttachIncoming(peerCtx)
	md, ok := metadata.FromIncomingContext(attached)
	if !ok || len(md.Get(Header)) != 1 || md.Get(Header)[0] != "198.51.100.20" {
		t.Fatalf("missing metadata header = %#v ok=%v", md, ok)
	}

	spoofed := metadata.NewIncomingContext(context.Background(), metadata.Pairs(Header, "203.0.113.10"))
	cleared := AttachIncoming(spoofed)
	gotMD, _ := metadata.FromIncomingContext(cleared)
	if got := gotMD.Get(Header); len(got) != 0 {
		t.Fatalf("empty trusted ip must delete header, got %#v", got)
	}
}

func TestUnaryAndStreamInterceptors(t *testing.T) {
	ctx := peer.NewContext(context.Background(), &peer.Peer{
		Addr: &net.TCPAddr{IP: net.ParseIP("198.51.100.20"), Port: 9},
	})
	got, err := UnaryInterceptor()(ctx, "req", &grpc.UnaryServerInfo{}, func(handlerCtx context.Context, req any) (any, error) {
		md, _ := metadata.FromIncomingContext(handlerCtx)
		if len(md.Get(Header)) != 1 || md.Get(Header)[0] != "198.51.100.20" {
			t.Fatalf("unary header = %#v", md.Get(Header))
		}
		return req, nil
	})
	if err != nil || got != "req" {
		t.Fatalf("unary = %v %v", got, err)
	}

	stream := fakeServerStream{ctx: ctx}
	err = StreamInterceptor()(nil, stream, &grpc.StreamServerInfo{}, func(_ any, ss grpc.ServerStream) error {
		if FromPeer(ss.Context()) != "" && metadataHeader(ss.Context()) != "198.51.100.20" {
			t.Fatalf("stream header = %q", metadataHeader(ss.Context()))
		}
		if metadataHeader(ss.Context()) != "198.51.100.20" {
			t.Fatalf("stream header = %q", metadataHeader(ss.Context()))
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
}

func metadataHeader(ctx context.Context) string {
	md, _ := metadata.FromIncomingContext(ctx)
	if vals := md.Get(Header); len(vals) == 1 {
		return vals[0]
	}
	return ""
}
