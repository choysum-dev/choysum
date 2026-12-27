// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package choysumrpc

import (
	"context"
	"testing"

	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsengine/quickjsengine"
)

func loadRPCEngine(t *testing.T, serviceScript string) jsengine.JsEngine {
	t.Helper()

	engine, err := quickjsengine.NewFactory()()
	if err != nil {
		t.Fatalf("new engine: %v", err)
	}
	t.Cleanup(func() { _ = engine.Close() })

	scripts := []*jsengine.JsScript{
		{FileName: "choysumrpc.js", Content: ChoysumRpcScript},
		{FileName: "service.js", Content: serviceScript},
	}
	if err := engine.Load(scripts); err != nil {
		t.Fatalf("load scripts: %v", err)
	}
	return engine
}

func TestRPCClearsReqServiceStateBeforeReturn(t *testing.T) {
	engine := loadRPCEngine(t, `
		globalThis.pool = {
			get: (name) => name === 'demo.Svc' ? globalThis.DemoSvc : undefined
		};
		globalThis.DemoSvc = {
			FillCache: function() {
				const req = $choysum.request.context.req;
				req.__choysumServiceState = { memo: 'cached-meta', depth: 1 };
				$choysum.request.__choysumServiceState.depth = 1;
				return { ok: true, method: req.method };
			}
		};
	`)

	resp, err := engine.Execute(context.Background(), &jsengine.JsRequest{
		Id:      "rpc-clean",
		Service: "demo.Svc.FillCache",
		Context: map[string]interface{}{
			"req": map[string]interface{}{
				"method": "demo.Svc.FillCache",
				"kind":   "grpc",
				"depth":  0,
			},
		},
	})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}

	result, ok := resp.Result.(map[string]interface{})
	if !ok || result["ok"] != true {
		t.Fatalf("result = %#v", resp.Result)
	}

	reqMeta, ok := resp.Context["req"].(map[string]interface{})
	if !ok {
		t.Fatalf("response context.req = %#v", resp.Context["req"])
	}
	if _, exists := reqMeta["__choysumServiceState"]; exists {
		t.Fatalf("response context.req still has __choysumServiceState: %#v", reqMeta)
	}
	if reqMeta["method"] != "demo.Svc.FillCache" || reqMeta["kind"] != "grpc" {
		t.Fatalf("request metadata was altered: %#v", reqMeta)
	}
}

func TestRPCClearsReqServiceStateOnError(t *testing.T) {
	engine := loadRPCEngine(t, `
		globalThis.pool = {
			get: (name) => name === 'demo.Svc' ? globalThis.DemoSvc : undefined
		};
		globalThis.DemoSvc = {
			FailAfterCache: function() {
				const req = $choysum.request.context.req;
				req.__choysumServiceState = { memo: 'cached-meta' };
				globalThis.__capturedReq = req;
				throw new Error('boom');
			}
		};
	`)

	_, err := engine.Execute(context.Background(), &jsengine.JsRequest{
		Id:      "rpc-clean-err",
		Service: "demo.Svc.FailAfterCache",
		Context: map[string]interface{}{
			"req": map[string]interface{}{
				"method": "demo.Svc.FailAfterCache",
			},
		},
	})
	if err == nil {
		t.Fatal("expected Execute error")
	}

	qjs, ok := engine.(*quickjsengine.QuickjsEngine)
	if !ok {
		t.Fatalf("engine type = %T", engine)
	}
	value := qjs.Ctx.Eval(`globalThis.__capturedReq && globalThis.__capturedReq.__choysumServiceState === undefined && globalThis.__capturedReq.method === 'demo.Svc.FailAfterCache'`)
	defer value.Free()
	if value.IsException() {
		t.Fatalf("eval captured req: %v", qjs.Ctx.Exception())
	}
	if !value.ToBool() {
		t.Fatal("error path left __choysumServiceState on context.req or dropped request metadata")
	}
}

func TestRPCRestoresOuterRequestAfterNestedCall(t *testing.T) {
	engine := loadRPCEngine(t, `
		globalThis.pool = {
			get: (name) => name === 'demo.Svc' ? globalThis.DemoSvc : undefined
		};
		globalThis.DemoSvc = {
			Inner: function() {
				return { marker: $choysum.request.context.ctx.marker };
			},
			Outer: async function() {
				const before = $choysum.request.context.ctx.marker;
				const nested = await $choysum.__rpc__({
					id: 'nested',
					service: 'demo.Svc.Inner',
					args: [],
					context: { ctx: { marker: 'inner' } }
				});
				return {
					before,
					nested: nested && nested.result ? nested.result.marker : null,
					after: $choysum.request && $choysum.request.context && $choysum.request.context.ctx
						? $choysum.request.context.ctx.marker
						: null
				};
			}
		};
	`)

	resp, err := engine.Execute(context.Background(), &jsengine.JsRequest{
		Id:      "rpc-nested",
		Service: "demo.Svc.Outer",
		Context: map[string]interface{}{
			"ctx": map[string]interface{}{
				"marker": "outer",
			},
		},
	})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	result, ok := resp.Result.(map[string]interface{})
	if !ok {
		t.Fatalf("result = %#v", resp.Result)
	}
	if result["before"] != "outer" || result["nested"] != "inner" || result["after"] != "outer" {
		t.Fatalf("nested rpc clobbered outer request: %#v", result)
	}
}
