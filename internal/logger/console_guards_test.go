// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package logger

import (
	"bytes"
	"io"
	"log/slog"
	"os"
	"testing"
)

type unwrapOnce struct {
	next io.Writer
}

func (u unwrapOnce) Write(p []byte) (int, error) { return u.next.Write(p) }
func (u unwrapOnce) Unwrap() io.Writer           { return u.next }

type unwrapSelf struct{ buf bytes.Buffer }

func (u *unwrapSelf) Write(p []byte) (int, error) { return u.buf.Write(p) }
func (u *unwrapSelf) Unwrap() io.Writer           { return u }

func TestUnwrapTerminalWriter(t *testing.T) {
	t.Parallel()
	if got := unwrapTerminalWriter(nil); got != nil {
		t.Fatalf("nil = %#v", got)
	}
	inner := &bytes.Buffer{}
	wrapped := unwrapOnce{next: unwrapOnce{next: inner}}
	if got := unwrapTerminalWriter(wrapped); got != inner {
		t.Fatalf("nested unwrap = %#v", got)
	}
	self := &unwrapSelf{}
	if got := unwrapTerminalWriter(self); got != self {
		t.Fatalf("self unwrap must stop, got %#v", got)
	}
}

func TestNewConsoleHandler_Defaults(t *testing.T) {
	t.Parallel()
	h, ok := newConsoleHandler(nil, nil).(*consoleHandler)
	if !ok || h == nil {
		t.Fatal("expected *consoleHandler")
	}
	if h.writer != os.Stdout {
		t.Fatalf("nil writer = %#v, want stdout", h.writer)
	}
	if h.level == nil || h.level.Level() != slog.LevelInfo {
		t.Fatalf("nil level must default to info, got %#v", h.level)
	}
}
