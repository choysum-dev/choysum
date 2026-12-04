// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestDBScheduleStoreUpdateNextRunAndDisable(t *testing.T) {
	ctx := context.Background()
	dsn := fmt.Sprintf("file:task_schedule_store_g9_%d?mode=memory&cache=shared", time.Now().UnixNano())+strings.ReplaceAll(t.Name(), "/", "_")+"?mode=memory&cache=shared"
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
