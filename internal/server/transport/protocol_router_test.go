// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package transport

import (
	"bytes"
	"compress/gzip"
	"context"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/improbable-eng/grpc-web/go/grpcweb"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
)

type protocolRouterScope struct {
	logger *slog.Logger
}

func (s *protocolRouterScope) Run(func(scope.Scope) error) error { return nil }
func (s *protocolRouterScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(s)
}
func (s *protocolRouterScope) Session() *scope.Session { return nil }
func (s *protocolRouterScope) WithContext(context.Context) scope.Scope {
	return s
}
func (s *protocolRouterScope) Context() context.Context { return context.Background() }
func (s *protocolRouterScope) Logger() *slog.Logger     { return s.logger }
func (s *protocolRouterScope) Config() *config.Config   { return nil }
func (s *protocolRouterScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(s.Config())
}

func TestProtocolRouterDoesNotGzipGRPCWeb(t *testing.T) {
	runtimeScope := &protocolRouterScope{logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	grpcServer := grpc.NewServer()
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("http-body-for-gzip"))
	})
	handler := NewProtocolRouter(ProtocolRouterOptions{
		RuntimeScope: runtimeScope,
		Mux:          mux,
		GRPCServer:   grpcServer,
		GRPCWebProxy: grpcweb.WrapServer(grpcServer),
		EnableGzip:   true,
	})

	grpcWebReq := httptest.NewRequest(http.MethodPost, "/tip.TipHub/SubscribeThread", nil)
	grpcWebReq.Header.Set("Content-Type", "application/grpc-web+proto")
	grpcWebReq.Header.Set("Accept-Encoding", "gzip")
	grpcWebRR := httptest.NewRecorder()
	handler.ServeHTTP(grpcWebRR, grpcWebReq)
	if grpcWebRR.Header().Get("Content-Encoding") == "gzip" {
		t.Fatal("grpc-web responses must not be gzip-wrapped")
	}

	httpReq := httptest.NewRequest(http.MethodGet, "/", nil)
	httpReq.Header.Set("Accept-Encoding", "gzip")
	httpRR := httptest.NewRecorder()
	handler.ServeHTTP(httpRR, httpReq)
	if httpRR.Header().Get("Content-Encoding") != "gzip" {
		t.Fatalf("HTTP Content-Encoding = %q, want gzip", httpRR.Header().Get("Content-Encoding"))
	}
	gzReader, err := gzip.NewReader(bytes.NewReader(httpRR.Body.Bytes()))
	if err != nil {
		t.Fatalf("gzip.NewReader: %v", err)
	}
	defer gzReader.Close()
	decoded, err := io.ReadAll(gzReader)
	if err != nil {
		t.Fatalf("ReadAll: %v", err)
	}
	if string(decoded) != "http-body-for-gzip" {
		t.Fatalf("decoded HTTP body = %q", decoded)
	}
}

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
	origTracing := grpc.EnableTracing
	t.Cleanup(func() { grpc.EnableTracing = origTracing })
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
