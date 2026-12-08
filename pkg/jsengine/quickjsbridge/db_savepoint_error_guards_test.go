// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsbridge

import (
	"context"
	"io"
	"log/slog"
	"strings"
	"testing"

	"github.com/buke/quickjs-go"
	"github.com/choysum-dev/choysum/internal/defaultscope"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type nilDBScope struct {
	ctx context.Context
}

func (s *nilDBScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *nilDBScope) Session() *scope.Session               { return &scope.Session{} }
func (s *nilDBScope) Transactor() scope.Transactor          { return nil }
func (s *nilDBScope) WithContext(ctx context.Context) scope.Scope {
	return &nilDBScope{ctx: ctx}
}
func (s *nilDBScope) Context() context.Context {
	if s.ctx != nil {
		return s.ctx
	}
	return context.Background()
}
func (s *nilDBScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func assertQuickjsException(t *testing.T, engineCtxException func() error, ret *quickjs.Value, substr string) {
	t.Helper()
	defer ret.Free()
	if !ret.IsException() && !ret.IsError() {
		t.Fatalf("expected exception/error containing %q", substr)
	}
	var msg string
	if ret.IsException() {
		err := engineCtxException()
		if err != nil {
			msg = err.Error()
		}
	} else {
		msg = ret.String()
	}
	if substr != "" && !strings.Contains(strings.ToLower(msg), strings.ToLower(substr)) {
		t.Fatalf("error = %q, want substring %q", msg, substr)
	}
}

func TestPerformSavepointAndRollbackRejectUnavailableSession(t *testing.T) {
	logger := quickjsBridgeTestLogger()
	engine := newTestQuickjsEngine(t)
	restore := engine.SwapExecContext(scope.ContextWithScope(context.Background(), &nilDBScope{}))
	defer restore()

	name := engine.Ctx.String("sp_nil_db")
	defer name.Free()
	// ReleaseSavepoint logs Dialector.Name on failure; nil DB panics there — covered via closed-DB test.
	assertQuickjsException(t, engine.Ctx.Exception, performSavepoint(engine.Ctx, engine, []*quickjs.Value{name}, logger), "session")
	assertQuickjsException(t, engine.Ctx.Exception, performRollbackToSavepoint(engine.Ctx, engine, []*quickjs.Value{name}, logger), "session")
}

func TestPerformReleaseAndRollbackAfterClosedDB(t *testing.T) {
	logger := quickjsBridgeTestLogger()
	engine := newTestQuickjsEngine(t)
	runtimeScope := defaultscope.NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(quickjsBridgeTestConfig(t)), logger)
	sqlDB, err := runtimeScope.Session().DB.DB()
	if err != nil {
		t.Fatalf("sql DB: %v", err)
	}
	restore := engine.SwapExecContext(scope.ContextWithScope(context.Background(), runtimeScope))
	defer restore()

	name := engine.Ctx.String("sp_then_close")
	defer name.Free()
	created := performSavepoint(engine.Ctx, engine, []*quickjs.Value{name}, logger)
	defer created.Free()
	if !created.IsString() {
		t.Fatalf("expected savepoint create to succeed before close")
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close sql DB: %v", err)
	}
	assertQuickjsException(t, engine.Ctx.Exception, performReleaseSavepoint(engine.Ctx, engine, []*quickjs.Value{name}, logger), "database is closed")
}

func TestPerformQueryExecuteSurfaceSQLErrors(t *testing.T) {
	logger := quickjsBridgeTestLogger()
	engine := newTestQuickjsEngine(t)
	runtimeScope := defaultscope.NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(quickjsBridgeTestConfig(t)), logger)
	sqlDB, err := runtimeScope.Session().DB.DB()
	if err != nil {
		t.Fatalf("sql DB: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	restore := engine.SwapExecContext(scope.ContextWithScope(context.Background(), runtimeScope))
	defer restore()

	sqlArg := engine.Ctx.String("SELECT * FROM definitely_missing_cov_table")
	defer sqlArg.Free()
	params := engine.Ctx.String("[]")
	defer params.Free()

	assertQuickjsException(t, engine.Ctx.Exception, performQuery(engine.Ctx, engine, []*quickjs.Value{sqlArg, params}, logger), "no such table")
	assertQuickjsException(t, engine.Ctx.Exception, performExecute(engine.Ctx, engine, []*quickjs.Value{sqlArg, params}, logger), "no such table")
}
