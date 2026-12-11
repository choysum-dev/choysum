// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package logger

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"reflect"
	"runtime"
	"strings"
	"testing"
	"time"
)

func stubConsoleWorkingDirectory(t *testing.T, dir string, err error) {
	t.Helper()
	original := consoleWorkingDirectory
	consoleWorkingDirectory = func() (string, error) {
		return dir, err
	}
	t.Cleanup(func() { consoleWorkingDirectory = original })
}

type consoleStringer struct{ text string }

func (s consoleStringer) String() string { return s.text }

func TestNewConsoleHandlerClearsWorkingDirOnLookupError(t *testing.T) {
	// Not parallel: stubConsoleWorkingDirectory mutates package-level consoleWorkingDirectory.
	// Non-parallel tests complete before the package's t.Parallel() batch runs.
	stubConsoleWorkingDirectory(t, "", fmt.Errorf("no cwd"))
	buf := bytes.NewBuffer(nil)
	h, ok := newConsoleHandler(buf, slog.LevelInfo).(*consoleHandler)
	if !ok {
		t.Fatal("expected console handler")
	}
	if h.workingDir != "" {
		t.Fatalf("workingDir = %q", h.workingDir)
	}
}

func TestCollectAttrsNilRecordSkipsRecordWalk(t *testing.T) {
	t.Parallel()
	h := &consoleHandler{}
	attrs := h.collectAttrs(nil)
	if len(attrs) != 0 {
		t.Fatalf("nil record attrs = %#v", attrs)
	}
}

func TestConsoleSourceZeroPCReturnsEmpty(t *testing.T) {
	t.Parallel()
	h := &consoleHandler{workingDir: "/tmp"}
	if got := h.consoleSource(0); got != "" {
		t.Fatalf("zero pc = %q", got)
	}
}

func TestShortenConsoleSourcePathEmptyInputs(t *testing.T) {
	t.Parallel()
	if got := shortenConsoleSourcePath("", "/wd"); got != "" {
		t.Fatalf("empty path = %q", got)
	}
	if got := shortenConsoleSourcePath(".", "/wd"); got != "" {
		t.Fatalf("dot path = %q", got)
	}
}

func TestConsoleValuePlainTextStripsQuotes(t *testing.T) {
	t.Parallel()
	if got := consoleValuePlainText(slog.StringValue("needs space")); got != "needs space" {
		t.Fatalf("unquoted = %q", got)
	}
}

func TestFormatConsoleAnyUsesStringer(t *testing.T) {
	t.Parallel()
	if got := formatConsoleAny(consoleStringer{text: "from-stringer"}); got != "from-stringer" {
		t.Fatalf("stringer = %q", got)
	}
}

func TestFormatConsoleReflectNumericAndDefaultKinds(t *testing.T) {
	t.Parallel()
	if got := formatConsoleReflect(reflect.ValueOf(int32(7))); got != "7" {
		t.Fatalf("int32 = %q", got)
	}
	if got := formatConsoleReflect(reflect.ValueOf(uint16(3))); got != "3" {
		t.Fatalf("uint16 = %q", got)
	}
	if got := formatConsoleReflect(reflect.ValueOf(float32(1.25))); got != "1.25" {
		t.Fatalf("float32 = %q", got)
	}
	type odd struct{ X int }
	if got := formatConsoleReflect(reflect.ValueOf(odd{X: 1})); got != "{1}" {
		t.Fatalf("struct map branch = %q", got)
	}
}

func TestUnwrapConsoleValueWalksNestedPointers(t *testing.T) {
	t.Parallel()
	inner := 42
	mid := &inner
	outer := &mid
	got := unwrapConsoleValue(reflect.ValueOf(outer))
	if !got.IsValid() || got.Int() != 42 {
		t.Fatalf("unwrapped = %#v", got)
	}
}

func TestShortenConsoleTraceLocationBranches(t *testing.T) {
	t.Parallel()
	if got := shortenConsoleTraceLocation("app.vue:12", ""); got != "app.vue:12" {
		t.Fatalf("relative = %q", got)
	}
	if got := shortenAbsoluteConsoleTraceLocation("/nowhere/file.go:9", ""); got != "/nowhere/file.go:9" {
		t.Fatalf("absolute fallback = %q", got)
	}

	if got, ok := shortenWrappedConsoleTraceLocation("plain.ts:1", ""); ok || got != "" {
		t.Fatalf("non-wrapped = %q %v", got, ok)
	}
	if got, ok := shortenWrappedConsoleTraceLocation("Fn(no-paren", ""); ok || got != "" {
		t.Fatalf("missing paren = %q %v", got, ok)
	}
	if got, ok := shortenWrappedConsoleTraceLocation(" (rel.ts:1)", ""); ok || got != "" {
		t.Fatalf("missing name = %q %v", got, ok)
	}
	if got, ok := shortenWrappedConsoleTraceLocation("Fn (rel.ts:1)", ""); ok || got != "" {
		t.Fatalf("non-absolute inner = %q %v", got, ok)
	}
	if got, ok := shortenWrappedConsoleTraceLocation(" (/only.go:1)", ""); !ok || got != "/only.go:1" {
		t.Fatalf("empty function name = %q %v", got, ok)
	}
}

func TestConsoleHandlerDebugIncludesSourceFromPC(t *testing.T) {
	// Not parallel: stubConsoleTerminalWriter mutates a package-level var.
	t.Setenv("NO_COLOR", "1")
	stubConsoleTerminalWriter(t, false)

	var pcs [1]uintptr
	_ = runtime.Callers(0, pcs[:])
	frames := runtime.CallersFrames(pcs[:])
	frame, _ := frames.Next()
	if frame.File == "" {
		t.Fatal("expected caller frame file")
	}
	wantFile := frame.File
	if idx := strings.LastIndex(wantFile, "/"); idx >= 0 {
		wantFile = wantFile[idx+1:]
	}

	buf := bytes.NewBuffer(nil)
	h := newConsoleHandler(buf, slog.LevelDebug)
	record := slog.NewRecord(time.Now(), slog.LevelDebug, "debug-src", pcs[0])
	if err := h.Handle(context.Background(), record); err != nil {
		t.Fatalf("Handle: %v", err)
	}
	out := buf.String()
	if !strings.Contains(out, "DEBUG") || !strings.Contains(out, wantFile) {
		t.Fatalf("expected debug source with %q, got %q", wantFile, out)
	}
}

func TestExtractConsoleSystemPlainTextQuotedSystem(t *testing.T) {
	t.Parallel()
	system, attrs := extractConsoleSystem([]consoleAttr{
		{key: "system", value: slog.StringValue("needs space")},
		{key: "other", value: slog.IntValue(1)},
	})
	if system != "needs space" {
		t.Fatalf("system = %q", system)
	}
	if len(attrs) != 1 || attrs[0].key != "other" {
		t.Fatalf("filtered attrs = %#v", attrs)
	}
}
