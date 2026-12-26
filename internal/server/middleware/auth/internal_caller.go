// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package middleware

import (
	"context"
	"crypto/subtle"
	"crypto/tls"
	"strings"

	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/peer"
)

// InternalKeyHeader is the metadata key used by host/internal callers.
const InternalKeyHeader = "x-choysum-internal-key"

// FirstNonBlankMetadataValue returns the first metadata value that is not blank.
func FirstNonBlankMetadataValue(values []string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}

// TLSInfoFromContext returns the peer TLS state when the RPC used mTLS.
func TLSInfoFromContext(ctx context.Context) *tls.ConnectionState {
	if ctx == nil {
		return nil
	}
	if p, ok := peer.FromContext(ctx); ok {
		if p.AuthInfo != nil {
			if ti, ok := p.AuthInfo.(credentials.TLSInfo); ok {
				return &ti.State
			}
		}
	}
	return nil
}

// ExtractClientSANs returns unique trimmed DNS SANs from the client certificate.
func ExtractClientSANs(ctxTLS *tls.ConnectionState) []string {
	if ctxTLS == nil {
		return nil
	}
	set := map[string]struct{}{}
	for _, cert := range ctxTLS.PeerCertificates {
		for _, dns := range cert.DNSNames {
			dns = strings.TrimSpace(dns)
			if dns != "" {
				set[dns] = struct{}{}
			}
		}
	}
	out := make([]string, 0, len(set))
	for dns := range set {
		out = append(out, dns)
	}
	return out
}

// HasAllowedSAN reports whether the client certificate matches an allowed SAN.
func HasAllowedSAN(ctxTLS *tls.ConnectionState, allowed []string) bool {
	if ctxTLS == nil || len(allowed) == 0 {
		return false
	}
	allowedSet := map[string]struct{}{}
	for _, a := range allowed {
		a = strings.TrimSpace(strings.ToLower(a))
		if a != "" {
			allowedSet[a] = struct{}{}
		}
	}
	for _, dns := range ExtractClientSANs(ctxTLS) {
		if _, ok := allowedSet[strings.ToLower(dns)]; ok {
			return true
		}
	}
	return false
}

// AuthorizeInternalCaller reports whether ctx is an internal caller via mTLS SAN or internal key.
func AuthorizeInternalCaller(ctx context.Context, key string, allowedSANs []string) bool {
	if ctx == nil {
		return AuthorizeInternalCallerMD(nil, nil, key, allowedSANs)
	}
	md, _ := metadata.FromIncomingContext(ctx)
	return AuthorizeInternalCallerMD(TLSInfoFromContext(ctx), md, key, allowedSANs)
}

// AuthorizeInternalCallerMD reports whether TLS SANs or metadata carry a valid internal credential.
func AuthorizeInternalCallerMD(ctxTLS *tls.ConnectionState, md metadata.MD, key string, allowedSANs []string) bool {
	if HasAllowedSAN(ctxTLS, allowedSANs) {
		return true
	}
	key = strings.TrimSpace(key)
	if key == "" {
		return false
	}
	provided := strings.TrimSpace(FirstNonBlankMetadataValue(md.Get(InternalKeyHeader)))
	if provided == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(provided), []byte(key)) == 1
}
