// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package logger

import (
	"bytes"
	"log/slog"
	"reflect"
	"runtime"
	"testing"
)

func TestConsoleSourceInvalidFrame(t *testing.T) {
	t.Parallel()
	h := &consoleHandler{workingDir: t.TempDir()}
	if got := h.consoleSource(1); got != "" {
		t.Fatalf("invalid pc source = %q", got)
	}
}

func TestConsoleSourceShortensWithWorkingDir(t *testing.T) {
	wd := t.TempDir()
	h := &consoleHandler{workingDir: wd}
	var pcs [1]uintptr
	_ = runtime.Callers(0, pcs[:])
	got := h.consoleSource(pcs[0])
	if got == "" {
		t.Fatal("expected non-empty source")
	}
}

func TestShortenConsoleTraceLocationWrappedWithFunction(t *testing.T) {
	t.Parallel()
	wd := t.TempDir()
	abs := wd + "/handler.go:12"
	if got, ok := shortenWrappedConsoleTraceLocation("RunTask ("+abs+")", wd); !ok || got == "" {
		t.Fatalf("wrapped shorten = %q ok=%v", got, ok)
	}
	if got := shortenConsoleTraceLocation(abs, wd); got == "" {
		t.Fatal("expected absolute shorten")
	}
}

func TestFormatConsoleReflectPointerAndInvalid(t *testing.T) {
	t.Parallel()
	n := 5
	if got := formatConsoleReflect(reflect.ValueOf(&n)); got != "5" {
		t.Fatalf("pointer int = %q", got)
	}
	if got := formatConsoleReflect(reflect.Value{}); got != "null" {
		t.Fatalf("invalid = %q", got)
	}
}

func TestFormatDevslogTraceFrameBranches(t *testing.T) {
	t.Parallel()
	if got := formatDevslogTraceFrame(errorTraceFrame{File: "a.go:1"}); got != "a.go:1" {
		t.Fatalf("file only = %q", got)
	}
	if got := formatDevslogTraceFrame(errorTraceFrame{Function: "fn"}); got != "fn" {
		t.Fatalf("fn only = %q", got)
	}
}

func TestSameProgressWriterNilOperands(t *testing.T) {
	t.Parallel()
	if sameProgressWriter(nil, bytes.NewBuffer(nil)) {
		t.Fatal("nil writer must not match")
	}
	if sameProgressWriter(bytes.NewBuffer(nil), nil) {
		t.Fatal("nil right operand must not match")
	}
	buf := bytes.NewBuffer(nil)
	if !sameProgressWriter(buf, buf) {
		t.Fatal("expected identical writers to match")
	}
}

func stubShortenConsoleSourcePathForFrame(t *testing.T, fn func(string, string) string) {
	t.Helper()
	original := shortenConsoleSourcePathForFrame
	shortenConsoleSourcePathForFrame = fn
	t.Cleanup(func() { shortenConsoleSourcePathForFrame = original })
}

func TestConsoleSourceEmptyShortenedPath(t *testing.T) {
	stubShortenConsoleSourcePathForFrame(t, func(string, string) string { return "" })
	h := &consoleHandler{workingDir: t.TempDir()}
	var pcs [1]uintptr
	_ = runtime.Callers(0, pcs[:])
	if got := h.consoleSource(pcs[0]); got != "" {
		t.Fatalf("empty shortened path = %q", got)
	}
}

func TestFormatDevslogTraceFrameLocationAndFunction(t *testing.T) {
	t.Parallel()
	got := formatDevslogTraceFrame(errorTraceFrame{File: "a.go:1", Function: "pkg.fn"})
	if got != "a.go:1, pkg.fn" {
		t.Fatalf("combined frame = %q", got)
	}
}

func TestFormatConsoleReflectBool(t *testing.T) {
	t.Parallel()
	if got := formatConsoleReflect(reflect.ValueOf(true)); got != "true" {
		t.Fatalf("bool = %q", got)
	}
}

func TestShortenAbsoluteConsoleTraceLocationDotPath(t *testing.T) {
	t.Parallel()
	if got := shortenAbsoluteConsoleTraceLocation(".:9", t.TempDir()); got != ".:9" {
		t.Fatalf("dot path = %q", got)
	}
}

func TestShortenWrappedConsoleTraceLocationMissingOpenParen(t *testing.T) {
	t.Parallel()
	if got, ok := shortenWrappedConsoleTraceLocation("fn-only)", ""); ok || got != "" {
		t.Fatalf("missing open paren = %q %v", got, ok)
	}
}

func TestShortenWrappedConsoleTraceLocationEmptyShortenedFallsBackToInner(t *testing.T) {
	original := shortenAbsoluteConsoleTraceLocationForWrapped
	shortenAbsoluteConsoleTraceLocationForWrapped = func(string, string) string { return "" }
	t.Cleanup(func() { shortenAbsoluteConsoleTraceLocationForWrapped = original })
	inner := "/abs/file.go:2"
	if got, ok := shortenWrappedConsoleTraceLocation("Run ("+inner+")", ""); !ok || got != "Run ("+inner+")" {
		t.Fatalf("empty shortened fallback = %q ok=%v", got, ok)
	}
}

func TestFormatConsoleValueUnrecognizedKind(t *testing.T) {
	t.Parallel()
	original := formatConsoleValueKind
	formatConsoleValueKind = func(slog.Value) slog.Kind { return slog.Kind(99) }
	t.Cleanup(func() { formatConsoleValueKind = original })
	if got := formatConsoleValue(slog.StringValue("fallback")); got != "fallback" {
		t.Fatalf("unrecognized kind = %q", got)
	}
}
