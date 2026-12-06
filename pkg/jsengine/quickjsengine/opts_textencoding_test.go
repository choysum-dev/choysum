// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsengine

import (
	"github.com/choysum-dev/choysum/pkg/oerrors"
	"strings"
	"testing"
)

func TestDecodeUTF8Bytes_NonFatalReplacesInvalidBytes(t *testing.T) {
	got, err := decodeUTF8Bytes([]byte{0x66, 0x6f, 0x80, 0x6f}, false)
	if err != nil {
		t.Fatalf("decodeUTF8Bytes returned error: %v", err)
	}
	if got != "fo\ufffdo" {
		t.Fatalf("decodeUTF8Bytes = %q, want %q", got, "fo\ufffdo")
	}
}

func TestDecodeUTF8Bytes_FatalRejectsInvalidBytes(t *testing.T) {
	_, err := decodeUTF8Bytes([]byte{0x80}, true)
	if err == nil {
		t.Fatal("expected error for invalid UTF-8 in fatal mode")
	}
}

func TestDecodeUTF8Bytes_PreservesValidUTF8(t *testing.T) {
	got, err := decodeUTF8Bytes([]byte("hello"), false)
	if err != nil {
		t.Fatalf("decodeUTF8Bytes returned error: %v", err)
	}
	if got != "hello" {
		t.Fatalf("decodeUTF8Bytes = %q, want %q", got, "hello")
	}
}

func TestInstallTextEncodingPolyfill_Exception(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	err := installTextEncodingPolyfill(engine.Ctx, `throw new Error("polyfill boom");`, "polyfills/bad.js")
	if err == nil {
		t.Fatal("expected polyfill install error")
	}
	info := oerrors.GetErrorInfo(err)
	if info == nil || info.Domain != "js" || info.Code != "QUICKJS_ERROR" {
		t.Fatalf("expected js/QUICKJS_ERROR after NormalizeError, got %#v (err=%v)", info, err)
	}
}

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
	// little-endian: 0x6968 → 0x68, 0x69; second Int16 slot stays 0.
	if len(raw) != 4 || raw[0] != 0x68 || raw[1] != 0x69 || raw[2] != 0 || raw[3] != 0 {
		t.Fatalf("Int16Array bytes = %v, want [0x68 0x69 0 0]", raw)
	}

	// Sliced non-Uint8 view must honor byteOffset/byteLength (not the full buffer).
	sliced := engine.Ctx.Eval(`(() => {
		const buf = new ArrayBuffer(8);
		const u8 = new Uint8Array(buf);
		u8.set([0, 0, 104, 105, 0, 0, 0, 0]);
		return new Int16Array(buf, 2, 1);
	})()`)
	defer sliced.Free()
	if sliced.IsException() {
		t.Fatalf("sliced Int16Array: %v", engine.Ctx.Exception())
	}
	viewBytes, err := toDecodeBytes(sliced)
	if err != nil {
		t.Fatalf("sliced Int16Array: %v", err)
	}
	if len(viewBytes) != 2 || viewBytes[0] != 104 || viewBytes[1] != 105 {
		t.Fatalf("sliced Int16Array bytes = %v, want [104 105]", viewBytes)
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

	// Uint8Array fast path.
	got := evalString(t, engine, `new TextDecoder().decode(new Uint8Array([104, 105]))`)
	if got != "hi" {
		t.Fatalf("u8 = %q", got)
	}

	// Float32Array hits IsTypedArray → buffer/byteOffset/byteLength in toDecodeBytes.
	f32 := engine.Ctx.Eval(`(() => {
		const buf = new ArrayBuffer(8);
		new Uint8Array(buf).set([65, 66, 0, 0, 0, 0, 0, 0]);
		return new Float32Array(buf, 0, 1);
	})()`)
	defer f32.Free()
	if f32.IsException() {
		t.Fatalf("Float32Array: %v", engine.Ctx.Exception())
	}
	f32Bytes, err := toDecodeBytes(f32)
	if err != nil {
		t.Fatalf("Float32Array toDecodeBytes: %v", err)
	}
	if len(f32Bytes) != 4 || f32Bytes[0] != 65 || f32Bytes[1] != 66 {
		t.Fatalf("Float32Array bytes = %v, want [65 66 …]", f32Bytes)
	}

	// textEncodingGoDecode error path: unsupported input via bridge
	ret := engine.Ctx.Eval(`globalThis.$choysum.__text_encoding.decode({nope: true})`)
	defer ret.Free()
	if !ret.IsException() {
		t.Fatal("expected decode(object) to throw")
	}
	if exc := engine.Ctx.Exception(); exc == nil || !strings.Contains(exc.Error(), "unsupported decode input type") {
		t.Fatalf("decode(object) exception = %v", exc)
	}

	// Fatal invalid UTF-8 through Go decode helper args.
	ret2 := engine.Ctx.Eval(`globalThis.$choysum.__text_encoding.decode(new Uint8Array([0xff]), true)`)
	defer ret2.Free()
	if !ret2.IsException() {
		t.Fatal("expected fatal decode throw")
	}
	if exc := engine.Ctx.Exception(); exc == nil || !strings.Contains(exc.Error(), "UTF-8") {
		t.Fatalf("fatal decode exception = %v", exc)
	}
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
