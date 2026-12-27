// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package schema

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
)

func TestTaskJobExecutionHelpers(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	if err := ensureTaskJobExecutionTable(&schemaTestScope{}); err != nil {
		t.Fatalf("ensureTaskJobExecutionTable(nil session) error = %v", err)
	}
	if err := ensureTaskJobExecutionTable(nil); err != nil {
		t.Fatalf("ensureTaskJobExecutionTable(nil) error = %v", err)
	}
	if err := ensureTaskJobExecutionTable(&schemaTestScope{session: &scope.Session{}}); err != nil {
		t.Fatalf("ensureTaskJobExecutionTable(nil DB) error = %v", err)
	}
	if err := ensureTaskJobExecutionTable(&schemaTestScope{session: &scope.Session{DB: &gorm.DB{}}}); err != nil {
		t.Fatalf("ensureTaskJobExecutionTable(nil Config) error = %v", err)
	}
	if err := ensureTaskJobExecutionTable(runtimeScope); err != nil {
		t.Fatalf("ensureTaskJobExecutionTable(env) error = %v", err)
	}
	if !runtimeScope.Session().DB.Migrator().HasTable("task_job_execution") {
		t.Fatal("expected task_job_execution table to be migrated")
	}
	for _, col := range []string{"id", "deleted_at", "created_uid", "updated_uid", "deleted_uid"} {
		if !runtimeScope.Session().DB.Migrator().HasColumn("task_job_execution", col) {
			t.Fatalf("expected task_job_execution.%s", col)
		}
	}

	closedRuntimeScope := newSchemaTestScope(t)
	sqlDB, err := closedRuntimeScope.Session().DB.DB()
	if err != nil {
		t.Fatalf("DB() error = %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("Close() error = %v", err)
	}
	if err := ensureTaskJobExecutionTable(closedRuntimeScope); err == nil {
		t.Fatal("expected ensureTaskJobExecutionTable() to fail on closed database")
	}
	if _, err := taskJobExecutionUniqueJobIDReady(closedRuntimeScope.Session().DB, "task_job_execution"); err == nil {
		t.Fatal("expected unique ready inspect to fail on closed database")
	}
}
