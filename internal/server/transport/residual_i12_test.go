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
	grpcServer := grpc.NewServer()
	handler := NewProtocolRouter(ProtocolRouterOptions{
		RuntimeScope: runtimeScope,
		Mux:          http.NewServeMux(),
		GRPCServer:   grpcServer,
	})
	req := httptest.NewRequest(http.MethodPost, "/svc.Method/Do", nil)
	req.ProtoMajor = 2
	req.Header.Set("Content-Type", "application/grpc+proto")
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	// grpc.Server may return 415/unavailable without registered service; just ensure it routed (not plain mux 404).
	if rr.Code == http.StatusNotFound && rr.Body.String() == "404 page not found\n" {
		t.Fatalf("expected grpc route, got mux 404: %#v", rr)
	}
}

func TestNewGRPCWebProxyNilLogger_I12(t *testing.T) {
	t.Parallel()
	proxy := NewGRPCWebProxy(GRPCWebProxyOptions{Address: "127.0.0.1:1"})
	if proxy == nil {
		t.Fatal("expected non-nil proxy")
	}
}
