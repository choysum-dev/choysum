// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package caller

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/jsengine/quickjsengine"
)

func TestInheritCurrentEngineRequestBranches(t *testing.T) {
	if got := currentEngineRequestContext(nil); got != nil {
		t.Fatalf("nil context = %#v", got)
	}

	engineIface, err := quickjsengine.NewFactory()()
	if err != nil {
		t.Fatalf("NewFactory: %v", err)
	}
	engine := engineIface.(*quickjsengine.QuickjsEngine)
	t.Cleanup(func() { _ = engine.Close() })

	empty := engine.Ctx.Eval(`globalThis.$choysum = {}; true`)
	empty.Free()
	if got := inheritCurrentEngineRequest(engine.Ctx, map[string]any{"lang": "en_US"}); got["lang"] != "en_US" {
		t.Fatalf("no current request should keep extra: %#v", got)
	}

	flat := engine.Ctx.Eval(`
		globalThis.$choysum = {
			request: {
				context: {
					identity: { userId: "u1" },
					req: { depth: 1 },
					activeCompanyId: "co-flat",
					lang: "zh_CN"
				}
			}
		};
		true
	`)
	flat.Free()

	inherited := inheritCurrentEngineRequest(engine.Ctx, nil)
	if identity, _ := inherited["identity"].(map[string]any); identity["userId"] != "u1" {
		t.Fatalf("nil extra identity = %#v", inherited["identity"])
	}
	biz, _ := inherited["ctx"].(map[string]any)
	if biz["activeCompanyId"] != "co-flat" || biz["lang"] != "zh_CN" {
		t.Fatalf("flat current ctx = %#v", inherited)
	}

	kept := inheritCurrentEngineRequest(engine.Ctx, map[string]any{
		"identity":        map[string]any{"userId": "explicit"},
		"req":             map[string]any{"depth": 9},
		"activeCompanyId": "co-explicit",
		"ctx":             map[string]any{"lang": "en_US", "enabledCompanyIds": []any{"co-explicit"}},
	})
	if identity, _ := kept["identity"].(map[string]any); identity["userId"] != "explicit" {
		t.Fatalf("explicit identity overwritten: %#v", kept["identity"])
	}
	if reqMeta, _ := kept["req"].(map[string]any); reqMeta["depth"] != 9 {
		t.Fatalf("explicit req overwritten: %#v", kept["req"])
	}
	if kept["activeCompanyId"] != "co-explicit" {
		t.Fatalf("explicit company overwritten: %#v", kept)
	}
	keptBiz, _ := kept["ctx"].(map[string]any)
	if keptBiz["lang"] != "en_US" {
		t.Fatalf("explicit nested lang overwritten: %#v", keptBiz)
	}

	circ := engine.Ctx.Eval(`
		const ctx = { identity: { userId: "u2" } };
		ctx.self = ctx;
		globalThis.$choysum = { request: { context: ctx } };
		true
	`)
	circ.Free()
	if got := currentEngineRequestContext(engine.Ctx); got != nil {
		t.Fatalf("circular context should fail closed: %#v", got)
	}

	bad := engine.Ctx.Eval(`globalThis.$choysum = { request: { context: "not-an-object" } }; true`)
	bad.Free()
	if got := currentEngineRequestContext(engine.Ctx); got != nil {
		t.Fatalf("non-object context should fail closed: %#v", got)
	}

	closedIface, err := quickjsengine.NewFactory()()
	if err != nil {
		t.Fatalf("NewFactory closed: %v", err)
	}
	closed := closedIface.(*quickjsengine.QuickjsEngine)
	qctx := closed.Ctx
	if err := closed.Close(); err != nil {
		t.Fatalf("Close: %v", err)
	}
	if got := currentEngineRequestContext(qctx); got != nil {
		t.Fatalf("closed context = %#v", got)
	}
}
