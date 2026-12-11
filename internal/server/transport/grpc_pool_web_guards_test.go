// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package transport

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/connectivity"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"
)

func TestGRPCClientPoolDialConcurrentReusesConnection(t *testing.T) {
	t.Parallel()
	pool, err := NewGRPCClientPool(GRPCClientPoolOptions{Address: "127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.CloseAll)

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	var wg sync.WaitGroup
	errCh := make(chan error, 8)
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			conn, dialErr := pool.Dial(ctx, "auth.User")
			if dialErr != nil || conn == nil {
				errCh <- dialErr
			}
		}()
	}
	wg.Wait()
	close(errCh)
	for dialErr := range errCh {
		if dialErr != nil {
			t.Fatalf("dial: %v", dialErr)
		}
	}

	pool.mu.Lock()
	count := len(pool.conns)
	pool.mu.Unlock()
	if count != 1 {
		t.Fatalf("cached conns = %d, want 1", count)
	}
}

func TestGRPCClientPoolDialClosesLoserConnection(t *testing.T) {
	t.Parallel()
	origNew := grpcPoolNewClient
	t.Cleanup(func() { grpcPoolNewClient = origNew })
	grpcPoolNewClient = func(target string, opts ...grpc.DialOption) (*grpc.ClientConn, error) {
		time.Sleep(30 * time.Millisecond)
		return grpc.NewClient(target, opts...)
	}

	pool, err := NewGRPCClientPool(GRPCClientPoolOptions{Address: "127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.CloseAll)

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	var wg sync.WaitGroup
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, dialErr := pool.Dial(ctx, "auth.User"); dialErr != nil {
				t.Errorf("dial: %v", dialErr)
			}
		}()
	}
	wg.Wait()

	pool.mu.Lock()
	count := len(pool.conns)
	pool.mu.Unlock()
	if count != 1 {
		t.Fatalf("cached conns = %d, want 1", count)
	}
}

func TestGRPCClientPoolDialReinitializesNilConnMapAfterDial(t *testing.T) {
	t.Parallel()
	pool, err := NewGRPCClientPool(GRPCClientPoolOptions{Address: "127.0.0.1:1"})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.CloseAll)

	origHook := grpcPoolAfterDialHook
	t.Cleanup(func() { grpcPoolAfterDialHook = origHook })
	grpcPoolAfterDialHook = func(p *GRPCClientPool) {
		p.mu.Lock()
		p.conns = nil
		p.mu.Unlock()
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	conn, err := pool.Dial(ctx, "auth.Role")
	if err != nil || conn == nil {
		t.Fatalf("dial: conn=%v err=%v", conn, err)
	}
	if state := conn.GetState(); state != connectivity.Idle {
		t.Fatalf("state = %s, want %s", state, connectivity.Idle)
	}
}

func TestBuildGRPCWebDirectorTLSAndDialFailures(t *testing.T) {
	origExit := grpcWebExit
	origTLS := grpcWebClientTLSFromFile
	origDial := grpcWebNewClient
	t.Cleanup(func() {
		grpcWebExit = origExit
		grpcWebClientTLSFromFile = origTLS
		grpcWebNewClient = origDial
	})
	var exitCode int
	grpcWebExit = func(code int) { exitCode = code }

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	caPath := filepath.Join(t.TempDir(), "bad-ca.pem")
	if err := os.WriteFile(caPath, []byte("not a ca"), 0o644); err != nil {
		t.Fatal(err)
	}
	tlsDirector := buildGRPCWebDirector(GRPCWebProxyOptions{
		EnableTLS:     true,
		TLSCaFile:     caPath,
		TLSServerName: "localhost",
	}, logger)
	if _, _, err := tlsDirector(context.Background(), "/auth.User/Get"); err == nil || status.Code(err) != codes.Unavailable {
		t.Fatalf("tls director: %v", err)
	}
	if exitCode != 1 {
		t.Fatalf("exitCode = %d", exitCode)
	}

	exitCode = 0
	grpcWebNewClient = func(string, ...grpc.DialOption) (*grpc.ClientConn, error) {
		return nil, errors.New("dial failed")
	}
	dialDirector := buildGRPCWebDirector(GRPCWebProxyOptions{Address: "127.0.0.1:1"}, logger)
	if _, _, err := dialDirector(context.Background(), "/auth.User/Get"); err == nil || status.Code(err) != codes.Unavailable {
		t.Fatalf("dial director: %v", err)
	}
	if exitCode != 1 {
		t.Fatalf("exitCode = %d", exitCode)
	}

	exitCode = 0
	grpcWebNewClient = origDial
	dialDirector = buildGRPCWebDirector(GRPCWebProxyOptions{
		Registry: &trackingDialRegistry{scheme: "dialtest", addr: "127.0.0.1:1"},
	}, logger)
	grpcWebNewClient = func(string, ...grpc.DialOption) (*grpc.ClientConn, error) {
		return nil, errors.New("registry dial failed")
	}
	if _, _, err := dialDirector(context.Background(), "/auth.User/Get"); err == nil || status.Code(err) != codes.Unavailable {
		t.Fatalf("registry dial director: %v", err)
	}
	if exitCode != 1 {
		t.Fatalf("exitCode = %d", exitCode)
	}
}

func TestBuildGRPCWebDirectorUsesTLSCredentials(t *testing.T) {
	origTLS := grpcWebClientTLSFromFile
	origDial := grpcWebNewClient
	t.Cleanup(func() {
		grpcWebClientTLSFromFile = origTLS
		grpcWebNewClient = origDial
	})
	var sawTLS bool
	grpcWebClientTLSFromFile = func(string, string) (credentials.TransportCredentials, error) {
		sawTLS = true
		return insecure.NewCredentials(), nil
	}
	grpcWebNewClient = func(string, ...grpc.DialOption) (*grpc.ClientConn, error) {
		return nil, errors.New("stop after tls")
	}
	origExit := grpcWebExit
	t.Cleanup(func() { grpcWebExit = origExit })
	grpcWebExit = func(int) {}

	dir := buildGRPCWebDirector(GRPCWebProxyOptions{
		EnableTLS:     true,
		TLSCaFile:     "ignored",
		TLSServerName: "localhost",
	}, slog.New(slog.NewTextHandler(io.Discard, nil)))
	dir(context.Background(), "/auth.User/Get")
	if !sawTLS {
		t.Fatal("expected tls credential loader to run")
	}
}