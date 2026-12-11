// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package logger

import (
	"errors"
	"log/slog"
	"testing"
)

func TestWithIdentityNilLoggerReturnsNil(t *testing.T) {
	t.Parallel()
	if got := withIdentity(nil); got != nil {
		t.Fatalf("withIdentity(nil) = %#v", got)
	}
}

func TestCloneLogConfigNilUsesDefault(t *testing.T) {
	t.Parallel()
	cfg := cloneLogConfig(nil)
	if cfg == nil {
		t.Fatal("expected default log config")
	}
	if cfg.Level != "info" {
		t.Fatalf("cloneLogConfig(nil) Level = %q, want info", cfg.Level)
	}
}

func TestFmtErrForDevslogNilAndPlainError(t *testing.T) {
	t.Parallel()
	if got := fmtErrForDevslog(nil); got != nil {
		t.Fatalf("nil err = %#v", got)
	}
	plain := errors.New("plain")
	if got := fmtErrForDevslog(plain); got != plain {
		t.Fatalf("plain err must pass through, got %#v", got)
	}
}

func TestFormatDevslogTraceFrameOmitsEmptySide(t *testing.T) {
	t.Parallel()
	if got := formatDevslogTraceFrame(errorTraceFrame{Function: "pkg.fn"}); got != "pkg.fn" {
		t.Fatalf("function only = %q", got)
	}
	if got := formatDevslogTraceFrame(errorTraceFrame{File: "a.go:1"}); got != "a.go:1" {
		t.Fatalf("location only = %q", got)
	}
}

func TestReplaceAttrForDevslogWrapsErrors(t *testing.T) {
	t.Parallel()
	traced := quickjsErr{msg: "boom", Stack: "at page.ts:1"}
	replaced := replaceAttrForDevslog(nil, slog.Any("err", traced))
	if _, ok := replaced.Value.Any().(devslogTraceError); !ok {
		t.Fatalf("expected devslog trace wrapper, got %T", replaced.Value.Any())
	}
	if unchanged := replaceAttrForDevslog(nil, slog.String("k", "v")); unchanged.Value.String() != "v" {
		t.Fatalf("non-error attr unchanged = %#v", unchanged)
	}
}
