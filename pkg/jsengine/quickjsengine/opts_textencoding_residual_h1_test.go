// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsengine

import (
	"strings"
	"testing"
)

func TestToDecodeBytes_TypedArrayAndClamped(t *testing.T) {
	engine := newTestQuickjsEngine(t)

	// Uint8ClampedArray path.
	clamped := engine.Ctx.Eval(`new Uint8ClampedArray([104, 105])`)
	defer clamped.Free()
	if clamped.IsException() {
		t.Fatalf("Uint8ClampedArray: %v", engine.Ctx.Exception())
	}
	got, err := toDecodeBytes(clamped)
	if err != nil || string(got) != "hi" {
		t.Fatalf("clamped = %q err=%v", got, err)
	}

	// Non-Uint8 TypedArray (Int16Array) → buffer + byteOffset/byteLength branch.
	i16 := engine.Ctx.Eval(`(() => { const a = new Int16Array(2); a[0] = 0x6968; return a; })()`)
	defer i16.Free()
	if i16.IsException() {
		t.Fatalf("Int16Array: %v", engine.Ctx.Exception())
	}
	raw, err := toDecodeBytes(i16)
	if err != nil {
		t.Fatalf("Int16Array toDecodeBytes: %v", err)
	}
	if len(raw) != 4 {
		t.Fatalf("Int16Array byte length = %d, want 4", len(raw))
	}

	// ArrayBuffer via ByteArray path (decode of .buffer is covered elsewhere; call helper directly).
	buf := engine.Ctx.Eval(`new Uint8Array([97, 98]).buffer`)
	defer buf.Free()
	if buf.IsException() {
		t.Fatalf("ArrayBuffer: %v", engine.Ctx.Exception())
	}
	got, err = toDecodeBytes(buf)
	if err != nil || string(got) != "ab" {
		t.Fatalf("ArrayBuffer = %q err=%v", got, err)
	}

	undef := engine.Ctx.Undefined()
	defer undef.Free()
	got, err = toDecodeBytes(undef)
	if err != nil || got != nil {
		t.Fatalf("undefined = %v %v", got, err)
	}
	null := engine.Ctx.Null()
	defer null.Free()
	got, err = toDecodeBytes(null)
	if err != nil || got != nil {
		t.Fatalf("null = %v %v", got, err)
	}
}

func TestToDecodeBytes_UnsupportedObject(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	obj := engine.Ctx.Object()
	defer obj.Free()
	if _, err := toDecodeBytes(obj); err == nil || !strings.Contains(err.Error(), "unsupported decode input type") {
		t.Fatalf("object err=%v", err)
	}
}

func TestTextEncodingGoDecode_ViaBridgeTypedArrayAndFatal(t *testing.T) {
	engine := newTestQuickjsEngine(t, WithTextEncodingPolyfillGoBridge())

	// Int8Array / Uint16Array go through IsTypedArray branch in toDecodeBytes.
	got := evalString(t, engine, `new TextDecoder().decode(new Uint8Array([104, 105]))`)
	if got != "hi" {
		t.Fatalf("u8 = %q", got)
	}

	// Float32Array hits IsTypedArray → buffer/byteOffset/byteLength in toDecodeBytes.
	f32 := engine.Ctx.Eval(`new Float32Array([1])`)
	defer f32.Free()
	if f32.IsException() {
		t.Fatalf("Float32Array: %v", engine.Ctx.Exception())
	}
	if _, err := toDecodeBytes(f32); err != nil {
		t.Fatalf("Float32Array toDecodeBytes: %v", err)
	}

	// textEncodingGoDecode error path: unsupported input via bridge
	ret := engine.Ctx.Eval(`globalThis.$choysum.__text_encoding.decode({nope: true})`)
	defer ret.Free()
	if !ret.IsException() {
		t.Fatal("expected decode(object) to throw")
	}
	_ = engine.Ctx.Exception()

	// Fatal invalid UTF-8 through Go decode helper args.
	ret2 := engine.Ctx.Eval(`globalThis.$choysum.__text_encoding.decode(new Uint8Array([0xff]), true)`)
	defer ret2.Free()
	if !ret2.IsException() {
		t.Fatal("expected fatal decode throw")
	}
	_ = engine.Ctx.Exception()
}

func TestWithTextEncodingPolyfillJS_InstallsEncoder(t *testing.T) {
	engine := newTestQuickjsEngine(t, WithTextEncodingPolyfillJS())
	if !evalBool(t, engine, `typeof TextEncoder === "function" && typeof TextDecoder === "function"`) {
		t.Fatal("expected JS polyfill TextEncoder/TextDecoder")
	}
	if got := evalString(t, engine, `new TextDecoder().decode(new TextEncoder().encode("xy"))`); got != "xy" {
		t.Fatalf("js polyfill round-trip = %q", got)
	}
}
