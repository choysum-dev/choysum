// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"errors"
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
	if got := store.db(context.Background()); got != db {
		t.Fatalf("scope session db = %#v", got)
	}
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

	// Prefer DB attached on store.ctx when call ctx has none.
	altDB, err := gorm.Open(sqlite.Open("file:task_store_alt?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	altScope := &taskWorkerTestScope{ctx: context.Background(), cfg: cfg, db: altDB}
	storeCtx := scope.ContextWithScope(context.Background(), altScope)
	storeWithCtx := taskExecutionStore{ctx: storeCtx}
	if got := storeWithCtx.db(context.Background()); got == nil {
		t.Fatal("store.ctx must resolve a DB via ContextWithScope")
	}

	noSession := taskExecutionStore{runtimeScope: &nilSessionScope{cfg: cfg}}
	if got := noSession.db(context.Background()); got != nil {
		t.Fatalf("nil Session db = %#v", got)
	}
}

type nilSessionScope struct {
	cfg *config.Config
}

func (e *nilSessionScope) Run(fn func(scope.Scope) error) error { return fn(e) }
func (e *nilSessionScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(e)
}
func (e *nilSessionScope) Session() *scope.Session                   { return nil }
func (e *nilSessionScope) WithContext(ctx context.Context) scope.Scope { return e }
func (e *nilSessionScope) Context() context.Context                  { return context.Background() }
func (e *nilSessionScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}
func (e *nilSessionScope) Config() *config.Config { return e.cfg }
func (e *nilSessionScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.cfg)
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
	if _, err := runtime.handleError(errors.New("plain boom")); status.Code(err) != codes.Internal {
		t.Fatalf("plain err = %v", err)
	}

	infoErr := oerrors.FromInfo(&oerrors.ErrorInfo{
		Domain:   "svc",
		Code:     "E1",
		Message:  "mapped",
		GrpcCode: int32(codes.FailedPrecondition),
	}, nil)
	if _, err := runtime.handleError(infoErr); status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("errorinfo = %v", err)
	}

	zeroCode := oerrors.FromInfo(&oerrors.ErrorInfo{
		Domain:   "svc",
		Code:     "E0",
		Message:  "bad code",
		GrpcCode: 0,
	}, nil)
	if _, err := runtime.handleError(zeroCode); status.Code(err) != codes.Internal {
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
	if got.taskWorkerHeartbeatIntervalMs <= 0 || got.taskWorkerLeaseDurationMs <= 0 {
		t.Fatalf("empty store must fall back to defaults: %#v", got)
	}
}
