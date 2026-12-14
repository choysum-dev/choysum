// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package hooks

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/evanw/esbuild/pkg/api"
	oteltrace "go.opentelemetry.io/otel/trace"
	"google.golang.org/grpc/metadata"
)

type nilWithContextScope struct {
	stubScope
}

func (s *nilWithContextScope) WithContext(context.Context) scope.Scope { return nil }

type nilSessionScope struct{}

func (e *nilSessionScope) Run(fn func(scope.Scope) error) error { return fn(e) }
func (e *nilSessionScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(e)
}
func (e *nilSessionScope) Session() *scope.Session                 { return nil }
func (e *nilSessionScope) WithContext(context.Context) scope.Scope { return e }
func (e *nilSessionScope) Context() context.Context                { return context.Background() }
func (e *nilSessionScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}
func (e *nilSessionScope) Config() *config.Config { return &config.Config{} }
func (e *nilSessionScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.Config())
}

func TestRunPhase_EmptyPhaseNoOp(t *testing.T) {
	t.Parallel()
	testRuntimeScope := newHooksTestScope(t)
	engine := &hooksSelectiveEngine{}
	executor := newHooksTestExecutorWithEngine(t, testRuntimeScope, engine)
	runner := &Runner{runtimeScope: testRuntimeScope, jsExecutor: executor, module: &meta.Module{Name: "base"}}
	if err := runner.RunPhase(context.Background(), Phase(""), RunOptions{}); err != nil {
		t.Fatalf("empty phase: %v", err)
	}
}

func TestRunPhase_RetryOverride(t *testing.T) {
	t.Cleanup(resetHooksCoverageHookDefaults)
	hookRetryOverrideOK = true
	hookRetryOverride = 1

	testRuntimeScope := newHooksTestScope(t)
	root := t.TempDir()
	mustWriteHookScanFile(t, filepath.Join(root, "service", "hook", "ready.ts"), "@HookReady()\n")
	calls := 0
	engine := &hooksSelectiveEngine{execute: func(_ context.Context, req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		calls++
		if calls == 1 {
			return nil, errors.New("transient boom")
		}
		return &jsengine.JsResponse{Id: req.Id, Result: "ok"}, nil
	}}
	executor := newHooksTestExecutorWithEngine(t, testRuntimeScope, engine)
	runner := &Runner{
		runtimeScope: testRuntimeScope,
		jsExecutor:   executor,
		module:       &meta.Module{Name: "doc", Path: root, ApplicationStr: "document"},
	}
	if err := runner.RunPhase(context.Background(), PhaseReady, RunOptions{InvokeOnly: true}); err != nil {
		t.Fatalf("RunPhase with retry: %v", err)
	}
	if calls != 2 {
		t.Fatalf("calls=%d want 2", calls)
	}
}

func TestRunPhase_LastErrNilFallback(t *testing.T) {
	t.Parallel()
	testRuntimeScope := newHooksTestScope(t)
	root := t.TempDir()
	mustWriteHookScanFile(t, filepath.Join(root, "service", "hook", "ready.ts"), "@HookReady()\n")
	engine := &hooksSelectiveEngine{execute: func(_ context.Context, req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		return &jsengine.JsResponse{Id: req.Id}, nil
	}}
	baseExecutor := newHooksTestExecutorWithEngine(t, testRuntimeScope, engine)
	prev := []*jsengine.JsScript{{FileName: "prev.js", Content: "prev"}}
	baseExecutor.SetJsScripts(prev)
	executor := &hooksFailingReloadExecutor{inner: baseExecutor, reloadErr: errors.New("reload boom")}
	runner := &Runner{
		runtimeScope: testRuntimeScope,
		jsExecutor:   executor,
		module: &meta.Module{
			Name: "doc", Path: root, ApplicationStr: "document",
			ServiceEntryPoint: "service/index.ts",
		},
	}
	err := runner.RunPhase(context.Background(), PhaseReady, RunOptions{
		Scripts: []*jsengine.JsScript{{FileName: "hook.js", Content: "1"}},
	})
	if err == nil || !strings.Contains(err.Error(), "hook failed") {
		t.Fatalf("err=%v, want hook failed fallback", err)
	}
}

func TestDeriveRuntimeScope_WithContextNil(t *testing.T) {
	t.Parallel()
	base := &nilWithContextScope{stubScope: stubScope{ctx: context.Background()}}
	if got := deriveRuntimeScope(context.Background(), base); got != base {
		t.Fatalf("WithContext nil must fall back to base, got %#v", got)
	}
}

func TestResolveScripts_RequiredBuildUsesApplicationName(t *testing.T) {
	t.Parallel()
	testRuntimeScope := newHooksTestScope(t)
	runner := &Runner{
		runtimeScope: testRuntimeScope,
		module: &meta.Module{
			Name:              "  ",
			ApplicationStr:    "core-app",
			ServiceEntryPoint: "service/missing.ts",
		},
	}
	_, _, err := runner.resolveScripts(context.Background(), PhasePreInit, RunOptions{}, true)
	if err == nil || !strings.Contains(err.Error(), `module="core-app"`) {
		t.Fatalf("err=%v, want application name in message", err)
	}
}

func TestBuildJsContextAndExecContext_ValidSpan(t *testing.T) {
	t.Parallel()
	testRuntimeScope := newHooksTestScope(t)
	runner := &Runner{runtimeScope: testRuntimeScope, module: &meta.Module{Name: "base", ApplicationStr: "core", Version: "1.0.0"}}
	spanCtx := oteltrace.NewSpanContext(oteltrace.SpanContextConfig{
		TraceID:    oteltrace.TraceID{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16},
		SpanID:     oteltrace.SpanID{9, 8, 7, 6, 5, 4, 3, 2},
		TraceFlags: oteltrace.FlagsSampled,
	})
	ctx := oteltrace.ContextWithSpanContext(context.Background(), spanCtx)

	jsCtx, err := runner.buildJsContext(ctx, RunOptions{})
	if err != nil {
		t.Fatalf("buildJsContext: %v", err)
	}
	req := jsCtx.payload["req"].(map[string]any)
	if req["traceId"] != spanCtx.TraceID().String() || req["requestId"] != spanCtx.SpanID().String() {
		t.Fatalf("payload req=%#v", req)
	}

	execCtx := runner.buildExecContext(ctx)
	md, ok := metadata.FromIncomingContext(execCtx)
	if !ok {
		t.Fatal("expected incoming metadata")
	}
	wantTP := "00-" + spanCtx.TraceID().String() + "-" + spanCtx.SpanID().String() + "-01"
	if got := md.Get("traceparent"); len(got) != 1 || got[0] != wantTP {
		t.Fatalf("traceparent=%v want %q", got, wantTP)
	}
}

func TestContextWithEffectiveScope_Guards(t *testing.T) {
	t.Parallel()
	if got := contextWithEffectiveScope(nil, nil); got == nil {
		t.Fatal("nil ctx + nil scope must yield background ctx")
	}
	scoped := scope.ContextWithScope(context.Background(), &nilSessionScope{})
	if got := contextWithEffectiveScope(scoped, newHooksTestScope(t)); got != scoped {
		t.Fatal("scope without session must be preserved")
	}
	plain := context.Background()
	if got := contextWithEffectiveScope(plain, nil); got != plain {
		t.Fatal("nil runtimeScope must keep plain ctx")
	}
}

func TestEquivalentScripts_NilEntries(t *testing.T) {
	t.Parallel()
	a := []*jsengine.JsScript{nil, {FileName: "a.js", Content: "1"}}
	b := []*jsengine.JsScript{nil, {FileName: "a.js", Content: "1"}}
	if !equivalentScripts(a, b) {
		t.Fatal("both-nil entries should match")
	}
	if equivalentScripts([]*jsengine.JsScript{nil}, []*jsengine.JsScript{{FileName: "x.js", Content: "1"}}) {
		t.Fatal("nil vs non-nil must differ")
	}
}

func TestFinishHookExecute_EmptyAndNonNilResult(t *testing.T) {
	t.Parallel()
	runner := &Runner{}
	var lastErr error
	if err := runner.finishHookExecute(nil, nil, &lastErr); !errors.Is(err, errHookRetriable) {
		t.Fatalf("nil resp err=%v", err)
	}
	if lastErr == nil || !strings.Contains(lastErr.Error(), "empty response") {
		t.Fatalf("lastErr=%v", lastErr)
	}
	lastErr = nil
	if err := runner.finishHookExecute(&jsengine.JsResponse{Result: "ok"}, nil, &lastErr); err != nil || lastErr != nil {
		t.Fatalf("non-nil result: err=%v lastErr=%v", err, lastErr)
	}
}

func TestLoadDistScripts_EmptyModeAndSplitFallbacks(t *testing.T) {
	t.Cleanup(resetHooksCoverageHookDefaults)
	runtimeCompileBundleModeOK = true
	runtimeCompileBundleMode = ""

	testRuntimeScope := newHooksTestScope(t)
	bundlePath := writeHooksRuntimeBundle(t, testRuntimeScope, "console.log('bundle')")
	scripts, err := LoadDistScripts(testRuntimeScope, &meta.Module{Name: "base", ApplicationStr: "core", ServiceEntryPoint: "service/index.ts"})
	if err != nil || len(scripts) != 1 || scripts[0].FileName != bundlePath {
		t.Fatalf("empty-mode default bundle: %#v err=%v", scripts, err)
	}

	runtimeCompileBundleMode = "split"
	mod := &meta.Module{Name: "base", ApplicationStr: "  ", ServiceEntryPoint: "service/index.ts"}
	appPath := config.AppIndexJS(testRuntimeScope.cfg.DistPath, "base")
	if err := os.MkdirAll(filepath.Dir(appPath), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(appPath, []byte("console.log('app')"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	scripts, err = LoadDistScripts(testRuntimeScope, mod)
	if err != nil || len(scripts) != 1 || scripts[0].FileName != appPath {
		t.Fatalf("split name fallback: %#v err=%v", scripts, err)
	}

	emptyApp := &meta.Module{Name: "  ", ApplicationStr: "", ServiceEntryPoint: "service/index.ts"}
	if _, err := LoadDistScripts(testRuntimeScope, emptyApp); err == nil || !strings.Contains(err.Error(), "module application is empty") {
		t.Fatalf("empty app err=%v", err)
	}

	missing := &meta.Module{Name: "ghost", ApplicationStr: "ghost", ServiceEntryPoint: "service/index.ts"}
	if _, err := LoadDistScripts(testRuntimeScope, missing); err == nil {
		t.Fatal("expected missing dist file error")
	}
}

func TestRuntimeOptionsFromScope_Nil(t *testing.T) {
	t.Parallel()
	got := runtimeOptionsFromScope(nil)
	wantMode := config.NewDefaultCompileConfig().BundleMode
	if got.compileBundleMode != wantMode {
		t.Fatalf("nil scope mode=%q want %q", got.compileBundleMode, wantMode)
	}
}

func TestScriptFromBuildResult_SkipsEmptyContents(t *testing.T) {
	t.Parallel()
	result := &module.BuildResult{EsbuildResult: &api.BuildResult{OutputFiles: []api.OutputFile{
		{Path: "empty.js", Contents: nil},
		{Path: "chunk.js", Contents: []byte("console.log(1)")},
	}}}
	script, err := ScriptFromBuildResult(result)
	if err != nil || script == nil || script.FileName != "chunk.js" {
		t.Fatalf("script=%#v err=%v", script, err)
	}
}
