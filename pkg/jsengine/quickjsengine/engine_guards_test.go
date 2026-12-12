// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsengine

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/buke/quickjs-go"
	"github.com/choysum-dev/choysum/pkg/jsengine"
)

func TestGetExecContextFallbackOnNilHolderContext(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	engine.execCtx.Store(&execContextHolder{})
	if got := engine.getExecContext(); got == nil {
		t.Fatal("expected background context, got nil")
	}
}

func TestInterruptRequestedNilAndDeadlinePaths(t *testing.T) {
	if interruptRequested(nil) != 0 {
		t.Fatal("nil context should not interrupt")
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if interruptRequested(ctx) != 1 {
		t.Fatal("canceled context should interrupt")
	}

	deadlineCtx, deadlineCancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer deadlineCancel()
	if interruptRequested(deadlineCtx) != 1 {
		t.Fatal("expired deadline should interrupt")
	}
}

func TestExecuteNilContextAndDefaultTimeout(t *testing.T) {
	engine := newTestQuickjsEngine(t, WithTimeout(30))
	if err := engine.Load([]*jsengine.JsScript{{
		FileName: "rpc.js",
		Content:  `globalThis.$choysum = { __rpc__: async (req) => ({ id: req.id, result: true }) };`,
	}}); err != nil {
		t.Fatalf("Load: %v", err)
	}
	resp, err := engine.Execute(nil, &jsengine.JsRequest{Id: "nil-ctx", Service: "demo"})
	if err != nil {
		t.Fatalf("Execute(nil ctx): %v", err)
	}
	if resp == nil || resp.Id != "nil-ctx" {
		t.Fatalf("resp = %#v", resp)
	}
}

func TestExecuteMarshalAndUnmarshalErrors(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	if err := engine.Load([]*jsengine.JsScript{{
		FileName: "rpc.js",
		Content:  `globalThis.$choysum = { __rpc__: (req) => ({ notId: 1 }) };`,
	}}); err != nil {
		t.Fatalf("Load: %v", err)
	}

	prevMarshal := marshalRequestValue
	marshalRequestValue = func(*quickjs.Context, *jsengine.JsRequest) (*quickjs.Value, error) {
		return nil, errors.New("marshal failed")
	}
	t.Cleanup(func() { marshalRequestValue = prevMarshal })

	_, err := engine.Execute(context.Background(), &jsengine.JsRequest{Id: "m", Service: "demo"})
	if err == nil || !strings.Contains(err.Error(), "failed to marshal request") {
		t.Fatalf("marshal error = %v", err)
	}

	marshalRequestValue = prevMarshal
	prevUnmarshal := unmarshalResponseValue
	unmarshalResponseValue = func(*quickjs.Context, *quickjs.Value, *jsengine.JsResponse) error {
		return errors.New("unmarshal failed")
	}
	t.Cleanup(func() { unmarshalResponseValue = prevUnmarshal })

	_, err = engine.Execute(context.Background(), &jsengine.JsRequest{Id: "u", Service: "demo"})
	if err == nil || !strings.Contains(err.Error(), "failed to unmarshal response") {
		t.Fatalf("unmarshal error = %v", err)
	}
}

func TestLookupExecContextHook(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	prev := lookupExecContext
	lookupExecContext = func(*QuickjsEngine) context.Context { return nil }
	t.Cleanup(func() { lookupExecContext = prev })

	if interruptRequested(lookupExecContext(engine)) != 0 {
		t.Fatal("nil hook context should not interrupt")
	}
}
