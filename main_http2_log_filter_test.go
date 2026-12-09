// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package main

import (
	"bytes"
	"errors"
	"io"
	"testing"
)

type errWriter struct {
	err error
}

func (w errWriter) Write([]byte) (int, error) {
	return 0, w.err
}

func TestHTTP2LogFilterWrite(t *testing.T) {
	t.Parallel()

	t.Run("drops DATA after END_STREAM protocol error", func(t *testing.T) {
		t.Parallel()
		var buf bytes.Buffer
		f := &http2LogFilter{w: &buf}
		msg := []byte("http2: protocol error: received DATA after END_STREAM: stream 3")
		n, err := f.Write(msg)
		if err != nil {
			t.Fatalf("Write error: %v", err)
		}
		if n != len(msg) {
			t.Fatalf("n = %d, want %d", n, len(msg))
		}
		if buf.Len() != 0 {
			t.Fatalf("expected filtered write, got %q", buf.String())
		}
	})

	t.Run("forwards other log lines", func(t *testing.T) {
		t.Parallel()
		var buf bytes.Buffer
		f := &http2LogFilter{w: &buf}
		msg := []byte("http2: frame too large")
		n, err := f.Write(msg)
		if err != nil {
			t.Fatalf("Write error: %v", err)
		}
		if n != len(msg) {
			t.Fatalf("n = %d, want %d", n, len(msg))
		}
		if got := buf.String(); got != string(msg) {
			t.Fatalf("forwarded = %q, want %q", got, msg)
		}
	})

	t.Run("nil writer still reports full write", func(t *testing.T) {
		t.Parallel()
		f := &http2LogFilter{w: nil}
		msg := []byte("plain log line")
		n, err := f.Write(msg)
		if err != nil {
			t.Fatalf("Write error: %v", err)
		}
		if n != len(msg) {
			t.Fatalf("n = %d, want %d", n, len(msg))
		}
	})

	t.Run("propagates underlying writer error", func(t *testing.T) {
		t.Parallel()
		wantErr := errors.New("sink closed")
		f := &http2LogFilter{w: errWriter{err: wantErr}}
		n, err := f.Write([]byte("keep me"))
		if !errors.Is(err, wantErr) {
			t.Fatalf("err = %v, want %v", err, wantErr)
		}
		if n != 0 {
			t.Fatalf("n = %d, want 0", n)
		}
	})

	t.Run("nil writer still filters protocol error", func(t *testing.T) {
		t.Parallel()
		f := &http2LogFilter{w: io.Discard}
		f.w = nil
		msg := []byte("protocol error: received DATA after END_STREAM")
		n, err := f.Write(msg)
		if err != nil {
			t.Fatalf("Write error: %v", err)
		}
		if n != len(msg) {
			t.Fatalf("n = %d, want %d", n, len(msg))
		}
	})
}
