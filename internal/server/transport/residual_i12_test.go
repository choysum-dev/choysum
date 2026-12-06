// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package transport

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/improbable-eng/grpc-web/go/grpcweb"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestProtocolRouterTaskWorkerBlocked_I12(t *testing.T) {
	t.Parallel()
	runtimeScope := &protocolRouterScope{logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	grpcServer := grpc.NewServer()
	handler := NewProtocolRouter(ProtocolRouterOptions{
		RuntimeScope: runtimeScope,
		Mux:          http.NewServeMux(),
		GRPCServer:   grpcServer,
		GRPCWebProxy: grpcweb.WrapServer(grpcServer),
	})

	for _, path := range []string{
		"/task.TaskWorker/ExecuteJob",
		"/auth.JobTokenService/IssueTaskJobToken",
	} {
		req := httptest.NewRequest(http.MethodPost, path, nil)
		req.Header.Set("Content-Type", "application/grpc-web+proto")
		rr := httptest.NewRecorder()
		handler.ServeHTTP(rr, req)
		if rr.Code != http.StatusNotFound {
			t.Fatalf("%s status = %d, want 404", path, rr.Code)
		}
	}
}

func TestProtocolRouterGRPCRequest_I12(t *testing.T) {
	t.Parallel()
	runtimeScope := &protocolRouterScope{logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	grpcHit := false
	grpcServer := grpc.NewServer(grpc.UnknownServiceHandler(func(any, grpc.ServerStream) error {
		grpcHit = true
		return status.Error(codes.Unimplemented, "i12-grpc-hit")
	}))
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "mux-hit", http.StatusTeapot)
	})
	handler := NewProtocolRouter(ProtocolRouterOptions{
		RuntimeScope: runtimeScope,
		Mux:          mux,
		GRPCServer:   grpcServer,
	})
	req := httptest.NewRequest(http.MethodPost, "/svc.Method/Do", nil)
	req.ProtoMajor = 2
	req.Header.Set("Content-Type", "application/grpc+proto")
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	if rr.Code == http.StatusTeapot || rr.Body.String() == "mux-hit\n" {
		t.Fatalf("request hit mux instead of GRPCServer: code=%d body=%q", rr.Code, rr.Body.String())
	}
	if !grpcHit {
		t.Fatalf("expected GRPCServer UnknownServiceHandler; code=%d grpc-status=%q", rr.Code, rr.Header().Get("Grpc-Status"))
	}
	if got := rr.Header().Get("Grpc-Status"); got != "12" {
		t.Fatalf("Grpc-Status = %q, want 12 (Unimplemented)", got)
	}
}

func TestNewGRPCWebProxyNilLogger_I12(t *testing.T) {
	// Not parallel: NewGRPCWebProxy writes package-global grpc.EnableTracing.
	proxy := NewGRPCWebProxy(GRPCWebProxyOptions{Address: "127.0.0.1:1"})
	if proxy == nil {
		t.Fatal("expected non-nil proxy")
	}
	req := httptest.NewRequest(http.MethodPost, "/svc.Method/Do", nil)
	req.Header.Set("Content-Type", "application/grpc-web+proto")
	rr := httptest.NewRecorder()
	func() {
		defer func() {
			if rec := recover(); rec != nil {
				t.Fatalf("ServeHTTP panicked with nil logger fallback: %v", rec)
			}
		}()
		proxy.ServeHTTP(rr, req)
	}()
	if rr.Code == 0 {
		t.Fatal("expected proxy to write an HTTP status")
	}
	if got := rr.Header().Get("Content-Type"); got != "application/grpc-web+proto" {
		t.Fatalf("Content-Type = %q, want application/grpc-web+proto", got)
	}
	if got := rr.Header().Get("Grpc-Status"); got == "" {
		t.Fatal("expected Grpc-Status from proxy director path")
	}
}
