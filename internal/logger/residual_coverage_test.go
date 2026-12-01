// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package logger

import (
	"bytes"
	"context"
	"encoding"
	"errors"
	"io"
	"log/slog"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestParsePCTraceFrame(t *testing.T) {
	t.Parallel()

	plain := parsePCTraceFrame("file.go:10")
	if plain.File != "file.go:10" || plain.Function != "" {
		t.Fatalf("plain = %#v", plain)
	}
	split := parsePCTraceFrame("file.go:10,pkg.Func")
	if split.File != "file.go:10" || split.Function != "pkg.Func" {
		t.Fatalf("split = %#v", split)
	}
}

func TestConsoleHandlerWithGroupAndAttrs(t *testing.T) {
	t.Parallel()

	buf := bytes.NewBuffer(nil)
	h := newConsoleHandler(buf, slog.LevelDebug)
	if h.WithGroup("  ") != h {
		t.Fatal("empty group should return same handler")
	}
	if h.WithAttrs(nil) != h {
		t.Fatal("empty attrs should return same handler")
	}

	grouped := h.WithGroup("req").WithAttrs([]slog.Attr{slog.String("id", "abc")})
	record := slog.NewRecord(time.Now(), slog.LevelInfo, "hello", 0)
	record.AddAttrs(slog.String("path", "/x"), slog.Group("meta", slog.Int("n", 2), slog.String("", "skip")))
	if err := grouped.Handle(context.Background(), record); err != nil {
		t.Fatalf("Handle: %v", err)
	}
	out := buf.String()
	if !strings.Contains(out, "req.id=abc") || !strings.Contains(out, "req.path=/x") || !strings.Contains(out, "req.meta.n=2") {
		t.Fatalf("grouped attrs missing: %q", out)
	}
	if strings.Contains(out, "meta.=skip") || strings.Contains(out, "req.meta.=skip") {
		t.Fatalf("empty-key attr should be skipped: %q", out)
	}
}

func TestFormatConsoleValueKinds(t *testing.T) {
	t.Parallel()

	cases := []struct {
		value slog.Value
		want  string
	}{
		{slog.StringValue("plain"), "plain"},
		{slog.StringValue("needs space"), `"needs space"`},
		{slog.Int64Value(42), "42"},
		{slog.Uint64Value(7), "7"},
		{slog.Float64Value(1.5), "1.5"},
		{slog.BoolValue(true), "true"},
		{slog.DurationValue(2 * time.Second), (2 * time.Second).String()},
		{slog.GroupValue(slog.String("a", "b")), "{}"},
		{slog.AnyValue(nil), "null"},
		{slog.AnyValue(errors.New("boom")), `"boom"`},
		{slog.AnyValue(map[string]int{"b": 2, "a": 1}), `{a=1, b=2}`},
		{slog.AnyValue([]string{"x", "y z"}), `[x, "y z"]`},
	}
	for _, tc := range cases {
		if got := formatConsoleValue(tc.value); got != tc.want {
			t.Fatalf("formatConsoleValue(%v) = %q, want %q", tc.value, got, tc.want)
		}
	}

	now := time.Date(2026, 1, 2, 3, 4, 5, 6, time.UTC)
	if got := formatConsoleValue(slog.TimeValue(now)); got != now.Format(time.RFC3339Nano) {
		t.Fatalf("time = %q", got)
	}
}

type textMarshalOK struct{}

func (textMarshalOK) MarshalText() ([]byte, error) { return []byte("tm-ok"), nil }

type textMarshalErr struct{}

func (textMarshalErr) MarshalText() ([]byte, error) { return nil, errors.New("nope") }

func TestFormatConsoleAnySpecialCases(t *testing.T) {
	t.Parallel()

	if got := formatConsoleAny(textMarshalOK{}); got != "tm-ok" {
		t.Fatalf("text marshaler = %q", got)
	}
	if got := formatConsoleAny(textMarshalErr{}); got != "{}" {
		t.Fatalf("failed text marshaler = %q, want {}", got)
	}
	if got := formatConsoleAny(io.EOF); got != `"EOF"` {
		t.Fatalf("error = %q", got)
	}

	var ptr *int
	if got := formatConsoleReflect(reflect.ValueOf(ptr)); got != "null" {
		t.Fatalf("nil pointer = %q", got)
	}
	if got := formatConsoleMap(reflect.Value{}); got != "{}" {
		t.Fatalf("invalid map = %q", got)
	}
	if got := formatConsoleSlice(reflect.Value{}); got != "[]" {
		t.Fatalf("invalid slice = %q", got)
	}
}

func TestConsoleLevelColorAndPrefixHelpers(t *testing.T) {
	t.Parallel()

	if consoleLevelColor(slog.LevelDebug) != consoleColorBlue {
		t.Fatal("debug color")
	}
	if consoleLevelColor(slog.LevelInfo) != consoleColorGreen {
		t.Fatal("info color")
	}
	if consoleLevelColor(slog.LevelWarn) != consoleColorYellow {
		t.Fatal("warn color")
	}
	if consoleLevelColor(slog.LevelError) != consoleColorRed {
		t.Fatal("error color")
	}

	if copyConsolePrefix(nil) != nil {
		t.Fatal("empty prefix")
	}
	src := []string{"a", "b"}
	cloned := copyConsolePrefix(src)
	cloned[0] = "z"
	if src[0] != "a" {
		t.Fatal("prefix clone must not alias")
	}

	if needsConsoleQuoting("") != true || needsConsoleQuoting("ok") != false {
		t.Fatal("quoting helpers")
	}
	if quoteConsoleString("ok") != "ok" || quoteConsoleString("") != `""` {
		t.Fatal("quoteConsoleString")
	}
}

func TestFormatConsoleTraceFrameHelpers(t *testing.T) {
	t.Parallel()

	if got := formatConsoleTraceFrame(errorTraceFrame{Function: "onlyFn"}, ""); got != "onlyFn" {
		t.Fatalf("function only = %q", got)
	}
	if got := formatConsoleTraceFrame(errorTraceFrame{File: "rel.go:1"}, ""); got != "rel.go:1" {
		t.Fatalf("file only = %q", got)
	}
	if got := formatConsoleTraceFrame(errorTraceFrame{File: "rel.go:1", Function: "Fn"}, ""); got != "rel.go:1, Fn" {
		t.Fatalf("both = %q", got)
	}

	if got, ok := shortenWrappedConsoleTraceLocation("plain", ""); ok || got != "" {
		t.Fatalf("non-wrapped = %q %v", got, ok)
	}
	got, ok := shortenWrappedConsoleTraceLocation("Fn (/tmp/x.go:1)", "/tmp")
	if !ok || got != "Fn (x.go:1)" {
		t.Fatalf("wrapped = %q %v, want Fn (x.go:1)", got, ok)
	}
	if strings.Contains(got, "/tmp/") {
		t.Fatalf("absolute path should be shortened: %q", got)
	}
}

var _ encoding.TextMarshaler = textMarshalOK{}
