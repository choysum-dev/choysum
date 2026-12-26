// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"context"
	"crypto/tls"

	middleware "github.com/choysum-dev/choysum/internal/server/middleware/auth"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

const internalKeyHeader = middleware.InternalKeyHeader

func extractClientSANs(ctxTLS *tls.ConnectionState) []string {
	return middleware.ExtractClientSANs(ctxTLS)
}

func hasAllowedSAN(ctxTLS *tls.ConnectionState, allowed []string) bool {
	return middleware.HasAllowedSAN(ctxTLS, allowed)
}

func authorizeInternalCaller(ctxTLS *tls.ConnectionState, md metadata.MD, runtimeScope scope.Scope) error {
	runtimeOpts := runtimeOptionsFromScope(runtimeScope)
	if !runtimeOpts.authConfigured {
		return status.Error(codes.Unauthenticated, "missing auth config")
	}
	if middleware.AuthorizeInternalCallerMD(ctxTLS, md, runtimeOpts.authInternalKey, runtimeOpts.authJobTokenAllowedSAN) {
		return nil
	}
	return status.Error(codes.Unauthenticated, "internal authentication failed")
}

func authorizeInternalCallerFromContext(ctx context.Context, md metadata.MD, runtimeScope scope.Scope) error {
	return authorizeInternalCaller(tlsInfoFromContext(ctx), md, runtimeScope)
}

func tlsInfoFromContext(ctx context.Context) *tls.ConnectionState {
	return middleware.TLSInfoFromContext(ctx)
}
