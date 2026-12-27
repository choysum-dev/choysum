// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package schema

import (
	"fmt"
	"strings"

	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
	"gorm.io/gorm"
)

func taskJobExecutionColumns() []ColumnSpec {
	size64 := 64
	size32 := 32
	size128 := 128
	size20 := 20
	size255 := 255
	return []ColumnSpec{
		{Name: "id", FieldName: "Id", PhysicalType: "char", Size: &size20, PrimaryKey: true, NotNull: true},
		{Name: "job_id", FieldName: "JobId", PhysicalType: "varchar", Size: &size64, NotNull: true, UniqueIndex: true},
		{Name: "status", FieldName: "Status", PhysicalType: "varchar", Size: &size32, Indexed: true},
		{Name: "lease_owner", FieldName: "LeaseOwner", PhysicalType: "varchar", Size: &size128, Indexed: true},
		{Name: "lease_until", FieldName: "LeaseUntil", PhysicalType: "datetime", Indexed: true},
		{Name: "attempt", FieldName: "Attempt", PhysicalType: "int"},
		{Name: "scheduler_user_id", FieldName: "SchedulerUserId", PhysicalType: "varchar", Size: &size20, Indexed: true},
		{Name: "triggered_by_user_id", FieldName: "TriggeredByUserId", PhysicalType: "varchar", Size: &size20, Indexed: true},
		{Name: "full_method", FieldName: "FullMethod", PhysicalType: "varchar", Size: &size255, Indexed: true},
		{Name: "payload_json", FieldName: "PayloadJson", PhysicalType: "jsonobject"},
		{Name: "result_json", FieldName: "ResultJson", PhysicalType: "jsonobject"},
		{Name: "result_hash", FieldName: "ResultHash", PhysicalType: "varchar", Size: &size128},
		{Name: "result_truncated", FieldName: "ResultTruncated", PhysicalType: "boolean"},
		{Name: "error_json", FieldName: "ErrorJson", PhysicalType: "jsonobject"},
		{Name: "error_hash", FieldName: "ErrorHash", PhysicalType: "varchar", Size: &size128},
		{Name: "error_truncated", FieldName: "ErrorTruncated", PhysicalType: "boolean"},
		{Name: "cancelled_at", FieldName: "CancelledAt", PhysicalType: "datetime", Indexed: true},
		{Name: "started_at", FieldName: "StartedAt", PhysicalType: "datetime", Indexed: true},
		{Name: "finished_at", FieldName: "FinishedAt", PhysicalType: "datetime", Indexed: true},
		{Name: "created_at", FieldName: "CreatedAt", PhysicalType: "datetime", Indexed: true},
		{Name: "updated_at", FieldName: "UpdatedAt", PhysicalType: "datetime", Indexed: true},
		{Name: "deleted_at", FieldName: "DeletedAt", PhysicalType: "datetime", Indexed: true},
		{Name: "created_uid", FieldName: "CreatedUid", PhysicalType: "char", Size: &size20, Indexed: true},
		{Name: "updated_uid", FieldName: "UpdatedUid", PhysicalType: "char", Size: &size20, Indexed: true},
		{Name: "deleted_uid", FieldName: "DeletedUid", PhysicalType: "char", Size: &size20, Indexed: true},
	}
}

// addColumnSpecForExistingTable drops PK/NOT NULL so SQLite/Postgres can add
// BaseModel columns onto a populated Go-owned execution table.
func addColumnSpecForExistingTable(col ColumnSpec) ColumnSpec {
	if col.Name != "id" {
		return col
	}
	col.PrimaryKey = false
	col.NotNull = false
	return col
}

var (
	structForCreateTableFn         = structForCreateTable
	structForAddColumnFn           = structForAddColumn
	ensureTaskJobIndexesFn         = ensureIndexesForColumn
	taskJobExecutionColumnsFn      = taskJobExecutionColumns
	taskJobUniqueJobIDReadyFn      = taskJobExecutionUniqueJobIDReady
	taskJobExecutionIndexesReadyFn = taskJobExecutionIndexesReady
	taskJobAddColumnFn             = func(mig gorm.Migrator, value any, name string) error {
		return mig.AddColumn(value, name)
	}
)

func schemaDialectName(dialector gorm.Dialector) string {
	if dialector == nil {
		return "sqlite"
	}
	switch strings.ToLower(dialector.Name()) {
	case "postgres", "postgresql":
		return "postgres"
	case "mysql", "mariadb":
		return "mysql"
	case "sqlserver":
		return "sqlserver"
	default:
		return "sqlite"
	}
}

func ensureTaskJobExecutionTable(runtimeScope scope.Scope) error {
	if runtimeScope == nil || runtimeScope.Session() == nil {
		return nil
	}
	db := runtimeScope.Session()
	// Session embeds *gorm.DB; a non-nil Session with nil DB/Config would panic on Dialector.
	if db.DB == nil || db.Config == nil {
		return nil
	}
	dialect := schemaDialectName(db.Dialector)
	const table = "task_job_execution"
	cols := taskJobExecutionColumnsFn()
	if !db.Migrator().HasTable(table) {
		inst, err := structForCreateTableFn(table, cols, dialect)
		if err != nil {
			return fmt.Errorf("build task_job_execution create struct: %w", err)
		}
		if err := db.Table(table).Migrator().CreateTable(inst); err != nil {
			return fmt.Errorf("create task_job_execution: %w", err)
		}
		return ensureTaskJobExecutionIndexes(db.DB, table, cols, dialect)
	}
	addedColumn := false
	for _, col := range cols {
		if taskJobExecutionHasColumn(db.DB, table, col.Name) {
			continue
		}
		addCol := addColumnSpecForExistingTable(col)
		inst, err := structForAddColumnFn(table, addCol, dialect)
		if err != nil {
			return fmt.Errorf("build task_job_execution add column %s: %w", col.Name, err)
		}
		fieldName := exportIdent(col.FieldName)
		if err := taskJobAddColumnFn(db.Table(table).Migrator(), inst, fieldName); err != nil {
			return fmt.Errorf("add task_job_execution column %s: %w", col.Name, err)
		}
		addedColumn = true
	}
	if taskJobExecutionHasColumn(db.DB, table, "id") {
		if err := backfillTaskJobExecutionIDs(db.DB); err != nil {
			return err
		}
	}
	// Warm path: table already complete (all columns + required indexes). Skip repeated
	// index reconcile on every module migrate — that held the install TX long enough
	// to collide with module-manager lease renew on SQLite (database is locked).
	if !addedColumn {
		ready, err := taskJobUniqueJobIDReadyFn(db.DB, table)
		if err != nil {
			return err
		}
		if ready {
			indexesReady, err := taskJobExecutionIndexesReadyFn(db.DB, table, cols)
			if err != nil {
				return err
			}
			if indexesReady {
				return nil
			}
		}
	}
	return ensureTaskJobExecutionIndexes(db.DB, table, cols, dialect)
}

type executionIDBackfillRow struct {
	JobId string `gorm:"column:job_id"`
	Id    string `gorm:"column:id"`
}

// backfillTaskJobExecutionIDs fills empty id values from a 20-char job_id, otherwise a new xid.
func backfillTaskJobExecutionIDs(db *gorm.DB) error {
	if db == nil {
		return nil
	}
	var rows []executionIDBackfillRow
	if err := db.Table("task_job_execution").Select("job_id", "id").Find(&rows).Error; err != nil {
		return fmt.Errorf("list task_job_execution ids: %w", err)
	}
	for _, row := range rows {
		if strings.TrimSpace(row.Id) != "" {
			continue
		}
		id := strings.TrimSpace(row.JobId)
		if len(id) != 20 {
			id = xid.New().String()
		}
		if err := db.Table("task_job_execution").Where("job_id = ?", row.JobId).Update("id", id).Error; err != nil {
			return fmt.Errorf("backfill task_job_execution id for %s: %w", row.JobId, err)
		}
	}
	return nil
}

func ensureTaskJobExecutionIndexes(db *gorm.DB, table string, cols []ColumnSpec, dialect string) error {
	for _, col := range cols {
		if !columnNeedsIndex(col) {
			continue
		}
		if err := ensureTaskJobIndexesFn(db, table, col, dialect); err != nil {
			return fmt.Errorf("ensure task_job_execution index %s: %w", col.Name, err)
		}
	}
	return nil
}

// taskJobExecutionHasColumn uses ColumnTypes so SQLite does not treat the implicit
// rowid alias as a real id column.
func taskJobExecutionHasColumn(db *gorm.DB, table, column string) bool {
	if db == nil {
		return false
	}
	types, err := db.Migrator().ColumnTypes(table)
	if err != nil {
		return db.Migrator().HasColumn(table, column)
	}
	for _, ct := range types {
		if strings.EqualFold(strings.TrimSpace(ct.Name()), column) {
			return true
		}
	}
	return false
}

// taskJobExecutionUniqueJobIDReady reports whether path-1 UNIQUE on job_id is present.
func taskJobExecutionUniqueJobIDReady(db *gorm.DB, table string) (bool, error) {
	if db == nil {
		return false, nil
	}
	unique, err := liveIndexUnique(db, table, "job_id", "job_id")
	if err != nil {
		return false, fmt.Errorf("inspect task_job_execution job_id index: %w", err)
	}
	return unique, nil
}

// taskJobExecutionIndexesReady reports whether every columnNeedsIndex requirement has a live index.
func taskJobExecutionIndexesReady(db *gorm.DB, table string, cols []ColumnSpec) (bool, error) {
	if db == nil {
		return false, nil
	}
	indexes, err := getIndexes(db, table)
	if err != nil {
		return false, fmt.Errorf("inspect task_job_execution indexes: %w", err)
	}
	for _, col := range cols {
		if !columnNeedsIndex(col) {
			continue
		}
		for _, cand := range indexLookupCandidates(col) {
			if !liveIndexSatisfiesCandidate(indexes, cand, col.Name) {
				return false, nil
			}
		}
	}
	return true, nil
}

// liveIndexSatisfiesCandidate reports whether indexes contain a match for cand on colName.
func liveIndexSatisfiesCandidate(indexes []gorm.Index, cand indexNameCandidate, colName string) bool {
	for _, idx := range indexes {
		if idx == nil || !liveIndexMatches(idx, cand.Name, colName) {
			continue
		}
		if !cand.Unique {
			return true
		}
		unique, ok := idx.Unique()
		if ok && unique {
			return true
		}
	}
	return false
}
