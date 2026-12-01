// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package transport

import (
	"log/slog"
	"testing"
)

func TestGRPCClientPoolMaxConns(t *testing.T) {
	t.Parallel()

	var nilPool *GRPCClientPool
	if got := nilPool.MaxConns(); got != 0 {
		t.Fatalf("nil MaxConns = %d", got)
	}

	pool := &GRPCClientPool{maxConns: 7}
	if got := pool.MaxConns(); got != 7 {
		t.Fatalf("MaxConns = %d", got)
	}
}

func TestHTTPServerListeningLogFields(t *testing.T) {
	t.Parallel()

	fields := httpServerListeningLogFields(":0", "127.0.0.1:9527", "http", true)
	if len(fields) < 6 {
		t.Fatalf("fields = %#v", fields)
	}
	foundAccessURL := false
	for i := 0; i+1 < len(fields); i += 2 {
		key, _ := fields[i].(string)
		if key == "access_url" {
			foundAccessURL = true
			if value, _ := fields[i+1].(string); value == "" {
				t.Fatalf("empty access_url in %#v", fields)
			}
		}
	}
	if !foundAccessURL {
		t.Fatalf("missing access_url in %#v", fields)
	}

	noURL := httpServerListeningLogFields(":0", "bad", "", false)
	for i := 0; i+1 < len(noURL); i += 2 {
		if key, _ := noURL[i].(string); key == "access_url" {
			t.Fatalf("unexpected access_url in %#v", noURL)
		}
	}
}

func TestNewGRPCWebProxyConstructs(t *testing.T) {
	t.Parallel()

	proxy := NewGRPCWebProxy(GRPCWebProxyOptions{
		Address: "127.0.0.1:1",
		Logger:  slog.Default(),
	})
	if proxy == nil {
		t.Fatal("expected non-nil grpc-web proxy")
	}
}
