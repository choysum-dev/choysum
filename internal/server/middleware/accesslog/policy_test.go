// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package accesslog

import (
	"log/slog"
	"testing"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestClassifyGRPC(t *testing.T) {
	t.Parallel()
	optsAccess := Options{Access: true, SlowMs: 1000}
	optsQuiet := Options{Access: false, SlowMs: 1000}

	tests := []struct {
		name     string
		opts     Options
		method   string
		err      error
		duration time.Duration
		wantLog  bool
		wantLvl  slog.Level
		wantSlow bool
	}{
		{name: "ok quiet", opts: optsQuiet, duration: 10 * time.Millisecond},
		{name: "ok access", opts: optsAccess, duration: 10 * time.Millisecond, wantLog: true, wantLvl: slog.LevelInfo},
		{name: "ok slow", opts: optsQuiet, duration: 1500 * time.Millisecond, wantLog: true, wantLvl: slog.LevelWarn, wantSlow: true},
		{name: "ok slow access prefers warn", opts: optsAccess, duration: 1500 * time.Millisecond, wantLog: true, wantLvl: slog.LevelWarn, wantSlow: true},
		{name: "canceled", opts: optsAccess, err: status.Error(codes.Canceled, "canceled"), duration: time.Second},
		{name: "permission denied", opts: optsQuiet, err: status.Error(codes.PermissionDenied, "no"), duration: time.Millisecond, wantLog: true, wantLvl: slog.LevelWarn},
		{name: "not found", opts: optsQuiet, err: status.Error(codes.NotFound, "missing"), duration: time.Millisecond, wantLog: true, wantLvl: slog.LevelWarn},
		{name: "failed precondition stays warn", opts: optsQuiet, method: "/task.Job/GetJob", err: status.Error(codes.FailedPrecondition, "not ready"), duration: time.Millisecond, wantLog: true, wantLvl: slog.LevelWarn},
		{name: "setup gate refresh is info", opts: optsQuiet, method: "/auth.User/RefreshTokens", err: status.Error(codes.FailedPrecondition, "initial setup is not complete"), duration: time.Millisecond, wantLog: true, wantLvl: slog.LevelInfo},
		{name: "setup window closed is info", opts: optsQuiet, method: "/base.Company/GetInitialSetupOptions", err: status.Error(codes.FailedPrecondition, "initial setup is not pending"), duration: time.Millisecond, wantLog: true, wantLvl: slog.LevelInfo},
		{name: "setup state unavailable stays warn", opts: optsQuiet, method: "/auth.User/Login", err: status.Error(codes.FailedPrecondition, "initial setup state unavailable"), duration: time.Millisecond, wantLog: true, wantLvl: slog.LevelWarn},
		{name: "internal", opts: optsQuiet, err: status.Error(codes.Internal, "boom"), duration: time.Millisecond, wantLog: true, wantLvl: slog.LevelError},
		{name: "unavailable", opts: optsQuiet, err: status.Error(codes.Unavailable, "down"), duration: time.Millisecond, wantLog: true, wantLvl: slog.LevelError},
		{name: "default warn", opts: optsQuiet, err: status.Error(codes.Code(99), "other"), duration: time.Millisecond, wantLog: true, wantLvl: slog.LevelWarn},
		{name: "slow disabled", opts: Options{Access: false, SlowMs: 0}, duration: 5 * time.Second},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got := ClassifyGRPC(tc.opts, tc.method, tc.err, tc.duration)
			if got.Log != tc.wantLog || got.Level != tc.wantLvl || got.Slow != tc.wantSlow {
				t.Fatalf("got %#v want log=%v lvl=%v slow=%v", got, tc.wantLog, tc.wantLvl, tc.wantSlow)
			}
		})
	}
}

func TestClassifyHTTP(t *testing.T) {
	t.Parallel()
	opts := Options{Access: true, SlowMs: 1000}
	if got := ClassifyHTTP(opts, 200, 10*time.Millisecond); !got.Log || got.Level != slog.LevelInfo {
		t.Fatalf("200 access = %#v", got)
	}
	if got := ClassifyHTTP(Options{}, 200, 10*time.Millisecond); got.Log {
		t.Fatalf("200 quiet should not log: %#v", got)
	}
	if got := ClassifyHTTP(opts, 301, 10*time.Millisecond); !got.Log || got.Level != slog.LevelInfo {
		t.Fatalf("301 access = %#v", got)
	}
	if got := ClassifyHTTP(opts, 404, time.Millisecond); !got.Log || got.Level != slog.LevelWarn {
		t.Fatalf("404 = %#v", got)
	}
	if got := ClassifyHTTP(opts, 500, time.Millisecond); !got.Log || got.Level != slog.LevelError {
		t.Fatalf("500 = %#v", got)
	}
	if got := ClassifyHTTP(Options{SlowMs: 100}, 200, 200*time.Millisecond); !got.Slow || got.Level != slog.LevelWarn {
		t.Fatalf("slow 200 = %#v", got)
	}
	if got := ClassifyHTTP(opts, 100, time.Millisecond); got.Log {
		t.Fatalf("1xx should not log: %#v", got)
	}
}

func TestShouldSkipHTTP(t *testing.T) {
	t.Parallel()
	cases := map[string]bool{
		"/health":                           true,
		"/healthz":                          true,
		"/readyz":                           true,
		"/web/assets/chunk.js":              true,
		"/web/assets/x":                     true,
		"/web/sandbox/records":              false,
		"/favicon.ico":                      true,
		"/web/favicon.ico":                  true,
		"/apple-touch-icon.png":             true,
		"/apple-touch-icon-precomposed.png": true,
		"/web/app.js":                       false,
		"/api/missing.png":                  false,
		"/api/v1/thing":                     false,
		"/web/assets/x.js?v=1":              true,
		"  /health  ":                       true,
		"":                                  true,
	}
	for path, want := range cases {
		if got := ShouldSkipHTTP(path); got != want {
			t.Fatalf("ShouldSkipHTTP(%q)=%v want %v", path, got, want)
		}
	}
}
