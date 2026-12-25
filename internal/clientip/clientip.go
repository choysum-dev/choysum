// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package clientip

import (
	"context"
	"net"
	"strings"

	"google.golang.org/grpc"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/peer"
)

// Header is the trusted metadata key that carries the normalized client IP.
const Header = "x-choysum-client-ip"

const grpcWebHeader = "x-grpc-web"

type contextKey struct{}

// Normalize returns a bare IP address, stripping ports and rejecting values
// that cannot be stored on Session.IpAddress (varchar 45).
func Normalize(raw string) string {
	if strings.ContainsAny(raw, "\r\n") {
		return ""
	}
	value := strings.TrimSpace(raw)
	if value == "" {
		return ""
	}
	if host, _, err := net.SplitHostPort(value); err == nil {
		value = host
	}
	value = strings.Trim(value, "[]")
	ip := net.ParseIP(value)
	if ip == nil {
		return ""
	}
	// ParseIP/String yields a bare IPv4 or IPv6 form that already fits varchar(45).
	return ip.String()
}

// FromAddr normalizes a net.Addr or host:port string.
func FromAddr(addr net.Addr) string {
	if addr == nil {
		return ""
	}
	return Normalize(addr.String())
}

// FromPeer reads the immediate gRPC peer address.
func FromPeer(ctx context.Context) string {
	info, ok := peer.FromContext(ctx)
	if !ok {
		return ""
	}
	return FromAddr(info.Addr)
}

// ContextWithIP stores a normalized client IP on ctx for in-process hops.
func ContextWithIP(ctx context.Context, ip string) context.Context {
	normalized := Normalize(ip)
	if ctx == nil || normalized == "" {
		return ctx
	}
	return context.WithValue(ctx, contextKey{}, normalized)
}

// FromContext returns the IP previously stored by ContextWithIP.
func FromContext(ctx context.Context) string {
	if ctx == nil {
		return ""
	}
	value, _ := ctx.Value(contextKey{}).(string)
	return Normalize(value)
}

func firstMetadata(md metadata.MD, key string) string {
	values := md.Get(key)
	if len(values) == 0 {
		return ""
	}
	return values[0]
}

func isLoopback(ip string) bool {
	parsed := net.ParseIP(ip)
	return parsed != nil && parsed.IsLoopback()
}

// ResolveTrusted chooses the client IP that request handlers may record.
// A grpc-web hop from a loopback proxy may keep the IP stamped by that proxy.
// Every other caller is bound to the immediate peer address.
func ResolveTrusted(ctx context.Context) string {
	peerIP := FromPeer(ctx)
	md, ok := metadata.FromIncomingContext(ctx)
	if !ok {
		return peerIP
	}
	stamped := Normalize(firstMetadata(md, Header))
	if stamped != "" && isLoopback(peerIP) && strings.TrimSpace(firstMetadata(md, grpcWebHeader)) == "1" {
		return stamped
	}
	if peerIP != "" {
		return peerIP
	}
	return ""
}

// AttachIncoming writes the trusted client IP onto incoming metadata.
func AttachIncoming(ctx context.Context) context.Context {
	if ctx == nil {
		return ctx
	}
	md, ok := metadata.FromIncomingContext(ctx)
	if ok {
		md = md.Copy()
	} else {
		md = metadata.MD{}
	}
	if ip := ResolveTrusted(ctx); ip != "" {
		md.Set(Header, ip)
	} else {
		delete(md, Header)
	}
	return metadata.NewIncomingContext(ctx, md)
}

// UnaryInterceptor stamps the trusted client IP before the handler runs.
func UnaryInterceptor() grpc.UnaryServerInterceptor {
	return func(ctx context.Context, req any, _ *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (any, error) {
		return handler(AttachIncoming(ctx), req)
	}
}

type wrappedStream struct {
	grpc.ServerStream
	ctx context.Context
}

func (s wrappedStream) Context() context.Context {
	return s.ctx
}

// StreamInterceptor stamps the trusted client IP before the stream handler runs.
func StreamInterceptor() grpc.StreamServerInterceptor {
	return func(srv any, ss grpc.ServerStream, _ *grpc.StreamServerInfo, handler grpc.StreamHandler) error {
		return handler(srv, wrappedStream{ServerStream: ss, ctx: AttachIncoming(ss.Context())})
	}
}
