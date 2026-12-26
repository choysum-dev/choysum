// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"fmt"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"io"
	"log/slog"
	"path/filepath"
	"testing"
	"time"
)

type contractStoreTestScope struct {
	ctx context.Context
	db  *gorm.DB
}

func (e *contractStoreTestScope) Run(fn func(runtimeScope scope.Scope) error) error { return fn(e) }
func (e *contractStoreTestScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(e)
}
func (e *contractStoreTestScope) Session() *scope.Session {
	if e == nil || e.db == nil {
		return nil
	}
	return &scope.Session{DB: e.db}
}
func (e *contractStoreTestScope) WithContext(ctx context.Context) scope.Scope {
	clone := *e
	clone.ctx = ctx
	return &clone
}
func (e *contractStoreTestScope) Context() context.Context { return e.ctx }
func (e *contractStoreTestScope) Logger() *slog.Logger     { return nil }
func (e *contractStoreTestScope) Config() *config.Config   { return nil }
func (e *contractStoreTestScope) FactoryInput() scope.FactoryInput {
	return nil
}

func newContractStoreTestDB(t *testing.T, name string) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), name)), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	return db
}

func TestTaskDBUsesContextScopeBeforeRuntimeScopeSession(t *testing.T) {
	baseDB := newContractStoreTestDB(t, "base.db")
	ctxDB := newContractStoreTestDB(t, "ctx.db")
	runtimeScope := &contractStoreTestScope{ctx: context.Background(), db: baseDB}
	ctx := scope.ContextWithScope(context.Background(), &contractStoreTestScope{ctx: context.Background(), db: ctxDB})

	db, err := taskDB(runtimeScope, ctx)
	if err != nil {
		t.Fatalf("taskDB() error = %v", err)
	}
	if err := db.Exec("CREATE TABLE ctx_only (id integer)").Error; err != nil {
		t.Fatalf("create ctx_only: %v", err)
	}
	if !ctxDB.Migrator().HasTable("ctx_only") {
		t.Fatal("expected context-bound session to receive write")
	}
	if baseDB.Migrator().HasTable("ctx_only") {
		t.Fatal("expected env session not to be used when context session exists")
	}
}

func TestTaskDBFallsBackToRuntimeScopeSession(t *testing.T) {
	baseDB := newContractStoreTestDB(t, "base.db")
	runtimeScope := &contractStoreTestScope{ctx: context.Background(), db: baseDB}

	db, err := taskDB(runtimeScope, nil)
	if err != nil {
		t.Fatalf("taskDB() error = %v", err)
	}
	if err := db.Exec("CREATE TABLE env_only (id integer)").Error; err != nil {
		t.Fatalf("create env_only: %v", err)
	}
	if !baseDB.Migrator().HasTable("env_only") {
		t.Fatal("expected env session to receive write")
	}
}

func TestTaskDBReturnsUnavailableWithoutSession(t *testing.T) {
	runtimeScope := &contractStoreTestScope{ctx: context.Background()}

	_, err := taskDB(runtimeScope, context.Background())
	if err == nil {
		t.Fatal("expected taskDB to fail when no session is available")
	}
	if err != errTaskStoreUnavailable {
		t.Fatalf("taskDB() error = %v, want %v", err, errTaskStoreUnavailable)
	}
}

func TestDBScheduleStoreUpdateNextRunAndDisable(t *testing.T) {
	ctx := context.Background()
	dsn := fmt.Sprintf("file:task_schedule_store_g9_%d?mode=memory&cache=shared", time.Now().UnixNano())
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&Job{}, &Schedule{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	now := time.Date(2026, 1, 20, 12, 0, 0, 0, time.UTC)
	next := now.Add(5 * time.Minute)
	sch := Schedule{
		Id:                "sch-g9",
		Active:            true,
		TargetApp:         "auth",
		FullMethod:        "auth.User/Login",
		PayloadTemplate:   []byte(`{}`),
		SchedulerUserId:   "admin",
		TriggeredByUserId: "admin",
		CronExpr:          "* * * * *",
		Timezone:          "UTC",
		NextRunAt:         &now,
		CreatedAt:         now,
		UpdatedAt:         now,
	}
	if err := db.Create(&sch).Error; err != nil {
		t.Fatalf("create schedule: %v", err)
	}

	runtimeScope := &testScope{
		ctx:    ctx,
		db:     db,
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg:    &config.Config{Task: config.NewDefaultTaskConfig()},
	}
	store := newTaskRuntimeScheduleStore(runtimeScope)

	updatedAt := now.Add(time.Minute)
	if err := store.UpdateNextRun(ctx, "sch-g9", next, updatedAt); err != nil {
		t.Fatalf("UpdateNextRun: %v", err)
	}
	var out Schedule
	if err := db.First(&out, "id = ?", "sch-g9").Error; err != nil {
		t.Fatalf("reload: %v", err)
	}
	if out.NextRunAt == nil || !out.NextRunAt.Equal(next) {
		t.Fatalf("NextRunAt = %v, want %v", out.NextRunAt, next)
	}
	if !out.UpdatedAt.Equal(updatedAt) {
		t.Fatalf("UpdatedAt = %v, want %v", out.UpdatedAt, updatedAt)
	}
	if !out.Active {
		t.Fatal("schedule should still be active after UpdateNextRun")
	}

	disabledAt := updatedAt.Add(time.Minute)
	if err := store.Disable(ctx, "sch-g9", disabledAt); err != nil {
		t.Fatalf("Disable: %v", err)
	}
	if err := db.First(&out, "id = ?", "sch-g9").Error; err != nil {
		t.Fatalf("reload after disable: %v", err)
	}
	if out.Active {
		t.Fatal("schedule should be inactive after Disable")
	}
	if !out.UpdatedAt.Equal(disabledAt) {
		t.Fatalf("UpdatedAt after disable = %v, want %v", out.UpdatedAt, disabledAt)
	}
}

func TestRuntimeQueueGetReturnsCancelFields(t *testing.T) {
	ctx := context.Background()
	db := newContractStoreTestDB(t, "queue-get.db")
	if err := db.AutoMigrate(&Job{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	now := time.Date(2026, 1, 20, 12, 0, 0, 0, time.UTC)
	if err := db.Create(&Job{
		Id:                "job-cancel",
		TargetApp:         "task",
		FullMethod:        "task.WorkerEcho/Run",
		SchedulerUserId:   "admin",
		TriggeredByUserId: "admin",
		Status:            "dispatching",
		RunAfter:          now,
		CancelRequestedAt: &now,
		CreatedAt:         now,
		UpdatedAt:         now,
	}).Error; err != nil {
		t.Fatalf("create job: %v", err)
	}

	queue := RuntimeQueue(&contractStoreTestScope{ctx: ctx, db: db})
	got, err := queue.Get(ctx, "job-cancel")
	if err != nil {
		t.Fatalf("Get: %v", err)
	}
	if got == nil || got.Status != "dispatching" || got.CancelRequestedAt == nil || !got.CancelRequestedAt.Equal(now) {
		t.Fatalf("Get cancel fields = %#v", got)
	}
}

func TestDBScheduleStoreUnavailableWithoutDB(t *testing.T) {
	store := newTaskRuntimeScheduleStore(nil)
	if err := store.UpdateNextRun(context.Background(), "x", time.Now(), time.Now()); err == nil {
		t.Fatal("expected unavailable error")
	}
	if err := store.Disable(context.Background(), "x", time.Now()); err == nil {
		t.Fatal("expected unavailable error")
	}
}

func TestNormalizeMaxBytesAndExtractGrpcCode(t *testing.T) {
	if got := normalizeMaxBytes(0, 64); got != 64 {
		t.Fatalf("normalizeMaxBytes fallback = %d", got)
	}
	if got := normalizeMaxBytes(128, 64); got != 128 {
		t.Fatalf("normalizeMaxBytes positive = %d", got)
	}

	if _, ok := extractGrpcCode(nil); ok {
		t.Fatal("nil should not extract")
	}
	code, ok := extractGrpcCode(map[string]any{"grpc_code": float64(16)})
	if !ok || code != 16 {
		t.Fatalf("float64 code = %d ok=%v", code, ok)
	}
	code, ok = extractGrpcCode(map[string]any{"grpc_code": int(7)})
	if !ok || code != 7 {
		t.Fatalf("int code = %d ok=%v", code, ok)
	}
}
