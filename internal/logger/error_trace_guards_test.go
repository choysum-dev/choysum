// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package logger

import (
	"errors"
	"testing"
)

type colonPrefixErr struct {
	inner error
}

func (e colonPrefixErr) Error() string { return ": " + e.inner.Error() }
func (e colonPrefixErr) Unwrap() error { return e.inner }

type frameFieldWrongKind struct {
	frame struct {
		frames string
	}
}

func (frameFieldWrongKind) Error() string { return "wrong frame kind" }

type frameNonUintSlot struct {
	frame struct {
		frames [2]complex128
	}
}

func (frameNonUintSlot) Error() string { return "non-uint frame slot" }

type nonStructError int

func (nonStructError) Error() string { return "non-struct" }

func TestCollectErrorTraceNilReturnsEmpty(t *testing.T) {
	t.Parallel()
	trace := collectErrorTrace(nil)
	if trace.Msg != "" || len(trace.Trace) != 0 {
		t.Fatalf("nil trace = %#v", trace)
	}
}

func TestErrorTraceMessageFallsBackToTypeWhenEmpty(t *testing.T) {
	t.Parallel()
	err := colonPrefixErr{inner: errors.New("inner")}
	if got := errorTraceMessage(err); got != "[logger.colonPrefixErr]" {
		t.Fatalf("message = %q", got)
	}
}

func TestCollectErrorFramesIncludesPCAndQuickJS(t *testing.T) {
	t.Parallel()
	pcs := callerPCs()
	pcErr := &errWithFrame{frame: frameHolder{frames: pcs}, msg: "pc"}
	frames := collectErrorFrames(pcErr)
	if len(frames) == 0 || frames[0].File == "" {
		t.Fatalf("expected PC-derived frames with file, got %#v", frames)
	}

	ptr := &quickjsErr{msg: "js", Stack: "at page.ts:9"}
	jsFrames := collectErrorFrames(ptr)
	if len(jsFrames) != 1 || jsFrames[0].File != "page.ts:9" {
		t.Fatalf("pointer quickjs frames = %#v", jsFrames)
	}
}

func TestExtractPCFromErrorRejectsNonStructAndBadFrameShape(t *testing.T) {
	t.Parallel()
	if got := extractPCFromError(errors.New("plain")); got != nil {
		t.Fatalf("plain = %#v", got)
	}
	if got := extractPCFromError(nonStructError(1)); got != nil {
		t.Fatalf("non-struct err = %#v", got)
	}
	if got := extractPCFromError(frameFieldWrongKind{}); got != nil {
		t.Fatalf("wrong frames kind = %#v", got)
	}
	if got := extractPCFromError(frameNonUintSlot{}); got != nil {
		t.Fatalf("non-uint frame slot = %#v", got)
	}
}

func TestExtractFromQuickjsErrorPointerStruct(t *testing.T) {
	t.Parallel()
	err := &quickjsErr{msg: "x", Stack: "at a.ts:1"}
	lines := extractFromQuickjsError(err)
	if len(lines) != 1 || lines[0] != "a.ts:1" {
		t.Fatalf("lines = %#v", lines)
	}
	if got := extractFromQuickjsError(nonStructError(1)); got != nil {
		t.Fatalf("non-struct err = %#v", got)
	}
}
