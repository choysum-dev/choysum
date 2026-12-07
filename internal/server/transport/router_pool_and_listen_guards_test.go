// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package transport

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/auth"
	grpcclient "github.com/choysum-dev/choysum/pkg/grpc/client"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/connectivity"
	"google.golang.org/grpc/metadata"
)

type nopAuthenticator struct{}

func (nopAuthenticator) ValidateToken(context.Context, string, auth.TokenType, bool) (auth.Identity, error) {
	return nil, nil
}
func (nopAuthenticator) CreateTokens(context.Context, string, map[string]interface{}) (*auth.TokenPair, error) {
	return nil, nil
}
func (nopAuthenticator) RefreshTokens(context.Context, string, map[string]interface{}) (*auth.TokenPair, error) {
	return nil, nil
}
func (nopAuthenticator) RevokeToken(context.Context, string, string) error { return nil }
func (nopAuthenticator) RevokeAllUserTokens(context.Context, string, string, string) (int, error) {
	return 0, nil
}
func (nopAuthenticator) Close() error { return nil }

func TestProtocolRouterAppliesSecurityAuthAndClientPool(t *testing.T) {
	t.Parallel()
	var sawDialer bool
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		_, sawDialer = grpcclient.ServiceDialerFromContext(r.Context())
		w.WriteHeader(http.StatusNoContent)
	})
	pool, err := NewGRPCClientPool(GRPCClientPoolOptions{Address: "127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.CloseAll)
	runtimeScope := &protocolRouterScope{logger: slog.New(slog.NewTextHandler(io.Discard, nil))}
	handler := NewProtocolRouter(ProtocolRouterOptions{
		RuntimeScope:    runtimeScope,
		Mux:             mux,
		GRPCServer:      grpc.NewServer(),
		GRPCClientPool:  pool,
		Authenticator:   nopAuthenticator{},
		CSPEnabled:      true,
		CSRFEnabled:     true,
		AuthEnabled:     true,
		HTTPAuthEnabled: true,
	})
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	rr := httptest.NewRecorder()
	handler.ServeHTTP(rr, req)
	if rr.Code != http.StatusNoContent {
		t.Fatalf("status = %d", rr.Code)
	}
	if !sawDialer {
		t.Fatal("expected grpc client dialer on the request context")
	}
}

func TestGRPCWebProxyDirectorBlocksTaskWorkerAndDialsRegistry(t *testing.T) {
	origTracing := grpc.EnableTracing
	t.Cleanup(func() { grpc.EnableTracing = origTracing })

	registry := &trackingDialRegistry{scheme: "dialtest", addr: "127.0.0.1:1"}
	proxy := NewGRPCWebProxy(GRPCWebProxyOptions{
		Registry:       registry,
		Address:        "127.0.0.1:1",
		Logger:         slog.New(slog.NewTextHandler(io.Discard, nil)),
		MaxRecvMsgSize: 1024 * 1024,
		MaxSendMsgSize: 1024 * 1024,
	})
	taskReq := grpcWebRequest(t, "/task.TaskWorker/ExecuteJob")
	taskRR := httptest.NewRecorder()
	proxy.ServeHTTP(taskRR, taskReq)
	if taskRR.Code != http.StatusOK {
		t.Fatalf("task status = %d, want 200", taskRR.Code)
	}
	if got := taskRR.Header().Get("Grpc-Status"); got != "12" {
		t.Fatalf("task grpc-status = %q, want %d (%s)", got, codes.Unimplemented, codes.Unimplemented)
	}
	if msg := taskRR.Header().Get("Grpc-Message"); msg != "TaskWorker is not available via gRPC-Web" {
		t.Fatalf("grpc-message = %q", msg)
	}

	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	regReq := grpcWebRequest(t, "/auth.User/Get")
	regReq = regReq.WithContext(metadata.NewIncomingContext(ctx, metadata.Pairs("user-agent", "test", "connection", "keep-alive")))
	regRR := httptest.NewRecorder()
	proxy.ServeHTTP(regRR, regReq)
	if regRR.Code != http.StatusOK {
		t.Fatalf("registry status = %d, want 200", regRR.Code)
	}
	if gotTarget := registry.lastTargetEndpoint(); gotTarget != "auth.User" {
		t.Fatalf("registry resolver target = %q, want auth.User", gotTarget)
	}
	got := regRR.Header().Get("Grpc-Status")
	switch got {
	case "4", "14", "1":
		// DeadlineExceeded, Unavailable, or Canceled after dialing via registry.
	default:
		t.Fatalf("registry grpc-status = %q, want dial-failure (%d/%d/%d)",
			got, codes.DeadlineExceeded, codes.Unavailable, codes.Canceled)
	}
}

func grpcWebRequest(t *testing.T, path string) *http.Request {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader([]byte{0, 0, 0, 0, 0}))
	req.Header.Set("Content-Type", "application/grpc-web+proto")
	return req
}

func TestGRPCClientPoolRejectsUnreadableCAAndKeyPair(t *testing.T) {
	t.Parallel()
	missing := filepath.Join(t.TempDir(), "missing-ca.pem")
	if _, err := NewGRPCClientPool(GRPCClientPoolOptions{EnableTLS: true, TLSCaFile: missing}); err == nil {
		t.Fatal("expected missing CA read error")
	}

	caPath, _, _ := writeTestTLSFiles(t)
	dir := t.TempDir()
	certPath := filepath.Join(dir, "cert.pem")
	keyPath := filepath.Join(dir, "key.pem")
	if err := os.WriteFile(certPath, []byte("not a cert"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(keyPath, []byte("not a key"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err := NewGRPCClientPool(GRPCClientPoolOptions{
		EnableTLS:   true,
		TLSCaFile:   caPath,
		TLSCertFile: certPath,
		TLSKeyFile:  keyPath,
	})
	if err == nil {
		t.Fatal("expected client key pair error")
	}
}

func TestGRPCClientPoolDialNilCacheAndMissingCreds(t *testing.T) {
	t.Parallel()
	pool, err := NewGRPCClientPool(GRPCClientPoolOptions{Address: "127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	pool.conns = nil
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	conn, err := pool.Dial(ctx, "auth.User")
	if err != nil || conn == nil {
		t.Fatalf("lazy dial: conn=%v err=%v", conn, err)
	}
	if state := conn.GetState(); state != connectivity.Idle {
		t.Fatalf("lazy dial state = %s, want %s", state, connectivity.Idle)
	}
	pool.CloseAll()

	pool.creds = nil
	if _, err := pool.Dial(context.Background(), "auth.Role"); err == nil {
		t.Fatal("expected dial error when transport credentials are nil")
	}
}

func TestStartHTTPServerLogsNonTLSServeFailure(t *testing.T) {
	t.Parallel()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	if err := ln.Close(); err != nil {
		t.Fatal(err)
	}
	errs := make(chan string, 1)
	handle, err := StartHTTPServer(http.NotFoundHandler(), HTTPServerOptions{
		Address:          ln.Addr().String(),
		ExistingListener: ln,
		Logger:           slog.New(captureHandler{errs: errs}),
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		_ = handle.Server.Shutdown(ctx)
	})
	select {
	case msg := <-errs:
		if msg != "http server serve failed" {
			t.Fatalf("log = %q", msg)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for non-tls serve error")
	}
}
