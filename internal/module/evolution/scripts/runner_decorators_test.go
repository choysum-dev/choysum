// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scripts

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/evolution/systemidentity"
	modulegenerator "github.com/choysum-dev/choysum/internal/module/artifact/generate"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/testing/jsexecutortest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/evanw/esbuild/pkg/api"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type reloadCountingExecutor struct {
	inner interface {
		Execute(ctx context.Context, request *jsengine.JsRequest) (*jsengine.JsResponse, error)
		GetJsScripts() []*jsengine.JsScript
		SetJsScripts(scripts []*jsengine.JsScript)
		Reload(scripts ...*jsengine.JsScript) error
	}
	reloadCalls int
}

func prepareRunnerModuleSource(t *testing.T, testRuntimeScope *scriptsTestScope, moduleName string, serviceEntryPoint string, content string) {
	t.Helper()
	if err := os.MkdirAll(testRuntimeScope.cfg.ModulesPath, 0o755); err != nil {
		t.Fatalf("mkdir modules path: %v", err)
	}
	if err := os.WriteFile(filepath.Join(testRuntimeScope.cfg.ModulesPath, "tsconfig.json"), []byte(`{"compilerOptions":{"baseUrl":".","paths":{"@/*":["./*"]}}}`), 0o644); err != nil {
		t.Fatalf("write tsconfig: %v", err)
	}
	serviceEntryPoint = strings.TrimSpace(serviceEntryPoint)
	if serviceEntryPoint == "" {
		serviceEntryPoint = "service/index.ts"
	}
	entryPath := filepath.Join(testRuntimeScope.cfg.ModulesPath, moduleName, serviceEntryPoint)
	if err := os.MkdirAll(filepath.Dir(entryPath), 0o755); err != nil {
		t.Fatalf("mkdir entry dir: %v", err)
	}
	if strings.TrimSpace(content) == "" {
		content = "export const migration = {}\n"
	}
	if err := os.WriteFile(entryPath, []byte(content), 0o644); err != nil {
		t.Fatalf("write entry point: %v", err)
	}
}

func (e *reloadCountingExecutor) Execute(ctx context.Context, request *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	return e.inner.Execute(ctx, request)
}

func (e *reloadCountingExecutor) GetJsScripts() []*jsengine.JsScript {
	return e.inner.GetJsScripts()
}

func (e *reloadCountingExecutor) SetJsScripts(scripts []*jsengine.JsScript) {
	e.inner.SetJsScripts(scripts)
}

func (e *reloadCountingExecutor) Reload(scripts ...*jsengine.JsScript) error {
	e.reloadCalls++
	return e.inner.Reload(scripts...)
}

func TestFilterRegistry_SortsAndFiltersByVersionPhaseAndOrder(t *testing.T) {
	entries := []RegistryEntry{
		{Version: "0.2.0", Phase: PhasePre, Order: 2, Name: "b"},
		{Version: "0.1.0", Phase: PhasePre, Order: 1, Name: "a"},
		{Version: "0.2.0", Phase: PhasePre, Order: 1, Name: "a"},
		{Version: "0.3.0", Phase: PhasePost, Order: 1, Name: "c"},
	}

	filtered := filterRegistry(entries, "0.1.0", "0.2.0", PhasePre)
	if len(filtered) != 2 {
		t.Fatalf("expected 2 entries, got %d", len(filtered))
	}
	if filtered[0].Version != "0.2.0" || filtered[0].Order != 1 || filtered[0].Name != "a" {
		t.Fatalf("unexpected first entry: %#v", filtered[0])
	}
	if filtered[1].Version != "0.2.0" || filtered[1].Order != 2 || filtered[1].Name != "b" {
		t.Fatalf("unexpected second entry: %#v", filtered[1])
	}
}

func TestNormalizeVersion_AddsPrefix(t *testing.T) {
	if got := normalizeVersion("0.1.0"); got != "v0.1.0" {
		t.Fatalf("expected v0.1.0, got %q", got)
	}
	if got := normalizeVersion("v0.1.0"); got != "v0.1.0" {
		t.Fatalf("expected v0.1.0, got %q", got)
	}
}

func TestSameNormalizedVersion(t *testing.T) {
	if !SameNormalizedVersion("1.2.3", "v1.2.3") {
		t.Fatal("expected same")
	}
	if SameNormalizedVersion("1.2.3", "1.2.4") {
		t.Fatal("expected different")
	}
	if !SameNormalizedVersion("", "") {
		t.Fatal("empty equals empty")
	}
	if SameNormalizedVersion("0.1", "0.2") {
		t.Fatal("non-semver tags must not collapse")
	}
	if SameNormalizedVersion("1.0.0", "") {
		t.Fatal("empty vs non-empty")
	}
}

func TestRunnerHelpers(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	mod := &meta.Module{Name: "base", ApplicationStr: "core", Version: "1.0.0", ServiceEntryPoint: "service/index.ts"}

	runner := NewRunner(testRuntimeScope, nil, mod)
	if runner == nil || runner.store == nil {
		t.Fatalf("expected runner with history store, got %#v", runner)
	}
	if NewRunner(nil, nil, nil) != nil {
		t.Fatal("expected nil runner when env/module missing")
	}

	runner.module.Name = ""
	if wrapper := runner.buildMigrationWrapperScript("core", "base", true); wrapper == nil || !strings.Contains(wrapper.Content, `__choysum_migration_list__`) || !strings.Contains(wrapper.Content, `MIGRATION_FAILED`) {
		t.Fatalf("unexpected migration wrapper: %#v", wrapper)
	}
	if wrapper := runner.buildMigrationWrapperScript("core", "base", true); wrapper == nil || !strings.Contains(wrapper.Content, `await fn()`) || strings.Contains(wrapper.Content, `fn.call(`) || strings.Contains(wrapper.Content, `fn.apply(`) {
		t.Fatalf("migration wrapper must invoke handlers with bare await fn() (no call/apply): %#v", wrapper)
	}
	if wrapper := runner.buildMigrationWrapperScript("core", "base", true); wrapper == nil || !strings.Contains(wrapper.Content, `globalThis.CHOYSUM_APP_NAME = "core"`) || !strings.Contains(wrapper.Content, `globalThis.CHOYSUM_MODULE_NAME = "base"`) || !strings.Contains(wrapper.Content, `__choysum_hook_module_roots__`) {
		t.Fatalf("module-scoped migration wrapper must seed CHOYSUM_* and resolve stable roots: %#v", wrapper)
	}
	if wrapper := runner.buildMigrationWrapperScript("core", "base", false); wrapper == nil || strings.Contains(wrapper.Content, `globalThis.CHOYSUM_APP_NAME = "core"`) || !strings.Contains(wrapper.Content, `__choysum_hook_module_roots__`) {
		t.Fatalf("shared-dist migration wrapper must not seed CHOYSUM_* but still use stable roots: %#v", wrapper)
	}
	runner.module.Name = "base"

	runner.module.ServiceEntryPoint = ""
	if script, err := runner.buildModuleEntryScript(context.Background()); err != nil || script != nil {
		t.Fatalf("expected nil entry script for empty entrypoint, got %#v err=%v", script, err)
	}
	if resolved, _, err := runner.resolveScripts(context.Background(), false); err != nil || resolved != nil {
		t.Fatalf("expected nil resolveScripts with no runtime scripts, got %#v err=%v", resolved, err)
	}
}

func TestResolveScripts_PrefersBuildErrorWhenRuntimeScriptsMissing(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	if err := os.MkdirAll(testRuntimeScope.cfg.ModulesPath, 0o755); err != nil {
		t.Fatalf("mkdir modules path: %v", err)
	}
	if err := os.WriteFile(filepath.Join(testRuntimeScope.cfg.ModulesPath, "tsconfig.json"), []byte(`{"compilerOptions":{"baseUrl":".","paths":{"@/*":["./*"]}}}`), 0o644); err != nil {
		t.Fatalf("write tsconfig: %v", err)
	}

	runner := NewRunner(testRuntimeScope, nil, &meta.Module{Name: "base", ApplicationStr: "core", ServiceEntryPoint: "service/missing.ts"})
	resolved, _, err := runner.resolveScripts(context.Background(), false)
	if err == nil {
		t.Fatalf("expected resolveScripts error when fallback build fails, got scripts=%#v", resolved)
	}
	if !strings.Contains(err.Error(), "service/missing.ts") {
		t.Fatalf("expected resolveScripts to return build error mentioning missing entrypoint, got %v", err)
	}
}

func TestResolveScripts_SourceFirstUnlessPhaseEnd(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	testRuntimeScope.cfg.DefaultChoysumPath = filepath.Join(t.TempDir(), ".choysum")
	prepareRunnerModuleSource(t, testRuntimeScope, "base", "service/index.ts", "export const migration = {}\n")
	bundlePath := writeScriptsRuntimeBundle(t, testRuntimeScope, "console.log('bundle')")

	runner := NewRunner(testRuntimeScope, nil, &meta.Module{Name: "base", ApplicationStr: "core", ServiceEntryPoint: "service/index.ts"})
	sourceFirstScripts, _, err := runner.resolveScripts(context.Background(), false)
	if err != nil {
		t.Fatalf("resolveScripts(source-first) error = %v", err)
	}
	if len(sourceFirstScripts) != 1 {
		t.Fatalf("expected one source-first script, got %#v", sourceFirstScripts)
	}
	if sourceFirstScripts[0] == nil || strings.EqualFold(strings.TrimSpace(sourceFirstScripts[0].FileName), strings.TrimSpace(bundlePath)) {
		t.Fatalf("expected source-first resolution to avoid runtime bundle, got %#v", sourceFirstScripts[0])
	}

	runtimeFirstScripts, _, err := runner.resolveScripts(context.Background(), true)
	if err != nil {
		t.Fatalf("resolveScripts(runtime-first) error = %v", err)
	}
	if len(runtimeFirstScripts) != 1 || runtimeFirstScripts[0] == nil || !strings.EqualFold(strings.TrimSpace(runtimeFirstScripts[0].FileName), strings.TrimSpace(bundlePath)) {
		t.Fatalf("expected runtime-first resolution to use runtime bundle %q, got %#v", bundlePath, runtimeFirstScripts)
	}
}

func TestBuildModuleEntryScript_PrefersContextSessionForBuilderRuntimeState(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	testRuntimeScope.cfg.DefaultChoysumPath = filepath.Join(t.TempDir(), ".choysum")
	if err := os.MkdirAll(testRuntimeScope.cfg.ModulesPath, 0o755); err != nil {
		t.Fatalf("mkdir modules path: %v", err)
	}
	if err := os.WriteFile(filepath.Join(testRuntimeScope.cfg.ModulesPath, "tsconfig.json"), []byte(`{"compilerOptions":{"baseUrl":".","paths":{"@/*":["./*"]}}}`), 0o644); err != nil {
		t.Fatalf("write tsconfig: %v", err)
	}
	entryPoint := filepath.Join(testRuntimeScope.cfg.ModulesPath, "base", "service", "index.ts")
	if err := os.MkdirAll(filepath.Dir(entryPoint), 0o755); err != nil {
		t.Fatalf("mkdir entry dir: %v", err)
	}
	if err := os.WriteFile(entryPoint, []byte("export const migration = {};\n"), 0o644); err != nil {
		t.Fatalf("write entry point: %v", err)
	}

	runtimeDB, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "migration_runtime_builder.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open runtime sqlite: %v", err)
	}
	if err := runtimeDB.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatalf("migrate runtime modules: %v", err)
	}
	_, _, serviceDir, err := modulegenerator.WorkspaceGeneratedAPITargets(testRuntimeScope.cfg.ModulesPath, "crm", testRuntimeScope.cfg.DefaultChoysumPath)
	if err != nil {
		t.Fatalf("WorkspaceGeneratedAPITargets(crm) error = %v", err)
	}
	serviceIndex := filepath.Join(serviceDir, "index.ts")
	if err := os.MkdirAll(filepath.Dir(serviceIndex), 0o755); err != nil {
		t.Fatalf("mkdir service index dir: %v", err)
	}
	if err := os.WriteFile(serviceIndex, []byte("globalThis.__migrationInjected = (globalThis.__migrationInjected || 0) + 1;\nexport {};\n"), 0o644); err != nil {
		t.Fatalf("write service index: %v", err)
	}
	if err := runtimeDB.Create(&meta.Module{Name: "crm_mod", ApplicationStr: "crm", Status: meta.Installed, ServiceEntryPoint: "./service/index.ts"}).Error; err != nil {
		t.Fatalf("seed runtime installed module: %v", err)
	}

	runner := NewRunner(testRuntimeScope, nil, &meta.Module{Name: "base", ApplicationStr: "core", ServiceEntryPoint: "service/index.ts"})
	baseScript, err := runner.buildModuleEntryScript(context.Background())
	if err != nil {
		t.Fatalf("buildModuleEntryScript(base) error = %v", err)
	}
	runtimeScope := &scriptsTestScope{ctx: context.Background(), cfg: testRuntimeScope.cfg, logger: testRuntimeScope.logger, session: &scope.Session{DB: runtimeDB}}
	runtimeCtx := scope.ContextWithScope(context.Background(), runtimeScope)
	runtimeScript, err := runner.buildModuleEntryScript(runtimeCtx)
	if err != nil {
		t.Fatalf("buildModuleEntryScript(runtime) error = %v", err)
	}
	if baseScript == nil || runtimeScript == nil {
		t.Fatalf("expected both scripts to be built, base=%#v runtime=%#v", baseScript, runtimeScript)
	}
	if strings.Contains(baseScript.Content, "__migrationInjected") {
		t.Fatalf("expected base build to skip runtime-only import, got: %s", baseScript.Content)
	}
	if !strings.Contains(runtimeScript.Content, "__migrationInjected") {
		t.Fatalf("expected runtime build to include runtime-only import, got: %s", runtimeScript.Content)
	}
}

func TestRunnerValidationAndParsingHelpers(t *testing.T) {
	if err := (*Runner)(nil).RunPhase(context.Background(), RunOptions{Phase: PhasePre}); err != nil {
		t.Fatalf("expected nil runner RunPhase to be no-op, got %v", err)
	}

	testRuntimeScope := newScriptsTestScope(t)
	runner := &Runner{runtimeScope: testRuntimeScope, module: &meta.Module{Name: "base", ApplicationStr: "core", ServiceEntryPoint: "service/index.ts"}, store: NewHistoryStore(testRuntimeScope)}
	runner.jsExecutor = jsexecutortest.NewUninitializedExecutor()
	if err := runner.RunPhase(context.Background(), RunOptions{}); err != nil {
		t.Fatalf("expected empty phase RunPhase to be no-op, got %v", err)
	}
	runner.jsExecutor = nil
	if err := runner.Validate(context.Background(), "", "", false); err == nil || !strings.Contains(err.Error(), "js executor is nil") {
		t.Fatalf("expected Validate to require js executor, got %v", err)
	}
	if err := runner.RunPhase(context.Background(), RunOptions{Phase: PhasePre}); err == nil || !strings.Contains(err.Error(), "js executor is nil") {
		t.Fatalf("expected RunPhase to require js executor, got %v", err)
	}

	entries, err := decodeRegistry([]map[string]any{{"version": "1.0.0", "phase": "pre", "order": 1, "name": "init"}})
	if err != nil || len(entries) != 1 || entries[0].Name != "init" {
		t.Fatalf("unexpected decodeRegistry result: %#v err=%v", entries, err)
	}
	if _, err := decodeRegistry(make(chan int)); err == nil {
		t.Fatal("expected decodeRegistry to fail for unsupported raw value")
	}

	entry := RegistryEntry{Version: "1.0.0", Phase: PhasePre, Order: 2, Name: "seed"}
	checksum := checksumForEntry(entry)
	if len(checksum) != 64 || checksum != checksumForEntry(entry) {
		t.Fatalf("unexpected checksum: %q", checksum)
	}

	if script, err := ScriptFromBuildResult(nil); err != nil || script != nil {
		t.Fatalf("expected nil script for nil build result, got %#v err=%v", script, err)
	}
	script, err := ScriptFromBuildResult(&module.BuildResult{EsbuildResult: &api.BuildResult{OutputFiles: []api.OutputFile{{Path: "chunk.css", Contents: []byte("body{}")}, {Path: "other.js", Contents: []byte("console.log('other')")}, {Path: "index.js", Contents: []byte("console.log('index')")}}}})
	if err != nil || script == nil || script.FileName != "index.js" {
		t.Fatalf("unexpected selected script: %#v err=%v", script, err)
	}
}

func TestRunnerRunPhaseExecutesMigrationsAndRestoresScripts(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	bundlePath := writeScriptsRuntimeBundle(t, testRuntimeScope, "console.log('bundle')")
	prepareRunnerModuleSource(t, testRuntimeScope, "base", "service/index.ts", "export const migration = {}\n")
	moduleRef := &meta.Module{Name: "base", ApplicationStr: "core", Version: "1.2.0", ServiceEntryPoint: "service/index.ts"}

	var services []string
	var migrationArgs [][]interface{}
	loadedByService := map[string][]string{}
	engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, loaded []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		services = append(services, req.Service)
		fileNames := make([]string, 0, len(loaded))
		for _, script := range loaded {
			fileNames = append(fileNames, script.FileName)
		}
		loadedByService[req.Service] = append([]string(nil), fileNames...)

		switch req.Service {
		case "__choysum_migration_list__":
			return &jsengine.JsResponse{Id: req.Id, Result: []map[string]any{{"version": "1.0.0", "phase": "pre", "order": 1, "name": "ignored-old"}, {"version": "1.2.0", "phase": "post", "order": 1, "name": "ignored-phase"}, {"version": "1.2.0", "phase": "pre", "order": 2, "name": "seed"}, {"version": "1.1.0", "phase": "pre", "order": 1, "name": "init"}}}, nil
		case "__choysum_migration__":
			migrationArgs = append(migrationArgs, append([]interface{}(nil), req.Args...))
			return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"ok": true}}, nil
		default:
			return &jsengine.JsResponse{Id: req.Id, Result: "ok"}, nil
		}
	}}
	executor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
	prevScripts := []*jsengine.JsScript{{FileName: "prev.js", Content: "prev"}}
	executor.SetJsScripts(prevScripts)
	runner := NewRunner(testRuntimeScope, executor, moduleRef)

	err := runner.RunPhase(context.Background(), RunOptions{FromVersion: "1.0.0", ToVersion: "1.2.0", Phase: PhasePre})
	if err != nil {
		t.Fatalf("RunPhase() error = %v", err)
	}

	if !reflect.DeepEqual(executor.GetJsScripts(), prevScripts) {
		t.Fatalf("expected executor scripts restored, got %#v", executor.GetJsScripts())
	}
	if got := loadedByService["__choysum_migration_list__"]; len(got) != 2 || got[0] != "migration_wrapper.js" || got[1] == "" || strings.EqualFold(strings.TrimSpace(got[1]), strings.TrimSpace(bundlePath)) {
		t.Fatalf("unexpected scripts used for registry load: %#v", got)
	}
	if !reflect.DeepEqual(services, []string{"__choysum_migration_list__", "__choysum_migration__", "__choysum_migration__"}) {
		t.Fatalf("unexpected service sequence: %#v", services)
	}
	if !reflect.DeepEqual(migrationArgs, [][]interface{}{{"core", "base", "1.1.0", "pre", "init"}, {"core", "base", "1.2.0", "pre", "seed"}}) {
		t.Fatalf("unexpected migration args: %#v", migrationArgs)
	}

	var history []modmeta.ModuleMigration
	if err := testRuntimeScope.session.WithContext(context.Background()).Order("version asc, script asc").Find(&history).Error; err != nil {
		t.Fatalf("load migration history: %v", err)
	}
	if len(history) != 2 {
		t.Fatalf("expected 2 history rows, got %d", len(history))
	}
	if history[0].Status != "success" || history[0].Version != "1.1.0" || history[0].Script != "init" {
		t.Fatalf("unexpected first history row: %#v", history[0])
	}
	if history[1].Status != "success" || history[1].Version != "1.2.0" || history[1].Script != "seed" {
		t.Fatalf("unexpected second history row: %#v", history[1])
	}
}

func TestRunnerRunPhaseReuseExecutorScriptsAvoidsRedundantReload(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	writeScriptsRuntimeBundle(t, testRuntimeScope, "console.log('bundle')")
	// Declare a production end migration so PhaseEnd is not O(1)-skipped, and keep
	// ApplicationStr aligned with module Name so boundary checks stay clean if
	// resolve falls back to a source Bundle.
	endSrc := "@Migration({ version: '1.2.0', phase: 'end', name: 'noop' })\nexport const migration = {}\n"
	prepareRunnerModuleSource(t, testRuntimeScope, "base", "service/index.ts", endSrc)
	prepareRunnerModuleSource(t, testRuntimeScope, "task", "service/index.ts", endSrc)

	engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		switch req.Service {
		case "__choysum_migration_list__":
			return &jsengine.JsResponse{Id: req.Id, Result: []map[string]any{}}, nil
		default:
			return &jsengine.JsResponse{Id: req.Id, Result: "ok"}, nil
		}
	}}
	baseExecutor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
	countingExecutor := &reloadCountingExecutor{inner: baseExecutor}

	runnerBase := NewRunner(testRuntimeScope, countingExecutor, &meta.Module{
		Name: "base", ApplicationStr: "base", Version: "1.2.0", ServiceEntryPoint: "service/index.ts",
		Path: filepath.Join(testRuntimeScope.cfg.ModulesPath, "base"),
	})
	if err := runnerBase.RunPhase(context.Background(), RunOptions{FromVersion: "1.0.0", ToVersion: "1.2.0", Phase: PhaseEnd, ReuseExecutorScripts: true}); err != nil {
		t.Fatalf("runnerBase RunPhase() error = %v", err)
	}

	runnerTask := NewRunner(testRuntimeScope, countingExecutor, &meta.Module{
		Name: "task", ApplicationStr: "task", Version: "1.2.0", ServiceEntryPoint: "service/index.ts",
		Path: filepath.Join(testRuntimeScope.cfg.ModulesPath, "task"),
	})
	if err := runnerTask.RunPhase(context.Background(), RunOptions{FromVersion: "1.0.0", ToVersion: "1.2.0", Phase: PhaseEnd, ReuseExecutorScripts: true}); err != nil {
		t.Fatalf("runnerTask RunPhase() error = %v", err)
	}

	if countingExecutor.reloadCalls != 1 {
		t.Fatalf("expected a single reload across reused script runs, got %d", countingExecutor.reloadCalls)
	}
}

func newScriptsTestScopeAuthWithoutSeed(t *testing.T) *scriptsTestScope {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "scripts_auth_no_seed.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&meta.Module{}, &modmeta.ModuleMigration{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	if err := db.Create(&meta.Module{Name: "auth", Status: meta.Installed, Version: "1.0.0"}).Error; err != nil {
		t.Fatalf("seed auth: %v", err)
	}
	return &scriptsTestScope{
		ctx: context.Background(),
		cfg: &config.Config{
			ModulesPath: filepath.Join(t.TempDir(), "modules"),
			DistPath:    filepath.Join(t.TempDir(), "dist"),
			Log:         config.NewDefaultLogConfig(),
			Db:          &config.DbConfig{Dialect: "sqlite"},
			Auth:        config.NewDefaultAuthConfig(),
			Server:      config.NewDefaultServerConfig(),
			Compile:     config.NewDefaultCompileConfig(),
		},
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
}

func TestLoadRegistryAndRunOneBuildJsContextErrors(t *testing.T) {
	testRuntimeScope := newScriptsTestScopeAuthWithoutSeed(t)
	writeScriptsRuntimeBundle(t, testRuntimeScope, "console.log('bundle')")
	prepareRunnerModuleSource(t, testRuntimeScope, "base", "service/index.ts", "export const migration = {}\n")
	moduleRef := &meta.Module{Name: "base", ApplicationStr: "core", Version: "1.2.0", ServiceEntryPoint: "service/index.ts"}
	engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		return &jsengine.JsResponse{Id: req.Id, Result: []map[string]any{}}, nil
	}}
	executor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
	runner := NewRunner(testRuntimeScope, executor, moduleRef)
	scripts := []*jsengine.JsScript{{FileName: "bundle.js", Content: "1"}}

	_, err := runner.loadRegistry(context.Background(), scripts, "1.0.0", false)
	if !errors.Is(err, systemidentity.ErrBootstrapAdminUnavailable) {
		t.Fatalf("loadRegistry err=%v", err)
	}

	if err := runner.runOne(context.Background(), scripts, Migration{
		ModuleName: "base", Version: "1.1.0", Phase: PhasePre, Name: "m1", Checksum: "c",
	}, "1.0.0", false); !errors.Is(err, systemidentity.ErrBootstrapAdminUnavailable) {
		t.Fatalf("runOne err=%v", err)
	}
}

func TestRunnerValidateAndRunPhaseFailurePaths(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	writeScriptsRuntimeBundle(t, testRuntimeScope, "console.log('bundle')")
	prepareRunnerModuleSource(t, testRuntimeScope, "base", "service/index.ts", "export const migration = {}\n")
	moduleRef := &meta.Module{Name: "base", ApplicationStr: "core", Version: "1.2.0", ServiceEntryPoint: "service/index.ts"}

	t.Run("Validate restores previous scripts on registry error", func(t *testing.T) {
		engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
			if req.Service == "__choysum_migration_list__" {
				return nil, errors.New("registry boom")
			}
			return &jsengine.JsResponse{Id: req.Id, Result: "ok"}, nil
		}}
		executor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
		prevScripts := []*jsengine.JsScript{{FileName: "prev.js", Content: "prev"}}
		executor.SetJsScripts(prevScripts)
		runner := NewRunner(testRuntimeScope, executor, moduleRef)

		err := runner.Validate(context.Background(), "1.0.0", "1.2.0", false)
		if err == nil || !strings.Contains(err.Error(), "registry boom") {
			t.Fatalf("expected registry error, got %v", err)
		}
		if !reflect.DeepEqual(executor.GetJsScripts(), prevScripts) {
			t.Fatalf("expected executor scripts restored after Validate, got %#v", executor.GetJsScripts())
		}
	})

	t.Run("RunPhase marks failed history on migration error", func(t *testing.T) {
		engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
			switch req.Service {
			case "__choysum_migration_list__":
				return &jsengine.JsResponse{Id: req.Id, Result: []map[string]any{{"version": "1.1.0", "phase": "pre", "order": 1, "name": "broken"}}}, nil
			case "__choysum_migration__":
				return nil, errors.New("migration boom")
			default:
				return &jsengine.JsResponse{Id: req.Id, Result: "ok"}, nil
			}
		}}
		executor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
		runner := NewRunner(testRuntimeScope, executor, moduleRef)

		err := runner.RunPhase(context.Background(), RunOptions{FromVersion: "1.0.0", ToVersion: "1.2.0", Phase: PhasePre})
		if err == nil || !strings.Contains(err.Error(), "migration boom") {
			t.Fatalf("expected migration failure, got %v", err)
		}

		var row modmeta.ModuleMigration
		if err := testRuntimeScope.session.WithContext(context.Background()).Where("script = ?", "broken").Take(&row).Error; err != nil {
			t.Fatalf("load failed history row: %v", err)
		}
		if row.Status != "failed" || !strings.Contains(row.Error, "migration boom") {
			t.Fatalf("unexpected failed history row: %#v", row)
		}
	})
}

type failingReloadExecutor struct {
	inner interface {
		Execute(ctx context.Context, request *jsengine.JsRequest) (*jsengine.JsResponse, error)
		GetJsScripts() []*jsengine.JsScript
		SetJsScripts(scripts []*jsengine.JsScript)
		Reload(scripts ...*jsengine.JsScript) error
	}
	reloadErr error
	reloaded  [][]*jsengine.JsScript
}

func (e *failingReloadExecutor) Execute(ctx context.Context, request *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	return e.inner.Execute(ctx, request)
}

func (e *failingReloadExecutor) GetJsScripts() []*jsengine.JsScript {
	return e.inner.GetJsScripts()
}

func (e *failingReloadExecutor) SetJsScripts(scripts []*jsengine.JsScript) {
	e.inner.SetJsScripts(scripts)
}

func (e *failingReloadExecutor) Reload(scripts ...*jsengine.JsScript) error {
	e.reloaded = append(e.reloaded, append([]*jsengine.JsScript(nil), scripts...))
	if e.reloadErr != nil {
		return e.reloadErr
	}
	return e.inner.Reload(scripts...)
}

func TestEquivalentScripts(t *testing.T) {
	scriptA := &jsengine.JsScript{FileName: "a.js", Content: "a"}
	scriptB := &jsengine.JsScript{FileName: "b.js", Content: "b"}

	t.Run("equal", func(t *testing.T) {
		if !equivalentScripts([]*jsengine.JsScript{scriptA}, []*jsengine.JsScript{scriptA}) {
			t.Fatal("expected equal")
		}
	})

	t.Run("different length", func(t *testing.T) {
		if equivalentScripts([]*jsengine.JsScript{scriptA}, []*jsengine.JsScript{scriptA, scriptB}) {
			t.Fatal("expected not equal for different lengths")
		}
	})

	t.Run("different file name", func(t *testing.T) {
		if equivalentScripts([]*jsengine.JsScript{scriptA}, []*jsengine.JsScript{scriptB}) {
			t.Fatal("expected not equal for different file names")
		}
	})

	t.Run("different content", func(t *testing.T) {
		a2 := &jsengine.JsScript{FileName: "a.js", Content: "a2"}
		if equivalentScripts([]*jsengine.JsScript{scriptA}, []*jsengine.JsScript{a2}) {
			t.Fatal("expected not equal for different content")
		}
	})

	t.Run("nil elements equal", func(t *testing.T) {
		if !equivalentScripts([]*jsengine.JsScript{nil}, []*jsengine.JsScript{nil}) {
			t.Fatal("expected equal for nil elements")
		}
	})

	t.Run("nil vs non-nil", func(t *testing.T) {
		if equivalentScripts([]*jsengine.JsScript{nil}, []*jsengine.JsScript{scriptA}) {
			t.Fatal("expected not equal for nil vs non-nil")
		}
	})

	t.Run("both empty", func(t *testing.T) {
		if !equivalentScripts(nil, nil) {
			t.Fatal("expected equal for nil slices")
		}
	})
}

func TestExecuteWithScriptsReloadFailureRollback(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	engine := &scriptsSelectiveEngine{execute: func(req *jsengine.JsRequest, _ []*jsengine.JsScript) (*jsengine.JsResponse, error) {
		return &jsengine.JsResponse{Id: req.Id, Result: "ok"}, nil
	}}
	baseExecutor := newScriptsTestExecutorWithEngine(t, testRuntimeScope, engine)
	prevScript := &jsengine.JsScript{FileName: "prev.js", Content: "prev"}
	baseExecutor.SetJsScripts([]*jsengine.JsScript{prevScript})

	executor := &failingReloadExecutor{
		inner:     baseExecutor,
		reloadErr: errors.New("reload boom"),
	}

	runner := &Runner{
		runtimeScope: testRuntimeScope,
		jsExecutor:   executor,
		module:       &meta.Module{Name: "base", ApplicationStr: "core"},
	}

	newScript := &jsengine.JsScript{FileName: "new.js", Content: "new"}
	_, err := runner.executeWithScripts(context.Background(), []*jsengine.JsScript{newScript}, &jsengine.JsRequest{Id: "1", Service: "__choysum_migration__"}, false)
	if err == nil || !strings.Contains(err.Error(), "reload boom") {
		t.Fatalf("expected reload error, got %v", err)
	}

	// Verify executor scripts were restored to previous.
	restored := executor.GetJsScripts()
	if len(restored) != 1 || restored[0].FileName != "prev.js" {
		t.Fatalf("expected previous scripts restored, got %#v", restored)
	}

	// Verify both reloads happened (new scripts then rollback).
	if len(executor.reloaded) != 2 {
		t.Fatalf("expected 2 reload attempts, got %d", len(executor.reloaded))
	}
	if executor.reloaded[0][0].FileName != "new.js" {
		t.Fatalf("expected first reload with new scripts, got %#v", executor.reloaded[0])
	}
	if executor.reloaded[1][0].FileName != "prev.js" {
		t.Fatalf("expected second reload with prev scripts, got %#v", executor.reloaded[1])
	}
}

type scriptsNonBundlerBuilder struct{}

func (scriptsNonBundlerBuilder) Build() (*module.BuildResult, error) {
	return nil, errors.New("unexpected Build")
}

type scriptsCountingBundler struct {
	calls int
}

func (c *scriptsCountingBundler) Bundle() (*module.BuildResult, error) {
	c.calls++
	return &module.BuildResult{EsbuildResult: &api.BuildResult{OutputFiles: []api.OutputFile{{
		Path: "index.js", Contents: []byte("cached-scripts"),
	}}}}, nil
}
func (c *scriptsCountingBundler) Build() (*module.BuildResult, error) { return c.Bundle() }

type scriptsFailingBundler struct{ err error }

func (f *scriptsFailingBundler) Bundle() (*module.BuildResult, error) { return nil, f.err }
func (f *scriptsFailingBundler) Build() (*module.BuildResult, error)  { return nil, f.err }

func TestBuildModuleEntryScript_CachesAndRequiresBundler(t *testing.T) {
	testRuntimeScope := newScriptsTestScope(t)
	newRunner := func() *Runner {
		return &Runner{
			runtimeScope: testRuntimeScope,
			module:       &meta.Module{Name: "base", ApplicationStr: "core", ServiceEntryPoint: "service/index.ts"},
		}
	}

	t.Run("non bundler", func(t *testing.T) {
		prev := newEntryModuleBuilder
		t.Cleanup(func() { newEntryModuleBuilder = prev })
		newEntryModuleBuilder = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) module.Builder {
			return scriptsNonBundlerBuilder{}
		}
		if _, err := newRunner().buildModuleEntryScript(context.Background()); err == nil || !strings.Contains(err.Error(), "does not support Bundle") {
			t.Fatalf("got %v", err)
		}
	})

	t.Run("cache hit", func(t *testing.T) {
		prev := newEntryModuleBuilder
		t.Cleanup(func() { newEntryModuleBuilder = prev })
		counter := &scriptsCountingBundler{}
		newEntryModuleBuilder = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) module.Builder {
			return counter
		}
		runner := newRunner()
		first, err := runner.buildModuleEntryScript(context.Background())
		if err != nil || first == nil {
			t.Fatalf("first err=%v", err)
		}
		second, err := runner.buildModuleEntryScript(context.Background())
		if err != nil || second != first {
			t.Fatalf("cache miss second=%#v err=%v", second, err)
		}
		if counter.calls != 1 {
			t.Fatalf("calls=%d", counter.calls)
		}
	})

	t.Run("bundle error", func(t *testing.T) {
		prev := newEntryModuleBuilder
		t.Cleanup(func() { newEntryModuleBuilder = prev })
		newEntryModuleBuilder = func(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, string) module.Builder {
			return &scriptsFailingBundler{err: errors.New("bundle boom")}
		}
		if _, err := newRunner().buildModuleEntryScript(context.Background()); err == nil || !strings.Contains(err.Error(), "bundle boom") {
			t.Fatalf("got %v", err)
		}
	})

	t.Run("cache key uses session pointer", func(t *testing.T) {
		a := entryScriptCacheKey("entry.ts", nil)
		b := entryScriptCacheKey("entry.ts", testRuntimeScope)
		if a == b {
			t.Fatalf("nil scope and real scope should differ: %q vs %q", a, b)
		}
	})
}
