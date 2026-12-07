// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/oerrors"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestToAnyMap(t *testing.T) {
	t.Parallel()
	got, ok := toAnyMap(map[string]any{"a": 1})
	if !ok || got["a"] != 1 {
		t.Fatalf("map[string]any = (%v,%v)", got, ok)
	}
	got, ok = toAnyMap(map[string]string{"b": "x"})
	if !ok || got["b"] != "x" {
		t.Fatalf("map[string]string = (%v,%v)", got, ok)
	}
	if _, ok := toAnyMap("nope"); ok {
		t.Fatal("non-map must fail")
	}
}

func TestTaskExecutionStore_DBAndIntervals(t *testing.T) {
	t.Parallel()
	empty := taskExecutionStore{}
	if got := empty.db(context.Background()); got != nil {
		t.Fatalf("nil scope db = %#v", got)
	}
	if got := empty.db(nil); got != nil {
		t.Fatalf("nil ctx on empty store must not panic, got %#v", got)
	}
	if empty.heartbeatInterval() != 20*time.Second {
		t.Fatalf("default heartbeat = %s", empty.heartbeatInterval())
	}
	if empty.cancelWatchInterval() != 2*time.Second {
		t.Fatalf("default cancel poll = %s", empty.cancelWatchInterval())
	}
	if empty.leaseDuration() != 60*time.Second {
		t.Fatalf("default lease = %s", empty.leaseDuration())
	}
	if empty.alreadyRunningRetryAfterMax() != 60*time.Second {
		t.Fatalf("default retry-after max = %s", empty.alreadyRunningRetryAfterMax())
	}

	db := newTaskExecutionStoreTestDB(t)
	markGuardDB(t, db, "scope_mark")
	cfg := &config.Config{}
	runtimeScope := &taskWorkerTestScope{ctx: context.Background(), cfg: cfg, db: db}
	store := taskExecutionStore{
		runtimeScope: runtimeScope,
		runtimeOpts: runtimeOptions{
			bundleMode:                              "bundle",
			webBaseURL:                              "http://localhost",
			taskWorkerHeartbeatIntervalMs:           1500,
			taskWorkerCancelPollIntervalMs:          250,
			taskWorkerLeaseDurationMs:               9000,
			taskWorkerAlreadyRunningRetryAfterMaxMs: 3000,
		},
	}
	assertGuardDBMark(t, store.db(context.Background()), "scope_mark")
	assertGuardDBMark(t, store.db(nil), "scope_mark")
	if store.heartbeatInterval() != 1500*time.Millisecond {
		t.Fatalf("configured heartbeat = %s", store.heartbeatInterval())
	}
	if store.cancelWatchInterval() != 250*time.Millisecond {
		t.Fatalf("configured cancel poll = %s", store.cancelWatchInterval())
	}
	if store.leaseDuration() != 9000*time.Millisecond {
		t.Fatalf("configured lease = %s", store.leaseDuration())
	}
	if store.alreadyRunningRetryAfterMax() != 3000*time.Millisecond {
		t.Fatalf("configured retry-after max = %s", store.alreadyRunningRetryAfterMax())
	}

	// Call context wins over store.ctx; store.ctx is the fallback when the call has no DB.
	storeDB := openGuardMemoryDB(t, "task_store_ctx")
	callDB := openGuardMemoryDB(t, "task_call_ctx")
	markGuardDB(t, storeDB, "store_mark")
	markGuardDB(t, callDB, "call_mark")
	storeScope := &taskWorkerTestScope{ctx: context.Background(), cfg: cfg, db: storeDB}
	callScope := &taskWorkerTestScope{ctx: context.Background(), cfg: cfg, db: callDB}
	storeWithCtx := taskExecutionStore{ctx: scope.ContextWithScope(context.Background(), storeScope)}
	assertGuardDBMark(t, storeWithCtx.db(context.Background()), "store_mark")
	if got := storeWithCtx.db(nil); got == nil {
		t.Fatal("nil call ctx must fall back to store.ctx DB")
	} else {
		assertGuardDBMark(t, got, "store_mark")
	}
	callCtx := scope.ContextWithScope(context.Background(), callScope)
	assertGuardDBMark(t, storeWithCtx.db(callCtx), "call_mark")

	noSession := taskExecutionStore{runtimeScope: &nilSessionScope{cfg: cfg}}
	if got := noSession.db(context.Background()); got != nil {
		t.Fatalf("nil Session db = %#v", got)
	}
	if got := noSession.db(nil); got != nil {
		t.Fatalf("nil Session + nil ctx db = %#v", got)
	}
}

type nilSessionScope struct {
	cfg *config.Config
}

func (e *nilSessionScope) Run(fn func(scope.Scope) error) error { return fn(e) }
func (e *nilSessionScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(e)
}
func (e *nilSessionScope) Session() *scope.Session                     { return nil }
func (e *nilSessionScope) WithContext(ctx context.Context) scope.Scope { return e }
func (e *nilSessionScope) Context() context.Context                    { return context.Background() }
func (e *nilSessionScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}
func (e *nilSessionScope) Config() *config.Config { return e.cfg }
func (e *nilSessionScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.cfg)
}

func openGuardMemoryDB(t *testing.T, name string) *gorm.DB {
	t.Helper()
	dsn := fmt.Sprintf("file:%s_%d?mode=memory&cache=shared", name, time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	return db
}

func markGuardDB(t *testing.T, db *gorm.DB, mark string) {
	t.Helper()
	if err := db.Exec(`CREATE TABLE IF NOT EXISTS guard_mark (id TEXT PRIMARY KEY)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO guard_mark(id) VALUES (?)`, mark).Error; err != nil {
		t.Fatal(err)
	}
}

func assertGuardDBMark(t *testing.T, db *gorm.DB, want string) {
	t.Helper()
	if db == nil {
		t.Fatal("nil gorm DB")
	}
	var got string
	if err := db.Raw(`SELECT id FROM guard_mark LIMIT 1`).Scan(&got).Error; err != nil {
		t.Fatalf("query mark: %v", err)
	}
	if got != want {
		t.Fatalf("guard mark = %q, want %q", got, want)
	}
}

func TestInvocationRuntime_HandleError(t *testing.T) {
	t.Parallel()
	runtime := invocationRuntime{runtimeScope: &taskWorkerTestScope{
		ctx: context.Background(),
		cfg: &config.Config{},
		db:  newTaskExecutionStoreTestDB(t),
	}}

	if resp, err := runtime.handleError(nil); resp != nil || err != nil {
		t.Fatalf("nil err = (%v,%v)", resp, err)
	}
	if _, err := runtime.handleError(context.Canceled); status.Code(err) != codes.Canceled {
		t.Fatalf("canceled = %v", err)
	}
	if _, err := runtime.handleError(status.Error(codes.NotFound, "missing")); status.Code(err) != codes.NotFound {
		t.Fatalf("status err = %v", err)
	}
	if _, err := runtime.handleError(errors.New("plain boom")); status.Code(err) != codes.Internal || status.Convert(err).Message() != "plain boom" {
		t.Fatalf("plain err = %v", err)
	}

	infoErr := oerrors.FromInfo(&oerrors.ErrorInfo{
		Domain:   "svc",
		Code:     "E1",
		Message:  "mapped",
		GrpcCode: int32(codes.FailedPrecondition),
	}, nil)
	_, err := runtime.handleError(infoErr)
	st, ok := status.FromError(err)
	if !ok || st.Code() != codes.FailedPrecondition || st.Message() != "mapped" {
		t.Fatalf("errorinfo = %v", err)
	}
	var gotInfo *oerrors.ErrorInfo
	for _, detail := range st.Details() {
		if info, isInfo := detail.(*oerrors.ErrorInfo); isInfo {
			gotInfo = info
		}
	}
	if gotInfo == nil || gotInfo.Domain != "svc" || gotInfo.Code != "E1" || gotInfo.Message != "mapped" {
		t.Fatalf("errorinfo details = %#v", gotInfo)
	}

	zeroCode := oerrors.FromInfo(&oerrors.ErrorInfo{
		Domain:   "svc",
		Code:     "E0",
		Message:  "bad code",
		GrpcCode: 0,
	}, nil)
	if _, err := runtime.handleError(zeroCode); status.Code(err) != codes.Internal || status.Convert(err).Message() != "bad code" {
		t.Fatalf("grpc_code 0 = %v", err)
	}
}

func TestTaskExecutionStore_ResolvedRuntimeOptions(t *testing.T) {
	t.Parallel()
	explicit := taskExecutionStore{runtimeOpts: runtimeOptions{
		bundleMode:                    "bundle",
		webBaseURL:                    "http://localhost",
		distPath:                      "/d",
		taskWorkerHeartbeatIntervalMs: 1234,
	}}
	if got := explicit.resolvedRuntimeOptions(); got.distPath != "/d" || got.taskWorkerHeartbeatIntervalMs != 1234 {
		t.Fatalf("explicit = %#v", got)
	}
	empty := taskExecutionStore{}
	got := empty.resolvedRuntimeOptions()
	defaults := config.NewDefaultTaskConfig()
	if got.taskWorkerHeartbeatIntervalMs != defaults.Worker.HeartbeatIntervalMs ||
		got.taskWorkerLeaseDurationMs != defaults.Worker.LeaseDurationMs ||
		got.taskWorkerCancelPollIntervalMs != defaults.Worker.CancelPollIntervalMs ||
		got.taskWorkerAlreadyRunningRetryAfterMaxMs != defaults.Worker.AlreadyRunningRetryAfterMaxMs ||
		got.taskSanitizePayloadMaxBytes != defaults.Sanitize.PayloadMaxBytes ||
		got.taskSanitizeResultMaxBytes != defaults.Sanitize.ResultMaxBytes ||
		got.taskSanitizeErrorMaxBytes != defaults.Sanitize.ErrorMaxBytes {
		t.Fatalf("empty store must fall back to defaults: %#v", got)
	}
}
