// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"context"
	"crypto/tls"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

func TestAuthorizeInternalCallerBadInput(t *testing.T) {
	runtimeScope := newJobTokenScope("development")
	runtimeScope.cfg.Auth.InternalKey = "secret"

	if err := authorizeInternalCaller(nil, metadata.Pairs(internalKeyHeader, "wrong"), runtimeScope); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("expected wrong internal key to fail, got %v", err)
	}
	if err := authorizeInternalCaller(nil, metadata.Pairs(internalKeyHeader, "   "), runtimeScope); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("expected blank internal key header to fail, got %v", err)
	}
}

func TestTLSInfoFromContextNilAndMissingPeer(t *testing.T) {
	if tlsInfoFromContext(nil) != nil {
		t.Fatal("expected nil tls info for nil context")
	}
	if tlsInfoFromContext(context.Background()) != nil {
		t.Fatal("expected nil tls info without peer metadata")
	}
}

func TestExtractClientSANsIgnoresEmptyDNS(t *testing.T) {
	sans := extractClientSANs(&tls.ConnectionState{})
	if len(sans) != 0 {
		t.Fatalf("expected no SANs, got %#v", sans)
	}
}
