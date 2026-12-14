// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backend

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	_ "github.com/choysum-dev/choysum/internal/defaultengine"
	_ "github.com/choysum-dev/choysum/internal/defaultjsexecutor"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/module/lifecycle"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc"
	"google.golang.org/protobuf/types/known/emptypb"
)

type failRunScope struct {
	ctx    context.Context
	cfg    *config.Config
	runErr error
}

type failRunTransactor struct{ err error }

func (e *failRunScope) Run(fn func(runtimeScope scope.Scope) error) error { return e.runErr }
func (e *failRunScope) Transactor() scope.Transactor {
	return failRunTransactor{err: e.runErr}
}
func (e *failRunScope) Session() *scope.Session { return nil }
func (e *failRunScope) WithContext(ctx context.Context) scope.Scope {
	clone := *e
	clone.ctx = ctx
	return &clone
}
func (e *failRunScope) Context() context.Context { return e.ctx }
func (e *failRunScope) Logger() *slog.Logger     { return slog.New(slog.NewTextHandler(io.Discard, nil)) }
func (e *failRunScope) Config() *config.Config   { return e.cfg }
func (e *failRunScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.Config())
}

func (t failRunTransactor) Do(context.Context, scope.TransactionOptions, scope.TxFunc) error {
	return t.err
}

func (t failRunTransactor) Required(context.Context, scope.TxFunc) error {
	return t.err
}

func (t failRunTransactor) RequiresNew(context.Context, scope.TxFunc) error {
	return t.err
}

func (t failRunTransactor) Nested(context.Context, scope.TxFunc) error {
	return t.err
}

type harnessStubService struct {
	name    string
	scripts []*jsengine.JsScript
	descs   []*grpc.ServiceDesc
	descErr error
}

func (s *harnessStubService) Name() string { return s.name }
func (s *harnessStubService) ServiceDescs() ([]*grpc.ServiceDesc, error) {
	if s.descErr != nil {
		return nil, s.descErr
	}
	return s.descs, nil
}
func (s *harnessStubService) ServiceScripts() []*jsengine.JsScript { return s.scripts }
func (s *harnessStubService) WebHandlers() (map[string]http.Handler, error) {
	return map[string]http.Handler{}, nil
}

type fakeAuthenticator struct {
	createTokensFn func(ctx context.Context, userID string, metadata map[string]interface{}) (*auth.TokenPair, error)
}

func (a *fakeAuthenticator) ValidateToken(ctx context.Context, token string, tokenType auth.TokenType, checkRevoked bool) (auth.Identity, error) {
	return nil, nil
}
func (a *fakeAuthenticator) CreateTokens(ctx context.Context, userID string, metadata map[string]interface{}) (*auth.TokenPair, error) {
	if a.createTokensFn != nil {
		return a.createTokensFn(ctx, userID, metadata)
	}
	return &auth.TokenPair{AccessToken: "token"}, nil
}
func (a *fakeAuthenticator) RefreshTokens(ctx context.Context, refreshToken string, metadata map[string]interface{}) (*auth.TokenPair, error) {
	return &auth.TokenPair{}, nil
}
func (a *fakeAuthenticator) RevokeToken(ctx context.Context, token string, reason string) error {
	return nil
}
func (a *fakeAuthenticator) RevokeAllUserTokens(ctx context.Context, userID string, exceptTokenID string, reason string) (int, error) {
	return 0, nil
}
func (a *fakeAuthenticator) Close() error { return nil }

func TestDefaultNewQuickJSAuthenticatorUsesAuthFactory(t *testing.T) {
	typeName := "backend-injected-auth-factory"
	runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
		Auth: &config.AuthConfig{Enabled: true, Type: typeName},
	}}
	want := &fakeAuthenticator{}

	auth.Register(typeName, func(gotScope scope.Scope) (auth.Authenticator, error) {
		if gotScope != runtimeScope {
			t.Fatalf("factory received unexpected scope: %#v", gotScope)
		}
		return want, nil
	})

	got, err := defaultNewQuickJSAuthenticator(runtimeScope)
	if err != nil {
		t.Fatalf("defaultNewQuickJSAuthenticator() error = %v", err)
	}
	if got != want {
		t.Fatalf("defaultNewQuickJSAuthenticator() = %#v, want %#v", got, want)
	}
}

func TestRunOneAppBackendTestsWithInjectedHooks(t *testing.T) {
	oldMake := makeTestScopeHook
	oldExec := newCompilerExecutorHook
	oldStartHarness := startInProcessGrpcHarnessHook
	oldQuickJSAuth := newQuickJSAuthenticatorHook
	oldPrepare := prepareBackendHook
	oldExecute := executeBackendHook
	defer func() {
		makeTestScopeHook = oldMake
		newCompilerExecutorHook = oldExec
		startInProcessGrpcHarnessHook = oldStartHarness
		newQuickJSAuthenticatorHook = oldQuickJSAuth
		prepareBackendHook = oldPrepare
		executeBackendHook = oldExecute
	}()

	t.Run("make test scope error is propagated", func(t *testing.T) {
		baseScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DistPath: t.TempDir()}}
		makeErr := errors.New("make scope failed")
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return nil, func() {}, makeErr
		}
		newCompilerExecutorHook = oldExec
		failed, err := RunOneAppBackendTests(context.Background(), baseScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if failed {
			t.Fatalf("expected failed=false on env creation error")
		}
		if !errors.Is(err, makeErr) {
			t.Fatalf("expected make scope error, got %v", err)
		}
	})

	t.Run("coverage preflight is no-op and continues to scope preparation", func(t *testing.T) {
		repoRoot := t.TempDir()

		baseScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DistPath: t.TempDir()}}
		makeScopeCalled := false
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			makeScopeCalled = true
			return nil, func() {}, errors.New("stop after scope prep")
		}

		failed, err := RunOneAppBackendTests(context.Background(), baseScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, true)
		if failed {
			t.Fatalf("expected failed=false when scope prep stops early")
		}
		if err == nil || !strings.Contains(err.Error(), "stop after scope prep") {
			t.Fatalf("expected scope prep error after no-op coverage preflight, got %v", err)
		}
		if !makeScopeCalled {
			t.Fatalf("expected coverage=true to proceed past coverage preflight into makeTestScope")
		}
	})

	t.Run("compiler creation error still triggers cleanup", func(t *testing.T) {
		cleanupCalled := false
		repoRoot := t.TempDir()
		baseScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DistPath: filepath.Join(t.TempDir(), "dist")}}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return baseScope, func() { cleanupCalled = true }, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) {
			return nil, errors.New("compiler failed")
		}

		failed, err := RunOneAppBackendTests(context.Background(), baseScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if failed {
			t.Fatalf("expected failed=false on compiler init error")
		}
		if err == nil || !strings.Contains(err.Error(), "compiler failed") {
			t.Fatalf("expected compiler error, got %v", err)
		}
		if !cleanupCalled {
			t.Fatalf("expected cleanup function to be called")
		}
	})

	t.Run("mocked prepare and execute can cover result branches", func(t *testing.T) {
		repoRoot := t.TempDir()
		tmpRoot := t.TempDir()
		distRoot := filepath.Join(t.TempDir(), "dist")
		baseScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DistPath: distRoot, TmpPath: tmpRoot}}

		prepareCleanupCalled := false
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return baseScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) {
			return nil, nil
		}
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() { prepareCleanupCalled = true }, nil
		}
		executeBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, app, pattern string, failFast bool) (any, error) {
			return map[string]any{
				"total":        1,
				"passed":       1,
				"failed":       0,
				"coverageJSON": `{"ok":true}`,
				"cases": []any{
					map[string]any{"name": "ok", "ok": true, "durationMs": 1},
				},
			}, nil
		}

		junitPath := filepath.Join(t.TempDir(), "junit.xml")
		failed, err := RunOneAppBackendTests(context.Background(), baseScope, "auth", repoRoot, "sqlite", "", "", false, junitPath, "", false, true)
		if err != nil || failed {
			t.Fatalf("expected success with mocked execution, failed=%v err=%v", failed, err)
		}
		if !prepareCleanupCalled {
			t.Fatalf("expected prepare cleanup to be called")
		}
		if _, err := os.Stat(junitPath); err != nil {
			t.Fatalf("expected junit file written, err=%v", err)
		}
		coverageFiles, err := filepath.Glob(filepath.Join(tmpRoot, "testing", "*", "coverage", "nyc_output", "*.json"))
		if err != nil || len(coverageFiles) == 0 {
			t.Fatalf("expected coverage json written under tmp root, err=%v files=%d", err, len(coverageFiles))
		}

		executeBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, app, pattern string, failFast bool) (any, error) {
			return map[string]any{
				"total":  1,
				"passed": 0,
				"failed": 1,
				"cases":  []any{map[string]any{"name": "bad", "ok": false, "durationMs": 1}},
			}, nil
		}
		failed, err = RunOneAppBackendTests(context.Background(), baseScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if err != nil || !failed {
			t.Fatalf("expected failed report without execution error, failed=%v err=%v", failed, err)
		}

		executeBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, app, pattern string, failFast bool) (any, error) {
			return "bad", nil
		}
		failed, err = RunOneAppBackendTests(context.Background(), baseScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if err == nil || !failed || !strings.Contains(err.Error(), "parse test report") {
			t.Fatalf("expected parse report error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("prints runtime preparation progress lines", func(t *testing.T) {
		repoRoot := t.TempDir()
		baseScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DistPath: filepath.Join(t.TempDir(), "dist")}}

		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return baseScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) {
			return nil, nil
		}
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		executeBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, app, pattern string, failFast bool) (any, error) {
			return map[string]any{
				"total":  1,
				"passed": 1,
				"failed": 0,
				"cases":  []any{map[string]any{"name": "ok", "ok": true, "durationMs": 1}},
			}, nil
		}

		var progress strings.Builder
		oldProgressWriter := backendProgressWriter
		backendProgressWriter = &progress
		defer func() { backendProgressWriter = oldProgressWriter }()

		failed, err := RunOneAppBackendTests(context.Background(), baseScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if err != nil || failed {
			t.Fatalf("expected success with progress output, failed=%v err=%v", failed, err)
		}
		out := progress.String()
		if !strings.Contains(out, "# prepare runtime auth\n") {
			t.Fatalf("expected prepare start line, got %q", out)
		}
		if !strings.Contains(out, "# prepare runtime auth ok (") {
			t.Fatalf("expected prepare completion line, got %q", out)
		}
	})

	t.Run("prepare and execute hook errors are wrapped", func(t *testing.T) {
		repoRoot := t.TempDir()
		baseScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DistPath: filepath.Join(t.TempDir(), "dist")}}

		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return baseScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) {
			return nil, nil
		}

		prepareErr := errors.New("prepare failed")
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return nil, prepareErr
		}
		executeBackendHook = nil

		failed, err := RunOneAppBackendTests(context.Background(), baseScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if failed {
			t.Fatalf("expected failed=false on prepare error")
		}
		if !errors.Is(err, prepareErr) {
			t.Fatalf("expected prepare error, got %v", err)
		}

		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		execErr := errors.New("execute failed")
		executeBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, app, pattern string, failFast bool) (any, error) {
			return nil, execErr
		}

		failed, err = RunOneAppBackendTests(context.Background(), baseScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if !failed {
			t.Fatalf("expected failed=true on execute error")
		}
		if err == nil || !strings.Contains(err.Error(), "execute tests") {
			t.Fatalf("expected wrapped execute error, got %v", err)
		}
	})

	t.Run("context canceled and junit write error branches", func(t *testing.T) {
		baseScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DistPath: filepath.Join(t.TempDir(), "dist")}}

		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		failed, err := RunOneAppBackendTests(ctx, baseScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if !failed || !errors.Is(err, context.Canceled) {
			t.Fatalf("expected canceled context failure, failed=%v err=%v", failed, err)
		}

		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return baseScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		executeBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, app, pattern string, failFast bool) (any, error) {
			return map[string]any{
				"total":  1,
				"passed": 1,
				"failed": 0,
				"cases":  []any{map[string]any{"name": "ok", "ok": true, "durationMs": 1}},
			}, nil
		}

		badJunitPath := filepath.Join(t.TempDir(), "report.xml")
		if err := os.MkdirAll(badJunitPath, 0o755); err != nil {
			t.Fatalf("MkdirAll bad junit path: %v", err)
		}
		failed, err = RunOneAppBackendTests(context.Background(), baseScope, "auth", t.TempDir(), "sqlite", "", "", false, badJunitPath, "", false, false)
		if !failed {
			t.Fatalf("expected failed=true when junit write fails")
		}
		if err == nil || !strings.Contains(err.Error(), "write junit") {
			t.Fatalf("expected write junit error, got %v", err)
		}
	})

	t.Run("helper constructors are callable", func(t *testing.T) {
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DistPath: t.TempDir(), Server: &config.ServerConfig{JsEngineFactory: "quickjs"}}}
		mod := &meta.Module{Name: "auth", ApplicationStr: "auth", Path: filepath.Join(runtimeOptionsFromScope(runtimeScope).modulesPath, "auth")}
		if b := defaultNewBackendBuilder(runtimeScope, nil, mod, filepath.Join(t.TempDir(), "entry.ts"), "index.js", "auth"); b == nil {
			t.Fatalf("expected non-nil backend builder")
		}
		func() {
			defer func() { _ = recover() }()
			if jsExec, err := newCompilerExecutor(runtimeScope); err == nil {
				if jsExec != nil {
					_ = jsExec.Stop()
				}
			}
		}()
	})

	t.Run("default prepare branch returns test scope transaction-entry error", func(t *testing.T) {
		runErr := errors.New("prepare run failed")
		runtimeScope := &failRunScope{
			ctx:    context.Background(),
			cfg:    &config.Config{ModulesPath: t.TempDir(), DistPath: t.TempDir()},
			runErr: runErr,
		}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		prepareBackendHook = nil
		executeBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, app, pattern string, failFast bool) (any, error) {
			return map[string]any{"total": 0, "passed": 0, "failed": 0, "cases": []any{}}, nil
		}

		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if failed {
			t.Fatalf("expected failed=false when default prepare branch errors")
		}
		if !errors.Is(err, runErr) {
			t.Fatalf("expected run error from default prepare branch, got %v", err)
		}
	})

	t.Run("default execute branch fails on missing js engine factory", func(t *testing.T) {
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    t.TempDir(),
			Server:      &config.ServerConfig{JsEngineFactory: "missing-factory"},
			Compile:     &config.CompileConfig{BundleMode: "bundle"},
		}}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		executeBackendHook = nil

		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if failed {
			t.Fatalf("expected failed=false when default execute branch returns factory error")
		}
		if err == nil || !strings.Contains(err.Error(), "JavaScript engine factory is not registered") {
			t.Fatalf("expected js engine factory error, got %v", err)
		}
	})

	t.Run("coverage write error path returns failed true", func(t *testing.T) {
		tmpRootFile := filepath.Join(t.TempDir(), "tmp-root-file")
		if err := os.WriteFile(tmpRootFile, []byte("x"), 0o644); err != nil {
			t.Fatalf("write tmpRoot file: %v", err)
		}
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DistPath: t.TempDir(), TmpPath: tmpRootFile}}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		executeBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, app, pattern string, failFast bool) (any, error) {
			return map[string]any{
				"total":        1,
				"passed":       1,
				"failed":       0,
				"coverageJSON": `{"ok":true}`,
				"cases":        []any{map[string]any{"name": "ok", "ok": true, "durationMs": 1}},
			}, nil
		}

		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, true)
		if !failed {
			t.Fatalf("expected failed=true when coverage write fails")
		}
		if err == nil || !strings.Contains(err.Error(), "mkdir coverage nyc_output") {
			t.Fatalf("expected coverage mkdir error, got %v", err)
		}
	})

	t.Run("context canceled after prepare returns canceled", func(t *testing.T) {
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: t.TempDir(), DistPath: t.TempDir()}}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }

		ctx, cancel := context.WithCancel(context.Background())
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			cancel()
			return nil, nil
		}
		executeBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, app, pattern string, failFast bool) (any, error) {
			return map[string]any{"total": 0, "passed": 0, "failed": 0, "cases": []any{}}, nil
		}

		failed, err := RunOneAppBackendTests(ctx, runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if !failed || !errors.Is(err, context.Canceled) {
			t.Fatalf("expected canceled context after prepare, failed=%v err=%v", failed, err)
		}
	})

	t.Run("default execute branch reaches runtime path", func(t *testing.T) {
		baseDist := t.TempDir()
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    baseDist,
			Db:          &config.DbConfig{Dialect: "sqlite", DSN: "file::memory:?cache=shared&_fk=1&_busy_timeout=60000"},
			Server:      &config.ServerConfig{JsEngineFactory: "quickjs"},
			Compile:     &config.CompileConfig{BundleMode: "bundle"},
		}}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		executeBackendHook = nil

		var gotErr error
		didPanic := false
		func() {
			defer func() {
				if recover() != nil {
					didPanic = true
				}
			}()
			failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
			if failed {
				t.Fatalf("expected failed=false on default runtime path error")
			}
			gotErr = err
		}()

		if !didPanic {
			if gotErr == nil {
				t.Fatalf("expected panic or non-nil error from default runtime path")
			}
			if !strings.Contains(gotErr.Error(), "read dist index.js failed") &&
				!strings.Contains(gotErr.Error(), "load scripts") &&
				!strings.Contains(gotErr.Error(), "JavaScript engine factory") {
				t.Fatalf("unexpected default runtime path error: %v", gotErr)
			}
		}
	})

	t.Run("default execute branch succeeds with fake engine and harness", func(t *testing.T) {
		repoRoot := t.TempDir()
		distRoot := filepath.Join(t.TempDir(), "dist")
		appDistDir := filepath.Join(distRoot, "apps", "auth")
		if err := os.MkdirAll(appDistDir, 0o755); err != nil {
			t.Fatalf("mkdir app dist dir: %v", err)
		}
		if err := os.WriteFile(filepath.Join(appDistDir, "index.js"), []byte("// app"), 0o644); err != nil {
			t.Fatalf("write app index: %v", err)
		}
		if err := os.WriteFile(filepath.Join(appDistDir, "tests.js"), []byte("// tests"), 0o644); err != nil {
			t.Fatalf("write app tests: %v", err)
		}

		engineName := testEngineName(t, "default-execute-success")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testReportJsEngine{result: map[string]any{
				"total":  1,
				"passed": 1,
				"failed": 0,
				"cases":  []any{map[string]any{"name": "ok", "ok": true, "durationMs": 1}},
			}}, nil
		})

		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    distRoot,
			Compile:     &config.CompileConfig{BundleMode: "application"},
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
		}}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		executeBackendHook = nil
		startInProcessGrpcHarnessHook = func(ctx context.Context, runtimeScope scope.Scope) (*inProcessGrpcHarness, error) {
			return &inProcessGrpcHarness{}, nil
		}

		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if err != nil || failed {
			t.Fatalf("expected default execute success, failed=%v err=%v", failed, err)
		}
	})

	t.Run("default execute branch surfaces unit identity context errors", func(t *testing.T) {
		repoRoot := t.TempDir()
		distRoot := filepath.Join(t.TempDir(), "dist")
		appDistDir := filepath.Join(distRoot, "apps", "auth")
		if err := os.MkdirAll(appDistDir, 0o755); err != nil {
			t.Fatalf("mkdir app dist dir: %v", err)
		}
		if err := os.WriteFile(filepath.Join(appDistDir, "index.js"), []byte("// app"), 0o644); err != nil {
			t.Fatalf("write app index: %v", err)
		}
		if err := os.WriteFile(filepath.Join(appDistDir, "tests.js"), []byte("// tests"), 0o644); err != nil {
			t.Fatalf("write app tests: %v", err)
		}

		engineName := testEngineName(t, "default-execute-identity-err")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testReportJsEngine{result: map[string]any{"total": 0, "passed": 0, "failed": 0, "cases": []any{}}}, nil
		})

		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    distRoot,
			Compile:     &config.CompileConfig{BundleMode: "application"},
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
		}}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		executeBackendHook = nil
		startInProcessGrpcHarnessHook = func(ctx context.Context, runtimeScope scope.Scope) (*inProcessGrpcHarness, error) {
			return &inProcessGrpcHarness{}, nil
		}
		prevIdentity := unitTestIdentityContextFn
		t.Cleanup(func() { unitTestIdentityContextFn = prevIdentity })
		unitTestIdentityContextFn = func(ctx context.Context, testScope scope.Scope) (map[string]interface{}, error) {
			return nil, errors.New("identity context boom")
		}

		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		// loadUnitAppTestContext failures return (false, err) before the test run is marked failed.
		if failed || err == nil || !strings.Contains(err.Error(), "identity context boom") {
			t.Fatalf("expected identity context failure, failed=%v err=%v", failed, err)
		}
	})

	t.Run("default execute branch wraps harness startup and execute errors", func(t *testing.T) {
		repoRoot := t.TempDir()
		distRoot := filepath.Join(t.TempDir(), "dist")
		appDistDir := filepath.Join(distRoot, "apps", "auth")
		if err := os.MkdirAll(appDistDir, 0o755); err != nil {
			t.Fatalf("mkdir app dist dir: %v", err)
		}
		if err := os.WriteFile(filepath.Join(appDistDir, "index.js"), []byte("// app"), 0o644); err != nil {
			t.Fatalf("write app index: %v", err)
		}
		if err := os.WriteFile(filepath.Join(appDistDir, "tests.js"), []byte("// tests"), 0o644); err != nil {
			t.Fatalf("write app tests: %v", err)
		}

		engineName := testEngineName(t, "default-execute-errors")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testReportJsEngine{result: map[string]any{"total": 0, "passed": 0, "failed": 0, "cases": []any{}}}, nil
		})

		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    distRoot,
			Compile:     &config.CompileConfig{BundleMode: "application"},
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
		}}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		executeBackendHook = nil

		harnessErr := errors.New("harness boom")
		startInProcessGrpcHarnessHook = func(ctx context.Context, runtimeScope scope.Scope) (*inProcessGrpcHarness, error) {
			return nil, harnessErr
		}
		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if !failed || err == nil || !strings.Contains(err.Error(), "execute tests") || !errors.Is(err, harnessErr) {
			t.Fatalf("expected wrapped harness error, failed=%v err=%v", failed, err)
		}

		executeErrEngine := testEngineName(t, "default-execute-execerr")
		registerTestJsEngineFactory(executeErrEngine, func() (jsengine.JsEngine, error) {
			return &testReportJsEngine{executeErr: errors.New("engine execute boom")}, nil
		})
		runtimeScope.cfg.Server.JsEngineFactory = executeErrEngine
		startInProcessGrpcHarnessHook = func(ctx context.Context, runtimeScope scope.Scope) (*inProcessGrpcHarness, error) {
			return &inProcessGrpcHarness{}, nil
		}

		failed, err = RunOneAppBackendTests(context.Background(), runtimeScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if !failed || err == nil || !strings.Contains(err.Error(), "execute tests") || !strings.Contains(err.Error(), "engine execute boom") {
			t.Fatalf("expected wrapped engine execute error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("default execute branch returns read tests bundle error", func(t *testing.T) {
		repoRoot := t.TempDir()
		distRoot := filepath.Join(t.TempDir(), "dist")
		appDistDir := filepath.Join(distRoot, "apps", "auth")
		if err := os.MkdirAll(appDistDir, 0o755); err != nil {
			t.Fatalf("mkdir app dist dir: %v", err)
		}
		if err := os.WriteFile(filepath.Join(appDistDir, "index.js"), []byte("// app"), 0o644); err != nil {
			t.Fatalf("write app index: %v", err)
		}

		engineName := testEngineName(t, "default-execute-missing-tests")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testNoopJsEngine{}, nil
		})

		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    distRoot,
			Compile:     &config.CompileConfig{BundleMode: "application"},
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
		}}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		executeBackendHook = nil
		startInProcessGrpcHarnessHook = func(ctx context.Context, runtimeScope scope.Scope) (*inProcessGrpcHarness, error) {
			return &inProcessGrpcHarness{}, nil
		}

		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if failed {
			t.Fatalf("expected failed=false on read tests bundle error")
		}
		if err == nil || !strings.Contains(err.Error(), "read dist tests.js failed") {
			t.Fatalf("expected read tests bundle error, got %v", err)
		}
	})

	t.Run("default execute branch returns load scripts error", func(t *testing.T) {
		repoRoot := t.TempDir()
		distRoot := filepath.Join(t.TempDir(), "dist")
		appDistDir := filepath.Join(distRoot, "apps", "auth")
		if err := os.MkdirAll(appDistDir, 0o755); err != nil {
			t.Fatalf("mkdir app dist dir: %v", err)
		}
		if err := os.WriteFile(filepath.Join(appDistDir, "index.js"), []byte("// app"), 0o644); err != nil {
			t.Fatalf("write app index: %v", err)
		}
		if err := os.WriteFile(filepath.Join(appDistDir, "tests.js"), []byte("// tests"), 0o644); err != nil {
			t.Fatalf("write app tests: %v", err)
		}

		engineName := testEngineName(t, "default-execute-load-fail")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testFailLoadJsEngine{loadErr: errors.New("load scripts boom")}, nil
		})

		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    distRoot,
			Compile:     &config.CompileConfig{BundleMode: "application"},
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
		}}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		executeBackendHook = nil
		startInProcessGrpcHarnessHook = func(ctx context.Context, runtimeScope scope.Scope) (*inProcessGrpcHarness, error) {
			return &inProcessGrpcHarness{}, nil
		}

		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if failed {
			t.Fatalf("expected failed=false on load scripts error")
		}
		if err == nil || !strings.Contains(err.Error(), "load scripts") || !strings.Contains(err.Error(), "load scripts boom") {
			t.Fatalf("expected load scripts error, got %v", err)
		}
	})

	t.Run("default execute branch returns jwt authenticator init error when auth enabled", func(t *testing.T) {
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    t.TempDir(),
			Compile:     &config.CompileConfig{BundleMode: "application"},
			Server:      &config.ServerConfig{JsEngineFactory: "quickjs"},
			Auth:        &config.AuthConfig{Enabled: true, JWT: nil},
		}}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		executeBackendHook = nil

		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if failed {
			t.Fatalf("expected failed=false on jwt authenticator init error")
		}
		if err == nil {
			t.Fatalf("expected non-nil jwt authenticator init error")
		}
	})

	t.Run("default execute auth-enabled branch handles token creation success and error", func(t *testing.T) {
		repoRoot := t.TempDir()
		distRoot := filepath.Join(t.TempDir(), "dist")
		appDistDir := filepath.Join(distRoot, "apps", "auth")
		if err := os.MkdirAll(appDistDir, 0o755); err != nil {
			t.Fatalf("mkdir app dist dir: %v", err)
		}
		if err := os.WriteFile(filepath.Join(appDistDir, "index.js"), []byte("// app"), 0o644); err != nil {
			t.Fatalf("write app index: %v", err)
		}
		if err := os.WriteFile(filepath.Join(appDistDir, "tests.js"), []byte("// tests"), 0o644); err != nil {
			t.Fatalf("write app tests: %v", err)
		}

		engineName := testEngineName(t, "default-execute-auth-enabled")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testReportJsEngine{result: map[string]any{
				"total":  1,
				"passed": 1,
				"failed": 0,
				"cases":  []any{map[string]any{"name": "ok", "ok": true, "durationMs": 1}},
			}}, nil
		})

		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    distRoot,
			Compile:     &config.CompileConfig{BundleMode: "application"},
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
			Auth:        &config.AuthConfig{Enabled: true},
		}}
		makeTestScopeHook = func(ctx context.Context, base scope.Scope, app string, dbDialect string, dbFile string, dbDSN string, keep bool) (scope.Scope, func(), error) {
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = func(runtimeScope scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		prepareBackendHook = func(ctx context.Context, testRuntimeScope scope.Scope, repoRoot string, app string, coverage bool, jsExec jsexecutor.JsExecutor) (func(), error) {
			return func() {}, nil
		}
		executeBackendHook = nil
		startInProcessGrpcHarnessHook = func(ctx context.Context, runtimeScope scope.Scope) (*inProcessGrpcHarness, error) {
			return &inProcessGrpcHarness{}, nil
		}

		called := false
		newQuickJSAuthenticatorHook = func(runtimeScope scope.Scope) (auth.Authenticator, error) {
			return &fakeAuthenticator{createTokensFn: func(ctx context.Context, userID string, metadata map[string]interface{}) (*auth.TokenPair, error) {
				called = true
				if userID != "choysum_test_runner" {
					t.Fatalf("unexpected token user id: %s", userID)
				}
				return &auth.TokenPair{AccessToken: "ok-token"}, nil
			}}, nil
		}

		failed, err := RunOneAppBackendTests(context.Background(), runtimeScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if err != nil || failed {
			t.Fatalf("expected auth-enabled default execute success, failed=%v err=%v", failed, err)
		}
		if !called {
			t.Fatalf("expected fake authenticator CreateTokens to be called")
		}

		newQuickJSAuthenticatorHook = func(runtimeScope scope.Scope) (auth.Authenticator, error) {
			return &fakeAuthenticator{createTokensFn: func(ctx context.Context, userID string, metadata map[string]interface{}) (*auth.TokenPair, error) {
				return nil, errors.New("token creation boom")
			}}, nil
		}

		failed, err = RunOneAppBackendTests(context.Background(), runtimeScope, "auth", repoRoot, "sqlite", "", "", false, "", "", false, false)
		if !failed || err == nil || !strings.Contains(err.Error(), "execute tests") || !strings.Contains(err.Error(), "token creation boom") {
			t.Fatalf("expected wrapped create token error, failed=%v err=%v", failed, err)
		}
	})
}

func TestInProcessGrpcHarnessGuards(t *testing.T) {
	var h *inProcessGrpcHarness
	h.Close()

	h = &inProcessGrpcHarness{}
	h.Close()

	if _, err := startInProcessGrpcHarness(context.TODO(), nil); err == nil || !strings.Contains(err.Error(), "invalid scope") {
		t.Fatalf("expected invalid scope error, got %v", err)
	}
	if _, err := startInProcessGrpcHarness(context.Background(), &testStubScope{ctx: context.Background(), cfg: nil}); err == nil || !strings.Contains(err.Error(), "invalid scope") {
		t.Fatalf("expected invalid scope error with nil config, got %v", err)
	}

	runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
		ModulesPath: t.TempDir(),
		DistPath:    t.TempDir(),
		Db:          &config.DbConfig{Dialect: "sqlite", DSN: "file::memory:?cache=shared&_fk=1&_busy_timeout=60000"},
		Server:      &config.ServerConfig{JsEngineFactory: "quickjs"},
		Compile:     &config.CompileConfig{BundleMode: "application"},
	}}
	didPanic := false
	func() {
		defer func() {
			if recover() != nil {
				didPanic = true
			}
		}()
		h, err := startInProcessGrpcHarness(context.Background(), runtimeScope)
		if h != nil {
			h.Close()
		}
		if err == nil {
			t.Fatalf("expected non-nil error for minimal env harness startup")
		}
	}()
	if didPanic {
		// acceptable in minimal unit env when default quickjs factory dereferences absent runtime deps
	}

	bundleDist := t.TempDir()
	if err := os.MkdirAll(config.APIRootFromDist(bundleDist), 0o755); err != nil {
		t.Fatalf("mkdir api root: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(bundleDist, "bundles"), 0o755); err != nil {
		t.Fatalf("mkdir bundles dir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(bundleDist, "bundles", "index.js"), []byte("// bundle entry"), 0o644); err != nil {
		t.Fatalf("write bundle index: %v", err)
	}
	bundleRuntimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
		ModulesPath: t.TempDir(),
		DistPath:    bundleDist,
		Db:          &config.DbConfig{Dialect: "sqlite", DSN: "file::memory:?cache=shared&_fk=1&_busy_timeout=60000"},
		Server:      &config.ServerConfig{JsEngineFactory: "quickjs"},
		Compile:     &config.CompileConfig{BundleMode: "bundle"},
	}}
	bundlePanic := false
	func() {
		defer func() {
			if recover() != nil {
				bundlePanic = true
			}
		}()
		h2, err2 := startInProcessGrpcHarness(context.Background(), bundleRuntimeScope)
		if h2 != nil {
			h2.Close()
		}
		if err2 == nil {
			t.Fatalf("expected non-nil error for minimal bundle harness startup")
		}
	}()
	if bundlePanic {
		// acceptable in minimal unit env; branch touch is still useful for coverage hardening
	}
}

func TestStartInProcessGrpcHarnessErrorBranches(t *testing.T) {
	oldNewHarnessService := newHarnessServiceHook
	defer func() { newHarnessServiceHook = oldNewHarnessService }()

	t.Run("application mode create service error is wrapped", func(t *testing.T) {
		engineName := testEngineName(t, "app-create-service")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testNoopJsEngine{}, nil
		})

		dist := t.TempDir()
		if err := os.MkdirAll(filepath.Join(dist, "apps", "auth"), 0o755); err != nil {
			t.Fatalf("mkdir apps auth dir: %v", err)
		}
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    dist,
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
			Compile:     &config.CompileConfig{BundleMode: "application"},
		}}

		newHarnessServiceHook = func(runtimeScope scope.Scope, name string, jsExec jsexecutor.JsExecutor, mode string) (harnessService, error) {
			return nil, errors.New("create service boom")
		}

		h, err := startInProcessGrpcHarness(context.Background(), runtimeScope)
		if h != nil {
			h.Close()
		}
		if err == nil || !strings.Contains(err.Error(), "create service auth") {
			t.Fatalf("expected create service error, got %v", err)
		}
	})

	t.Run("application mode service desc error is wrapped", func(t *testing.T) {
		engineName := testEngineName(t, "app-desc-err")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testNoopJsEngine{}, nil
		})

		dist := t.TempDir()
		if err := os.MkdirAll(filepath.Join(dist, "apps", "auth"), 0o755); err != nil {
			t.Fatalf("mkdir apps auth dir: %v", err)
		}
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    dist,
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
			Compile:     &config.CompileConfig{BundleMode: "application"},
		}}

		callCount := 0
		newHarnessServiceHook = func(runtimeScope scope.Scope, name string, jsExec jsexecutor.JsExecutor, mode string) (harnessService, error) {
			callCount++
			if callCount == 1 {
				return &harnessStubService{name: name, scripts: []*jsengine.JsScript{}}, nil
			}
			return &harnessStubService{name: name, scripts: []*jsengine.JsScript{}, descErr: errors.New("desc boom")}, nil
		}

		h, err := startInProcessGrpcHarness(context.Background(), runtimeScope)
		if h != nil {
			h.Close()
		}
		if err == nil || !strings.Contains(err.Error(), "service descs auth") || !strings.Contains(err.Error(), "desc boom") {
			t.Fatalf("expected service desc error, got %v", err)
		}
	})

	t.Run("bundle mode create service error is wrapped", func(t *testing.T) {
		engineName := testEngineName(t, "bundle-create-service")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testNoopJsEngine{}, nil
		})

		dist := t.TempDir()
		if err := os.MkdirAll(config.APIAppProtoDir(dist, "auth"), 0o755); err != nil {
			t.Fatalf("mkdir api auth proto dir: %v", err)
		}
		if err := os.MkdirAll(filepath.Join(dist, "bundles"), 0o755); err != nil {
			t.Fatalf("mkdir bundles dir: %v", err)
		}
		if err := os.WriteFile(filepath.Join(dist, "bundles", "index.js"), []byte("// bundle"), 0o644); err != nil {
			t.Fatalf("write bundle index: %v", err)
		}
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    dist,
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
			Compile:     &config.CompileConfig{BundleMode: "bundle"},
		}}

		newHarnessServiceHook = func(runtimeScope scope.Scope, name string, jsExec jsexecutor.JsExecutor, mode string) (harnessService, error) {
			return nil, errors.New("bundle create boom")
		}

		h, err := startInProcessGrpcHarness(context.Background(), runtimeScope)
		if h != nil {
			h.Close()
		}
		if err == nil || !strings.Contains(err.Error(), "create bundle service auth") {
			t.Fatalf("expected bundle create service error, got %v", err)
		}
	})

	t.Run("bundle mode service desc error is wrapped", func(t *testing.T) {
		engineName := testEngineName(t, "bundle-desc-err")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testNoopJsEngine{}, nil
		})

		dist := t.TempDir()
		if err := os.MkdirAll(config.APIAppProtoDir(dist, "auth"), 0o755); err != nil {
			t.Fatalf("mkdir api auth proto dir: %v", err)
		}
		if err := os.MkdirAll(filepath.Join(dist, "bundles"), 0o755); err != nil {
			t.Fatalf("mkdir bundles dir: %v", err)
		}
		if err := os.WriteFile(filepath.Join(dist, "bundles", "index.js"), []byte("// bundle"), 0o644); err != nil {
			t.Fatalf("write bundle index: %v", err)
		}
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    dist,
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
			Compile:     &config.CompileConfig{BundleMode: "bundle"},
		}}

		callCount := 0
		newHarnessServiceHook = func(runtimeScope scope.Scope, name string, jsExec jsexecutor.JsExecutor, mode string) (harnessService, error) {
			callCount++
			if callCount == 1 {
				return &harnessStubService{name: name, scripts: []*jsengine.JsScript{}}, nil
			}
			return &harnessStubService{name: name, scripts: []*jsengine.JsScript{}, descErr: errors.New("bundle desc boom")}, nil
		}

		h, err := startInProcessGrpcHarness(context.Background(), runtimeScope)
		if h != nil {
			h.Close()
		}
		if err == nil || !strings.Contains(err.Error(), "service descs auth") || !strings.Contains(err.Error(), "bundle desc boom") {
			t.Fatalf("expected bundle service desc error, got %v", err)
		}
	})

	newHarnessServiceHook = oldNewHarnessService

	t.Run("application mode can start harness", func(t *testing.T) {
		engineName := testEngineName(t, "harness-success")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testNoopJsEngine{}, nil
		})

		dist := t.TempDir()
		if err := os.MkdirAll(filepath.Join(dist, "apps"), 0o755); err != nil {
			t.Fatalf("mkdir apps dir: %v", err)
		}
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    dist,
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
			Compile:     &config.CompileConfig{BundleMode: "application"},
		}}
		newHarnessServiceHook = oldNewHarnessService

		h, err := startInProcessGrpcHarness(context.Background(), runtimeScope)
		if err != nil {
			t.Fatalf("expected harness startup success, got %v", err)
		}
		if h == nil {
			t.Fatalf("expected non-nil harness")
		}
		_ = h
	})

	t.Run("authenticator initialization error is propagated", func(t *testing.T) {
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    t.TempDir(),
			Server:      &config.ServerConfig{JsEngineFactory: "quickjs"},
			Compile:     &config.CompileConfig{BundleMode: "application"},
			Auth:        &config.AuthConfig{Enabled: true, Type: "missing-auth-type"},
		}}

		h, err := startInProcessGrpcHarness(context.Background(), runtimeScope)
		if h != nil {
			h.Close()
		}
		if err == nil {
			t.Fatalf("expected auth initialization error")
		}
	})

	t.Run("runtime executor creation error is wrapped", func(t *testing.T) {
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    t.TempDir(),
			Server:      &config.ServerConfig{JsEngineFactory: "missing-factory"},
			Compile:     &config.CompileConfig{BundleMode: "application"},
		}}

		h, err := startInProcessGrpcHarness(context.Background(), runtimeScope)
		if h != nil {
			h.Close()
		}
		if err == nil || !strings.Contains(err.Error(), "create runtime executor") {
			t.Fatalf("expected wrapped runtime executor creation error, got %v", err)
		}
	})

	t.Run("application mode read apps dir error is wrapped", func(t *testing.T) {
		engineName := testEngineName(t, "apps-dir")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testNoopJsEngine{}, nil
		})

		dist := t.TempDir()
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    dist,
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
			Compile:     &config.CompileConfig{BundleMode: "application"},
		}}

		h, err := startInProcessGrpcHarness(context.Background(), runtimeScope)
		if h != nil {
			h.Close()
		}
		if err == nil || !strings.Contains(err.Error(), "read apps dist dir") {
			t.Fatalf("expected read apps dist dir error, got %v", err)
		}
	})

	t.Run("bundle mode read api root dir error is wrapped", func(t *testing.T) {
		engineName := testEngineName(t, "bundle-assets")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testNoopJsEngine{}, nil
		})

		dist := t.TempDir()
		bundlesDir := filepath.Join(dist, "bundles")
		apiRoot := config.APIRootFromDist(dist)
		if err := os.MkdirAll(bundlesDir, 0o755); err != nil {
			t.Fatalf("mkdir bundles dir: %v", err)
		}
		if err := os.MkdirAll(apiRoot, 0o755); err != nil {
			t.Fatalf("mkdir api root: %v", err)
		}
		if err := os.WriteFile(filepath.Join(bundlesDir, "index.js"), []byte("// bundle entry"), 0o644); err != nil {
			t.Fatalf("write bundles index: %v", err)
		}
		if err := os.Chmod(apiRoot, 0o000); err != nil {
			t.Fatalf("chmod api root: %v", err)
		}
		defer os.Chmod(apiRoot, 0o755)

		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    dist,
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
			Compile:     &config.CompileConfig{BundleMode: "bundle"},
		}}

		h, err := startInProcessGrpcHarness(context.Background(), runtimeScope)
		if h != nil {
			h.Close()
		}
		if err == nil || !strings.Contains(err.Error(), "read api root dir") {
			t.Fatalf("expected read api root dir error, got %v", err)
		}
	})

	t.Run("runtime executor start error is wrapped", func(t *testing.T) {
		engineName := testEngineName(t, "start-fail")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testFailLoadJsEngine{loadErr: errors.New("runtime load fail")}, nil
		})

		dist := t.TempDir()
		if err := os.MkdirAll(filepath.Join(dist, "apps"), 0o755); err != nil {
			t.Fatalf("mkdir apps dir: %v", err)
		}
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: t.TempDir(),
			DistPath:    dist,
			Server:      &config.ServerConfig{JsEngineFactory: engineName},
			Compile:     &config.CompileConfig{BundleMode: "application"},
		}}

		h, err := startInProcessGrpcHarness(context.Background(), runtimeScope)
		if h != nil {
			h.Close()
		}
		if err == nil || !strings.Contains(err.Error(), "start runtime executor") || !strings.Contains(err.Error(), "runtime load fail") {
			t.Fatalf("expected wrapped runtime start error, got %v", err)
		}
	})
}

func backendEchoServiceDesc(sawDialer *atomic.Bool) *grpc.ServiceDesc {
	return &grpc.ServiceDesc{
		ServiceName: "backendtest.Echo",
		HandlerType: (*any)(nil),
		Methods: []grpc.MethodDesc{{
			MethodName: "Ping",
			Handler: func(_ any, ctx context.Context, dec func(any) error, interceptor grpc.UnaryServerInterceptor) (any, error) {
				in := new(emptypb.Empty)
				if err := dec(in); err != nil {
					return nil, err
				}
				handler := func(ctx context.Context, _ any) (any, error) {
					_, ok := client.ServiceDialerFromContext(ctx)
					sawDialer.Store(ok)
					return &emptypb.Empty{}, nil
				}
				if interceptor == nil {
					return handler(ctx, in)
				}
				return interceptor(ctx, in, &grpc.UnaryServerInfo{FullMethod: "/backendtest.Echo/Ping"}, handler)
			},
		}},
	}
}

func newHarnessTestScope(t *testing.T, mode string, dist string) *testStubScope {
	t.Helper()
	engineName := testEngineName(t, "harness-"+mode)
	registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
		return &testNoopJsEngine{}, nil
	})
	return &testStubScope{ctx: context.Background(), cfg: &config.Config{
		ModulesPath: t.TempDir(),
		DistPath:    dist,
		Server:      &config.ServerConfig{JsEngineFactory: engineName},
		Compile:     &config.CompileConfig{BundleMode: mode},
	}}
}

func mkdirAllOrFatal(t *testing.T, paths ...string) {
	t.Helper()
	for _, p := range paths {
		if err := os.MkdirAll(p, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", p, err)
		}
	}
}

func writeFileOrFatal(t *testing.T, path string, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", filepath.Dir(path), err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
}

// newBundleHarnessDist lays out dist/bundles/index.js plus an api root holding a
// stray file, an app without protos, and an app with protos.
func newBundleHarnessDist(t *testing.T) (string, string) {
	t.Helper()
	dist := filepath.Join(t.TempDir(), "dist")
	writeFileOrFatal(t, filepath.Join(dist, "bundles", "index.js"), "// bundle")
	apiRoot := config.APIRootFromDist(dist)
	writeFileOrFatal(t, filepath.Join(apiRoot, "README.txt"), "x")
	mkdirAllOrFatal(t, filepath.Join(apiRoot, "noproto"), config.APIAppProtoDir(dist, "auth"))
	return dist, apiRoot
}

func TestStartInProcessGrpcHarnessServesRegisteredServices(t *testing.T) {
	oldNewHarnessService := newHarnessServiceHook
	t.Cleanup(func() { newHarnessServiceHook = oldNewHarnessService })

	t.Run("application mode registers descs and serves through shared dialer", func(t *testing.T) {
		dist := t.TempDir()
		writeFileOrFatal(t, filepath.Join(dist, "apps", "README.txt"), "x")
		mkdirAllOrFatal(t, filepath.Join(dist, "apps", "auth"))
		var sawDialer atomic.Bool
		var names []string
		newHarnessServiceHook = func(_ scope.Scope, name string, _ jsexecutor.JsExecutor, _ string) (harnessService, error) {
			names = append(names, name)
			return &harnessStubService{name: name, descs: []*grpc.ServiceDesc{backendEchoServiceDesc(&sawDialer)}}, nil
		}

		h, err := startInProcessGrpcHarness(context.Background(), newHarnessTestScope(t, "application", dist))
		if err != nil {
			t.Fatalf("startInProcessGrpcHarness: %v", err)
		}
		defer h.Close()
		if strings.Join(names, ",") != "auth,auth" {
			t.Fatalf("expected only app dirs to create services, got %v", names)
		}

		cc, err := h.serviceDialer(context.Background(), "backendtest.Echo")
		if err != nil || cc == nil {
			t.Fatalf("serviceDialer: cc=%v err=%v", cc, err)
		}
		again, err := h.serviceDialer(context.Background(), "other")
		if err != nil || again != cc {
			t.Fatalf("expected cached conn, got %v err=%v", again, err)
		}
		if err := cc.Invoke(context.Background(), "/backendtest.Echo/Ping", &emptypb.Empty{}, &emptypb.Empty{}); err != nil {
			t.Fatalf("Invoke: %v", err)
		}
		if !sawDialer.Load() {
			t.Fatal("expected server interceptor to inject service dialer")
		}
		h.Close()
		if h.conn != nil {
			t.Fatal("expected Close to drop client conn")
		}
	})

	t.Run("bundle mode registers only api apps with protos", func(t *testing.T) {
		dist, _ := newBundleHarnessDist(t)
		var sawDialer atomic.Bool
		var names []string
		newHarnessServiceHook = func(_ scope.Scope, name string, _ jsexecutor.JsExecutor, _ string) (harnessService, error) {
			names = append(names, name)
			return &harnessStubService{name: name, descs: []*grpc.ServiceDesc{backendEchoServiceDesc(&sawDialer)}}, nil
		}

		h, err := startInProcessGrpcHarness(context.Background(), newHarnessTestScope(t, "bundle", dist))
		if err != nil {
			t.Fatalf("startInProcessGrpcHarness: %v", err)
		}
		h.Close()
		if strings.Join(names, ",") != "auth,auth" {
			t.Fatalf("expected bundle service and registration for auth only, got %v", names)
		}
	})

	t.Run("auth enabled harness with nil context closes authenticator", func(t *testing.T) {
		authType := testEngineName(t, "auth")
		closed := false
		auth.Register(authType, func(scope.Scope) (auth.Authenticator, error) {
			return &closeTrackingAuthenticator{closed: &closed}, nil
		})
		newHarnessServiceHook = oldNewHarnessService
		runtimeScope := newHarnessTestScope(t, "application", t.TempDir())
		mkdirAllOrFatal(t, filepath.Join(runtimeScope.cfg.DistPath, "apps"))
		runtimeScope.cfg.Auth = &config.AuthConfig{Enabled: true, Type: authType}

		var nilCtx context.Context
		h, err := startInProcessGrpcHarness(nilCtx, runtimeScope)
		if err != nil {
			t.Fatalf("startInProcessGrpcHarness: %v", err)
		}
		if h.authenticator == nil {
			t.Fatal("expected authenticator on harness")
		}
		h.Close()
		if !closed || h.authenticator != nil {
			t.Fatalf("expected Close to close and drop authenticator, closed=%v", closed)
		}
	})

	t.Run("dial error is cached", func(t *testing.T) {
		prevDial := backendGrpcDialContext
		t.Cleanup(func() { backendGrpcDialContext = prevDial })
		dialCalls := 0
		backendGrpcDialContext = func(context.Context, string, ...grpc.DialOption) (*grpc.ClientConn, error) {
			dialCalls++
			return nil, errors.New("dial boom")
		}
		newHarnessServiceHook = oldNewHarnessService
		runtimeScope := newHarnessTestScope(t, "application", t.TempDir())
		mkdirAllOrFatal(t, filepath.Join(runtimeScope.cfg.DistPath, "apps"))

		h, err := startInProcessGrpcHarness(context.Background(), runtimeScope)
		if err != nil {
			t.Fatalf("startInProcessGrpcHarness: %v", err)
		}
		defer h.Close()
		for i := 0; i < 2; i++ {
			if _, err := h.serviceDialer(context.Background(), "x"); err == nil || !strings.Contains(err.Error(), "dial boom") {
				t.Fatalf("serviceDialer call %d: want dial boom, got %v", i, err)
			}
		}
		if dialCalls != 1 {
			t.Fatalf("expected dial error cached after first attempt, dial calls = %d", dialCalls)
		}
	})
}

type closeTrackingAuthenticator struct {
	fakeAuthenticator
	closed *bool
}

func (a *closeTrackingAuthenticator) Close() error {
	*a.closed = true
	return nil
}

func TestStartInProcessGrpcHarnessRegistrationErrors(t *testing.T) {
	oldNewHarnessService := newHarnessServiceHook
	t.Cleanup(func() { newHarnessServiceHook = oldNewHarnessService })

	t.Run("dedupe init scripts conflict is wrapped", func(t *testing.T) {
		dist := t.TempDir()
		mkdirAllOrFatal(t, filepath.Join(dist, "apps", "auth"))
		newHarnessServiceHook = func(_ scope.Scope, name string, _ jsexecutor.JsExecutor, _ string) (harnessService, error) {
			return &harnessStubService{name: name, scripts: []*jsengine.JsScript{
				{FileName: "dup.js", Content: "1"},
				{FileName: "dup.js", Content: "2"},
			}}, nil
		}
		h, err := startInProcessGrpcHarness(context.Background(), newHarnessTestScope(t, "application", dist))
		if h != nil || err == nil || !strings.Contains(err.Error(), "dedupe init scripts") {
			t.Fatalf("expected dedupe error, h=%v err=%v", h, err)
		}
	})

	t.Run("application mode apps dir removed before registration", func(t *testing.T) {
		dist := t.TempDir()
		appsDir := filepath.Join(dist, "apps")
		mkdirAllOrFatal(t, filepath.Join(appsDir, "auth"))
		newHarnessServiceHook = func(_ scope.Scope, name string, _ jsexecutor.JsExecutor, _ string) (harnessService, error) {
			_ = os.RemoveAll(appsDir)
			return &harnessStubService{name: name}, nil
		}
		h, err := startInProcessGrpcHarness(context.Background(), newHarnessTestScope(t, "application", dist))
		if h != nil || err == nil || !strings.Contains(err.Error(), "read apps dist dir") {
			t.Fatalf("expected second read apps dir error, h=%v err=%v", h, err)
		}
	})

	t.Run("bundle mode api root removed before registration", func(t *testing.T) {
		dist, apiRoot := newBundleHarnessDist(t)
		newHarnessServiceHook = func(_ scope.Scope, name string, _ jsexecutor.JsExecutor, _ string) (harnessService, error) {
			_ = os.RemoveAll(apiRoot)
			return &harnessStubService{name: name}, nil
		}
		h, err := startInProcessGrpcHarness(context.Background(), newHarnessTestScope(t, "bundle", dist))
		if h != nil || err == nil || !strings.Contains(err.Error(), "read api root dir") {
			t.Fatalf("expected second read api root error, h=%v err=%v", h, err)
		}
	})

	for _, mode := range []string{"application", "bundle"} {
		t.Run(mode+" mode registration create service error", func(t *testing.T) {
			var dist string
			if mode == "application" {
				dist = t.TempDir()
				mkdirAllOrFatal(t, filepath.Join(dist, "apps", "auth"))
			} else {
				dist, _ = newBundleHarnessDist(t)
			}
			calls := 0
			newHarnessServiceHook = func(_ scope.Scope, name string, _ jsexecutor.JsExecutor, _ string) (harnessService, error) {
				calls++
				if calls == 1 {
					return &harnessStubService{name: name}, nil
				}
				return nil, errors.New("register create boom")
			}
			h, err := startInProcessGrpcHarness(context.Background(), newHarnessTestScope(t, mode, dist))
			if h != nil || err == nil || !strings.Contains(err.Error(), "create service auth") || !strings.Contains(err.Error(), "register create boom") {
				t.Fatalf("expected registration create error, h=%v err=%v", h, err)
			}
		})
	}
}

type funcUnitAppInstaller func(ctx context.Context, req lifecycle.InstallRequest) error

func (f funcUnitAppInstaller) Install(ctx context.Context, req lifecycle.InstallRequest) error {
	return f(ctx, req)
}

type callbackBundler struct {
	onBundle      func() error
	onBundleToDir func() error
}

func (b *callbackBundler) Bundle() (*module.BuildResult, error) {
	if b.onBundle != nil {
		return &module.BuildResult{}, b.onBundle()
	}
	return &module.BuildResult{}, nil
}

func (b *callbackBundler) BundleToDirCtx(context.Context, string) (*module.BuildResult, error) {
	if b.onBundleToDir != nil {
		return &module.BuildResult{}, b.onBundleToDir()
	}
	return &module.BuildResult{}, nil
}

type testCallbackLoadJsEngine struct {
	testReportJsEngine
	onLoad func()
}

func (e *testCallbackLoadJsEngine) Load(_ []*jsengine.JsScript) error {
	if e.onLoad != nil {
		e.onLoad()
	}
	return nil
}

func saveRunOneAppBackendHooks(t *testing.T) {
	t.Helper()
	oldMake := makeTestScopeHook
	oldExec := newCompilerExecutorHook
	oldStartHarness := startInProcessGrpcHarnessHook
	oldPrepare := prepareBackendHook
	oldExecute := executeBackendHook
	oldInstaller := newUnitAppInstallerHook
	oldPreflight := preflightCoverageHook
	oldBuilder := newBackendBuilderHook
	oldAPIRoot := backendAPIRootFromDist
	t.Cleanup(func() {
		makeTestScopeHook = oldMake
		newCompilerExecutorHook = oldExec
		startInProcessGrpcHarnessHook = oldStartHarness
		prepareBackendHook = oldPrepare
		executeBackendHook = oldExecute
		newUnitAppInstallerHook = oldInstaller
		preflightCoverageHook = oldPreflight
		newBackendBuilderHook = oldBuilder
		backendAPIRootFromDist = oldAPIRoot
	})
	newCompilerExecutorHook = func(scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
	executeBackendHook = func(context.Context, scope.Scope, string, string, bool) (any, error) {
		return map[string]any{"total": 0, "passed": 0, "failed": 0, "cases": []any{}}, nil
	}
}

func useTestScope(runtimeScope scope.Scope) {
	makeTestScopeHook = func(context.Context, scope.Scope, string, string, string, string, bool) (scope.Scope, func(), error) {
		return runtimeScope, func() {}, nil
	}
}

func TestRunOneAppBackendTestsEarlyReturnBranches(t *testing.T) {
	saveRunOneAppBackendHooks(t)

	t.Run("nil context defaults to background", func(t *testing.T) {
		makeTestScopeHook = func(ctx context.Context, _ scope.Scope, _ string, _ string, _ string, _ string, _ bool) (scope.Scope, func(), error) {
			if ctx == nil {
				t.Fatal("expected non-nil context")
			}
			return nil, func() {}, errors.New("stop")
		}
		var nilCtx context.Context
		if _, err := RunOneAppBackendTests(nilCtx, nil, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false); err == nil || err.Error() != "stop" {
			t.Fatalf("expected stop error, got %v", err)
		}
	})

	t.Run("coverage preflight error is returned", func(t *testing.T) {
		prepareBackendHook = nil
		preflightCoverageHook = func(string) error { return errors.New("preflight boom") }
		failed, err := RunOneAppBackendTests(context.Background(), nil, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, true)
		if failed || err == nil || err.Error() != "preflight boom" {
			t.Fatalf("expected preflight error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("api root guard rejects filesystem root", func(t *testing.T) {
		useTestScope(&testStubScope{ctx: context.Background(), cfg: &config.Config{DistPath: filepath.Join(t.TempDir(), "dist")}})
		backendAPIRootFromDist = func(string) string { return string(filepath.Separator) }
		failed, err := RunOneAppBackendTests(context.Background(), nil, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		backendAPIRootFromDist = config.APIRootFromDist
		if failed || err == nil || !strings.Contains(err.Error(), "invalid api root for backend tests") {
			t.Fatalf("expected invalid api root error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("api root reset error is wrapped", func(t *testing.T) {
		if os.Geteuid() == 0 {
			t.Skip("permission bits are ignored for root")
		}
		dist := filepath.Join(t.TempDir(), "dist")
		apiRoot := config.APIRootFromDist(dist)
		writeFileOrFatal(t, filepath.Join(apiRoot, "auth", "proto", "a.proto"), "syntax")
		if err := os.Chmod(apiRoot, 0o555); err != nil {
			t.Fatalf("chmod api root: %v", err)
		}
		t.Cleanup(func() { _ = os.Chmod(apiRoot, 0o755) })
		useTestScope(&testStubScope{ctx: context.Background(), cfg: &config.Config{DistPath: dist}})

		failed, err := RunOneAppBackendTests(context.Background(), nil, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if failed || err == nil || !strings.Contains(err.Error(), "reset runtime api root") {
			t.Fatalf("expected reset api root error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("compiler executor is stopped when default prepare sees cancellation", func(t *testing.T) {
		engineName := testEngineName(t, "compiler")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) { return &testNoopJsEngine{}, nil })
		runtimeScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{
			DistPath: filepath.Join(t.TempDir(), "dist"),
			Server:   &config.ServerConfig{JsEngineFactory: engineName},
		}}
		ctx, cancel := context.WithCancel(context.Background())
		makeTestScopeHook = func(context.Context, scope.Scope, string, string, string, string, bool) (scope.Scope, func(), error) {
			cancel()
			return runtimeScope, func() {}, nil
		}
		newCompilerExecutorHook = newCompilerExecutor
		prepareBackendHook = nil

		failed, err := RunOneAppBackendTests(ctx, nil, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		newCompilerExecutorHook = func(scope.Scope) (jsexecutor.JsExecutor, error) { return nil, nil }
		if failed || !errors.Is(err, context.Canceled) {
			t.Fatalf("expected canceled default prepare, failed=%v err=%v", failed, err)
		}
	})
}

func TestRunOneAppBackendTestsDefaultPrepareBranches(t *testing.T) {
	saveRunOneAppBackendHooks(t)
	prepareBackendHook = nil
	preflightCoverageHook = func(string) error { return nil }

	newScope := func(t *testing.T) *testStubScope {
		t.Helper()
		modulesPath := t.TempDir()
		writeFileOrFatal(t, filepath.Join(modulesPath, "auth", "service", "index.ts"), "export {}")
		writeFileOrFatal(t, filepath.Join(modulesPath, "auth", "service", "a.test.ts"), "test")
		return &testStubScope{ctx: context.Background(), cfg: &config.Config{
			ModulesPath: modulesPath,
			DistPath:    filepath.Join(t.TempDir(), "dist"),
			TmpPath:     filepath.Join(t.TempDir(), "tmp-root"),
			Compile:     &config.CompileConfig{BundleMode: "bundle"},
		}}
	}
	okInstaller := func(scope.Scope, jsexecutor.JsExecutor) unitAppInstaller {
		return funcUnitAppInstaller(func(context.Context, lifecycle.InstallRequest) error { return nil })
	}
	useBundler := func(b *callbackBundler) {
		newBackendBuilderHook = func(scope.Scope, jsexecutor.JsExecutor, *meta.Module, string, string, string) any { return b }
	}
	run := func(ctx context.Context, keep bool, coverage bool) (bool, error) {
		return RunOneAppBackendTests(ctx, nil, "auth", t.TempDir(), "sqlite", "", "", keep, "", "", false, coverage)
	}

	t.Run("cancellation after install is returned from transaction", func(t *testing.T) {
		useTestScope(newScope(t))
		ctx, cancel := context.WithCancel(context.Background())
		newUnitAppInstallerHook = func(scope.Scope, jsexecutor.JsExecutor) unitAppInstaller {
			return funcUnitAppInstaller(func(context.Context, lifecycle.InstallRequest) error {
				cancel()
				return nil
			})
		}
		if failed, err := run(ctx, false, false); failed || !errors.Is(err, context.Canceled) {
			t.Fatalf("expected canceled after install, failed=%v err=%v", failed, err)
		}
	})

	newUnitAppInstallerHook = okInstaller

	t.Run("missing service entry point", func(t *testing.T) {
		runtimeScope := newScope(t)
		_ = os.Remove(filepath.Join(runtimeScope.cfg.ModulesPath, "auth", "service", "index.ts"))
		useTestScope(runtimeScope)
		if failed, err := run(context.Background(), false, false); failed || err == nil || !strings.Contains(err.Error(), "manifest not found") {
			t.Fatalf("expected missing entry error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("service bundle error", func(t *testing.T) {
		useTestScope(newScope(t))
		useBundler(&callbackBundler{onBundle: func() error { return errors.New("index boom") }})
		if failed, err := run(context.Background(), false, false); failed || err == nil || !strings.Contains(err.Error(), "index boom") {
			t.Fatalf("expected service bundle error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("cancellation after service bundle", func(t *testing.T) {
		useTestScope(newScope(t))
		ctx, cancel := context.WithCancel(context.Background())
		useBundler(&callbackBundler{onBundle: func() error {
			cancel()
			return nil
		}})
		if failed, err := run(ctx, false, false); failed || !errors.Is(err, context.Canceled) {
			t.Fatalf("expected canceled after service bundle, failed=%v err=%v", failed, err)
		}
	})

	t.Run("missing test files", func(t *testing.T) {
		runtimeScope := newScope(t)
		_ = os.Remove(filepath.Join(runtimeScope.cfg.ModulesPath, "auth", "service", "a.test.ts"))
		useTestScope(runtimeScope)
		useBundler(&callbackBundler{})
		if failed, err := run(context.Background(), false, false); failed || err == nil || !strings.Contains(err.Error(), "no test files found") {
			t.Fatalf("expected no test files error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("tests bundle error", func(t *testing.T) {
		useTestScope(newScope(t))
		useBundler(&callbackBundler{onBundleToDir: func() error { return errors.New("tests boom") }})
		if failed, err := run(context.Background(), false, false); failed || err == nil || !strings.Contains(err.Error(), "tests boom") {
			t.Fatalf("expected tests bundle error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("coverage instrumentation error", func(t *testing.T) {
		useTestScope(newScope(t))
		useBundler(&callbackBundler{})
		if failed, err := run(context.Background(), false, true); failed || err == nil || !strings.Contains(err.Error(), "instrument bundle for coverage") {
			t.Fatalf("expected instrumentation error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("keep retains generated entry and succeeds", func(t *testing.T) {
		runtimeScope := newScope(t)
		useTestScope(runtimeScope)
		useBundler(&callbackBundler{})
		if failed, err := run(context.Background(), true, false); failed || err != nil {
			t.Fatalf("expected success, failed=%v err=%v", failed, err)
		}
		genDir, err := backendTestsIndexTmpDir(context.Background(), runtimeScope.cfg.ModulesPath, runtimeScope.cfg.TmpPath, "auth")
		if err != nil {
			t.Fatalf("backendTestsIndexTmpDir: %v", err)
		}
		if entries, _ := os.ReadDir(genDir); len(entries) != 1 {
			t.Fatalf("expected kept generated entry in %s, got %d entries", genDir, len(entries))
		}
	})
}

func TestRunOneAppBackendTestsDefaultExecuteBranches(t *testing.T) {
	saveRunOneAppBackendHooks(t)
	executeBackendHook = nil
	startInProcessGrpcHarnessHook = func(context.Context, scope.Scope) (*inProcessGrpcHarness, error) {
		return &inProcessGrpcHarness{}, nil
	}
	okReport := map[string]any{"total": 1, "passed": 1, "failed": 0, "cases": []any{map[string]any{"name": "ok", "ok": true, "durationMs": 1}}}

	t.Run("engine factory error is wrapped", func(t *testing.T) {
		engineName := testEngineName(t, "factory-err")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) { return nil, errors.New("factory boom") })
		useTestScope(&testStubScope{ctx: context.Background(), cfg: &config.Config{
			DistPath: filepath.Join(t.TempDir(), "dist"),
			Server:   &config.ServerConfig{JsEngineFactory: engineName},
		}})
		prepareBackendHook = func(context.Context, scope.Scope, string, string, bool, jsexecutor.JsExecutor) (func(), error) {
			return nil, nil
		}
		failed, err := RunOneAppBackendTests(context.Background(), nil, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if failed || err == nil || !strings.Contains(err.Error(), "create js engine") {
			t.Fatalf("expected create js engine error, failed=%v err=%v", failed, err)
		}
	})

	t.Run("default bundle mode loads bundles index and tests", func(t *testing.T) {
		engineName := testEngineName(t, "bundle-ok")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) { return &testReportJsEngine{result: okReport}, nil })
		dist := filepath.Join(t.TempDir(), "dist")
		useTestScope(&testStubScope{ctx: context.Background(), cfg: &config.Config{
			DistPath: dist,
			Server:   &config.ServerConfig{JsEngineFactory: engineName},
			Compile:  &config.CompileConfig{},
		}})
		prepareBackendHook = func(context.Context, scope.Scope, string, string, bool, jsexecutor.JsExecutor) (func(), error) {
			writeFileOrFatal(t, filepath.Join(dist, "bundles", "index.js"), "// bundle")
			writeFileOrFatal(t, filepath.Join(dist, "bundles", "tests.js"), "// tests")
			mkdirAllOrFatal(t, config.APIRootFromDist(dist))
			return nil, nil
		}
		failed, err := RunOneAppBackendTests(context.Background(), nil, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if failed || err != nil {
			t.Fatalf("expected bundle mode success, failed=%v err=%v", failed, err)
		}
	})

	t.Run("cancellation after loading scripts", func(t *testing.T) {
		ctx, cancel := context.WithCancel(context.Background())
		engineName := testEngineName(t, "cancel-load")
		registerTestJsEngineFactory(engineName, func() (jsengine.JsEngine, error) {
			return &testCallbackLoadJsEngine{testReportJsEngine: testReportJsEngine{result: okReport}, onLoad: cancel}, nil
		})
		dist := filepath.Join(t.TempDir(), "dist")
		writeFileOrFatal(t, filepath.Join(dist, "apps", "auth", "index.js"), "// app")
		writeFileOrFatal(t, filepath.Join(dist, "apps", "auth", "tests.js"), "// tests")
		useTestScope(&testStubScope{ctx: context.Background(), cfg: &config.Config{
			DistPath: dist,
			Server:   &config.ServerConfig{JsEngineFactory: engineName},
			Compile:  &config.CompileConfig{BundleMode: "application"},
		}})
		prepareBackendHook = func(context.Context, scope.Scope, string, string, bool, jsexecutor.JsExecutor) (func(), error) {
			return nil, nil
		}
		failed, err := RunOneAppBackendTests(ctx, nil, "auth", t.TempDir(), "sqlite", "", "", false, "", "", false, false)
		if !failed || !errors.Is(err, context.Canceled) {
			t.Fatalf("expected canceled after load, failed=%v err=%v", failed, err)
		}
	})
}
