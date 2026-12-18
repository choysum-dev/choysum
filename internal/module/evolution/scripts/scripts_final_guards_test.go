// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scripts

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/testing/jsexecutortest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	oteltrace "go.opentelemetry.io/otel/trace"
	"google.golang.org/grpc/metadata"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestBuildJsContext_UsesValidTraceSpan(t *testing.T) {
	t.Parallel()
	testRuntimeScope := newScriptsTestScope(t)
	mod := &meta.Module{Name: "base", ApplicationStr: "core", Version: "1.0.0"}
	spanCtx := oteltrace.NewSpanContext(oteltrace.SpanContextConfig{
		TraceID:    oteltrace.TraceID{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16},
		SpanID:     oteltrace.SpanID{9, 8, 7, 6, 5, 4, 3, 2},
		TraceFlags: oteltrace.FlagsSampled,
	})
	ctx := oteltrace.ContextWithSpanContext(context.Background(), spanCtx)
	built, err := BuildJsContext(ctx, testRuntimeScope, mod, "1.0.0", "")
	if err != nil {
		t.Fatal(err)
	}
	req := built.payload["req"].(map[string]any)
	if req["traceId"] != spanCtx.TraceID().String() || req["requestId"] != spanCtx.SpanID().String() {
		t.Fatalf("req payload = %#v", req)
	}
	md, ok := metadata.FromIncomingContext(built.execCtx)
	if !ok {
		t.Fatal("missing incoming metadata")
	}
	wantTP := "00-" + spanCtx.TraceID().String() + "-" + spanCtx.SpanID().String() + "-01"
	if md.Get("traceparent")[0] != wantTP {
		t.Fatalf("traceparent = %q want %q", md.Get("traceparent"), wantTP)
	}
}

func TestParseResult_UnmarshalFailure(t *testing.T) {
	t.Parallel()
	_, err := ParseResult("not-a-result-object")
	if err == nil || !strings.Contains(err.Error(), "parse result") {
		t.Fatalf("err = %v", err)
	}
}

func TestLoadRuntimeScripts_ReadErrors(t *testing.T) {
	t.Parallel()
	dist := t.TempDir()
	base := newTestScope(t).(*testScope)
	runtimeScope := &pathsConfigScope{
		testScope: *base,
		cfg: &config.Config{
			DistPath: dist,
			Compile:  &config.CompileConfig{BundleMode: string(config.BundleModeBundle)},
		},
	}
	mod := &meta.Module{Name: "auth", ServiceEntryPoint: "service/index.ts"}
	_, err := LoadRuntimeScripts(runtimeScope, mod)
	if err == nil || !os.IsNotExist(err) {
		t.Fatalf("missing bundle err = %v", err)
	}

	bundle := config.BundlesIndexJS(dist)
	if err := os.MkdirAll(filepath.Dir(bundle), 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(filepath.Dir(bundle), 0o755) })
	_, err = LoadRuntimeScripts(runtimeScope, mod)
	if err == nil {
		t.Fatal("expected permission/read error")
	}
}

func TestHistoryStore_PrepareDatabaseErrors(t *testing.T) {
	t.Parallel()
	runtimeScope := newTestScope(t)
	store := NewHistoryStore(runtimeScope)
	script := Script{ModuleName: "meta", Version: "0.1.0", Phase: PhasePre, Name: "init", Checksum: "c"}

	sqlDB, err := runtimeScope.(*testScope).db.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	_, _, err = store.Prepare(context.Background(), script)
	if err == nil || errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("Prepare after close = %v", err)
	}
}

func TestHistoryStore_CreateAndMarkRunningSaveErrors(t *testing.T) {
	t.Parallel()
	dsn := "file:scripts_history_create_fail?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(&modmeta.ModuleMigration{}); err != nil {
		t.Fatal(err)
	}
	runtimeScope := &testScope{db: db}
	store := NewHistoryStore(runtimeScope)
	script := Script{ModuleName: "meta", Version: "0.1.0", Phase: PhasePre, Name: "init", Checksum: "c"}

	if err := db.Migrator().DropTable(&modmeta.ModuleMigration{}); err != nil {
		t.Fatal(err)
	}
	_, _, err = store.Prepare(context.Background(), script)
	if err == nil {
		t.Fatal("expected create failure without migration table")
	}

	if err := db.AutoMigrate(&modmeta.ModuleMigration{}); err != nil {
		t.Fatal(err)
	}
	entry := &modmeta.ModuleMigration{
		ModuleName: script.ModuleName,
		Version:    script.Version,
		Phase:      string(script.Phase),
		Script:     script.Name,
		Checksum:   "old",
		Status:     "success",
	}
	if err := db.Create(entry).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Migrator().DropTable(&modmeta.ModuleMigration{}); err != nil {
		t.Fatal(err)
	}
	_, _, err = store.markRunning(context.Background(), entry, script)
	if err == nil {
		t.Fatal("expected markRunning save failure")
	}
}

func TestFilterRegistry_TieBreaksOnName(t *testing.T) {
	t.Parallel()
	entries := []RegistryEntry{
		{Version: "1.0.0", Phase: PhasePre, Order: 1, Name: "b"},
		{Version: "1.0.0", Phase: PhasePre, Order: 1, Name: "a"},
	}
	got := filterRegistry(entries, "", "2.0.0", PhasePre)
	if len(got) != 2 || got[0].Name != "a" || got[1].Name != "b" {
		t.Fatalf("sort by name = %#v", got)
	}
}

func TestLoadRegistry_NilResultPayload(t *testing.T) {
	t.Parallel()
	testRuntimeScope := newScriptsTestScope(t)
	writeScriptsRuntimeBundle(t, testRuntimeScope, "export {}")
	prepareRunnerModuleSource(t, testRuntimeScope, "base", "service/index.ts", "export const migration = {}\n")
	engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		return &jsengine.JsResponse{Id: req.Id, Result: nil}, nil
	}}
	executor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
	runner := NewRunner(testRuntimeScope, executor, &meta.Module{Name: "base", ApplicationStr: "core", Version: "1.0.0", ServiceEntryPoint: "service/index.ts"})
	entries, err := runner.loadRegistry(context.Background(), []*jsengine.JsScript{{FileName: "x.js", Content: "1"}}, "", false)
	if err != nil || entries != nil {
		t.Fatalf("entries=%#v err=%v", entries, err)
	}
}

func TestRunPhase_ResolveScriptsError(t *testing.T) {
	prev := newEntryModuleBuilder
	t.Cleanup(func() { newEntryModuleBuilder = prev })
	newEntryModuleBuilder = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) module.Builder {
		return &scriptsFailingBundler{err: errors.New("resolve bundle fail")}
	}
	testRuntimeScope := newScriptsTestScope(t)
	prepareRunnerModuleSource(t, testRuntimeScope, "base", "service/index.ts", "export const migration = {}\n")
	runner := NewRunner(testRuntimeScope, jsexecutortest.NewUninitializedExecutor(), &meta.Module{
		Name: "base", ApplicationStr: "core", ServiceEntryPoint: "service/index.ts",
	})
	err := runner.RunPhase(context.Background(), RunOptions{Phase: PhasePre})
	if err == nil || !strings.Contains(err.Error(), "resolve bundle fail") {
		t.Fatalf("err=%v", err)
	}
}

func TestRunOne_SkipsSuccessfulChecksum(t *testing.T) {
	t.Parallel()
	testRuntimeScope := newScriptsTestScope(t)
	writeScriptsRuntimeBundle(t, testRuntimeScope, "export {}")
	prepareRunnerModuleSource(t, testRuntimeScope, "base", "service/index.ts", "export const migration = {}\n")
	moduleRef := &meta.Module{Name: "base", ApplicationStr: "core", Version: "1.0.0", ServiceEntryPoint: "service/index.ts"}
	engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"ok": true}}, nil
	}}
	executor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
	runner := NewRunner(testRuntimeScope, executor, moduleRef)
	scripts := []*jsengine.JsScript{{FileName: "bundle.js", Content: "1"}}
	migration := Migration{ModuleName: "base", Version: "1.0.0", Phase: PhasePre, Name: "once", Checksum: checksumForEntry(RegistryEntry{Version: "1.0.0", Phase: PhasePre, Order: 1, Name: "once"})}

	if err := runner.runOne(context.Background(), scripts, migration, "", false); err != nil {
		t.Fatalf("first runOne: %v", err)
	}
	if err := runner.runOne(context.Background(), scripts, migration, "", false); err != nil {
		t.Fatalf("skip runOne: %v", err)
	}
}

func TestContextWithEffectiveScope_ScopeWithoutSession(t *testing.T) {
	t.Parallel()
	ctx := scope.ContextWithScope(context.Background(), &nilSessionScope{})
	preserved := contextWithEffectiveScope(ctx, newTestScope(t))
	if preserved != ctx {
		t.Fatal("scope without session must be preserved")
	}
}

func TestTraceIdFromContext_InvalidSpanContext(t *testing.T) {
	t.Parallel()
	ctx := oteltrace.ContextWithSpanContext(context.Background(), oteltrace.SpanContext{})
	if got := traceIdFromContext(ctx); got != "" {
		t.Fatalf("invalid span = %q", got)
	}
}

func TestTraceIdFromContext_NilSpanHook(t *testing.T) {
	prev := spanFromContextFn
	t.Cleanup(resetScriptsCoverageHookDefaults)
	spanFromContextFn = func(context.Context) oteltrace.Span { return nil }
	if got := traceIdFromContext(context.Background()); got != "" {
		t.Fatalf("nil span hook = %q", got)
	}
	_ = prev
}

func TestLoadRuntimeScripts_DefaultBundleMode(t *testing.T) {
	t.Cleanup(resetScriptsCoverageHookDefaults)
	runtimeCompileBundleModeOK = true
	runtimeCompileBundleMode = ""
	dist := t.TempDir()
	bundle := config.BundlesIndexJS(dist)
	if err := os.MkdirAll(filepath.Dir(bundle), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bundle, []byte("export {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	base := newTestScope(t).(*testScope)
	runtimeScope := &pathsConfigScope{
		testScope: *base,
		cfg: &config.Config{DistPath: dist},
	}
	scripts, err := LoadRuntimeScripts(runtimeScope, &meta.Module{Name: "auth", ServiceEntryPoint: "service/index.ts"})
	if err != nil || len(scripts) != 1 {
		t.Fatalf("scripts=%#v err=%v", scripts, err)
	}
}

func TestHistoryStore_PrepareCreateCallbackError(t *testing.T) {
	t.Parallel()
	runtimeScope := newTestScope(t)
	db := runtimeScope.(*testScope).db
	if err := db.Callback().Create().Before("gorm:create").Register("scripts_test_block_create", func(tx *gorm.DB) {
		if tx.Statement.Table == "meta_module_migration" {
			tx.AddError(errors.New("create blocked"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Create().Remove("scripts_test_block_create") })
	store := NewHistoryStore(runtimeScope)
	_, _, err := store.Prepare(context.Background(), Script{
		ModuleName: "meta", Version: "0.1.0", Phase: PhasePre, Name: "init", Checksum: "c",
	})
	if err == nil || !strings.Contains(err.Error(), "create blocked") {
		t.Fatalf("err=%v", err)
	}
}

func TestRunOne_PrepareError(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	sqlDB, err := testRuntimeScope.session.DB.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	runner := NewRunner(testRuntimeScope, jsexecutortest.NewUninitializedExecutor(), &meta.Module{Name: "base"})
	err = runner.runOne(context.Background(), nil, Migration{ModuleName: "base", Version: "1", Phase: PhasePre, Name: "prep-fail"}, "", false)
	if err == nil {
		t.Fatal("expected Prepare error with closed DB")
	}
}

func TestRunOne_NilStore(t *testing.T) {
	t.Parallel()
	runner := &Runner{
		runtimeScope: newTestScope(t),
		jsExecutor:   jsexecutortest.NewUninitializedExecutor(),
		module:       &meta.Module{Name: "base"},
	}
	err := runner.runOne(context.Background(), nil, Migration{ModuleName: "base", Version: "1", Phase: PhasePre, Name: "x"}, "", false)
	if err == nil || !strings.Contains(err.Error(), "history store is nil") {
		t.Fatalf("err=%v", err)
	}
}

func TestValidate_ResolveScriptsError(t *testing.T) {
	prev := newEntryModuleBuilder
	t.Cleanup(func() { newEntryModuleBuilder = prev })
	newEntryModuleBuilder = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) module.Builder {
		return &scriptsFailingBundler{err: errors.New("validate build fail")}
	}
	testRuntimeScope := newScriptsTestScope(t)
	runner := NewRunner(testRuntimeScope, jsexecutortest.NewUninitializedExecutor(), &meta.Module{Name: "base", ServiceEntryPoint: "service/index.ts"})
	if err := runner.Validate(context.Background(), "0.1.0", "0.2.0", false); err == nil || !strings.Contains(err.Error(), "validate build fail") {
		t.Fatalf("err=%v", err)
	}
}

func TestValidate_SucceedsWithScripts(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	writeScriptsRuntimeBundle(t, testRuntimeScope, "export {}")
	prepareRunnerModuleSource(t, testRuntimeScope, "base", "service/index.ts", "export const migration = {}\n")
	engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		return &jsengine.JsResponse{Id: req.Id, Result: []map[string]any{}}, nil
	}}
	executor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
	runner := NewRunner(testRuntimeScope, executor, &meta.Module{Name: "base", ApplicationStr: "core", ServiceEntryPoint: "service/index.ts"})
	if err := runner.Validate(context.Background(), "0.1.0", "0.2.0", false); err != nil {
		t.Fatal(err)
	}
}

func TestResolveScripts_PreferRuntimeReturnsBuildError(t *testing.T) {
	prev := newEntryModuleBuilder
	t.Cleanup(func() { newEntryModuleBuilder = prev })
	newEntryModuleBuilder = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) module.Builder {
		return &scriptsFailingBundler{err: errors.New("prefer build fail")}
	}
	testRuntimeScope := newScriptsTestScope(t)
	runner := NewRunner(testRuntimeScope, nil, &meta.Module{Name: "base", ServiceEntryPoint: "service/index.ts"})
	_, _, err := runner.resolveScripts(context.Background(), true)
	if err == nil || !strings.Contains(err.Error(), "prefer build fail") {
		t.Fatalf("err=%v", err)
	}
}

func TestResolveScripts_ReturnsRuntimeErrAfterNilBuild(t *testing.T) {
	prevBuilder := newEntryModuleBuilder
	t.Cleanup(func() {
		newEntryModuleBuilder = prevBuilder
		resetScriptsCoverageHookDefaults()
	})
	newEntryModuleBuilder = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) module.Builder {
		return &scriptsNilBundler{}
	}
	osReadFileFn = func(string) ([]byte, error) { return nil, errors.New("runtime EOF") }
	testRuntimeScope := newScriptsTestScope(t)
	runner := NewRunner(testRuntimeScope, nil, &meta.Module{Name: "base", ServiceEntryPoint: "service/index.ts"})
	_, _, err := runner.resolveScripts(context.Background(), false)
	if err == nil || !strings.Contains(err.Error(), "runtime EOF") {
		t.Fatalf("err=%v", err)
	}
}

func TestValidate_LoadRegistryError(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	writeScriptsRuntimeBundle(t, testRuntimeScope, "export {}")
	prepareRunnerModuleSource(t, testRuntimeScope, "base", "service/index.ts", "export const migration = {}\n")
	engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		return nil, errors.New("validate registry fail")
	}}
	executor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
	runner := NewRunner(testRuntimeScope, executor, &meta.Module{Name: "base", ApplicationStr: "core", ServiceEntryPoint: "service/index.ts"})
	if err := runner.Validate(context.Background(), "0.1.0", "0.2.0", false); err == nil || !strings.Contains(err.Error(), "validate registry fail") {
		t.Fatalf("err=%v", err)
	}
}

func TestRunPhase_LoadRegistryError(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	writeScriptsRuntimeBundle(t, testRuntimeScope, "export {}")
	prepareRunnerModuleSource(t, testRuntimeScope, "base", "service/index.ts", "export const migration = {}\n")
	engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		return nil, errors.New("runphase registry fail")
	}}
	executor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
	runner := NewRunner(testRuntimeScope, executor, &meta.Module{Name: "base", ApplicationStr: "core", ServiceEntryPoint: "service/index.ts", Version: "1.0.0"})
	err := runner.RunPhase(context.Background(), RunOptions{FromVersion: "0.1.0", ToVersion: "0.2.0", Phase: PhasePre})
	if err == nil || !strings.Contains(err.Error(), "runphase registry fail") {
		t.Fatalf("err=%v", err)
	}
}

func TestResolveScripts_FallsBackToRuntimeAfterNilBuild(t *testing.T) {
	prev := newEntryModuleBuilder
	t.Cleanup(func() { newEntryModuleBuilder = prev })
	newEntryModuleBuilder = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) module.Builder {
		return &scriptsNilBundler{}
	}
	testRuntimeScope := newScriptsTestScope(t)
	bundlePath := writeScriptsRuntimeBundle(t, testRuntimeScope, "export const runtime = 1;\n")
	runner := NewRunner(testRuntimeScope, nil, &meta.Module{Name: "base", ApplicationStr: "core", ServiceEntryPoint: "service/index.ts"})
	scripts, _, err := runner.resolveScripts(context.Background(), false)
	if err != nil || len(scripts) != 1 || scripts[0].FileName != bundlePath {
		t.Fatalf("scripts=%#v err=%v", scripts, err)
	}
}

func TestResolveScripts_SourceFirstReturnsBuildError(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	writeScriptsRuntimeBundle(t, testRuntimeScope, "export {}")
	runner := NewRunner(testRuntimeScope, nil, &meta.Module{Name: "base", ServiceEntryPoint: "service/missing.ts"})
	_, _, err := runner.resolveScripts(context.Background(), false)
	if err == nil {
		t.Fatal("expected build error before runtime fallback")
	}
}

func TestResolveScripts_PreferRuntimeUsesBuiltScript(t *testing.T) {
	prev := newEntryModuleBuilder
	t.Cleanup(func() { newEntryModuleBuilder = prev })
	newEntryModuleBuilder = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) module.Builder {
		return &scriptsCountingBundler{}
	}
	testRuntimeScope := newScriptsTestScope(t)
	runner := NewRunner(testRuntimeScope, nil, &meta.Module{Name: "base", ServiceEntryPoint: "service/index.ts"})
	scripts, _, err := runner.resolveScripts(context.Background(), true)
	if err != nil || len(scripts) != 1 || scripts[0].Content != "cached-scripts" {
		t.Fatalf("scripts=%#v err=%v", scripts, err)
	}
}

func TestLoadRuntimeScripts_ReadFileHook(t *testing.T) {
	prev := osReadFileFn
	t.Cleanup(func() { resetScriptsCoverageHookDefaults() })
	osReadFileFn = func(string) ([]byte, error) {
		return nil, os.ErrNotExist
	}
	dist := t.TempDir()
	base := newTestScope(t).(*testScope)
	runtimeScope := &pathsConfigScope{
		testScope: *base,
		cfg: &config.Config{
			DistPath: dist,
			Compile:  &config.CompileConfig{BundleMode: string(config.BundleModeBundle)},
		},
	}
	_, err := LoadRuntimeScripts(runtimeScope, &meta.Module{Name: "auth", ServiceEntryPoint: "service/index.ts"})
	if err == nil || !os.IsNotExist(err) {
		t.Fatalf("err=%v", err)
	}
	_ = prev
}

func TestResolveScripts_ReturnsRuntimeReadError(t *testing.T) {
	prevBuilder := newEntryModuleBuilder
	t.Cleanup(func() {
		newEntryModuleBuilder = prevBuilder
		resetScriptsCoverageHookDefaults()
	})
	newEntryModuleBuilder = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) module.Builder {
		return &scriptsNilBundler{}
	}
	osReadFileFn = func(string) ([]byte, error) {
		return nil, errors.New("runtime read failed")
	}
	base := newScriptsTestScope(t)
	runner := NewRunner(base, nil, &meta.Module{Name: "base", ServiceEntryPoint: "service/index.ts"})
	_, _, err := runner.resolveScripts(context.Background(), true)
	if err == nil || !strings.Contains(err.Error(), "runtime read failed") {
		t.Fatalf("err=%v", err)
	}
}

type scriptsNilBundler struct{}

func (scriptsNilBundler) Bundle() (*module.BuildResult, error) { return nil, nil }
func (scriptsNilBundler) Build() (*module.BuildResult, error)  { return nil, nil }

func TestRunPhase_NoScriptsAfterResolve(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	runner := NewRunner(testRuntimeScope, jsexecutortest.NewUninitializedExecutor(), &meta.Module{Name: "base"})
	if err := runner.RunPhase(context.Background(), RunOptions{Phase: PhasePre}); err != nil {
		t.Fatal(err)
	}
}

func TestRunOne_MarkSuccessError(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	writeScriptsRuntimeBundle(t, testRuntimeScope, "export {}")
	prepareRunnerModuleSource(t, testRuntimeScope, "base", "service/index.ts", "export const migration = {}\n")
	moduleRef := &meta.Module{Name: "base", ApplicationStr: "core", Version: "1.0.0", ServiceEntryPoint: "service/index.ts"}
	engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		sqlDB, err := testRuntimeScope.session.DB.DB()
		if err != nil {
			t.Fatal(err)
		}
		if err := sqlDB.Close(); err != nil {
			t.Fatal(err)
		}
		return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"ok": true}}, nil
	}}
	executor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
	runner := NewRunner(testRuntimeScope, executor, moduleRef)
	err := runner.runOne(context.Background(), []*jsengine.JsScript{{FileName: "x.js", Content: "1"}}, Migration{
		ModuleName: "base", Version: "1.0.0", Phase: PhasePre, Name: "mark-fail", Checksum: "c",
	}, "", false)
	if err == nil {
		t.Fatal("expected MarkSuccess error after DB closed in execute")
	}
}

func TestExecuteWithScripts_NilExecutor(t *testing.T) {
	t.Parallel()
	runner := &Runner{module: &meta.Module{Name: "base"}}
	_, err := runner.executeWithScripts(context.Background(), nil, &jsengine.JsRequest{Id: "1"}, false)
	if err == nil || !strings.Contains(err.Error(), "js executor is nil") {
		t.Fatalf("err=%v", err)
	}
}

func TestExecuteWithScripts_ReuseExecutorScriptsSkipsDeferRestore(t *testing.T) {
	t.Parallel()
	testRuntimeScope := newScriptsTestScope(t)
	prev := []*jsengine.JsScript{{FileName: "keep.js", Content: "keep"}}
	engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		return &jsengine.JsResponse{Id: req.Id, Result: "ok"}, nil
	}}
	baseExecutor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
	baseExecutor.SetJsScripts(prev)
	runner := &Runner{
		runtimeScope: testRuntimeScope,
		jsExecutor:   baseExecutor,
		module:       &meta.Module{Name: "base"},
	}
	newScript := []*jsengine.JsScript{{FileName: "new.js", Content: "new"}}
	if _, err := runner.executeWithScripts(context.Background(), newScript, &jsengine.JsRequest{Id: "1"}, true); err != nil {
		t.Fatal(err)
	}
	still := baseExecutor.GetJsScripts()
	if len(still) != 1 || still[0].FileName != "new.js" {
		t.Fatalf("reuse path should keep loaded scripts, got %#v", still)
	}
}