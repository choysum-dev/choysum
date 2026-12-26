// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"errors"
	"strings"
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

func TestIsCancelRequested_DBGuards(t *testing.T) {
	t.Run("missing db returns false false", func(t *testing.T) {
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: context.Background(),
			cfg: &config.Config{},
		}}
		cancelled, ok := store.isCancelRequested(context.Background(), "job-missing-db")
		if cancelled || ok {
			t.Fatalf("missing db = %v,%v", cancelled, ok)
		}
	})

	t.Run("query error returns false false", func(t *testing.T) {
		dsn := "file:task_cancel_no_table?mode=memory&cache=shared"
		db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
		if err != nil {
			t.Fatalf("open sqlite: %v", err)
		}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: context.Background(),
			cfg: &config.Config{},
			db:  db,
		}}
		cancelled, ok := store.isCancelRequested(context.Background(), "job-no-table")
		if cancelled || ok {
			t.Fatalf("query error = %v,%v", cancelled, ok)
		}
	})
}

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
