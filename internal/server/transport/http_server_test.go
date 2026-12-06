// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package transport

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"testing"
	"time"
)

func TestStartHTTPServer_BaseContextCancelsInFlightRequests(t *testing.T) {
	baseCtx, cancelBase := context.WithCancel(context.Background())
	defer cancelBase()

	started := make(chan struct{})
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(started)
		<-r.Context().Done()
		w.WriteHeader(http.StatusServiceUnavailable)
	})

	handle, err := StartHTTPServer(handler, HTTPServerOptions{
		Address:              "127.0.0.1:0",
		SuppressListeningLog: true,
		BaseContext:          baseCtx,
	})
	if err != nil {
		t.Fatalf("StartHTTPServer() error = %v", err)
	}
	defer func() {
		_ = handle.Server.Close()
	}()

	addr := handle.Listener.Addr().String()
	errCh := make(chan error, 1)
	go func() {
		resp, err := http.Get("http://" + addr + "/")
		if err != nil {
			errCh <- err
			return
		}
		defer resp.Body.Close()
		_, _ = io.Copy(io.Discard, resp.Body)
		errCh <- nil
	}()

	select {
	case <-started:
	case <-time.After(2 * time.Second):
		t.Fatal("handler did not start")
	}

	cancelBase()

	select {
	case err := <-errCh:
		if err != nil {
			t.Fatalf("client request error = %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("request did not complete after BaseContext cancel")
	}
}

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
	if len(fields)%2 != 0 {
		t.Fatalf("odd field slice: %#v", fields)
	}
	got := map[string]any{}
	for i := 0; i+1 < len(fields); i += 2 {
		key, ok := fields[i].(string)
		if !ok || key == "" {
			t.Fatalf("non-string key at %d in %#v", i, fields)
		}
		got[key] = fields[i+1]
	}
	for _, key := range []string{"address", "scheme", "grpc_web_proxy", "access_url"} {
		if _, ok := got[key]; !ok {
			t.Fatalf("missing %q in %#v", key, fields)
		}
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
	if len(noURL)%2 != 0 {
		t.Fatalf("odd no-url field slice: %#v", noURL)
	}
	noURLGot := map[string]any{}
	for i := 0; i+1 < len(noURL); i += 2 {
		key, ok := noURL[i].(string)
		if !ok || key == "" {
			t.Fatalf("non-string key at %d in %#v", i, noURL)
		}
		if key == "access_url" {
			t.Fatalf("unexpected access_url in %#v", noURL)
		}
		noURLGot[key] = noURL[i+1]
	}
	for _, key := range []string{"address", "scheme", "grpc_web_proxy"} {
		if _, ok := noURLGot[key]; !ok {
			t.Fatalf("missing %q in %#v", key, noURL)
		}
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
