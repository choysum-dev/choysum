// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package logger

import (
	"bytes"
	"io"
	"strings"
	"sync"
	"testing"
	"time"
)

type incomparableWriter struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (w *incomparableWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	return w.b.Write(p)
}

func TestNewProgressLineForTestsHonorsNilWriterAndTTY(t *testing.T) {
	t.Parallel()
	if got := NewProgressLineForTests(nil, true); got != nil {
		t.Fatalf("nil writer = %#v, want nil", got)
	}
	var buf bytes.Buffer
	line := NewProgressLineForTests(&buf, true)
	if line == nil || !line.IsTTY() {
		t.Fatalf("tty line = %#v", line)
	}
	plain := NewProgressLineForTests(&buf, false)
	if plain == nil || plain.IsTTY() {
		t.Fatalf("plain line = %#v", plain)
	}
}

func TestWrapProgressAwareWriterNilReturnsNil(t *testing.T) {
	t.Parallel()
	if got := wrapProgressAwareWriter(nil); got != nil {
		t.Fatalf("nil wrap = %#v", got)
	}
}

func TestUnwrapProgressWriterPeelsNestedWrappers(t *testing.T) {
	t.Parallel()
	inner := bytes.NewBuffer(nil)
	outer := &progressAwareWriter{w: &progressAwareWriter{w: inner}}
	if got := unwrapProgressWriter(outer); got != inner {
		t.Fatalf("unwrap nested = %#v, want %#v", got, inner)
	}
}

func TestSameProgressWriterRejectsIncomparableTargets(t *testing.T) {
	t.Parallel()
	left := incomparableWriter{}
	right := incomparableWriter{}
	if sameProgressWriter(&left, &right) {
		t.Fatal("incomparable writers must not compare equal")
	}
	if sameProgressWriter(nil, bytes.NewBuffer(nil)) {
		t.Fatal("nil writer must not match")
	}
}

func TestSameProgressWriterRejectsMismatchedConcreteTypes(t *testing.T) {
	t.Parallel()
	if sameProgressWriter(bytes.NewBuffer(nil), &strings.Builder{}) {
		t.Fatal("different writer types must not compare equal")
	}
}

func TestProgressTickerOnTickRunsWithTTYLine(t *testing.T) {
	// Not parallel: stubConsoleTerminalWriter mutates a package-level var; non-parallel
	// tests finish before the parallel batch runs (same pattern as logger_test.go).
	t.Setenv("NO_COLOR", "")
	stubConsoleTerminalWriter(t, true)

	tickCh := make(chan string, 1)
	line := NewProgressLine(bytes.NewBuffer(nil))
	ticker := NewProgressTicker(line, ProgressTickerOptions{
		Interval: 20 * time.Millisecond,
		OnTick: func(_ time.Time, message string) {
			select {
			case tickCh <- message:
			default:
			}
		},
	})
	defer ticker.Stop()

	ticker.SetMessage("heartbeat")
	select {
	case msg := <-tickCh:
		if msg != "heartbeat" {
			t.Fatalf("onTick message = %q", msg)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("expected OnTick callback from background ticker")
	}
}

func TestProgressTickerSetMessageIgnoresWhitespaceOnly(t *testing.T) {
	t.Parallel()
	ticker := NewProgressTicker(nil, ProgressTickerOptions{})
	ticker.SetMessage("   ")
	if got := ticker.Message(); got != "" {
		t.Fatalf("whitespace message = %q", got)
	}
}

func TestProgressLineTTYDoneClearsMatchingBarrier(t *testing.T) {
	t.Setenv("NO_COLOR", "")
	stubConsoleTerminalWriter(t, true)

	buf := bytes.NewBuffer(nil)
	line := NewProgressLine(buf)
	line.Update(0, "working")

	line.Done("✓", "finished")
	out := buf.String()
	if !strings.Contains(out, "✓ finished") {
		t.Fatalf("done output = %q", out)
	}
	if strings.Count(out, "\r\x1b[K") < 2 {
		t.Fatalf("expected clear from Update and Done, got %q", out)
	}
}

func TestProgressLineTTYDoneWithoutActiveBarrierSkipsClear(t *testing.T) {
	// Not parallel: stubConsoleTerminalWriter mutates a package-level var.
	t.Setenv("NO_COLOR", "")
	stubConsoleTerminalWriter(t, true)

	buf := bytes.NewBuffer(nil)
	line := NewProgressLine(buf)
	line.Done("✓", "finished")
	out := buf.String()
	if !strings.Contains(out, "✓ finished") {
		t.Fatalf("done output = %q", out)
	}
	if strings.Count(out, "\r\x1b[K") != 1 {
		t.Fatalf("expected single clear from Done only, got %q", out)
	}
}

func TestProgressAwareWriterWriteClearsWhenBarrierMatches(t *testing.T) {
	// Not parallel: stubConsoleTerminalWriter mutates a package-level var.
	t.Setenv("NO_COLOR", "")
	stubConsoleTerminalWriter(t, true)

	buf := bytes.NewBuffer(nil)
	line := NewProgressLine(buf)
	line.Update(0, "working")
	beforeClears := strings.Count(buf.String(), "\r\x1b[K")

	wrapped := wrapProgressAwareWriter(buf).(*progressAwareWriter)
	if _, err := wrapped.Write([]byte("log\n")); err != nil {
		t.Fatalf("write: %v", err)
	}
	out := buf.String()
	if strings.Count(out, "\r\x1b[K") <= beforeClears {
		t.Fatalf("expected barrier clear before structured write, got %q", out)
	}
}

var _ io.Writer = (*incomparableWriter)(nil)
