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

func TestTaskJobExecutionIDBackfillAndColumnInspect(t *testing.T) {
	if err := backfillTaskJobExecutionIDs(nil); err != nil {
		t.Fatalf("nil db backfill: %v", err)
	}
	if taskJobExecutionHasColumn(nil, "task_job_execution", "id") {
		t.Fatal("nil db should not report columns")
	}

	runtimeScope := newSchemaTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.Exec(`CREATE TABLE task_job_execution (job_id varchar(64) NOT NULL, id char(20))`).Error; err != nil {
		t.Fatal(err)
	}
	twenty := "abcdefghijklmnopqrst"
	if err := db.Exec(`INSERT INTO task_job_execution (job_id, id) VALUES (?, ''), (?, ''), (?, 'already-filled-idxxxx')`,
		twenty, "short-job", "filled-job").Error; err != nil {
		t.Fatal(err)
	}
	if err := backfillTaskJobExecutionIDs(db); err != nil {
		t.Fatalf("backfill: %v", err)
	}
	var gotTwenty, gotShort, gotFilled string
	if err := db.Raw(`SELECT id FROM task_job_execution WHERE job_id = ?`, twenty).Scan(&gotTwenty).Error; err != nil {
		t.Fatal(err)
	}
	if gotTwenty != twenty {
		t.Fatalf("20-char job_id backfill = %q", gotTwenty)
	}
	if err := db.Raw(`SELECT id FROM task_job_execution WHERE job_id = ?`, "short-job").Scan(&gotShort).Error; err != nil {
		t.Fatal(err)
	}
	if len(gotShort) != 20 {
		t.Fatalf("short job_id backfill = %q", gotShort)
	}
	if err := db.Raw(`SELECT id FROM task_job_execution WHERE job_id = ?`, "filled-job").Scan(&gotFilled).Error; err != nil {
		t.Fatal(err)
	}
	if gotFilled != "already-filled-idxxxx" {
		t.Fatalf("filled id overwritten: %q", gotFilled)
	}

	closed := newSchemaTestScope(t)
	sqlDB, err := closed.Session().DB.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	_ = taskJobExecutionHasColumn(closed.Session().DB, "task_job_execution", "id")
	if err := backfillTaskJobExecutionIDs(closed.Session().DB); err == nil {
		t.Fatal("expected backfill list to fail on closed database")
	}

	failing := newSchemaTestScope(t)
	failDB := failing.Session().DB
	if err := failDB.Exec(`CREATE TABLE task_job_execution (job_id varchar(64) NOT NULL, id char(20))`).Error; err != nil {
		t.Fatal(err)
	}
	if err := failDB.Exec(`INSERT INTO task_job_execution (job_id, id) VALUES ('abcdefghijklmnopqrst', '')`).Error; err != nil {
		t.Fatal(err)
	}
	if err := failDB.Exec(`CREATE TRIGGER fail_task_job_execution_id BEFORE UPDATE OF id ON task_job_execution BEGIN SELECT RAISE(FAIL, 'backfill blocked'); END;`).Error; err != nil {
		t.Fatal(err)
	}
	if err := backfillTaskJobExecutionIDs(failDB); err == nil {
		t.Fatal("expected backfill update to fail")
	}

	ensureFail := newSchemaTestScope(t)
	if err := ensureTaskJobExecutionTable(ensureFail); err != nil {
		t.Fatalf("ensureTaskJobExecutionTable: %v", err)
	}
	ensureDB := ensureFail.Session().DB
	if err := ensureDB.Exec(`INSERT INTO task_job_execution (id, job_id, status) VALUES ('abcdefghijklmnopqrst', 'abcdefghijklmnopqrst', 'queued')`).Error; err != nil {
		t.Fatal(err)
	}
	if err := ensureDB.Exec(`UPDATE task_job_execution SET id = ''`).Error; err != nil {
		t.Fatal(err)
	}
	if err := ensureDB.Exec(`CREATE TRIGGER fail_task_job_execution_ensure_id BEFORE UPDATE OF id ON task_job_execution BEGIN SELECT RAISE(FAIL, 'ensure backfill blocked'); END;`).Error; err != nil {
		t.Fatal(err)
	}
	if err := ensureTaskJobExecutionTable(ensureFail); err == nil {
		t.Fatal("expected ensureTaskJobExecutionTable to return the backfill error")
	}
}
