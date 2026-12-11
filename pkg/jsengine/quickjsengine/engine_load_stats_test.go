// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsengine

import (
	"strings"
	"testing"

	"github.com/buke/quickjs-go"
	"github.com/choysum-dev/choysum/pkg/jsengine"
)

func TestQuickjsEngine_LastLoadStats_NilReceiver(t *testing.T) {
	t.Parallel()
	var engine *QuickjsEngine
	if got := engine.LastLoadStats(); got != (LoadStats{}) {
		t.Fatalf("nil LastLoadStats = %#v, want zero", got)
	}
}

func TestQuickjsEngine_LastLoadTiming_AfterLoad(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	content := "globalThis.probe = 1;"
	if err := engine.Load([]*jsengine.JsScript{
		{FileName: "a.js", Content: content},
		nil,
	}); err != nil {
		t.Fatalf("Load: %v", err)
	}
	stats := engine.LastLoadStats()
	if stats.Scripts != 2 || stats.Bytes != len(content) {
		t.Fatalf("LastLoadStats = %+v, want scripts=2 bytes=%d", stats, len(content))
	}
	if stats.EvalMs < 0 {
		t.Fatalf("EvalMs = %d, want non-negative", stats.EvalMs)
	}
	scripts, bytes, evalMs, compileMs := engine.LastLoadTiming()
	if scripts != stats.Scripts || bytes != stats.Bytes || evalMs != stats.EvalMs || compileMs != stats.CompileMs {
		t.Fatalf("LastLoadTiming = %d,%d,%d,%d vs stats %+v", scripts, bytes, evalMs, compileMs, stats)
	}
}

func TestQuickjsEngine_Load_CompileProbe(t *testing.T) {
	t.Setenv("CHOYSUM_JS_LOAD_COMPILE_PROBE", "1")
	engine := newTestQuickjsEngine(t)
	content := "globalThis.compileProbe = true;"
	if err := engine.Load([]*jsengine.JsScript{{FileName: "probe.js", Content: content}}); err != nil {
		t.Fatalf("Load: %v", err)
	}
	stats := engine.LastLoadStats()
	if stats.CompileMs < 0 {
		t.Fatalf("CompileMs = %d, want non-negative with probe enabled", stats.CompileMs)
	}
	if stats.Bytes != len(content) {
		t.Fatalf("Bytes = %d, want %d", stats.Bytes, len(content))
	}
}

func TestQuickjsEngine_Load_RecordsStatsOnFailure(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	err := engine.Load([]*jsengine.JsScript{{FileName: "bad.js", Content: `globalThis.x = {`}})
	if err == nil || !strings.Contains(err.Error(), "failed to execute init script") {
		t.Fatalf("Load error = %v", err)
	}
	stats := engine.LastLoadStats()
	if stats.Scripts != 1 || stats.Bytes == 0 || stats.EvalMs < 0 {
		t.Fatalf("stats on failure = %+v", stats)
	}
}

func TestQuickjsEngine_Load_NilEvalValue(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	prev := evalInitScript
	evalInitScript = func(*quickjs.Context, string, string) *quickjs.Value { return nil }
	t.Cleanup(func() { evalInitScript = prev })

	err := engine.Load([]*jsengine.JsScript{{FileName: "nil.js", Content: "1"}})
	if err == nil || !strings.Contains(err.Error(), "eval returned nil") {
		t.Fatalf("Load error = %v, want eval returned nil", err)
	}
	stats := engine.LastLoadStats()
	if stats.Scripts != 1 || stats.Bytes != 1 {
		t.Fatalf("stats = %+v, want scripts=1 bytes=1", stats)
	}
}
