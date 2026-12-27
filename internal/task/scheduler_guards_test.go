// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	taskcontract "github.com/choysum-dev/choysum/pkg/task"
)

type scriptScheduleStore struct {
	stubScheduleStore
	due          []taskcontract.ScheduleEntry
	listCtx      context.Context
	listLimit    int
	listCalls    int
	advanceCalls int
	advanceOK    bool
	advanceErr   error
	disabled     []string
	nextIDs      []string
	nextAt       []time.Time
	triggered    []string
}

func (s *scriptScheduleStore) ListDue(ctx context.Context, _ time.Time, limit int) ([]taskcontract.ScheduleEntry, error) {
	s.listCalls++
	s.listCtx = ctx
	s.listLimit = limit
	return s.due, nil
}

func (s *scriptScheduleStore) TryAdvanceDue(context.Context, string, time.Time, time.Time, time.Time) (bool, error) {
	s.advanceCalls++
	if s.advanceErr != nil {
		return false, s.advanceErr
	}
	return s.advanceOK, nil
}

func (s *scriptScheduleStore) Disable(_ context.Context, id string, _ time.Time) error {
	s.disabled = append(s.disabled, id)
	return nil
}

func (s *scriptScheduleStore) UpdateNextRun(_ context.Context, id string, nextRunAt time.Time, _ time.Time) error {
	s.nextIDs = append(s.nextIDs, id)
	s.nextAt = append(s.nextAt, nextRunAt)
	return nil
}

func (s *scriptScheduleStore) MarkTriggered(_ context.Context, id string, _ time.Time, _ time.Time) error {
	s.triggered = append(s.triggered, id)
	return nil
}

type scriptTaskQueue struct {
	stubTaskQueue
	err  error
	jobs []taskcontract.QueueJob
}

func (q *scriptTaskQueue) Enqueue(_ context.Context, job taskcontract.QueueJob) error {
	if q.err != nil {
		return q.err
	}
	q.jobs = append(q.jobs, job)
	return nil
}

func discardTaskLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func dueGuardSchedule(id, timezone, cron string, next *time.Time) *Schedule {
	return &Schedule{
		Id:                id,
		Active:            true,
		TargetApp:         "auth",
		FullMethod:        "auth.User/Login",
		PayloadTemplate:   []byte(`{"email":"a@b.com"}`),
		SchedulerUserId:   "admin",
		TriggeredByUserId: "admin",
		CronExpr:          cron,
		Timezone:          timezone,
		NextRunAt:         next,
	}
}

func TestSchedulerResolvedOptionsAndDefaultAttempts(t *testing.T) {
	t.Run("uninitialized scheduler reads scope dispatch attempts", func(t *testing.T) {
		cfg := &config.Config{Task: config.NewDefaultTaskConfig()}
		cfg.Task.Dispatch.DefaultMaxAttempts = 4
		s := &Scheduler{runtimeScope: &testScope{cfg: cfg}}
		opts := s.resolvedRuntimeOptions()
		if !opts.initialized || opts.dispatchDefaultMaxAttempts != 4 {
			t.Fatalf("resolved options = %+v", opts)
		}
		if got := s.defaultMaxAttempts(); got != 4 {
			t.Fatalf("defaultMaxAttempts = %d, want 4", got)
		}
	})

	t.Run("non-positive configured attempts fall back to one", func(t *testing.T) {
		s := &Scheduler{runtimeOpts: runtimeOptions{initialized: true}}
		if got := s.defaultMaxAttempts(); got != 1 {
			t.Fatalf("zero attempts = %d, want 1", got)
		}
		s.runtimeOpts.dispatchDefaultMaxAttempts = -2
		if got := s.defaultMaxAttempts(); got != 1 {
			t.Fatalf("negative attempts = %d, want 1", got)
		}
	})
}

func TestSchedulerTickGuards(t *testing.T) {
	t.Run("missing scope queue or store skips the poll", func(t *testing.T) {
		store := &scriptScheduleStore{}
		(&Scheduler{}).tick()
		(&Scheduler{runtimeScope: &testScope{ctx: context.Background()}, store: store}).tick()
		(&Scheduler{runtimeScope: &testScope{ctx: context.Background()}, queue: stubTaskQueue{}}).tick()
		if store.listCalls != 0 {
			t.Fatalf("ListDue calls = %d, want 0", store.listCalls)
		}
	})

	t.Run("nil scope context uses background and disables a blank timezone", func(t *testing.T) {
		store := &scriptScheduleStore{due: []taskcontract.ScheduleEntry{{
			ID:         "blank-tz",
			Active:     true,
			TargetApp:  "auth",
			FullMethod: "auth.User/Login",
			CronExpr:   "* * * * *",
			Timezone:   "   ",
		}}}
		s := &Scheduler{
			runtimeScope: &testScope{logger: discardTaskLogger()},
			store:        store,
			queue:        &scriptTaskQueue{},
		}
		s.tick()
		if store.listCalls != 1 || store.listLimit != 50 {
			t.Fatalf("list calls=%d limit=%d", store.listCalls, store.listLimit)
		}
		if store.listCtx == nil {
			t.Fatal("expected background context")
		}
		if len(store.disabled) != 1 || store.disabled[0] != "blank-tz" {
			t.Fatalf("disabled = %#v", store.disabled)
		}
	})
}

func TestProcessScheduleGuards(t *testing.T) {
	now := time.Date(2026, 3, 1, 10, 15, 30, 0, time.UTC)

	newScheduler := func(store *scriptScheduleStore, queue *scriptTaskQueue, logger *slog.Logger) *Scheduler {
		return &Scheduler{
			runtimeScope: &testScope{
				ctx:    context.Background(),
				logger: logger,
			},
			runtimeOpts: runtimeOptions{initialized: true, dispatchDefaultMaxAttempts: 2, dispatchDefaultJobTimeoutMs: 4000},
			store:       store,
			queue:       queue,
		}
	}

	t.Run("invalid timezone and cron disable the schedule", func(t *testing.T) {
		store := &scriptScheduleStore{}
		queue := &scriptTaskQueue{}
		s := newScheduler(store, queue, discardTaskLogger())

		s.processSchedule(nil, dueGuardSchedule("bad-tz", "Not/AZone", "* * * * *", nil), now)
		s.processSchedule(nil, dueGuardSchedule("bad-cron", "UTC", "not a cron", nil), now)

		if len(store.disabled) != 2 || store.disabled[0] != "bad-tz" || store.disabled[1] != "bad-cron" {
			t.Fatalf("disabled = %#v", store.disabled)
		}
		if store.advanceCalls != 0 || len(queue.jobs) != 0 {
			t.Fatalf("advance=%d jobs=%d", store.advanceCalls, len(queue.jobs))
		}
	})

	t.Run("no matching cron slot returns without disabling", func(t *testing.T) {
		store := &scriptScheduleStore{advanceOK: true}
		queue := &scriptTaskQueue{}
		s := newScheduler(store, queue, discardTaskLogger())
		// Empty minutes: nextCronTime fails in one pass (covers the helper false path).
		if _, ok := nextCronTime(now, &cronFields{
			minutes: map[int]bool{},
			hours:   map[int]bool{0: true},
			dom:     map[int]bool{1: true},
			month:   map[int]bool{1: true},
			dow:     map[int]bool{0: true},
		}); ok {
			t.Fatal("empty minutes must not match")
		}
		// 31 February never matches; processSchedule must return without Disable/Enqueue.
		s.processSchedule(nil, dueGuardSchedule("never", "UTC", "0 0 31 2 *", nil), now)
		if store.advanceCalls != 0 || len(store.disabled) != 0 || len(store.nextIDs) != 0 || len(queue.jobs) != 0 {
			t.Fatalf("advance=%d disabled=%v next=%v jobs=%d", store.advanceCalls, store.disabled, store.nextIDs, len(queue.jobs))
		}
	})

	t.Run("lost compare-and-swap does not enqueue", func(t *testing.T) {
		for _, tc := range []struct {
			name string
			ok   bool
			err  error
		}{
			{name: "not updated", ok: false},
			{name: "store error", err: errors.New("advance failed")},
		} {
			t.Run(tc.name, func(t *testing.T) {
				store := &scriptScheduleStore{advanceOK: tc.ok, advanceErr: tc.err}
				queue := &scriptTaskQueue{}
				s := newScheduler(store, queue, discardTaskLogger())
				s.processSchedule(nil, dueGuardSchedule("due", "UTC", "* * * * *", nil), now)
				if store.advanceCalls != 1 {
					t.Fatalf("advance calls = %d", store.advanceCalls)
				}
				if len(queue.jobs) != 0 || len(store.triggered) != 0 {
					t.Fatalf("jobs=%d triggered=%v", len(queue.jobs), store.triggered)
				}
			})
		}
	})

	t.Run("enqueue failure is logged and does not mark triggered", func(t *testing.T) {
		var logs bytes.Buffer
		store := &scriptScheduleStore{advanceOK: true}
		queue := &scriptTaskQueue{err: errors.New("queue full")}
		s := newScheduler(store, queue, slog.New(slog.NewTextHandler(&logs, nil)))
		s.processSchedule(nil, dueGuardSchedule("enq", "UTC", "* * * * *", nil), now)
		if len(store.triggered) != 0 || len(queue.jobs) != 0 {
			t.Fatalf("triggered=%v jobs=%d", store.triggered, len(queue.jobs))
		}
		logged := logs.String()
		if !bytes.Contains(logs.Bytes(), []byte("task schedule enqueue failed")) || !bytes.Contains(logs.Bytes(), []byte("schedule_id=enq")) {
			t.Fatalf("log = %s", logged)
		}
	})

	t.Run("sanitize error does not enqueue", func(t *testing.T) {
		store := &scriptScheduleStore{advanceOK: true}
		queue := &scriptTaskQueue{}
		s := newScheduler(store, queue, discardTaskLogger())
		orig := sanitizeSchedulePayloadFn
		t.Cleanup(func() { sanitizeSchedulePayloadFn = orig })
		sanitizeSchedulePayloadFn = func(int, interface{}) (TruncateResult, error) {
			return TruncateResult{}, errors.New("sanitize boom")
		}
		s.processSchedule(nil, dueGuardSchedule("sanitize", "UTC", "* * * * *", nil), now)
		if len(queue.jobs) != 0 || len(store.triggered) != 0 {
			t.Fatalf("jobs=%d triggered=%v", len(queue.jobs), store.triggered)
		}
	})

	t.Run("non-map payload template does not enqueue", func(t *testing.T) {
		store := &scriptScheduleStore{advanceOK: true}
		queue := &scriptTaskQueue{}
		s := newScheduler(store, queue, discardTaskLogger())
		sch := dueGuardSchedule("array-payload", "UTC", "* * * * *", nil)
		sch.PayloadTemplate = []byte(`["a"]`)
		s.processSchedule(nil, sch, now)
		if len(queue.jobs) != 0 || len(store.triggered) != 0 {
			t.Fatalf("jobs=%d triggered=%v", len(queue.jobs), store.triggered)
		}
	})

	t.Run("non-map sanitized payload does not enqueue", func(t *testing.T) {
		store := &scriptScheduleStore{advanceOK: true}
		queue := &scriptTaskQueue{}
		s := newScheduler(store, queue, discardTaskLogger())
		orig := sanitizeSchedulePayloadFn
		t.Cleanup(func() { sanitizeSchedulePayloadFn = orig })
		sanitizeSchedulePayloadFn = func(int, interface{}) (TruncateResult, error) {
			return TruncateResult{Value: []any{"a"}}, nil
		}
		s.processSchedule(nil, dueGuardSchedule("sanitized-array", "UTC", "* * * * *", nil), now)
		if len(queue.jobs) != 0 || len(store.triggered) != 0 {
			t.Fatalf("jobs=%d triggered=%v", len(queue.jobs), store.triggered)
		}
	})

	t.Run("future next run is stored without enqueue", func(t *testing.T) {
		future := now.Add(2 * time.Hour)
		store := &scriptScheduleStore{advanceOK: true}
		queue := &scriptTaskQueue{}
		s := newScheduler(store, queue, discardTaskLogger())
		s.processSchedule(nil, dueGuardSchedule("future", "UTC", "* * * * *", &future), now)
		if store.advanceCalls != 0 || len(queue.jobs) != 0 {
			t.Fatalf("advance=%d jobs=%d", store.advanceCalls, len(queue.jobs))
		}
		want := time.Date(2026, 3, 1, 10, 16, 0, 0, time.UTC)
		if len(store.nextIDs) != 1 || store.nextIDs[0] != "future" || len(store.nextAt) != 1 || !store.nextAt[0].Equal(want) {
			t.Fatalf("next ids=%v at=%v", store.nextIDs, store.nextAt)
		}
	})
}
