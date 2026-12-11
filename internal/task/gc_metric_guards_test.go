// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestGarbageCollectorPurgeEmitsDeleteMetrics(t *testing.T) {
	db := openGCGuardDB(t)
	if err := db.Exec(`CREATE TABLE metric_kept (
		id text primary key,
		status text,
		finished_at datetime,
		full_method text
	)`).Error; err != nil {
		t.Fatal(err)
	}
	old := time.Now().UTC().Add(-72 * time.Hour)
	if err := db.Exec(
		`INSERT INTO metric_kept (id, status, finished_at, full_method) VALUES (?, ?, ?, ?)`,
		"old-succeeded", "succeeded", old, "auth.User/Login",
	).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(
		`INSERT INTO metric_kept (id, status, finished_at, full_method) VALUES (?, ?, ?, ?)`,
		"old-failed", "failed", old, "auth.User/Login",
	).Error; err != nil {
		t.Fatal(err)
	}

	runtimeScope := &gcTestScope{
		ctx:    context.Background(),
		db:     db,
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg:    &config.Config{Task: config.NewDefaultTaskConfig()},
	}
	gc := NewGarbageCollector(runtimeScope)
	cutoff := time.Now().UTC().Add(-24 * time.Hour)
	gc.purgeByStatus(db, "metric_kept", "id", "succeeded", &cutoff, 10)
	gc.purgeByStatusWithMethod(db, "metric_kept", "id", "full_method", "auth.User/Login", "failed", &cutoff, 10)
}
