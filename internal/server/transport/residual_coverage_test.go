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
	got := map[string]any{}
	for i := 0; i+1 < len(fields); i += 2 {
		key, _ := fields[i].(string)
		got[key] = fields[i+1]
	}
	if got["address"] != "127.0.0.1:9527" {
		t.Fatalf("address = %#v, fields = %#v", got["address"], fields)
	}
	if got["scheme"] != "http" {
		t.Fatalf("scheme = %#v, fields = %#v", got["scheme"], fields)
	}
	if got["grpc_web_proxy"] != true {
		t.Fatalf("grpc_web_proxy = %#v, fields = %#v", got["grpc_web_proxy"], fields)
	}
	if got["access_url"] != "http://127.0.0.1:9527" {
		t.Fatalf("access_url = %#v, fields = %#v", got["access_url"], fields)
	}

	noURL := httpServerListeningLogFields(":0", "bad", "", false)
	for i := 0; i+1 < len(noURL); i += 2 {
		if key, _ := noURL[i].(string); key == "access_url" {
			t.Fatalf("unexpected access_url in %#v", noURL)
		}
	}
	noURLGot := map[string]any{}
	for i := 0; i+1 < len(noURL); i += 2 {
		key, _ := noURL[i].(string)
		noURLGot[key] = noURL[i+1]
	}
	if noURLGot["address"] != "bad" || noURLGot["scheme"] != "" || noURLGot["grpc_web_proxy"] != false {
		t.Fatalf("no-url fields = %#v", noURL)
	}
}

func TestNewGRPCWebProxyConstructs(t *testing.T) {
	t.Parallel()

	// Constructor wraps an unstarted grpc.Server; dial happens only in the
	// director on request, so no Close/Stop surface is required here.
	proxy := NewGRPCWebProxy(GRPCWebProxyOptions{
		Address: "127.0.0.1:1",
		Logger:  slog.Default(),
	})
	if proxy == nil {
		t.Fatal("expected non-nil grpc-web proxy")
	}
}
