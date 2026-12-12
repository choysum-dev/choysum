// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsengine

import (
	"strings"
	"testing"

	"github.com/buke/quickjs-go"
)

func TestInstallTextEncodingPolyfillNilEval(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	prev := evalTextEncodingScript
	evalTextEncodingScript = func(*quickjs.Context, string, string) *quickjs.Value { return nil }
	t.Cleanup(func() { evalTextEncodingScript = prev })

	err := installTextEncodingPolyfill(engine.Ctx, "1", "polyfills/nil.js")
	if err == nil || !strings.Contains(err.Error(), "eval returned nil") {
		t.Fatalf("err = %v", err)
	}
}

func TestTextEncodingGoDecodeEmptyArgs(t *testing.T) {
	engine := newTestQuickjsEngine(t, WithTextEncodingPolyfillGoBridge())
	got := evalString(t, engine, `globalThis.$choysum.__text_encoding.decode()`)
	if got != "" {
		t.Fatalf("empty decode = %q, want empty string", got)
	}
}

func withTypedArrayPropertyHook(
	t *testing.T,
	ta *quickjs.Value,
	hook func(key string, v *quickjs.Value) (*quickjs.Value, bool),
) func() {
	t.Helper()
	prev := typedArrayViewProperty
	typedArrayViewProperty = func(v *quickjs.Value, key string) *quickjs.Value {
		if v == ta {
			if forced, ok := hook(key, v); ok {
				return forced
			}
		}
		return v.Get(key)
	}
	return func() { typedArrayViewProperty = prev }
}

func TestToDecodeBytesTypedArrayErrorPaths(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	ta := engine.Ctx.Eval(`new Int16Array([1, 2])`)
	defer ta.Free()

	restore := withTypedArrayPropertyHook(t, ta, func(key string, _ *quickjs.Value) (*quickjs.Value, bool) {
		if key == "buffer" {
			return nil, true
		}
		return nil, false
	})
	if _, err := toDecodeBytes(ta); err == nil || !strings.Contains(err.Error(), "not an ArrayBuffer") {
		t.Fatalf("nil buffer err = %v", err)
	}
	restore()

	fakeBuffer := engine.Ctx.Object()
	defer fakeBuffer.Free()
	restore = withTypedArrayPropertyHook(t, ta, func(key string, _ *quickjs.Value) (*quickjs.Value, bool) {
		if key == "buffer" {
			return fakeBuffer, true // plain object, not an ArrayBuffer
		}
		return nil, false
	})
	if _, err := toDecodeBytes(ta); err == nil || !strings.Contains(err.Error(), "not an ArrayBuffer") {
		t.Fatalf("non-ArrayBuffer buffer err = %v", err)
	}
	restore()

	restore = withTypedArrayPropertyHook(t, ta, func(key string, _ *quickjs.Value) (*quickjs.Value, bool) {
		if key == "byteOffset" {
			return nil, true
		}
		return nil, false
	})
	if _, err := toDecodeBytes(ta); err == nil || !strings.Contains(err.Error(), "bounds are invalid") {
		t.Fatalf("missing byteOffset err = %v", err)
	}
	restore()

	restore = withTypedArrayPropertyHook(t, ta, func(key string, _ *quickjs.Value) (*quickjs.Value, bool) {
		if key == "byteLength" {
			return nil, true
		}
		return nil, false
	})
	if _, err := toDecodeBytes(ta); err == nil || !strings.Contains(err.Error(), "bounds are invalid") {
		t.Fatalf("missing byteLength err = %v", err)
	}
	restore()

	restore = withTypedArrayPropertyHook(t, ta, func(key string, _ *quickjs.Value) (*quickjs.Value, bool) {
		switch key {
		case "byteOffset", "byteLength":
			return engine.Ctx.Null(), true
		}
		return nil, false
	})
	if _, err := toDecodeBytes(ta); err == nil || !strings.Contains(err.Error(), "bounds are invalid") {
		t.Fatalf("null bounds err = %v", err)
	}
	restore()

	restore = withTypedArrayPropertyHook(t, ta, func(key string, _ *quickjs.Value) (*quickjs.Value, bool) {
		if key == "byteLength" {
			return engine.Ctx.Int32(9999), true
		}
		return nil, false
	})
	if _, err := toDecodeBytes(ta); err == nil || !strings.Contains(err.Error(), "bounds are invalid") {
		t.Fatalf("out of range err = %v", err)
	}
	restore()

	detached := engine.Ctx.Eval(`(() => {
		const buf = new ArrayBuffer(4);
		const view = new Int16Array(buf);
		if (typeof buf.transfer === "function") {
			buf.transfer();
		}
		return view;
	})()`)
	defer detached.Free()
	if detached.IsException() {
		t.Skip("detached ArrayBuffer not supported")
	}
	if _, err := toDecodeBytes(detached); err == nil {
		t.Fatal("expected detached buffer decode error")
	}
}
