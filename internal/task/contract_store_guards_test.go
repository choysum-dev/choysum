// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
	taskcontract "github.com/choysum-dev/choysum/pkg/task"
	"gorm.io/gorm"
)

// contextDropsDBScope rebinds to a session handle that has no DB, so taskDB
// falls back to the runtime session DBForScope rejected.
type contextDropsDBScope struct {
	ctx context.Context
	db  *gorm.DB
}

func (s *contextDropsDBScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *contextDropsDBScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(s)
}
func (s *contextDropsDBScope) WithContext(ctx context.Context) scope.Scope {
	clone := *s
	clone.ctx = ctx
	clone.db = nil
	return &clone
}
func (s *contextDropsDBScope) Context() context.Context { return s.ctx }
func (s *contextDropsDBScope) Logger() *slog.Logger     { return nil }
func (s *contextDropsDBScope) Session() *scope.Session {
	if s.db == nil {
		return &scope.Session{}
	}
	return &scope.Session{DB: s.db}
}

// lateSessionScope misses the first Session lookup and then exposes the runtime DB.
// A nil context therefore returns that handle without WithContext.
type lateSessionScope struct {
	ctx   context.Context
	db    *gorm.DB
	calls int
}

func (s *lateSessionScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *lateSessionScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(s)
}
func (s *lateSessionScope) WithContext(ctx context.Context) scope.Scope {
	clone := *s
	clone.ctx = ctx
	return &clone
}
func (s *lateSessionScope) Context() context.Context { return s.ctx }
func (s *lateSessionScope) Logger() *slog.Logger     { return nil }
func (s *lateSessionScope) Session() *scope.Session {
	s.calls++
	if s.calls == 1 {
		return nil
	}
	return &scope.Session{DB: s.db}
}

func TestTaskDBReturnsRuntimeDBWhenNilContextMissesFirstLookup(t *testing.T) {
	db := newContractStoreTestDB(t, "late-session.db")
	runtimeScope := &lateSessionScope{ctx: context.Background(), db: db}

	got, err := taskDB(runtimeScope, nil)
	if err != nil {
		t.Fatalf("taskDB() error = %v", err)
	}
	if err := got.Exec(`CREATE TABLE late_hit (id integer)`).Error; err != nil {
		t.Fatalf("create late_hit: %v", err)
	}
	if !db.Migrator().HasTable("late_hit") {
		t.Fatal("expected the runtime session to receive the write")
	}
	if runtimeScope.calls < 2 {
		t.Fatalf("session lookups = %d, want the first miss and a later hit", runtimeScope.calls)
	}
}

func TestTaskDBUsesRuntimeSessionWhenContextSessionHasNoDB(t *testing.T) {
	db := newContractStoreTestDB(t, "fallback.db")
	runtimeScope := &contextDropsDBScope{ctx: context.Background(), db: db}

	got, err := taskDB(runtimeScope, context.Background())
	if err != nil {
		t.Fatalf("taskDB() error = %v", err)
	}
	if err := got.Exec(`CREATE TABLE fallback_hit (id integer)`).Error; err != nil {
		t.Fatalf("create fallback_hit: %v", err)
	}
	if !db.Migrator().HasTable("fallback_hit") {
		t.Fatal("expected runtime session to receive the write")
	}
}

func TestContractStoreMethodsFailWithoutSession(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC()
	queue := newTaskRuntimeQueue(&contractStoreTestScope{ctx: ctx})
	store := newTaskRuntimeScheduleStore(&contractStoreTestScope{ctx: ctx})

	if err := queue.Enqueue(ctx, taskcontract.QueueJob{ID: "missing"}); !errors.Is(err, errTaskStoreUnavailable) {
		t.Fatalf("Enqueue error = %v", err)
	}
	if _, err := queue.ListReady(ctx, now, 1); !errors.Is(err, errTaskStoreUnavailable) {
		t.Fatalf("ListReady error = %v", err)
	}
	if _, err := queue.TryClaim(ctx, "missing", now); !errors.Is(err, errTaskStoreUnavailable) {
		t.Fatalf("TryClaim error = %v", err)
	}
	if _, err := queue.Get(ctx, "missing"); !errors.Is(err, errTaskStoreUnavailable) {
		t.Fatalf("Get error = %v", err)
	}
	if err := queue.UpdateAttempt(ctx, "missing", 1, now); !errors.Is(err, errTaskStoreUnavailable) {
		t.Fatalf("UpdateAttempt error = %v", err)
	}
	if err := queue.MarkSucceeded(ctx, "missing", taskcontract.QueueSuccess{}); !errors.Is(err, errTaskStoreUnavailable) {
		t.Fatalf("MarkSucceeded error = %v", err)
	}
	if err := queue.MarkFailed(ctx, "missing", taskcontract.QueueFailure{}); !errors.Is(err, errTaskStoreUnavailable) {
		t.Fatalf("MarkFailed error = %v", err)
	}
	if err := queue.Retry(ctx, "missing", taskcontract.QueueRetry{}); !errors.Is(err, errTaskStoreUnavailable) {
		t.Fatalf("Retry error = %v", err)
	}
	if err := queue.MarkCancelled(ctx, "missing", taskcontract.QueueCancellation{}); !errors.Is(err, errTaskStoreUnavailable) {
		t.Fatalf("MarkCancelled error = %v", err)
	}
	if _, err := store.ListDue(ctx, now, 1); !errors.Is(err, errTaskStoreUnavailable) {
		t.Fatalf("ListDue error = %v", err)
	}
	if _, err := store.TryAdvanceDue(ctx, "missing", now, now, now); !errors.Is(err, errTaskStoreUnavailable) {
		t.Fatalf("TryAdvanceDue error = %v", err)
	}
	if err := store.MarkTriggered(ctx, "missing", now, now); !errors.Is(err, errTaskStoreUnavailable) {
		t.Fatalf("MarkTriggered error = %v", err)
	}
}

func TestContractStoreQueryErrors(t *testing.T) {
	ctx := context.Background()
	now := time.Now().UTC()
	db := newContractStoreTestDB(t, "missing-tables.db")
	runtimeScope := &testScope{
		ctx: ctx,
		db:  db,
		cfg: &config.Config{Task: config.NewDefaultTaskConfig()},
	}
	queue := newTaskRuntimeQueue(runtimeScope)

	if _, err := queue.ListReady(ctx, now, 5); err == nil || !strings.Contains(err.Error(), "no such table") {
		t.Fatalf("ListReady error = %v", err)
	}

	if err := db.AutoMigrate(&Job{}); err != nil {
		t.Fatalf("migrate jobs: %v", err)
	}
	if _, err := queue.Get(ctx, "missing-job"); !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("Get error = %v, want record not found", err)
	}
}

func TestScheduleStoreListDueSQLite(t *testing.T) {
	ctx := context.Background()
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	past := now.Add(-time.Minute)
	future := now.Add(time.Hour)

	t.Run("missing table returns the query error", func(t *testing.T) {
		db := newContractStoreTestDB(t, "schedule-missing.db")
		runtimeScope := &testScope{
			ctx: ctx,
			db:  db,
			cfg: &config.Config{
				Db:   &config.DbConfig{Dialect: "sqlite"},
				Task: config.NewDefaultTaskConfig(),
			},
		}
		if !isSQLiteConfig(runtimeScope) {
			t.Fatal("expected sqlite dialect")
		}
		_, err := newTaskRuntimeScheduleStore(runtimeScope).ListDue(ctx, now, 10)
		if err == nil || !strings.Contains(err.Error(), "no such table") {
			t.Fatalf("ListDue error = %v", err)
		}
	})

	t.Run("datetime predicate returns due rows only", func(t *testing.T) {
		db := newContractStoreTestDB(t, "schedule-due.db")
		if err := db.AutoMigrate(&Schedule{}); err != nil {
			t.Fatalf("migrate: %v", err)
		}
		rows := []Schedule{
			{Id: "due", Active: true, TargetApp: "auth", FullMethod: "auth.User/Login", CronExpr: "* * * * *", Timezone: "UTC", NextRunAt: &past, CreatedAt: now, UpdatedAt: now},
			{Id: "future", Active: true, TargetApp: "auth", FullMethod: "auth.User/Login", CronExpr: "* * * * *", Timezone: "UTC", NextRunAt: &future, CreatedAt: now, UpdatedAt: now},
			{Id: "inactive", Active: false, TargetApp: "auth", FullMethod: "auth.User/Login", CronExpr: "* * * * *", Timezone: "UTC", NextRunAt: &past, CreatedAt: now, UpdatedAt: now},
			{Id: "unset", Active: true, TargetApp: "auth", FullMethod: "auth.User/Login", CronExpr: "* * * * *", Timezone: "UTC", CreatedAt: now, UpdatedAt: now},
		}
		for i := range rows {
			rows[i].SchedulerUserId = "admin"
			rows[i].TriggeredByUserId = "admin"
			if err := db.Create(&rows[i]).Error; err != nil {
				t.Fatalf("create %s: %v", rows[i].Id, err)
			}
		}
		runtimeScope := &testScope{
			ctx: ctx,
			db:  db,
			cfg: &config.Config{
				Db:   &config.DbConfig{Dialect: "sqlite"},
				Task: config.NewDefaultTaskConfig(),
			},
		}
		got, err := newTaskRuntimeScheduleStore(runtimeScope).ListDue(ctx, now, 10)
		if err != nil {
			t.Fatalf("ListDue error = %v", err)
		}
		ids := map[string]bool{}
		for _, entry := range got {
			ids[entry.ID] = true
		}
		if !ids["due"] || !ids["unset"] || ids["future"] || ids["inactive"] {
			t.Fatalf("due ids = %#v", ids)
		}
	})
}
