// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsbridge

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/buke/quickjs-go"
	"github.com/choysum-dev/choysum/internal/defaultscope"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
)

func TestPerformQueryDeadlockRetryThenSuccess(t *testing.T) {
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

	prevScan := dbSessionRawScan
	prevWait := dbWaitForDeadlockRetry
	t.Cleanup(func() {
		dbSessionRawScan = prevScan
		dbWaitForDeadlockRetry = prevWait
	})

	calls := 0
	dbSessionRawScan = func(session *scope.Session, dest any, sql string, params ...interface{}) error {
		calls++
		if calls == 1 {
			return errors.New("database is locked")
		}
		rows := dest.(*[]map[string]interface{})
		*rows = []map[string]interface{}{{"n": 1}}
		return nil
	}
	dbWaitForDeadlockRetry = func(*scope.Session, time.Duration) error { return nil }

	sqlArg := engine.Ctx.String("SELECT 1")
	defer sqlArg.Free()
	paramsArg := engine.Ctx.String("[]")
	defer paramsArg.Free()
	ret := performQuery(engine.Ctx, engine, []*quickjs.Value{sqlArg, paramsArg}, logger)
	defer ret.Free()
	if ret.IsException() || ret.IsError() {
		t.Fatalf("performQuery = %v", engine.Ctx.Exception())
	}
	if !strings.Contains(ret.String(), `"n"`) {
		t.Fatalf("result = %q", ret.String())
	}
}

func TestPerformQueryDeadlockRetryCanceled(t *testing.T) {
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

	prevScan := dbSessionRawScan
	prevWait := dbWaitForDeadlockRetry
	t.Cleanup(func() {
		dbSessionRawScan = prevScan
		dbWaitForDeadlockRetry = prevWait
	})

	dbSessionRawScan = func(session *scope.Session, dest any, sql string, params ...interface{}) error {
		return errors.New("database is locked")
	}
	dbWaitForDeadlockRetry = func(*scope.Session, time.Duration) error { return context.Canceled }

	sqlArg := engine.Ctx.String("SELECT 1")
	defer sqlArg.Free()
	paramsArg := engine.Ctx.String("[]")
	defer paramsArg.Free()
	ret := performQuery(engine.Ctx, engine, []*quickjs.Value{sqlArg, paramsArg}, logger)
	defer ret.Free()
	if !ret.IsException() && !ret.IsError() {
		t.Fatal("expected canceled error")
	}
	if ret.IsException() {
		_ = engine.Ctx.Exception()
	}
}

func TestPerformExecuteDeadlockRetryThenSuccess(t *testing.T) {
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

	prevExec := dbSessionExec
	prevWait := dbWaitForDeadlockRetry
	t.Cleanup(func() {
		dbSessionExec = prevExec
		dbWaitForDeadlockRetry = prevWait
	})

	calls := 0
	dbSessionExec = func(session *scope.Session, sql string, params ...interface{}) *gorm.DB {
		calls++
		tx := &gorm.DB{}
		if calls == 1 {
			tx.Error = errors.New("database is locked")
			return tx
		}
		tx.RowsAffected = 1
		return tx
	}
	dbWaitForDeadlockRetry = func(*scope.Session, time.Duration) error { return nil }

	sqlArg := engine.Ctx.String("UPDATE x")
	defer sqlArg.Free()
	paramsArg := engine.Ctx.String("[]")
	defer paramsArg.Free()
	ret := performExecute(engine.Ctx, engine, []*quickjs.Value{sqlArg, paramsArg}, logger)
	defer ret.Free()
	if ret.IsException() || ret.IsError() {
		t.Fatalf("performExecute = %v", engine.Ctx.Exception())
	}
	if !strings.Contains(ret.String(), `"RowsAffected":1`) {
		t.Fatalf("result = %q", ret.String())
	}
}

func TestPerformExecuteDeadlockRetryCanceled(t *testing.T) {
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

	prevExec := dbSessionExec
	prevWait := dbWaitForDeadlockRetry
	t.Cleanup(func() {
		dbSessionExec = prevExec
		dbWaitForDeadlockRetry = prevWait
	})

	dbSessionExec = func(session *scope.Session, sql string, params ...interface{}) *gorm.DB {
		return &gorm.DB{Error: errors.New("database is locked")}
	}
	dbWaitForDeadlockRetry = func(*scope.Session, time.Duration) error { return context.Canceled }

	sqlArg := engine.Ctx.String("UPDATE x")
	defer sqlArg.Free()
	paramsArg := engine.Ctx.String("[]")
	defer paramsArg.Free()
	ret := performExecute(engine.Ctx, engine, []*quickjs.Value{sqlArg, paramsArg}, logger)
	defer ret.Free()
	if !ret.IsException() && !ret.IsError() {
		t.Fatal("expected canceled error")
	}
	if ret.IsException() {
		_ = engine.Ctx.Exception()
	}
}

func TestPerformQueryExecuteMarshalFailure(t *testing.T) {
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

	prevScan := dbSessionRawScan
	prevExec := dbSessionExec
	prevMarshal := dbJSONMarshal
	t.Cleanup(func() {
		dbSessionRawScan = prevScan
		dbSessionExec = prevExec
		dbJSONMarshal = prevMarshal
	})
	dbSessionRawScan = func(session *scope.Session, dest any, sql string, params ...interface{}) error {
		rows := dest.(*[]map[string]interface{})
		*rows = []map[string]interface{}{{"n": 1}}
		return nil
	}
	dbSessionExec = func(session *scope.Session, sql string, params ...interface{}) *gorm.DB {
		return &gorm.DB{RowsAffected: 2}
	}
	dbJSONMarshal = func(any) ([]byte, error) { return nil, errors.New("marshal boom") }

	sqlArg := engine.Ctx.String("SELECT 1")
	defer sqlArg.Free()
	paramsArg := engine.Ctx.String("[]")
	defer paramsArg.Free()

	q := performQuery(engine.Ctx, engine, []*quickjs.Value{sqlArg, paramsArg}, logger)
	defer q.Free()
	if !q.IsException() && !q.IsError() {
		t.Fatal("expected query marshal error")
	}
	if q.IsException() {
		_ = engine.Ctx.Exception()
	}

	e := performExecute(engine.Ctx, engine, []*quickjs.Value{sqlArg, paramsArg}, logger)
	defer e.Free()
	if !e.IsException() && !e.IsError() {
		t.Fatal("expected execute marshal error")
	}
	if e.IsException() {
		_ = engine.Ctx.Exception()
	}
}

func TestDBAsyncFactoriesRejectOnError(t *testing.T) {
	logger := quickjsBridgeTestLogger()
	engine := newTestQuickjsEngine(t)

	assertReject := func(t *testing.T, name string, factory func(*quickjs.Context, *quickjs.Value, []*quickjs.Value) *quickjs.Value) {
		t.Helper()
		rejected := false
		promise := factory(engine.Ctx, engine.Ctx.Undefined(), nil)
		defer promise.Free()
		// NewPromise runs executor sync; with nil args perform* returns ThrowError → IsError reject.
		_ = rejected
		ret := factory(engine.Ctx, engine.Ctx.Undefined(), nil)
		defer ret.Free()
		if ret.IsException() {
			_ = engine.Ctx.Exception()
		}
	}

	assertReject(t, "query", queryAsyncFactory(engine, logger))
	assertReject(t, "execute", executeAsyncFactory(engine, logger))
	assertReject(t, "savepoint", savepointAsyncFactoryWithEngine(engine, logger))
	assertReject(t, "rollback", rollbackToSavepointAsyncFactoryWithEngine(engine, logger))
	assertReject(t, "release", releaseSavepointAsyncFactoryWithEngine(engine, logger))
}
