// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type claimQueueStub struct {
	stubTaskQueue
	claimed bool
	err     error
	calls   int
}

func (q *claimQueueStub) TryClaim(context.Context, string, time.Time) (bool, error) {
	q.calls++
	return q.claimed, q.err
}

func TestTryClaim_Residuals(t *testing.T) {
	t.Parallel()

	now := time.Now().UTC()
	d := NewDispatcher(&testScope{
		ctx:    context.Background(),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg:    &config.Config{Task: config.NewDefaultTaskConfig()},
	}, nil)

	stub := &claimQueueStub{claimed: true}
	d.queue = stub
	if !d.tryClaim(nil, "job-1", now) || stub.calls != 1 {
		t.Fatalf("queue claim true: calls=%d", stub.calls)
	}
	stub.claimed = false
	stub.err = errors.New("claim failed")
	if d.tryClaim(nil, "job-1", now) {
		t.Fatal("queue claim error should be false")
	}

	// DB fallback when queue is unset.
	d.queue = nil
	if d.tryClaim(nil, "job-1", now) {
		t.Fatal("nil db should be false")
	}

	dsn := "file:task_tryclaim_h5?mode=memory&cache=shared"
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	if err := db.AutoMigrate(&Job{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	job := Job{
		Id:                "job-queued",
		TargetApp:         "auth",
		FullMethod:        "auth.User/Login",
		SchedulerUserId:   "admin",
		TriggeredByUserId: "admin",
		Status:            "queued",
		RunAfter:          now,
		CreatedAt:         now,
		UpdatedAt:         now,
	}
	if err := db.Create(&job).Error; err != nil {
		t.Fatalf("create: %v", err)
	}
	if !d.tryClaim(db, job.Id, now) {
		t.Fatal("queued job should claim")
	}
	var got Job
	if err := db.Where("id = ?", job.Id).First(&got).Error; err != nil {
		t.Fatalf("load: %v", err)
	}
	if got.Status != "dispatching" {
		t.Fatalf("status = %s, want dispatching", got.Status)
	}
	if d.tryClaim(db, job.Id, now) {
		t.Fatal("already dispatching should not claim again")
	}
}

func TestReleaseAppSlotAndSchedulerHelpers_Residuals(t *testing.T) {
	t.Parallel()

	d := NewDispatcher(&testScope{cfg: &config.Config{Task: config.NewDefaultTaskConfig()}}, nil)
	d.runtimeOpts.dispatchMaxConcurrencyPerApp = 0
	d.releaseAppSlot("auth") // no-op when cap <= 0

	d.runtimeOpts.dispatchMaxConcurrencyPerApp = 2
	d.appInFly = map[string]int{"auth": 2}
	d.releaseAppSlot("auth")
	if d.appInFly["auth"] != 1 {
		t.Fatalf("decrement = %d", d.appInFly["auth"])
	}
	d.releaseAppSlot("auth")
	if _, ok := d.appInFly["auth"]; ok {
		t.Fatalf("expected delete when count reaches 0, got %#v", d.appInFly)
	}

	s := NewScheduler(&testScope{cfg: &config.Config{Task: config.NewDefaultTaskConfig()}})
	if got := s.defaultMaxAttempts(); got <= 0 {
		t.Fatalf("defaultMaxAttempts = %d", got)
	}
	if got := resolveScheduleTimeoutMs(nil, 5000); got != 5000 {
		t.Fatalf("nil schedule = %d", got)
	}
	if got := resolveScheduleTimeoutMs(&Schedule{TimeoutMs: 12345}, 5000); got != 12345 {
		t.Fatalf("override = %d", got)
	}
}
