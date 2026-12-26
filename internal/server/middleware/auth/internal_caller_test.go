// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package middleware

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"testing"

	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/peer"
)

func TestFirstNonBlankMetadataValue(t *testing.T) {
	if got := FirstNonBlankMetadataValue(nil); got != "" {
		t.Fatalf("nil values = %q", got)
	}
	if got := FirstNonBlankMetadataValue([]string{"  ", "secret"}); got != "secret" {
		t.Fatalf("first nonblank = %q", got)
	}
}

func TestAuthorizeInternalCallerKeyAndSAN(t *testing.T) {
	if AuthorizeInternalCaller(nil, "secret", nil) {
		t.Fatal("nil context must not authorize")
	}
	if AuthorizeInternalCaller(context.Background(), "secret", nil) {
		t.Fatal("missing metadata must not authorize")
	}

	blankThenKey := metadata.MD{}
	blankThenKey.Append(InternalKeyHeader, "  ", "secret")
	ctx := metadata.NewIncomingContext(context.Background(), blankThenKey)
	if !AuthorizeInternalCaller(ctx, "secret", nil) {
		t.Fatal("first nonblank internal key must authorize")
	}

	wrong := metadata.NewIncomingContext(context.Background(), metadata.Pairs(InternalKeyHeader, "nope"))
	if AuthorizeInternalCaller(wrong, "secret", nil) {
		t.Fatal("wrong internal key must not authorize")
	}

	tlsState := tls.ConnectionState{PeerCertificates: []*x509.Certificate{{DNSNames: []string{"task.choysum.internal", "  "}}}}
	sanCtx := peer.NewContext(context.Background(), &peer.Peer{AuthInfo: credentials.TLSInfo{State: tlsState}})
	if !AuthorizeInternalCaller(sanCtx, "", []string{"TASK.CHOYSUM.INTERNAL"}) {
		t.Fatal("matching SAN must authorize")
	}
	if HasAllowedSAN(nil, []string{"task.choysum.internal"}) {
		t.Fatal("nil TLS must not match SAN")
	}
	if got := ExtractClientSANs(&tlsState); len(got) != 1 || got[0] != "task.choysum.internal" {
		t.Fatalf("SANs = %#v", got)
	}
	if TLSInfoFromContext(sanCtx) == nil {
		t.Fatal("expected TLS info from peer context")
	}
}

func TestInternalCallerGuards(t *testing.T) {
	if TLSInfoFromContext(nil) != nil {
		t.Fatal("nil context must not yield TLS info")
	}
	if ExtractClientSANs(nil) != nil {
		t.Fatal("nil TLS must not yield SANs")
	}

	tlsState := tls.ConnectionState{PeerCertificates: []*x509.Certificate{{DNSNames: []string{"worker.choysum.internal"}}}}
	if HasAllowedSAN(&tlsState, []string{"other.choysum.internal"}) {
		t.Fatal("non-matching SAN must not authorize")
	}
	if AuthorizeInternalCallerMD(&tlsState, nil, "", []string{"other.choysum.internal"}) {
		t.Fatal("empty internal key must not authorize")
	}
}
