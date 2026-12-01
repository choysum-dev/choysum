// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsengine

import (
	"strings"
	"testing"
)

func TestWithTextEncodingPolyfillGoBridge_EncodeDecode(t *testing.T) {
	engine := newTestQuickjsEngine(t, WithTextEncodingPolyfillGoBridge())

	if !evalBool(t, engine, `typeof TextEncoder === "function" && typeof TextDecoder === "function"`) {
		t.Fatal("expected TextEncoder/TextDecoder after Go bridge polyfill")
	}

	encodedLen := evalInt64(t, engine, `(new TextEncoder().encode("hi")).length`)
	if encodedLen != 2 {
		t.Fatalf("encode length = %d, want 2", encodedLen)
	}
	decoded := evalString(t, engine, `new TextDecoder().decode(new TextEncoder().encode("café"))`)
	if decoded != "café" {
		t.Fatalf("round-trip = %q", decoded)
	}

	empty := evalString(t, engine, `new TextDecoder().decode(null)`)
	if empty != "" {
		t.Fatalf("decode(null) = %q", empty)
	}

	fromArray := evalString(t, engine, `new TextDecoder().decode([104, 105])`)
	if fromArray != "hi" {
		t.Fatalf("decode(array) = %q", fromArray)
	}

	fromBuffer := evalString(t, engine, `new TextDecoder().decode(new Uint8Array([104, 105]).buffer)`)
	if fromBuffer != "hi" {
		t.Fatalf("decode(ArrayBuffer) = %q", fromBuffer)
	}

	fromView := evalString(t, engine, `
(() => {
  const buf = new ArrayBuffer(4);
  const u8 = new Uint8Array(buf);
  u8[1] = 104; u8[2] = 105;
  return new TextDecoder().decode(new Uint8Array(buf, 1, 2));
})()`)
	if fromView != "hi" {
		t.Fatalf("decode(view) = %q", fromView)
	}

	replaced := evalString(t, engine, `new TextDecoder().decode(new Uint8Array([0x80]))`)
	if replaced != "\ufffd" {
		t.Fatalf("non-fatal invalid utf8 = %q", replaced)
	}

	fatalRet := engine.Ctx.Eval(`new TextDecoder(undefined, {fatal: true}).decode(new Uint8Array([0x80]))`)
	defer fatalRet.Free()
	if !fatalRet.IsException() {
		t.Fatal("expected fatal decode to throw")
	}
	_ = engine.Ctx.Exception()

	strVal := engine.Ctx.String("not-bytes")
	defer strVal.Free()
	if _, err := toDecodeBytes(strVal); err == nil || !strings.Contains(err.Error(), "unsupported decode input type") {
		t.Fatalf("toDecodeBytes(string) = %v", err)
	}
	if _, err := toDecodeBytes(nil); err != nil {
		t.Fatalf("toDecodeBytes(nil) = %v", err)
	}
}

func TestWithTextEncodingPolyfillGoBridge_EncodeEmptyArg(t *testing.T) {
	engine := newTestQuickjsEngine(t, WithTextEncodingPolyfillGoBridge())
	if got := evalInt64(t, engine, `(new TextEncoder().encode()).length`); got != 0 {
		t.Fatalf("encode() length = %d, want 0", got)
	}
	if got := evalString(t, engine, `new TextDecoder().decode()`); got != "" {
		t.Fatalf("decode() = %q", got)
	}
}

func TestWithTextEncodingPolyfillGoBridge_ReinstallWhenChoysumExists(t *testing.T) {
	// Install twice so the second pass takes the existing-$choysum branch
	// (Get + Set without Free), matching WithXid ownership.
	engine := newTestQuickjsEngine(t, WithTextEncodingPolyfillGoBridge(), WithTextEncodingPolyfillGoBridge())
	if !evalBool(t, engine, `typeof TextEncoder === "function" && typeof globalThis.$choysum.__text_encoding.encode === "function"`) {
		t.Fatal("expected bridge after reinstall over existing $choysum")
	}
	if got := evalString(t, engine, `new TextDecoder().decode(new TextEncoder().encode("ok"))`); got != "ok" {
		t.Fatalf("reinstall round-trip = %q", got)
	}
}

func TestSetExecContextNilFallsBackToBackground(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	engine.setExecContext(nil)
	if engine.getExecContext() == nil {
		t.Fatal("getExecContext after nil set should be non-nil")
	}
}
