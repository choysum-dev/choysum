// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"io"
	"log/slog"
	"path/filepath"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func openGCGuardDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "gc.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	return db
}

func TestGarbageCollectorNilGuards(t *testing.T) {
	opts := (*GarbageCollector)(nil).resolvedRuntimeOptions()
	if !opts.initialized || opts.retention == nil || opts.retention.TaskJob == nil {
		t.Fatalf("nil collector options = %+v", opts)
	}

	NewGarbageCollector(nil).collectOnce()
	(&GarbageCollector{}).emitMetric("task_gc_deleted", map[string]any{"count": int64(1)})

	gc := &GarbageCollector{runtimeOpts: runtimeOptions{initialized: true}}
	retention := gc.retentionConfig()
	if retention == nil || retention.TaskJob == nil || retention.TaskExecution == nil {
		t.Fatalf("default retention = %#v", retention)
	}
	if retention.TaskJob.SucceededDays != 30 || retention.TaskExecution.FailedDays != 30 {
		t.Fatalf("unexpected default windows: job=%d exec failed=%d", retention.TaskJob.SucceededDays, retention.TaskExecution.FailedDays)
	}
}

func TestGarbageCollectorCollectOnceSkipsNilRetention(t *testing.T) {
	original := garbageCollectorRetentionConfig
	t.Cleanup(func() { garbageCollectorRetentionConfig = original })
	garbageCollectorRetentionConfig = func(*GarbageCollector) *config.TaskRetentionConfig { return nil }

	runtimeScope := &gcTestScope{
		ctx:    context.Background(),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg:    &config.Config{Task: config.NewDefaultTaskConfig()},
	}
	NewGarbageCollector(runtimeScope).collectOnce()
}

func TestGarbageCollectorCollectOnceSkipsNilDB(t *testing.T) {
	runtimeScope := &gcTestScope{
		ctx:    context.Background(),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg:    &config.Config{Task: config.NewDefaultTaskConfig()},
	}
	NewGarbageCollector(runtimeScope).collectOnce()
}

func TestGarbageCollectorPurgeGuards(t *testing.T) {
	db := openGCGuardDB(t)
	if err := db.Exec(`CREATE TABLE kept (
		id text primary key,
		status text,
		finished_at datetime,
		full_method text
	)`).Error; err != nil {
		t.Fatalf("create table: %v", err)
	}
	old := time.Now().UTC().Add(-72 * time.Hour)
	fresh := time.Now().UTC().Add(-time.Hour)
	for _, row := range []struct {
		id, status string
		finished   time.Time
	}{
		{"old-ok", "succeeded", old},
		{"fresh-ok", "succeeded", fresh},
		{"old-failed", "failed", old},
	} {
		if err := db.Exec(
			`INSERT INTO kept (id, status, finished_at, full_method) VALUES (?, ?, ?, ?)`,
			row.id, row.status, row.finished, "auth.User/Login",
		).Error; err != nil {
			t.Fatalf("insert %s: %v", row.id, err)
		}
	}

	runtimeScope := &gcTestScope{
		ctx:    context.Background(),
		db:     db,
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg:    &config.Config{Task: config.NewDefaultTaskConfig()},
	}
	gc := NewGarbageCollector(runtimeScope)
	cutoff := time.Now().UTC().Add(-24 * time.Hour)

	gc.purgeTaskJob(db, cutoff, nil)
	gc.purgeTaskExecution(db, cutoff, nil)
	gc.purgeByStatus(nil, "kept", "id", "succeeded", &cutoff, 10)
	gc.purgeByStatus(db, "kept", "id", "succeeded", nil, 10)
	gc.purgeByStatus(db, "kept", "id", "succeeded", &cutoff, 0)
	gc.purgeByStatusWithMethod(nil, "kept", "id", "full_method", "auth.User/Login", "succeeded", &cutoff, 10)
	gc.purgeByStatusWithMethod(db, "kept", "id", "full_method", "auth.User/Login", "succeeded", nil, 10)
	gc.purgeByStatusWithMethod(db, "kept", "id", "full_method", "auth.User/Login", "succeeded", &cutoff, 0)
	gc.purgeOverrides(db, "kept", "id", "full_method", map[string]*config.TaskRetentionPolicy{
		"":                {SucceededDays: 1, FailedDays: 1, CancelledDays: 1},
		"auth.User/Login": nil,
	})

	// Positive path: status+cutoff predicate deletes only the aged succeeded row.
	gc.purgeByStatus(db, "kept", "id", "succeeded", &cutoff, 10)
	var ids []string
	if err := db.Table("kept").Order("id").Pluck("id", &ids).Error; err != nil {
		t.Fatalf("pluck: %v", err)
	}
	if len(ids) != 2 || ids[0] != "fresh-ok" || ids[1] != "old-failed" {
		t.Fatalf("after succeeded purge ids=%v, want [fresh-ok old-failed]", ids)
	}

	gc.purgeByStatusWithMethod(db, "kept", "id", "full_method", "auth.User/Login", "failed", &cutoff, 10)
	if err := db.Table("kept").Order("id").Pluck("id", &ids).Error; err != nil {
		t.Fatalf("pluck: %v", err)
	}
	if len(ids) != 1 || ids[0] != "fresh-ok" {
		t.Fatalf("after failed+method purge ids=%v, want [fresh-ok]", ids)
	}

	// Error path: blocked DELETE is swallowed and leaves the remaining row.
	if err := db.Exec(`CREATE TRIGGER kept_block_delete BEFORE DELETE ON kept BEGIN SELECT RAISE(ABORT, 'blocked'); END`).Error; err != nil {
		t.Fatalf("create trigger: %v", err)
	}
	gc.purgeByStatus(db, "kept", "id", "succeeded", &cutoff, 10)
	gc.purgeByStatusWithMethod(db, "kept", "id", "full_method", "auth.User/Login", "failed", &cutoff, 10)
	var n int64
	if err := db.Table("kept").Count(&n).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if n != 1 {
		t.Fatalf("rows = %d, want the blocked delete to keep the fresh row", n)
	}
}

func TestGarbageCollectorPurgeDeleteErrorPaths(t *testing.T) {
	db := openGCGuardDB(t)
	if err := db.Exec(`CREATE TABLE purge_err (
		id text primary key,
		status text,
		finished_at datetime,
		full_method text
	)`).Error; err != nil {
		t.Fatal(err)
	}
	old := time.Now().UTC().Add(-72 * time.Hour)
	for _, row := range []struct{ id, status string }{
		{"old-succeeded", "succeeded"},
		{"old-failed", "failed"},
	} {
		if err := db.Exec(
			`INSERT INTO purge_err (id, status, finished_at, full_method) VALUES (?, ?, ?, ?)`,
			row.id, row.status, old, "auth.User/Login",
		).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Exec(`CREATE TRIGGER purge_err_block_delete BEFORE DELETE ON purge_err BEGIN SELECT RAISE(ABORT, 'blocked'); END`).Error; err != nil {
		t.Fatal(err)
	}

	gc := &GarbageCollector{batch: 10}
	cutoff := time.Now().UTC().Add(-24 * time.Hour)
	gc.purgeByStatus(db, "purge_err", "id", "succeeded", &cutoff, 10)
	gc.purgeByStatusWithMethod(db, "purge_err", "id", "full_method", "auth.User/Login", "failed", &cutoff, 10)

	var n int64
	if err := db.Table("purge_err").Count(&n).Error; err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Fatalf("rows = %d, want purge errors to leave both aged rows", n)
	}
}

func TestGarbageCollectorPurgePluckErrorSwallowed(t *testing.T) {
	db := openGCGuardDB(t)
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.Close()

	gc := &GarbageCollector{batch: 10}
	cutoff := time.Now().UTC().Add(-24 * time.Hour)
	gc.purgeByStatus(db, "missing", "id", "succeeded", &cutoff, 10)
	gc.purgeByStatusWithMethod(db, "missing", "id", "full_method", "auth.User/Login", "failed", &cutoff, 10)
}
