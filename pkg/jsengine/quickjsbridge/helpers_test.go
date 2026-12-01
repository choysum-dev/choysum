// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsbridge

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsengine/quickjsengine"
)

func newTestQuickjsEngine(t *testing.T, options ...jsengine.JsEngineOption) *quickjsengine.QuickjsEngine {
	t.Helper()

	engine, err := quickjsengine.NewFactory(options...)()
	if err != nil {
		t.Fatalf("new engine: %v", err)
	}
	quickjsEngine, ok := engine.(*quickjsengine.QuickjsEngine)
	if !ok {
		t.Fatalf("expected *quickjsengine.QuickjsEngine, got %T", engine)
	}
	t.Cleanup(func() {
		_ = quickjsEngine.Close()
	})
	return quickjsEngine
}

func evalString(t *testing.T, engine *quickjsengine.QuickjsEngine, expr string) string {
	t.Helper()

	value := engine.Ctx.Eval(expr)
	defer value.Free()
	if value.IsException() {
		t.Fatalf("Eval(%q): %v", expr, engine.Ctx.Exception())
	}
	return value.String()
}

func evalBool(t *testing.T, engine *quickjsengine.QuickjsEngine, expr string) bool {
	t.Helper()

	value := engine.Ctx.Eval(expr)
	defer value.Free()
	if value.IsException() {
		t.Fatalf("Eval(%q): %v", expr, engine.Ctx.Exception())
	}
	return value.Bool()
}

func evalInt64(t *testing.T, engine *quickjsengine.QuickjsEngine, expr string) int64 {
	t.Helper()

	value := engine.Ctx.Eval(expr)
	defer value.Free()
	if value.IsException() {
		t.Fatalf("Eval(%q): %v", expr, engine.Ctx.Exception())
	}
	return value.Int64()
}

func evalThrows(t *testing.T, engine *quickjsengine.QuickjsEngine, expr string, substr string) {
	t.Helper()

	value := engine.Ctx.Eval(expr)
	defer value.Free()
	if !value.IsException() {
		t.Fatalf("Eval(%q): expected exception containing %q", expr, substr)
	}
	err := engine.Ctx.Exception()
	if err == nil || !strings.Contains(err.Error(), substr) {
		t.Fatalf("Eval(%q): exception = %v, want substring %q", expr, err, substr)
	}
}
