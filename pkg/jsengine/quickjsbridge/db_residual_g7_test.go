// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsbridge

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/buke/quickjs-go"
	"github.com/choysum-dev/choysum/internal/defaultscope"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestSavepointMissingNameArgs(t *testing.T) {
	logger := quickjsBridgeTestLogger()
	engine := newTestQuickjsEngine(t)

	assertException := func(t *testing.T, ret *quickjs.Value, substr string) {
		t.Helper()
		defer ret.Free()
		if !ret.IsException() && !ret.IsError() {
			t.Fatalf("expected exception/error containing %q", substr)
		}
		if ret.IsException() {
			err := engine.Ctx.Exception()
			if err == nil || !strings.Contains(err.Error(), substr) {
				t.Fatalf("exception = %v, want %q", err, substr)
			}
			return
		}
		if msg := ret.String(); !strings.Contains(msg, substr) {
			t.Fatalf("error value = %q, want %q", msg, substr)
		}
	}

	assertException(t, performSavepoint(engine.Ctx, engine, nil, logger), "savepoint requires a name")
	assertException(t, performRollbackToSavepoint(engine.Ctx, engine, nil, logger), "rollbackToSavepoint requires a name")
	assertException(t, performReleaseSavepoint(engine.Ctx, engine, nil, logger), "releaseSavepoint requires a name")
}

func TestPerformExecuteNormalizeErrorAndWaitTimer(t *testing.T) {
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

	sqlArg := engine.Ctx.String("SELECT 1")
	defer sqlArg.Free()
	badBigInt := engine.Ctx.String(`[{"$bigint":"nope"}]`)
	defer badBigInt.Free()

	ret := performExecute(engine.Ctx, engine, []*quickjs.Value{sqlArg, badBigInt}, logger)
	defer ret.Free()
	if !ret.IsException() && !ret.IsError() {
		t.Fatal("expected normalize error from performExecute")
	}
	if ret.IsException() {
		err := engine.Ctx.Exception()
		if err == nil || !strings.Contains(err.Error(), "invalid syntax") {
			t.Fatalf("exception = %v", err)
		}
	} else if !strings.Contains(ret.String(), "invalid syntax") {
		t.Fatalf("error = %q", ret.String())
	}

	sess := &scope.Session{DB: runtimeScope.Session().WithContext(context.Background())}
	if err := waitForDeadlockRetry(sess, time.Millisecond); err != nil {
		t.Fatalf("timer wait: %v", err)
	}
}
