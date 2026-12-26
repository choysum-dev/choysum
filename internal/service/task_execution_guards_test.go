// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/task"
	"github.com/choysum-dev/choysum/pkg/config"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestHandleExisting_MissingRowAndUpdateFailure(t *testing.T) {
	t.Run("missing job is retryable", func(t *testing.T) {
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: context.Background(),
			cfg: &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()},
			db:  newTaskExecutionStoreTestDB(t),
		}}
		state, _, err := store.handleExisting(context.Background(), &executeJobRequest{JobId: "missing"}, "owner-next")
		if state != "FAILED_RETRYABLE" || !errors.Is(err, gorm.ErrRecordNotFound) {
			t.Fatalf("missing job = (%s, %v)", state, err)
		}
	})

	t.Run("blocked update is retryable", func(t *testing.T) {
		db := newTaskExecutionStoreTestDB(t)
		if err := db.Exec(`CREATE TRIGGER guard_block_job_update
BEFORE UPDATE ON task_job_execution
BEGIN
  SELECT RAISE(ABORT, 'blocked update');
END;`).Error; err != nil {
			t.Fatalf("create trigger: %v", err)
		}
		now := time.Now().UTC()
		if err := db.Create(&task.Execution{
			JobId: "job-blocked", Status: "failed", LeaseOwner: "owner-old", CreatedAt: now, UpdatedAt: now,
		}).Error; err != nil {
			t.Fatalf("insert: %v", err)
		}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: context.Background(),
			cfg: &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()},
			db:  db,
		}}
		state, _, err := store.handleExisting(context.Background(), &executeJobRequest{JobId: "job-blocked", Attempt: 2}, "owner-next")
		if state != "FAILED_RETRYABLE" || err == nil || !strings.Contains(err.Error(), "blocked update") {
			t.Fatalf("blocked update = (%s, %v)", state, err)
		}
	})
}

func TestHandleExisting_LostCompareAndSwap(t *testing.T) {
	db := newTaskExecutionStoreTestDB(t)
	now := time.Now().UTC()
	if err := db.Create(&task.Execution{
		JobId: "job-cas", Status: "failed", LeaseOwner: "owner-old", CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("insert: %v", err)
	}

	// Flip the row to succeeded inside the same transaction so the conditional
	// update matches nothing and handleExisting reloads the terminal state.
	var flipped atomic.Bool
	db.Callback().Update().Before("gorm:update").Register("guard_lose_cas", func(tx *gorm.DB) {
		if !flipped.CompareAndSwap(false, true) {
			return
		}
		if err := tx.Session(&gorm.Session{NewDB: true}).Exec(
			`UPDATE task_job_execution SET status = ? WHERE job_id = ?`, "succeeded", "job-cas",
		).Error; err != nil {
			tx.AddError(err)
		}
	})

	store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
		ctx: context.Background(),
		cfg: &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()},
		db:  db,
	}}
	state, resp, err := store.handleExisting(context.Background(), &executeJobRequest{JobId: "job-cas", Attempt: 3}, "owner-next")
	if err != nil || state != "SUCCEEDED" || resp.Status != "SUCCEEDED" {
		t.Fatalf("lost cas = (%s, %#v, %v)", state, resp, err)
	}
}

func TestWatchCancel_NilCheckerReturns(t *testing.T) {
	store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
		ctx: context.Background(),
		cfg: &config.Config{Task: &config.TaskConfig{Worker: &config.TaskWorkerConfig{CancelPollIntervalMs: 5}}},
	}}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	done := make(chan struct{})
	go func() {
		store.watchCancel(ctx, "job-nil-checker", nil, nil, nil)
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("nil checker did not stop watchCancel")
	}
}

func resetCancelCheckWarns() {
	cancelCheckWarns.mu.Lock()
	cancelCheckWarns.last = map[string]time.Time{}
	cancelCheckWarns.mu.Unlock()
}

func cancelCheckWarnAttrs(rec slog.Record) map[string]any {
	attrs := map[string]any{}
	rec.Attrs(func(a slog.Attr) bool {
		attrs[a.Key] = a.Value.Any()
		return true
	})
	return attrs
}

func TestIsCancelRequested_DBGuards(t *testing.T) {
	t.Run("missing db returns false false", func(t *testing.T) {
		resetCancelCheckWarns()
		handler := &capturingSlogHandler{}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx:    context.Background(),
			cfg:    &config.Config{},
			logger: slog.New(handler),
		}}
		cancelled, ok := store.isCancelRequested(context.Background(), "job-missing-db")
		if cancelled || ok {
			t.Fatalf("missing db = %v,%v", cancelled, ok)
		}
		if len(handler.records) != 1 {
			t.Fatalf("missing db warn count = %d, want 1", len(handler.records))
		}
		rec := handler.records[0]
		attrs := cancelCheckWarnAttrs(rec)
		if rec.Level != slog.LevelWarn || rec.Message != "task job cancel check failed" {
			t.Fatalf("missing db warn = %v %q", rec.Level, rec.Message)
		}
		if attrs["job_id"] != "job-missing-db" || attrs["reason"] != "missing_db" {
			t.Fatalf("missing db warn attrs = %#v", attrs)
		}
	})

	t.Run("query error returns false false", func(t *testing.T) {
		resetCancelCheckWarns()
		dsn := "file:task_cancel_no_table?mode=memory&cache=shared"
		db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
		if err != nil {
			t.Fatalf("open sqlite: %v", err)
		}
		handler := &capturingSlogHandler{}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx:    context.Background(),
			cfg:    &config.Config{},
			db:     db,
			logger: slog.New(handler),
		}}
		cancelled, ok := store.isCancelRequested(context.Background(), "job-no-table")
		if cancelled || ok {
			t.Fatalf("query error = %v,%v", cancelled, ok)
		}
		if len(handler.records) != 1 {
			t.Fatalf("query error warn count = %d, want 1", len(handler.records))
		}
		attrs := cancelCheckWarnAttrs(handler.records[0])
		if attrs["job_id"] != "job-no-table" || attrs["reason"] != "query_failed" {
			t.Fatalf("query error warn attrs = %#v", attrs)
		}
		if attrs["error"] == nil {
			t.Fatal("query error warn missing error attr")
		}
	})

	t.Run("blank job id returns false false", func(t *testing.T) {
		resetCancelCheckWarns()
		handler := &capturingSlogHandler{}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx:    context.Background(),
			cfg:    &config.Config{},
			db:     newTaskExecutionStoreTestDB(t),
			logger: slog.New(handler),
		}}
		cancelled, ok := store.isCancelRequested(context.Background(), "   ")
		if cancelled || ok {
			t.Fatalf("blank job id = %v,%v", cancelled, ok)
		}
		if len(handler.records) != 1 {
			t.Fatalf("blank job id warn count = %d, want 1", len(handler.records))
		}
		attrs := cancelCheckWarnAttrs(handler.records[0])
		if attrs["reason"] != "blank_job_id" {
			t.Fatalf("blank job id warn attrs = %#v", attrs)
		}
	})

	t.Run("missing row returns false false", func(t *testing.T) {
		resetCancelCheckWarns()
		handler := &capturingSlogHandler{}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx:    context.Background(),
			cfg:    &config.Config{},
			db:     newTaskExecutionStoreTestDB(t),
			logger: slog.New(handler),
		}}
		cancelled, ok := store.isCancelRequested(context.Background(), "job-missing-row")
		if cancelled || ok {
			t.Fatalf("missing row = %v,%v", cancelled, ok)
		}
		if len(handler.records) != 1 {
			t.Fatalf("missing row warn count = %d, want 1", len(handler.records))
		}
		attrs := cancelCheckWarnAttrs(handler.records[0])
		if attrs["job_id"] != "job-missing-row" || attrs["reason"] != "missing_row" {
			t.Fatalf("missing row warn attrs = %#v", attrs)
		}
	})

	t.Run("canceled context does not warn", func(t *testing.T) {
		resetCancelCheckWarns()
		handler := &capturingSlogHandler{}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx:    context.Background(),
			cfg:    &config.Config{},
			logger: slog.New(handler),
		}}
		ctx, cancel := context.WithCancel(context.Background())
		cancel()
		cancelled, ok := store.isCancelRequested(ctx, "job-canceled-ctx")
		if cancelled || ok {
			t.Fatalf("canceled context = %v,%v", cancelled, ok)
		}
		if len(handler.records) != 0 {
			t.Fatalf("canceled context warn count = %d, want 0", len(handler.records))
		}
	})

	t.Run("repeated failures for the same job are throttled", func(t *testing.T) {
		resetCancelCheckWarns()
		handler := &capturingSlogHandler{}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx:    context.Background(),
			cfg:    &config.Config{},
			logger: slog.New(handler),
		}}
		for i := 0; i < 3; i++ {
			cancelled, ok := store.isCancelRequested(context.Background(), "job-throttle")
			if cancelled || ok {
				t.Fatalf("throttled check %d = %v,%v", i, cancelled, ok)
			}
		}
		if len(handler.records) != 1 {
			t.Fatalf("throttled warn count = %d, want 1", len(handler.records))
		}
	})

	t.Run("nil runtime scope skips warn", func(t *testing.T) {
		resetCancelCheckWarns()
		store := taskExecutionStore{}
		cancelled, ok := store.isCancelRequested(context.Background(), "job-nil-scope")
		if cancelled || ok {
			t.Fatalf("nil runtime scope = %v,%v", cancelled, ok)
		}
	})

	t.Run("query canceled with the context does not warn", func(t *testing.T) {
		resetCancelCheckWarns()
		db, err := gorm.Open(sqlite.Open("file:task_cancel_mid_query?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatalf("open sqlite: %v", err)
		}
		ctx, cancel := context.WithCancel(context.Background())
		if err := db.Callback().Query().Before("gorm:query").Register("test:cancel_mid_query", func(tx *gorm.DB) {
			cancel()
			_ = tx.AddError(errors.New("query interrupted"))
		}); err != nil {
			t.Fatalf("register query callback: %v", err)
		}
		handler := &capturingSlogHandler{}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx:    context.Background(),
			cfg:    &config.Config{},
			db:     db,
			logger: slog.New(handler),
		}}
		cancelled, ok := store.isCancelRequested(ctx, "job-cancel-mid-query")
		if cancelled || ok {
			t.Fatalf("mid-query cancel = %v,%v", cancelled, ok)
		}
		if len(handler.records) != 0 {
			t.Fatalf("mid-query cancel warn count = %d, want 0", len(handler.records))
		}
	})

	t.Run("canceled query error does not warn", func(t *testing.T) {
		resetCancelCheckWarns()
		db, err := gorm.Open(sqlite.Open("file:task_cancel_query_err?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatalf("open sqlite: %v", err)
		}
		if err := db.Callback().Query().Before("gorm:query").Register("test:canceled_query_err", func(tx *gorm.DB) {
			_ = tx.AddError(context.Canceled)
		}); err != nil {
			t.Fatalf("register query callback: %v", err)
		}
		handler := &capturingSlogHandler{}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx:    context.Background(),
			cfg:    &config.Config{},
			db:     db,
			logger: slog.New(handler),
		}}
		cancelled, ok := store.isCancelRequested(nil, "job-canceled-query")
		if cancelled || ok {
			t.Fatalf("canceled query error = %v,%v", cancelled, ok)
		}
		if len(handler.records) != 0 {
			t.Fatalf("canceled query error warn count = %d, want 0", len(handler.records))
		}
	})

	t.Run("deadline query error does not warn", func(t *testing.T) {
		resetCancelCheckWarns()
		db, err := gorm.Open(sqlite.Open("file:task_cancel_deadline_err?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatalf("open sqlite: %v", err)
		}
		if err := db.Callback().Query().Before("gorm:query").Register("test:deadline_query_err", func(tx *gorm.DB) {
			_ = tx.AddError(context.DeadlineExceeded)
		}); err != nil {
			t.Fatalf("register query callback: %v", err)
		}
		handler := &capturingSlogHandler{}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx:    context.Background(),
			cfg:    &config.Config{},
			db:     db,
			logger: slog.New(handler),
		}}
		cancelled, ok := store.isCancelRequested(context.Background(), "job-deadline-query")
		if cancelled || ok {
			t.Fatalf("deadline query error = %v,%v", cancelled, ok)
		}
		if len(handler.records) != 0 {
			t.Fatalf("deadline query error warn count = %d, want 0", len(handler.records))
		}
	})
}

func TestWatchCancel_QueryFailureIsNotCancelled(t *testing.T) {
	resetCancelCheckWarns()
	dsn := "file:task_cancel_watch_no_table?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	warned := make(chan struct{}, 1)
	handler := &capturingSlogHandler{}
	store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
		ctx: context.Background(),
		cfg: &config.Config{Task: &config.TaskConfig{Worker: &config.TaskWorkerConfig{
			CancelPollIntervalMs: 5,
		}}},
		db:     db,
		logger: slog.New(&notifySlogHandler{inner: handler, warned: warned}),
	}}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	cancelled := make(chan struct{}, 1)
	cancelCalled := make(chan struct{}, 1)
	done := make(chan struct{})
	go func() {
		store.watchCancel(ctx, "job-watch-query-fail", cancelled, func() {
			select {
			case cancelCalled <- struct{}{}:
			default:
			}
		}, store.isCancelRequested)
		close(done)
	}()

	select {
	case <-warned:
	case <-time.After(time.Second):
		t.Fatal("expected throttled warn on query failure")
	}
	// Logging happens inside the checker, before watchCancel evaluates the result.
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("watchCancel did not stop")
	}
	select {
	case <-cancelled:
		t.Fatal("query failure must not signal cancelled")
	case <-cancelCalled:
		t.Fatal("query failure must not cancel the worker")
	default:
	}
	if len(handler.records) == 0 {
		t.Fatal("expected throttled warn on query failure")
	}
	if handler.records[0].Level != slog.LevelWarn {
		t.Fatalf("query failure log level = %v", handler.records[0].Level)
	}
}

func TestCancelCheckWarnThrottle_CapsMapSize(t *testing.T) {
	throttle := cancelCheckWarnThrottle{last: map[string]time.Time{}}
	now := time.Now()
	for i := 0; i < cancelCheckWarnMaxEntries+8; i++ {
		if !throttle.allow(fmt.Sprintf("job-%d", i), now.Add(time.Duration(i)*time.Millisecond)) {
			t.Fatalf("expected first warn for job-%d", i)
		}
	}
	if got := len(throttle.last); got != cancelCheckWarnMaxEntries {
		t.Fatalf("throttle map size = %d, want %d", got, cancelCheckWarnMaxEntries)
	}
}

func TestCancelCheckWarnThrottle_InitializesAndDropsExpired(t *testing.T) {
	var throttle cancelCheckWarnThrottle
	now := time.Now()
	if !throttle.allow("job-expire", now) {
		t.Fatal("expected first warn after initializing the throttle map")
	}
	if throttle.allow("job-expire", now.Add(time.Second)) {
		t.Fatal("expected throttle to suppress a repeat warn inside the interval")
	}
	if !throttle.allow("job-expire", now.Add(cancelCheckWarnInterval)) {
		t.Fatal("expected expired throttle entry to allow another warn")
	}
}

type notifySlogHandler struct {
	mu     sync.Mutex
	inner  *capturingSlogHandler
	warned chan struct{}
}

func (h *notifySlogHandler) Enabled(ctx context.Context, level slog.Level) bool {
	return h.inner.Enabled(ctx, level)
}
func (h *notifySlogHandler) Handle(ctx context.Context, rec slog.Record) error {
	h.mu.Lock()
	err := h.inner.Handle(ctx, rec)
	h.mu.Unlock()
	if h.warned != nil {
		select {
		case h.warned <- struct{}{}:
		default:
		}
	}
	return err
}
func (h *notifySlogHandler) WithAttrs(attrs []slog.Attr) slog.Handler { return h }
func (h *notifySlogHandler) WithGroup(string) slog.Handler            { return h }

func TestParseExecuteJobReq_NumericBranchesViaMapStub(t *testing.T) {
	_, reqDesc, _, _, err := taskWorkerDescriptors("task")
	if err != nil {
		t.Fatalf("taskWorkerDescriptors: %v", err)
	}

	run := func(t *testing.T, reqMap map[string]any, wantAttempt int, wantTimeout int64) {
		t.Helper()
		prev := convertMessageToMap
		convertMessageToMap = func(protoreflect.Message) (map[string]any, error) {
			return reqMap, nil
		}
		t.Cleanup(func() { convertMessageToMap = prev })

		parsed, err := taskWorkerAdapter{appName: "task"}.parseExecuteJobReq(dynamicpb.NewMessage(reqDesc))
		if err != nil {
			t.Fatalf("parseExecuteJobReq: %v", err)
		}
		if parsed.Attempt != wantAttempt || parsed.TimeoutMs != wantTimeout {
			t.Fatalf("parsed = attempt %d timeout %d, want %d %d", parsed.Attempt, parsed.TimeoutMs, wantAttempt, wantTimeout)
		}
	}

	base := map[string]any{
		"job_id":               "job-1",
		"full_method":          "task.Job/GetJob",
		"scheduler_user_id":    "scheduler-1",
		"triggered_by_user_id": "user-2",
	}

	t.Run("attempt int", func(t *testing.T) {
		m := make(map[string]any, len(base)+1)
		for k, v := range base {
			m[k] = v
		}
		m["attempt"] = int(7)
		m["timeout_ms"] = int64(11)
		run(t, m, 7, 11)
	})

	t.Run("attempt int32", func(t *testing.T) {
		m := make(map[string]any, len(base)+2)
		for k, v := range base {
			m[k] = v
		}
		m["attempt"] = int32(3)
		m["timeout_ms"] = int32(22)
		run(t, m, 3, 22)
	})

	t.Run("attempt int64 and timeout int", func(t *testing.T) {
		m := make(map[string]any, len(base)+2)
		for k, v := range base {
			m[k] = v
		}
		m["attempt"] = int64(4)
		m["timeout_ms"] = int(33)
		run(t, m, 4, 33)
	})

	t.Run("timeout float64", func(t *testing.T) {
		m := make(map[string]any, len(base)+2)
		for k, v := range base {
			m[k] = v
		}
		m["attempt"] = float64(5)
		m["timeout_ms"] = float64(44)
		run(t, m, 5, 44)
	})
}

func TestWatchCancel_DefaultsWhenChannelFull(t *testing.T) {
	store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
		ctx: context.Background(),
		cfg: &config.Config{Task: &config.TaskConfig{Worker: &config.TaskWorkerConfig{CancelPollIntervalMs: 5}}},
	}}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	cancelled := make(chan struct{}, 1)
	cancelled <- struct{}{}
	cancelCalled := make(chan struct{}, 1)
	checks := 0
	go store.watchCancel(ctx, "job-full", cancelled, func() {
		select {
		case cancelCalled <- struct{}{}:
		default:
		}
	}, func(context.Context, string) (bool, bool) {
		checks++
		return checks >= 2, true
	})

	select {
	case <-cancelCalled:
	case <-time.After(500 * time.Millisecond):
		t.Fatal("expected cancel callback when channel already full")
	}
}

func TestHeartbeat_DefaultsWhenChannelsFull(t *testing.T) {
	t.Run("lease lost channel full", func(t *testing.T) {
		db := newTaskExecutionStoreTestDB(t)
		now := time.Now().UTC()
		if err := db.Create(&task.Execution{
			JobId: "job-lease-full", Status: "running", LeaseOwner: "other-owner",
			CreatedAt: now, UpdatedAt: now,
		}).Error; err != nil {
			t.Fatalf("insert: %v", err)
		}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: context.Background(),
			cfg: &config.Config{Task: &config.TaskConfig{Worker: &config.TaskWorkerConfig{
				HeartbeatIntervalMs: 5,
				LeaseDurationMs:     20,
			}}},
			db: db,
		}}

		ctx, cancel := context.WithCancel(context.Background())
		t.Cleanup(cancel)
		stop := make(chan struct{})
		t.Cleanup(func() { close(stop) })

		leaseLost := make(chan struct{}, 1)
		leaseLost <- struct{}{}
		cancelCalled := make(chan struct{}, 1)

		go store.heartbeat(ctx, "job-lease-full", "owner-1", stop, nil, func() {
			select {
			case cancelCalled <- struct{}{}:
			default:
			}
		}, leaseLost)

		select {
		case <-cancelCalled:
		case <-time.After(500 * time.Millisecond):
			t.Fatal("expected cancel callback after lease lost with full channel")
		}
	})

	t.Run("cancelled channel full", func(t *testing.T) {
		db := newTaskExecutionStoreTestDB(t)
		now := time.Now().UTC()
		insertTaskJob(t, db, task.Job{Id: "job-cancel-full", Status: "dispatching", CancelRequestedAt: &now})
		if err := db.Create(&task.Execution{
			JobId: "job-cancel-full", Status: "running", LeaseOwner: "owner-1",
			LeaseUntil: &now, StartedAt: &now, CreatedAt: now, UpdatedAt: now,
		}).Error; err != nil {
			t.Fatalf("insert: %v", err)
		}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: context.Background(),
			cfg: &config.Config{Task: &config.TaskConfig{Worker: &config.TaskWorkerConfig{
				HeartbeatIntervalMs: 5,
				LeaseDurationMs:     20,
			}}},
			db: db,
		}}

		runCtx, cancel := context.WithCancel(context.Background())
		t.Cleanup(cancel)
		stop := make(chan struct{})
		t.Cleanup(func() { close(stop) })

		cancelled := make(chan struct{}, 1)
		cancelled <- struct{}{}
		cancelCalled := make(chan struct{}, 1)

		go store.heartbeat(runCtx, "job-cancel-full", "owner-1", stop, cancelled, func() {
			select {
			case cancelCalled <- struct{}{}:
			default:
			}
		}, make(chan struct{}, 1))

		select {
		case <-cancelCalled:
		case <-time.After(500 * time.Millisecond):
			t.Fatal("expected cancel callback when cancelled channel full")
		}
	})
}
