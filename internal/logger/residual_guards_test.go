// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package logger

import (
	"bytes"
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
}