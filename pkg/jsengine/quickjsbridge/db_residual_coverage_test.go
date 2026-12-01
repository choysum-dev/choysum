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
)

func TestNormalizeDBParamsMarkerErrors(t *testing.T) {
	if _, err := normalizeDBParams([]interface{}{map[string]interface{}{"$bigint": "not-int"}}); err == nil {
		t.Fatal("expected $bigint parse error")
	}
	if _, err := normalizeDBParams([]interface{}{map[string]interface{}{"$bigdecimal": "not-decimal"}}); err == nil {
		t.Fatal("expected $bigdecimal parse error")
	}
}

func TestDecodeBase64DBParamWhitespaceAndEmpty(t *testing.T) {
	got, err := decodeBase64DBParam("")
	if err != nil || len(got) != 0 {
		t.Fatalf("empty = %v %v", got, err)
	}
	got, err = decodeBase64DBParam(" \n\t ")
	if err != nil || len(got) != 0 {
		t.Fatalf("whitespace-only = %v %v", got, err)
	}
	got, err = decodeBase64DBParam(" aGVsbG8= \n")
	if err != nil || string(got) != "hello" {
		t.Fatalf("spaced base64 = %q %v", got, err)
	}
}

func TestIsDeadlockErrDialects(t *testing.T) {
	cases := []struct {
		dialect string
		msg     string
		want    bool
	}{
		{"postgres", "ERROR: deadlock detected", true},
		{"postgresql", "sqlstate 40P01", true},
		{"mysql", "Error 1213: Deadlock found", true},
		{"mariadb", "errno 1213", true},
		{"mysql", "SQLSTATE 40001 deadlock", true},
		{"sqlite", "database is locked", true},
		{"sqlite3", "database is busy", true},
		{"sqlite", "locking protocol", true},
		{"oracle", "deadlock detected", true},
		{"oracle", "something else", false},
		{"mysql", "syntax error", false},
	}
	for _, tc := range cases {
		got := isDeadlockErr(errors.New(tc.msg), tc.dialect)
		if got != tc.want {
			t.Fatalf("isDeadlockErr(%q, %q)=%v want %v", tc.msg, tc.dialect, got, tc.want)
		}
	}
	if isDeadlockErr(nil, "sqlite") {
		t.Fatal("nil err must be false")
	}
}

func TestDeadlockRetryHelpers(t *testing.T) {
	if maxDeadlockRetriesForDialect("sqlite") != 8 || maxDeadlockRetriesForDialect("sqlite3") != 8 {
		t.Fatal("sqlite retries")
	}
	if maxDeadlockRetriesForDialect("postgres") != 3 {
		t.Fatal("default retries")
	}

	if got := deadlockRetrySleep("postgres", 0); got != 80*time.Millisecond {
		t.Fatalf("postgres sleep0 = %v", got)
	}
	if got := deadlockRetrySleep("sqlite", 1); got != 300*time.Millisecond {
		t.Fatalf("sqlite sleep1 = %v", got)
	}

	if err := waitForDeadlockRetry(nil, 0); err != nil {
		t.Fatalf("sleep<=0: %v", err)
	}
	if err := waitForDeadlockRetry(nil, time.Millisecond); err != nil {
		t.Fatalf("nil session sleep: %v", err)
	}

	logger := quickjsBridgeTestLogger()
	runtimeScope := defaultscope.NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(quickjsBridgeTestConfig(t)), logger)
	sqlDB, err := runtimeScope.Session().DB.DB()
	if err != nil {
		t.Fatalf("sql DB: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	sess := &scope.Session{DB: runtimeScope.Session().WithContext(canceled)}
	if err := waitForDeadlockRetry(sess, 50*time.Millisecond); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled wait = %v", err)
	}
	if err := waitForDeadlockRetry(sess, time.Millisecond); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled wait short = %v, want context.Canceled", err)
	}
}

func TestPerformQueryExecuteArgAndSessionErrors(t *testing.T) {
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

	assertException(t, performQuery(engine.Ctx, engine, nil, logger), "need 2 args")
	assertException(t, performExecute(engine.Ctx, engine, nil, logger), "need 2 args")

	sqlArg := engine.Ctx.String("SELECT 1")
	defer sqlArg.Free()
	paramsArg := engine.Ctx.String("[]")
	defer paramsArg.Free()
	assertException(t, performQuery(engine.Ctx, engine, []*quickjs.Value{sqlArg, paramsArg}, logger), "missing db session")
	assertException(t, performExecute(engine.Ctx, engine, []*quickjs.Value{sqlArg, paramsArg}, logger), "missing db session")
	spArg := engine.Ctx.String("sp")
	defer spArg.Free()
	assertException(t, performSavepoint(engine.Ctx, engine, []*quickjs.Value{spArg}, logger), "missing db session")
	assertException(t, performRollbackToSavepoint(engine.Ctx, engine, []*quickjs.Value{spArg}, logger), "missing db session")
	assertException(t, performReleaseSavepoint(engine.Ctx, engine, []*quickjs.Value{spArg}, logger), "missing db session")

	runtimeScope := defaultscope.NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(quickjsBridgeTestConfig(t)), logger)
	sqlDB, err := runtimeScope.Session().DB.DB()
	if err != nil {
		t.Fatalf("sql DB: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	restore := engine.SwapExecContext(scope.ContextWithScope(context.Background(), runtimeScope))
	defer restore()

	badJSON := engine.Ctx.String("{")
	defer badJSON.Free()
	assertException(t, performQuery(engine.Ctx, engine, []*quickjs.Value{sqlArg, badJSON}, logger), "unexpected end of JSON")
	assertException(t, performExecute(engine.Ctx, engine, []*quickjs.Value{sqlArg, badJSON}, logger), "unexpected end of JSON")

	badBigInt := engine.Ctx.String(`[{"$bigint":"nope"}]`)
	defer badBigInt.Free()
	assertException(t, performQuery(engine.Ctx, engine, []*quickjs.Value{sqlArg, badBigInt}, logger), "invalid syntax")
}
