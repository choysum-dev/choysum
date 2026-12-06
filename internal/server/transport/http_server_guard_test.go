// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package transport

import (
	"context"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"
)

type captureHandler struct {
	errs chan string
}

func (h captureHandler) Enabled(context.Context, slog.Level) bool { return true }

func (h captureHandler) Handle(_ context.Context, record slog.Record) error {
	if record.Level >= slog.LevelError {
		select {
		case h.errs <- record.Message:
		default:
		}
	}
	return nil
}

func (h captureHandler) WithAttrs([]slog.Attr) slog.Handler { return h }
func (h captureHandler) WithGroup(string) slog.Handler      { return h }

func TestStartHTTPServerListenAndTLSErrors(t *testing.T) {
	_, err := StartHTTPServer(http.NotFoundHandler(), HTTPServerOptions{Address: "127.0.0.1:99999"})
	if err == nil || !strings.Contains(err.Error(), "Failed to listen") {
		t.Fatalf("listen = %v", err)
	}

	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	errs := make(chan string, 1)
	handle, err := StartHTTPServer(http.NotFoundHandler(), HTTPServerOptions{
		Address:          ln.Addr().String(),
		ExistingListener: ln,
		EnableTLS:        true,
		TLSCertFile:      "missing.crt",
		TLSKeyFile:       "missing.key",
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
		t.Fatal("timed out waiting for tls serve error")
	}
}
