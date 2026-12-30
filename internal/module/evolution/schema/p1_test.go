// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package schema

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"testing"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/meta"
	"gorm.io/gorm"
)

func TestSchemaSnapshot_RoundTrip(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	migrateSchemaMetaTables(t, runtimeScope.Session())

	desired := DesiredSchema{
		Tables: map[string][]ColumnSpec{
			"sales_order": {{
				Name: "status", FieldName: "Status", PhysicalType: "varchar", Size: intPtrValue(255),
			}},
		},
	}
	models := []*meta.Model{{Name: "Order", Application: "sales", ModelTable: "sales_order"}}
	mod := &meta.Module{Name: "sales", Version: "1.0.0"}
	if err := SaveSnapshots(runtimeScope.Session().DB, desired, models, mod); err != nil {
		t.Fatalf("SaveSnapshots: %v", err)
	}
	loaded, err := LoadSnapshots(runtimeScope.Session().DB, []string{"sales_order"})
	if err != nil {
		t.Fatalf("LoadSnapshots: %v", err)
	}
	row, ok := loaded["sales_order"]
	if !ok {
		t.Fatal("missing snapshot")
	}
	if row.UpdatedByModule != "sales" || row.ModuleVersion != "1.0.0" {
		t.Fatalf("unexpected snapshot meta: %#v", row)
	}
	var cols []ColumnSpec
	if err := json.Unmarshal(row.DesiredJSON, &cols); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if len(cols) != 1 || cols[0].Name != "status" {
		t.Fatalf("unexpected desired json: %#v", cols)
	}
}

func TestSchemaSnapshot_LoadSaveEdgeCases(t *testing.T) {
	t.Parallel()
	if _, err := LoadSnapshots(nil, []string{"t"}); err != nil {
		t.Fatalf("nil db: %v", err)
	}
	got, err := LoadSnapshots(nil, nil)
	if err != nil || len(got) != 0 {
		t.Fatalf("empty tables: %#v %v", got, err)
	}
	if err := SaveSnapshots(nil, DesiredSchema{}, nil, nil); err == nil {
		t.Fatal("expected nil db error")
	}
	runtimeScope := newSchemaTestScope(t)
	if err := SaveSnapshots(runtimeScope.Session().DB, DesiredSchema{
		Tables: map[string][]ColumnSpec{"snap_empty_meta": {{Name: "id", FieldName: "Id", PhysicalType: "int"}}},
	}, []*meta.Model{nil, {Name: "X", ModelTable: ""}}, nil); err != nil {
		t.Fatal(err)
	}
	blank, err := LoadSnapshots(runtimeScope.Session().DB, []string{" ", ""})
	if err != nil || len(blank) != 0 {
		t.Fatalf("blank names: %#v %v", blank, err)
	}

	failDB := runtimeScope.Session().DB.Session(&gorm.Session{NewDB: true})
	if err := failDB.Callback().Create().Before("gorm:create").Register("p1_fail_create", func(tx *gorm.DB) {
		_ = tx.AddError(errors.New("create boom"))
	}); err != nil {
		t.Fatal(err)
	}
	if err := SaveSnapshots(failDB, DesiredSchema{
		Tables: map[string][]ColumnSpec{"snap_create_fail": {{Name: "id", FieldName: "Id", PhysicalType: "int"}}},
	}, []*meta.Model{{Name: "Order", Application: "sales", ModelTable: "snap_create_fail"}}, &meta.Module{Name: "sales", Version: "1"}); err == nil || !strings.Contains(err.Error(), "save schema snapshot") {
		t.Fatalf("expected create failure, got %v", err)
	}

	sqlDB, err := runtimeScope.Session().DB.DB()
	if err != nil {
		t.Fatal(err)
	}
	_ = sqlDB.Close()
	// Closed DB: HasTable typically reports missing; LoadSnapshots returns empty rather than querying.
	closed, err := LoadSnapshots(runtimeScope.Session().DB, []string{"snap_empty_meta"})
	if err != nil || len(closed) != 0 {
		t.Fatalf("closed db load: %#v %v", closed, err)
	}
	if err := SaveSnapshots(runtimeScope.Session().DB, DesiredSchema{
		Tables: map[string][]ColumnSpec{"snap_fail": {{Name: "id", FieldName: "Id", PhysicalType: "int"}}},
	}, nil, &meta.Module{Name: "sales"}); err == nil {
		t.Fatal("expected save error on closed db")
	}
}

func TestSchemaSnapshot_LoadMissingTable(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	migrateSchemaMetaTables(t, runtimeScope.Session())
	db := runtimeScope.Session().DB
	if err := db.Migrator().DropTable(&modmeta.SchemaSnapshot{}); err != nil {
		t.Fatal(err)
	}
	got, err := LoadSnapshots(db, []string{"any_table"})
	if err != nil || len(got) != 0 {
		t.Fatalf("missing snapshot table: %#v %v", got, err)
	}
}

func TestSchemaSnapshot_LoadQueryError(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	migrateSchemaMetaTables(t, runtimeScope.Session())
	db := runtimeScope.Session().DB
	cbName := "p1_fail_snap_query"
	if err := db.Callback().Query().Before("gorm:query").Register(cbName, func(tx *gorm.DB) {
		_ = tx.AddError(errors.New("query boom"))
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Query().Remove(cbName) })
	if _, err := LoadSnapshots(db, []string{"snap_query_fail"}); err == nil || !strings.Contains(err.Error(), "load schema snapshots") {
		t.Fatalf("expected query failure, got %v", err)
	}
}

func TestMigrate_WritesSnapshot(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	model := &meta.Model{
		Name: "Order", Application: "sales", ModelTable: "sales_snap",
		Fields: []*meta.Field{newFieldWithOptions(t, "Status", `{"type":"selection"}`)},
	}
	mod := &meta.Module{Name: "sales", Version: "2.0.0"}
	if err := newModelMigrator(runtimeScope, mod, []*meta.Model{model}).MigrateSchema(); err != nil {
		t.Fatalf("MigrateSchema: %v", err)
	}
	var row modmeta.SchemaSnapshot
	if err := runtimeScope.Session().Where("model_table = ?", "sales_snap").Take(&row).Error; err != nil {
		t.Fatalf("load snapshot: %v", err)
	}
	if row.UpdatedByModule != "sales" {
		t.Fatalf("updated_by_module = %q", row.UpdatedByModule)
	}
}

func TestPlan_VarcharWidenAuto(t *testing.T) {
	t.Parallel()
	desired := DesiredSchema{Tables: map[string][]ColumnSpec{
		"t": {{Name: "code", FieldName: "Code", PhysicalType: "varchar", Size: intPtrValue(64)}},
	}}
	length := int64(32)
	live := LiveSchema{
		Tables:  map[string]bool{"t": true},
		Columns: map[string]map[string]LiveColumn{"t": {"code": {Name: "code", DatabaseTypeName: "varchar", Length: &length}}},
		Indexes: map[string][]LiveIndex{"t": {}},
	}
	plan, err := buildPlan("sales", desired, live, "postgres")
	if err != nil {
		t.Fatalf("buildPlan: %v", err)
	}
	if len(plan.Ops) != 1 || plan.Ops[0].Kind != OpAlterColumn || plan.Ops[0].Safety != SafetyAuto {
		t.Fatalf("expected auto widen, got %#v", plan.Ops)
	}
	if !strings.Contains(plan.Ops[0].Detail, "widen") {
		t.Fatalf("detail = %q", plan.Ops[0].Detail)
	}
}

func TestPlan_VarcharNarrowGuarded(t *testing.T) {
	t.Parallel()
	desired := DesiredSchema{Tables: map[string][]ColumnSpec{
		"t": {{Name: "code", FieldName: "Code", PhysicalType: "varchar", Size: intPtrValue(16)}},
	}}
	length := int64(32)
	live := LiveSchema{
		Tables:  map[string]bool{"t": true},
		Columns: map[string]map[string]LiveColumn{"t": {"code": {Name: "code", DatabaseTypeName: "varchar", Length: &length}}},
		Indexes: map[string][]LiveIndex{"t": {}},
	}
	plan, err := buildPlan("sales", desired, live, "postgres")
	if err != nil {
		t.Fatalf("buildPlan: %v", err)
	}
	if len(plan.Ops) != 1 || plan.Ops[0].Safety != SafetyGuarded || !strings.Contains(plan.Ops[0].Detail, "narrow") {
		t.Fatalf("expected guarded narrow, got %#v", plan.Ops)
	}
}

func TestPlan_UniqueOnPopulatedGuarded(t *testing.T) {
	t.Parallel()
	desired := DesiredSchema{Tables: map[string][]ColumnSpec{
		"t": {{Name: "code", FieldName: "Code", PhysicalType: "varchar", UniqueIndex: true}},
	}}
	live := LiveSchema{
		Tables:   map[string]bool{"t": true},
		Columns:  map[string]map[string]LiveColumn{"t": {"code": {Name: "code", DatabaseTypeName: "varchar"}}},
		Indexes:  map[string][]LiveIndex{"t": {}},
		RowCount: map[string]int64{"t": 1},
	}
	plan, err := buildPlan("sales", desired, live, "sqlite")
	if err != nil {
		t.Fatalf("buildPlan: %v", err)
	}
	found := false
	for _, op := range plan.Ops {
		if op.Kind == OpAddIndex && op.Safety == SafetyGuarded {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected guarded add unique index, got %#v", plan.Ops)
	}
}

func TestPlan_UniqueFlagOnExistingColumnGuarded(t *testing.T) {
	t.Parallel()
	desired := DesiredSchema{Tables: map[string][]ColumnSpec{
		"t": {{Name: "code", FieldName: "Code", PhysicalType: "varchar", Unique: true}},
	}}
	live := LiveSchema{
		Tables:   map[string]bool{"t": true},
		Columns:  map[string]map[string]LiveColumn{"t": {"code": {Name: "code", DatabaseTypeName: "varchar"}}},
		Indexes:  map[string][]LiveIndex{"t": {{Name: "idx_code", Columns: []string{"code"}, Unique: false}}},
		RowCount: map[string]int64{"t": 1},
	}
	plan, err := buildPlan("sales", desired, live, "sqlite")
	if err != nil {
		t.Fatalf("buildPlan: %v", err)
	}
	found := false
	for _, op := range plan.Ops {
		if op.Kind == OpAddIndex && op.Safety == SafetyGuarded && op.Column != nil && op.Column.UniqueIndex {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected guarded Unique→uniqueIndex op, got %#v", plan.Ops)
	}
}

func TestPlan_NewUniqueColumnOnPopulatedIsGuardedIndex(t *testing.T) {
	t.Parallel()
	desired := DesiredSchema{Tables: map[string][]ColumnSpec{
		"t": {
			{Name: "id", FieldName: "Id", PhysicalType: "int"},
			{Name: "code", FieldName: "Code", PhysicalType: "varchar", UniqueIndex: true},
		},
	}}
	live := LiveSchema{
		Tables:   map[string]bool{"t": true},
		Columns:  map[string]map[string]LiveColumn{"t": {"id": {Name: "id", DatabaseTypeName: "integer"}}},
		Indexes:  map[string][]LiveIndex{"t": {}},
		RowCount: map[string]int64{"t": 1},
	}
	plan, err := buildPlan("sales", desired, live, "sqlite")
	if err != nil {
		t.Fatalf("buildPlan: %v", err)
	}
	var addCol, addIdx *PlanOp
	for i := range plan.Ops {
		op := &plan.Ops[i]
		if op.Kind == OpAddColumn && op.Column != nil && op.Column.Name == "code" {
			addCol = op
		}
		if op.Kind == OpAddIndex && op.Column != nil && op.Column.Name == "code" {
			addIdx = op
		}
	}
	if addCol == nil || addCol.Safety != SafetyAuto {
		t.Fatalf("expected auto add column, got %#v", addCol)
	}
	if addIdx == nil || addIdx.Safety != SafetyGuarded {
		t.Fatalf("expected guarded add unique index, got %#v", addIdx)
	}
}

func TestPlan_EnsureCheckOnPopulatedGuarded(t *testing.T) {
	t.Parallel()
	desired := DesiredSchema{Tables: map[string][]ColumnSpec{
		"t": {{Name: "status", FieldName: "Status", PhysicalType: "varchar", CheckExpr: "status <> ''"}},
	}}
	live := LiveSchema{
		Tables:   map[string]bool{"t": true},
		Columns:  map[string]map[string]LiveColumn{"t": {"status": {Name: "status", DatabaseTypeName: "varchar"}}},
		Indexes:  map[string][]LiveIndex{"t": {}},
		RowCount: map[string]int64{"t": 1},
	}
	plan, err := buildPlan("sales", desired, live, "postgres")
	if err != nil {
		t.Fatalf("buildPlan: %v", err)
	}
	found := false
	for _, op := range plan.Ops {
		if op.Kind == OpEnsureCheck && op.Safety == SafetyAuto {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected auto ensure_check on populated table, got %#v", plan.Ops)
	}
	sqlitePlan, err := buildPlan("sales", desired, live, "sqlite")
	if err != nil {
		t.Fatalf("buildPlan: %v", err)
	}
	for _, op := range sqlitePlan.Ops {
		if op.Kind == OpEnsureCheck {
			t.Fatalf("sqlite existing table must omit ensure_check, got %#v", op)
		}
	}
}

func TestPlan_DefaultRemovalGuarded(t *testing.T) {
	t.Parallel()
	liveDef := "hello"
	desired := DesiredSchema{Tables: map[string][]ColumnSpec{
		"t": {{Name: "note", FieldName: "Note", PhysicalType: "varchar"}},
	}}
	live := LiveSchema{
		Tables:  map[string]bool{"t": true},
		Columns: map[string]map[string]LiveColumn{"t": {"note": {Name: "note", DatabaseTypeName: "varchar", Default: &liveDef}}},
		Indexes: map[string][]LiveIndex{"t": {}},
	}
	plan, err := buildPlan("sales", desired, live, "postgres")
	if err != nil {
		t.Fatalf("buildPlan: %v", err)
	}
	found := false
	for _, op := range plan.Ops {
		if op.Kind == OpAlterColumn && op.Safety == SafetyGuarded && strings.Contains(op.Detail, "default") {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected guarded default removal, got %#v", plan.Ops)
	}
}

func TestIndexOps_ClassifiesUniqueIndependently(t *testing.T) {
	t.Parallel()
	desiredKeys := map[string]struct{}{}
	live := LiveSchema{
		Tables:  map[string]bool{"t": true},
		Indexes: map[string][]LiveIndex{"t": {{Name: "uniq_code", Columns: []string{"code"}, Unique: true}}},
	}
	col := ColumnSpec{
		Name: "code", FieldName: "Code", PhysicalType: "varchar",
		Indexed: true, IndexName: "idx_code", UniqueIndex: true, UniqueIndexNames: []string{"uniq_code"},
	}
	ops := indexOpsForColumn("t", col, live, 5, desiredKeys, false)
	if len(ops) != 1 || ops[0].IndexName != "idx_code" || ops[0].Safety != SafetyAuto {
		t.Fatalf("ordinary missing index must stay auto when unique exists: %#v", ops)
	}
	if _, ok := desiredKeys["code"]; !ok {
		t.Fatal("expected physical column name in desiredIndexKeys")
	}

	// Field-export lookup name should match live physical column.
	fieldKeys := map[string]struct{}{}
	fieldLive := LiveSchema{Indexes: map[string][]LiveIndex{
		"t": {{Name: "idx_created_by", Columns: []string{"created_by"}, Unique: false}},
	}}
	fieldCol := ColumnSpec{Name: "created_by", FieldName: "CreatedBy", PhysicalType: "varchar", Indexed: true}
	if ops := indexOpsForColumn("t", fieldCol, fieldLive, 0, fieldKeys, false); len(ops) != 0 {
		t.Fatalf("CreatedBy should match created_by live index: %#v", ops)
	}

	// Missing unique index on populated table stays guarded.
	uniqKeys := map[string]struct{}{}
	uniqOps := indexOpsForColumn("t", ColumnSpec{
		Name: "code", FieldName: "Code", PhysicalType: "varchar", UniqueIndex: true,
	}, LiveSchema{Indexes: map[string][]LiveIndex{"t": {}}}, 3, uniqKeys, false)
	if len(uniqOps) != 1 || uniqOps[0].Safety != SafetyGuarded {
		t.Fatalf("expected guarded unique add: %#v", uniqOps)
	}
}

func TestIndexCandidateUsesFieldLookup(t *testing.T) {
	t.Parallel()
	if indexCandidateUsesFieldLookup(ColumnSpec{FieldName: "Code"}, "  ") {
		t.Fatal("blank name")
	}
	if indexCandidateUsesFieldLookup(ColumnSpec{FieldName: "Code", IndexName: "idx_code"}, "idx_code") {
		t.Fatal("explicit index name")
	}
	if indexCandidateUsesFieldLookup(ColumnSpec{FieldName: "Code", UniqueIndexNames: []string{"uniq_code"}}, "uniq_code") {
		t.Fatal("explicit unique index name")
	}
	if !indexCandidateUsesFieldLookup(ColumnSpec{FieldName: "CreatedBy"}, "CreatedBy") {
		t.Fatal("field export name")
	}
}

func TestIndexCoveredByDesiredKey_AllColumns(t *testing.T) {
	t.Parallel()
	keys := map[string]struct{}{"code": {}, "tenant_id": {}}
	if indexCoveredByDesiredKey(LiveIndex{Columns: nil}, keys) {
		t.Fatal("empty columns")
	}
	if indexCoveredByDesiredKey(LiveIndex{Columns: []string{"tenant_id", "code"}}, keys) {
		t.Fatal("composite must not be covered by independent single-column keys")
	}
	if !indexCoveredByDesiredKey(LiveIndex{Columns: []string{"code"}}, keys) {
		t.Fatal("single-column covered")
	}
}

func TestDefaultChanged_SentinelLiveDefaults(t *testing.T) {
	t.Parallel()
	nullLive := "NULL"
	if defaultChanged(ColumnSpec{}, LiveColumn{Default: &nullLive}) {
		t.Fatal("NULL sentinel")
	}
	ts := "CURRENT_TIMESTAMP(6)"
	if defaultChanged(ColumnSpec{}, LiveColumn{Default: &ts}) {
		t.Fatal("timestamp sentinel")
	}
	seq := "nextval('sales_id_seq'::regclass)"
	if defaultChanged(ColumnSpec{}, LiveColumn{Default: &seq}) {
		t.Fatal("nextval sentinel")
	}
	now := "now()"
	if defaultChanged(ColumnSpec{}, LiveColumn{Default: &now}) {
		t.Fatal("now() sentinel")
	}
	real := "hello"
	if !defaultChanged(ColumnSpec{}, LiveColumn{Default: &real}) {
		t.Fatal("real live default")
	}
}

func TestNormalizeDefaultLiteral_DoubleQuotedCast(t *testing.T) {
	t.Parallel()
	want := "hello"
	live := `"hello"::text`
	if defaultChanged(ColumnSpec{Default: &want}, LiveColumn{Default: &live}) {
		t.Fatal("double-quoted cast should normalize equal")
	}
	inQuotes := `'a::b'::text`
	if normalizeDefaultLiteral(inQuotes) != "a::b" {
		t.Fatalf("cast inside quotes preserved incorrectly: %q", normalizeDefaultLiteral(inQuotes))
	}
	if got := normalizeDefaultLiteral("x::int"); got != "x::int" {
		t.Fatalf("short left-hand cast must stay intact: %q", got)
	}
	if got := normalizeDefaultLiteral("hello::text"); got != "hello::text" {
		t.Fatalf("unquoted left-hand cast must stay intact: %q", got)
	}
	if _, ok := stripOuterPostgresCast("::int"); ok {
		t.Fatal("empty left-hand cast must not strip")
	}
	if next, ok := stripOuterPostgresCast("('hello')::text"); !ok || next != "('hello')" {
		t.Fatalf("paren-wrapped cast: %q %v", next, ok)
	}
}

func TestLiveHasIndex_DistinguishesUnique(t *testing.T) {
	t.Parallel()
	live := LiveSchema{Indexes: map[string][]LiveIndex{
		"t": {{Name: "idx_code", Columns: []string{"code"}, Unique: false}},
	}}
	if liveHasIndex(live, "t", "code", true) {
		t.Fatal("non-unique index must not satisfy unique lookup")
	}
	if !liveHasIndex(live, "t", "code", false) {
		t.Fatal("non-unique index should satisfy non-unique lookup")
	}
	if liveHasIndex(LiveSchema{}, "t", "code", false) {
		t.Fatal("nil indexes")
	}
}

func TestPlanOnly_NoDDL(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	model := &meta.Model{
		Name: "Order", ModelTable: "sales_plan_only",
		Fields: []*meta.Field{newFieldWithOptions(t, "Status", `{"type":"selection"}`)},
	}
	mig := newModelMigrator(runtimeScope, &meta.Module{Name: "sales"}, []*meta.Model{model})
	plan, err := mig.PlanSchema()
	if err != nil {
		t.Fatalf("PlanSchema: %v", err)
	}
	if len(plan.Ops) == 0 {
		t.Fatal("expected create_table op")
	}
	if runtimeScope.Session().Migrator().HasTable("sales_plan_only") {
		t.Fatal("PlanSchema must not create tables")
	}
}

func TestMigrator_PlanOnly(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	model := &meta.Model{
		Name: "Order", ModelTable: "sales_plan_only_wrap",
		Fields: []*meta.Field{newFieldWithOptions(t, "Status", `{"type":"selection"}`)},
	}
	mig := &migrator{
		modelMigrator: newModelMigrator(runtimeScope, &meta.Module{Name: "sales"}, []*meta.Model{model}),
	}
	plan, err := mig.PlanOnly()
	if err != nil {
		t.Fatal(err)
	}
	if len(plan.Ops) == 0 {
		t.Fatal("expected ops")
	}
	if runtimeScope.Session().Migrator().HasTable("sales_plan_only_wrap") {
		t.Fatal("PlanOnly must not create tables")
	}

	failing := &migrator{modelMigrator: modelMigratorFunc(func() error { return errors.New("plan boom") })}
	if _, err := failing.PlanOnly(); err == nil || !strings.Contains(err.Error(), "plan schema") {
		t.Fatalf("expected wrapped plan error, got %v", err)
	}
}

func TestPlanSchema_ValidateGuarded(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	model := &meta.Model{
		Name: "Order", ModelTable: "sales_guard_plan",
		Fields: []*meta.Field{newFieldWithOptions(t, "Status", `{"type":"selection"}`)},
	}
	if err := newModelMigrator(runtimeScope, nil, []*meta.Model{model}).MigrateSchema(); err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.Session().Exec(`INSERT INTO sales_guard_plan (status) VALUES ('x')`).Error; err != nil {
		t.Fatal(err)
	}
	model.Fields = append(model.Fields, newFieldWithOptions(t, "Code", `{"type":"char","uniqueIndex":true}`))
	_, err := newModelMigrator(runtimeScope, nil, []*meta.Model{model}).PlanSchema()
	if err == nil || !strings.Contains(err.Error(), "guarded") {
		t.Fatalf("expected guarded plan error, got %v", err)
	}
}

func TestMigrate_IdempotentSecondRun(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	model := &meta.Model{
		Name: "Order", ModelTable: "sales_idem",
		Fields: []*meta.Field{newFieldWithOptions(t, "Status", `{"type":"selection"}`)},
	}
	mig := newModelMigrator(runtimeScope, &meta.Module{Name: "sales"}, []*meta.Model{model})
	if err := mig.MigrateSchema(); err != nil {
		t.Fatal(err)
	}
	plan, err := mig.PlanSchema()
	if err != nil {
		t.Fatal(err)
	}
	// ensure_check may still appear as Auto ops on every run (idempotent ensure).
	for _, op := range plan.Ops {
		if op.Kind == OpCreateTable || op.Kind == OpAddColumn {
			t.Fatalf("unexpected structural op on second plan: %#v", op)
		}
	}
}

func TestApply_EnsureCheckAfterCreate(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	model := &meta.Model{
		Name: "Order", ModelTable: "sales_chk_plan",
		Fields: []*meta.Field{newFieldWithOptions(t, "Status", `{"type":"selection","column":{"checkConstraint":"status <> ''"}}`)},
	}
	mig := newModelMigrator(runtimeScope, nil, []*meta.Model{model})
	plan, err := mig.PlanSchema()
	if err != nil {
		t.Fatal(err)
	}
	foundCheck := false
	for _, op := range plan.Ops {
		if op.Kind == OpEnsureCheck && op.Safety == SafetyAuto && strings.Contains(op.CheckExpr, "status") {
			foundCheck = true
		}
	}
	if !foundCheck {
		t.Fatalf("expected auto ensure_check in plan, got %#v", plan.Ops)
	}
	if err := mig.MigrateSchema(); err != nil {
		t.Fatal(err)
	}
	if !runtimeScope.Session().Migrator().HasTable("sales_chk_plan") {
		t.Fatal("expected table")
	}
	// SQLite ensure_check is intentionally a no-op (cannot ALTER ADD CONSTRAINT).
	// Enforcement is covered on postgres/mysql dialects; here we only prove plan+migrate.
}

func TestApply_DefaultOnAddColumn(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	model := &meta.Model{
		Name: "Order", ModelTable: "sales_def",
		Fields: []*meta.Field{newFieldWithOptions(t, "Status", `{"type":"selection"}`)},
	}
	if err := newModelMigrator(runtimeScope, nil, []*meta.Model{model}).MigrateSchema(); err != nil {
		t.Fatal(err)
	}
	field := &meta.Field{Name: "Note"}
	def := "hello"
	spec := &meta.FieldResolvedSpec{
		FieldName: "Note",
		Structural: meta.FieldStructuralSpec{
			Name: "Note", FieldType: "varchar",
			StorageHints: &meta.FieldStructuralStorageHints{Default: &def, Size: intPtrValue(32)},
		},
		Migration: meta.FieldMigrationDecision{ShouldCreateColumn: true, ResolvedColumnType: "varchar", StorageKind: "physical"},
	}
	_ = field.SetResolvedSpec(spec)
	model.Fields = append(model.Fields, field)
	if err := newModelMigrator(runtimeScope, nil, []*meta.Model{model}).MigrateSchema(); err != nil {
		t.Fatalf("add with default: %v", err)
	}
	if !runtimeScope.Session().Migrator().HasColumn("sales_def", "note") {
		t.Fatal("expected note column")
	}
	if err := runtimeScope.Session().Exec(`INSERT INTO sales_def (status) VALUES ('ok')`).Error; err != nil {
		t.Fatal(err)
	}
	var note string
	if err := runtimeScope.Session().Raw(`SELECT note FROM sales_def LIMIT 1`).Scan(&note).Error; err != nil {
		t.Fatal(err)
	}
	if note != "hello" {
		t.Fatalf("note default = %q, want hello", note)
	}
}

func TestWidenColumnSpec_PreservesNullabilityOnModifyDialects(t *testing.T) {
	t.Parallel()
	def := "x"
	col := ColumnSpec{
		Name: "code", FieldName: "Code", PhysicalType: "varchar", Size: intPtrValue(32),
		NotNull: true, Default: &def,
	}
	sqlite := widenColumnSpec(col, "sqlite")
	if sqlite.NotNull || sqlite.Default != nil {
		t.Fatalf("sqlite size-only must omit null/default: %#v", sqlite)
	}
	for _, dialect := range []string{"mysql", "sqlserver"} {
		got := widenColumnSpec(col, dialect)
		if !got.NotNull || got.Default == nil || *got.Default != "x" {
			t.Fatalf("%s must keep null/default: %#v", dialect, got)
		}
	}
}

func TestApply_WidenUsesSizeOnlyDefinition(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	if err := runtimeScope.Session().Exec(`CREATE TABLE sales_widen (code varchar(8) not null default 'x')`).Error; err != nil {
		t.Fatal(err)
	}
	col := ColumnSpec{
		Name: "code", FieldName: "Code", PhysicalType: "varchar", Size: intPtrValue(32),
		NotNull: true, Default: stringPtr("should-not-apply"),
	}
	if err := applyAlterColumnWiden(runtimeScope.Session().DB, "sales_widen", col, "sqlite"); err != nil {
		t.Fatalf("widen on sqlite: %v", err)
	}
	var ddl string
	if err := runtimeScope.Session().Raw(`SELECT sql FROM sqlite_master WHERE type='table' AND name='sales_widen'`).Scan(&ddl).Error; err != nil {
		t.Fatal(err)
	}
	if strings.Contains(strings.ToLower(ddl), "should-not-apply") {
		t.Fatalf("widen must not apply default from ColumnSpec: %s", ddl)
	}
	if err := applyAlterColumnWiden(nil, "sales_widen", col, "sqlite"); err == nil {
		t.Fatal("expected nil db error")
	}
}

func TestSQLiteGetIndexes_NullColumnNames(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	// Expression index: PRAGMA_index_info.name is NULL for the expression column.
	if err := runtimeScope.Session().Exec(`CREATE TABLE expr_idx_tbl (id integer primary key, payload text)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.Session().Exec(`CREATE INDEX idx_expr_payload ON expr_idx_tbl ((payload || ''))`).Error; err != nil {
		t.Fatal(err)
	}
	live, err := inspectTables(runtimeScope.Session().DB, []string{"expr_idx_tbl"})
	if err != nil {
		t.Fatalf("inspect with expression index: %v", err)
	}
	if !live.Tables["expr_idx_tbl"] {
		t.Fatal("expected table")
	}
	found := false
	for _, idx := range live.Indexes["expr_idx_tbl"] {
		if strings.EqualFold(idx.Name, "idx_expr_payload") {
			found = true
			if len(idx.Columns) != 1 || strings.TrimSpace(idx.Columns[0]) != "" {
				t.Fatalf("expression index must keep a blank column placeholder, got %#v", idx.Columns)
			}
		}
	}
	if !found {
		t.Fatalf("expected idx_expr_payload in %#v", live.Indexes["expr_idx_tbl"])
	}
}

func TestInspect_PropagatesIndexErrors(t *testing.T) {
	runtimeScope := newSchemaTestScope(t)
	if err := runtimeScope.Session().Exec(`CREATE TABLE idx_err_tbl (id integer)`).Error; err != nil {
		t.Fatal(err)
	}
	orig := getIndexes
	t.Cleanup(func() { getIndexes = orig })
	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return nil, errors.New("index inspect boom")
	}
	_, err := inspectTables(runtimeScope.Session().DB, []string{"idx_err_tbl"})
	if err == nil || !strings.Contains(err.Error(), "indexes for idx_err_tbl") {
		t.Fatalf("expected index inspect error, got %v", err)
	}
}

func TestInspect_StoresStructuredIndexes(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	desired := DesiredSchema{Tables: map[string][]ColumnSpec{
		"idx_struct": {{
			Name: "code", FieldName: "Code", PhysicalType: "varchar", Indexed: true, IndexName: "idx_struct_code",
		}},
	}}
	if err := applyPlan(runtimeScope, "sqlite", SchemaPlan{Ops: []PlanOp{{
		Kind: OpCreateTable, Safety: SafetyAuto, Table: "idx_struct",
		Columns: desired.Tables["idx_struct"],
	}}}); err != nil {
		t.Fatal(err)
	}
	live, err := inspectTables(runtimeScope.Session().DB, []string{"idx_struct"})
	if err != nil {
		t.Fatal(err)
	}
	if len(live.Indexes["idx_struct"]) == 0 {
		t.Fatal("expected structured indexes")
	}
	for _, idx := range live.Indexes["idx_struct"] {
		if strings.EqualFold(idx.Name, "code") && len(idx.Columns) == 0 {
			t.Fatalf("column name must not be stored as standalone index entry: %#v", idx)
		}
	}
}

func TestPlan_LeftoverIndexAndCovered(t *testing.T) {
	t.Parallel()
	desired := DesiredSchema{Tables: map[string][]ColumnSpec{
		"t": {
			{Name: "code", FieldName: "Code", PhysicalType: "varchar", Indexed: true, IndexName: "idx_code"},
			{Name: "note", FieldName: "Note", PhysicalType: "varchar"}, // declared but not indexed
		},
	}}
	live := LiveSchema{
		Tables: map[string]bool{"t": true},
		Columns: map[string]map[string]LiveColumn{"t": {
			"code": {Name: "code", DatabaseTypeName: "varchar"},
			"note": {Name: "note", DatabaseTypeName: "varchar"},
		}},
		Indexes: map[string][]LiveIndex{"t": {
			{Name: "idx_code", Columns: []string{"code"}, Unique: false},
			{Name: "idx_extra", Columns: []string{"other"}, Unique: false},
			{Name: "idx_note_stale", Columns: []string{"note"}, Unique: false},
			{Name: "sqlite_autoindex_t_1", Columns: []string{"id"}, Unique: true},
			{Name: "", Columns: []string{"x"}, Unique: false},
		}},
	}
	plan, err := buildPlan("sales", desired, live, "sqlite")
	if err != nil {
		t.Fatalf("buildPlan: %v", err)
	}
	foundExtra, foundStale := false, false
	for _, left := range plan.Leftover {
		if left.Kind == LeftoverIndex && left.Name == "idx_extra" {
			foundExtra = true
		}
		if left.Kind == LeftoverIndex && left.Name == "idx_note_stale" {
			foundStale = true
		}
		if left.Name == "sqlite_autoindex_t_1" || left.Name == "" {
			t.Fatalf("unexpected leftover %#v", left)
		}
	}
	if !foundExtra || !foundStale {
		t.Fatalf("expected leftover idx_extra and idx_note_stale, got %#v", plan.Leftover)
	}
}

func TestPlan_LeftoverSkipsPrimaryKey(t *testing.T) {
	t.Parallel()
	desired := DesiredSchema{Tables: map[string][]ColumnSpec{
		"t": {{Name: "code", FieldName: "Code", PhysicalType: "varchar"}},
	}}
	live := LiveSchema{
		Tables:  map[string]bool{"t": true},
		Columns: map[string]map[string]LiveColumn{"t": {"code": {Name: "code", DatabaseTypeName: "varchar"}}},
		Indexes: map[string][]LiveIndex{"t": {
			{Name: "t_pkey", Columns: []string{"id"}, Unique: true, PrimaryKey: true},
			{Name: "sqlite_autoindex_t_2", Columns: []string{"id"}, Unique: true},
		}},
	}
	plan, err := buildPlan("sales", desired, live, "postgres")
	if err != nil {
		t.Fatalf("buildPlan: %v", err)
	}
	if len(plan.Leftover) != 0 {
		t.Fatalf("pk/autoindex must not be leftover: %#v", plan.Leftover)
	}
}

func TestApplyPlan_RejectsNonWidenAlter(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	err := applyPlan(runtimeScope, "sqlite", SchemaPlan{Ops: []PlanOp{{
		Kind: OpAlterColumn, Safety: SafetyAuto, Table: "t", Detail: "change column default",
		Column: &ColumnSpec{Name: "code", FieldName: "Code", PhysicalType: "varchar"},
	}}})
	if err == nil || !strings.Contains(err.Error(), "not an auto widen") {
		t.Fatalf("got %v", err)
	}
}

func TestEnsureIndexes_ReplacesNonUniqueWithUnique(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.Exec(`CREATE TABLE uniq_replace (code text)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE INDEX idx_code ON uniq_replace (code)`).Error; err != nil {
		t.Fatal(err)
	}
	col := ColumnSpec{Name: "code", FieldName: "Code", PhysicalType: "varchar", UniqueIndex: true, UniqueIndexNames: []string{"idx_code"}}
	if err := ensureIndexesForColumn(db, "uniq_replace", col, "sqlite"); err != nil {
		t.Fatal(err)
	}
	indexes, err := sqliteGetIndexes(db, "uniq_replace")
	if err != nil {
		t.Fatal(err)
	}
	foundUnique := false
	for _, idx := range indexes {
		if !strings.EqualFold(idx.Name(), "idx_code") {
			continue
		}
		u, ok := idx.Unique()
		if ok && u {
			foundUnique = true
		}
	}
	if !foundUnique {
		t.Fatalf("expected unique idx_code, got %#v", indexes)
	}
}

func TestEnsureIndexes_SkipsExistingUniqueAndNonUniqueLookup(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.Exec(`CREATE TABLE uniq_keep (code text)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE UNIQUE INDEX idx_code ON uniq_keep (code)`).Error; err != nil {
		t.Fatal(err)
	}
	// Already unique: must not drop/recreate.
	col := ColumnSpec{Name: "code", FieldName: "Code", PhysicalType: "varchar", UniqueIndex: true, UniqueIndexNames: []string{"idx_code"}}
	if err := ensureIndexesForColumn(db, "uniq_keep", col, "sqlite"); err != nil {
		t.Fatal(err)
	}
	// Non-unique candidate with HasIndex true: continue without CreateIndex.
	if err := db.Exec(`CREATE TABLE idx_keep (name text)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE INDEX idx_name ON idx_keep (name)`).Error; err != nil {
		t.Fatal(err)
	}
	nonUniq := ColumnSpec{Name: "name", FieldName: "Name", PhysicalType: "varchar", Indexed: true, IndexName: "idx_name"}
	if err := ensureIndexesForColumn(db, "idx_keep", nonUniq, "sqlite"); err != nil {
		t.Fatal(err)
	}
}

func TestEnsureIndexes_FieldLookupMatchesColumnUnique(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.Exec(`CREATE TABLE uniq_field (code text)`).Error; err != nil {
		t.Fatal(err)
	}
	// Physical name differs from GORM field export "Code".
	if err := db.Exec(`CREATE UNIQUE INDEX idx_uniq_field_code ON uniq_field (code)`).Error; err != nil {
		t.Fatal(err)
	}
	col := ColumnSpec{Name: "code", FieldName: "Code", PhysicalType: "varchar", UniqueIndex: true}
	if err := ensureIndexesForColumn(db, "uniq_field", col, "sqlite"); err != nil {
		t.Fatal(err)
	}
	indexes, err := sqliteGetIndexes(db, "uniq_field")
	if err != nil {
		t.Fatal(err)
	}
	if len(indexes) != 1 {
		t.Fatalf("must keep existing unique index without recreate churn, got %#v", indexes)
	}
}

func TestEnsureIndexes_EmptyLiveNameErrors(t *testing.T) {
	runtimeScope := newSchemaTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.Exec(`CREATE TABLE empty_name_idx (code text)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE INDEX idx_empty_name_idx_code ON empty_name_idx (code)`).Error; err != nil {
		t.Fatal(err)
	}
	origGet := getIndexes
	t.Cleanup(func() { getIndexes = origGet })
	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return []gorm.Index{fakeIndex{name: "", cols: []string{"code"}, unique: false}}, nil
	}
	col := ColumnSpec{Name: "code", FieldName: "Code", PhysicalType: "varchar", UniqueIndex: true}
	err := ensureIndexesForColumn(db, "empty_name_idx", col, "sqlite")
	if err == nil || !strings.Contains(err.Error(), "live index name is empty") {
		t.Fatalf("expected empty live name error, got %v", err)
	}
}

func TestEnsureIndexes_HasIndexWithoutListableMatchSkipsCreate(t *testing.T) {
	runtimeScope := newSchemaTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.Exec(`CREATE TABLE has_idx_skip (code text)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE INDEX idx_has_idx_skip_code ON has_idx_skip (code)`).Error; err != nil {
		t.Fatal(err)
	}
	origGet := getIndexes
	t.Cleanup(func() { getIndexes = origGet })
	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return nil, nil
	}
	col := ColumnSpec{Name: "code", FieldName: "Code", PhysicalType: "varchar", UniqueIndex: true}
	if err := ensureIndexesForColumn(db, "has_idx_skip", col, "sqlite"); err != nil {
		t.Fatal(err)
	}
}

func TestEnsureIndexes_HasIndexWithoutListableMatchErrorsNonSQLite(t *testing.T) {
	runtimeScope := newSchemaTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.Exec(`CREATE TABLE has_idx_err (code text)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE INDEX idx_has_idx_err_code ON has_idx_err (code)`).Error; err != nil {
		t.Fatal(err)
	}
	origGet := getIndexes
	t.Cleanup(func() { getIndexes = origGet })
	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return nil, nil
	}
	col := ColumnSpec{Name: "code", FieldName: "Code", PhysicalType: "varchar", UniqueIndex: true}
	err := ensureIndexesForColumn(db, "has_idx_err", col, "postgres")
	if err == nil || !strings.Contains(err.Error(), "no listable live index matched") {
		t.Fatalf("expected listable-match error on non-sqlite, got %v", err)
	}
}

func TestLiveIndexUniqueInfo_PrefersUniqueMatch(t *testing.T) {
	origGet := getIndexes
	t.Cleanup(func() { getIndexes = origGet })
	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return []gorm.Index{
			fakeIndex{name: "idx_code", cols: []string{"code"}, unique: false},
			fakeIndex{name: "uidx_code", cols: []string{"code"}, unique: true},
		}, nil
	}
	name, unique, found, err := liveIndexUniqueInfo(nil, "t", "Code", "code")
	if err != nil || !found || !unique || name != "uidx_code" {
		t.Fatalf("got name=%q unique=%v found=%v err=%v", name, unique, found, err)
	}

	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return []gorm.Index{
			fakeIndex{name: "idx_code", cols: []string{"code"}, unique: true, option: "partial"},
		}, nil
	}
	name, unique, found, err = liveIndexUniqueInfo(nil, "t", "idx_code", "code")
	if err != nil || !found || unique || name != "idx_code" {
		t.Fatalf("partial unique must not count as full unique: name=%q unique=%v found=%v err=%v", name, unique, found, err)
	}
}

func TestEnsureIndexes_ReplacesNonUniqueByPhysicalName(t *testing.T) {
	runtimeScope := newSchemaTestScope(t)
	db := runtimeScope.Session().DB
	// Mirror partner_app_setting.key: live non-unique physical index, Desired wants unique via field export.
	if err := db.Exec(`CREATE TABLE partner_app_setting (key text)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE INDEX idx_partner_app_setting_key ON partner_app_setting (key)`).Error; err != nil {
		t.Fatal(err)
	}
	var dropped []string
	origDrop := dropIndexFn
	t.Cleanup(func() { dropIndexFn = origDrop })
	dropIndexFn = func(_ *gorm.DB, table, indexName, dialect string) error {
		dropped = append(dropped, table+"|"+indexName+"|"+dialect)
		return origDrop(db, table, indexName, dialect)
	}
	col := ColumnSpec{Name: "key", FieldName: "Key", PhysicalType: "varchar", Unique: true, UniqueIndex: true, Indexed: true}
	if err := ensureIndexesForColumn(db, "partner_app_setting", col, "sqlite"); err != nil {
		t.Fatalf("ensureIndexesForColumn: %v", err)
	}
	if len(dropped) != 1 || dropped[0] != "partner_app_setting|idx_partner_app_setting_key|sqlite" {
		t.Fatalf("expected drop by physical name, got %#v", dropped)
	}
	var uniqueCount int64
	if err := db.Raw(`SELECT COUNT(*) FROM pragma_index_list('partner_app_setting') WHERE "unique" = 1`).Scan(&uniqueCount).Error; err != nil {
		t.Fatal(err)
	}
	if uniqueCount < 1 {
		t.Fatalf("expected a unique index after replace, uniqueCount=%d", uniqueCount)
	}
	var nonUniqueLeft int64
	if err := db.Raw(`SELECT COUNT(*) FROM pragma_index_list('partner_app_setting') WHERE name = 'idx_partner_app_setting_key' AND "unique" = 0`).Scan(&nonUniqueLeft).Error; err != nil {
		t.Fatal(err)
	}
	if nonUniqueLeft != 0 {
		t.Fatalf("legacy non-unique index should be gone, left=%d", nonUniqueLeft)
	}
}

func TestEnsureIndexes_LiveIndexUniqueErrorsAndDropFailure(t *testing.T) {
	runtimeScope := newSchemaTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.Exec(`CREATE TABLE uniq_err (code text)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE INDEX idx_code ON uniq_err (code)`).Error; err != nil {
		t.Fatal(err)
	}
	col := ColumnSpec{Name: "code", FieldName: "Code", PhysicalType: "varchar", UniqueIndex: true, UniqueIndexNames: []string{"idx_code"}}

	origGet := getIndexes
	t.Cleanup(func() { getIndexes = origGet })
	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return nil, errors.New("getIndexes boom")
	}
	if err := ensureIndexesForColumn(db, "uniq_err", col, "sqlite"); err == nil || !strings.Contains(err.Error(), "inspect indexes") {
		t.Fatalf("expected getIndexes error, got %v", err)
	}

	getIndexes = origGet
	origDrop := dropIndexFn
	t.Cleanup(func() { dropIndexFn = origDrop })
	dropIndexFn = func(*gorm.DB, string, string, string) error {
		return errors.New("drop boom")
	}
	if err := ensureIndexesForColumn(db, "uniq_err", col, "sqlite"); err == nil || !strings.Contains(err.Error(), "drop non-unique index") {
		t.Fatalf("expected drop error, got %v", err)
	}
}

func TestLiveIndexUniqueAndMatches(t *testing.T) {
	t.Run("matches", func(t *testing.T) {
		cases := []struct {
			name      string
			idx       fakeIndex
			indexName string
			colName   string
			want      bool
		}{
			{name: "by_name", idx: fakeIndex{name: "idx_code", cols: []string{"code"}}, indexName: "IDX_CODE", want: true},
			{name: "by_col", idx: fakeIndex{name: "idx_other", cols: []string{"code"}}, indexName: "Code", colName: "code", want: true},
			{name: "by_index_as_col", idx: fakeIndex{name: "idx_x", cols: []string{"Code"}}, indexName: "code", want: true},
			{name: "multi_col", idx: fakeIndex{name: "idx_x", cols: []string{"a", "b"}}, indexName: "nope", colName: "a", want: false},
			{name: "empty_col", idx: fakeIndex{name: "idx_x", cols: []string{"  "}}, indexName: "nope", colName: "code", want: false},
			{name: "no_match", idx: fakeIndex{name: "idx_x", cols: []string{"other"}}, indexName: "Code", colName: "code", want: false},
		}
		for _, tc := range cases {
			if got := liveIndexMatches(tc.idx, tc.indexName, tc.colName); got != tc.want {
				t.Fatalf("%s: got %v want %v", tc.name, got, tc.want)
			}
		}
	})

	orig := getIndexes
	t.Cleanup(func() { getIndexes = orig })
	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return []gorm.Index{
			nil,
			fakeIndex{name: "skip", cols: []string{"other"}},
			fakeIndex{name: "idx_code", cols: []string{"code"}, unique: true},
		}, nil
	}
	ok, err := liveIndexUnique(nil, "t", "idx_code", "code")
	if err != nil || !ok {
		t.Fatalf("name match unique: %v %v", ok, err)
	}

	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return []gorm.Index{fakeIndex{name: "phys", cols: []string{"code"}, unique: true}}, nil
	}
	ok, err = liveIndexUnique(nil, "t", "Code", "code")
	if err != nil || !ok {
		t.Fatalf("column fallback unique: %v %v", ok, err)
	}

	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return []gorm.Index{fakeIndex{name: "phys", cols: []string{"code"}, uniqueUnknown: true}}, nil
	}
	ok, err = liveIndexUnique(nil, "t", "idx_missing", "code")
	if err != nil || ok {
		t.Fatalf("Unique() unknown must be non-unique: %v %v", ok, err)
	}

	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return []gorm.Index{fakeIndex{name: "other", cols: []string{"x"}}}, nil
	}
	ok, err = liveIndexUnique(nil, "t", "missing", "code")
	if err != nil || ok {
		t.Fatalf("no match: %v %v", ok, err)
	}

	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return nil, errors.New("boom")
	}
	if _, err := liveIndexUnique(nil, "t", "x", "y"); err == nil || !strings.Contains(err.Error(), "inspect indexes") {
		t.Fatalf("expected inspect error, got %v", err)
	}
}

func TestCheckOpsEmptyColumnName(t *testing.T) {
	t.Parallel()
	ops := checkOpsForColumn("t", ColumnSpec{FieldName: "Status", CheckExpr: "status <> ''"}, "postgres", false)
	if len(ops) != 1 || ops[0].CheckName != "chk_t_status" || ops[0].Safety != SafetyAuto {
		t.Fatalf("%#v", ops)
	}
	sqliteExisting := checkOpsForColumn("t", ColumnSpec{Name: "status", FieldName: "Status", CheckExpr: "status <> ''"}, "sqlite", true)
	if len(sqliteExisting) != 0 {
		t.Fatalf("sqlite existing table must omit ensure_check: %#v", sqliteExisting)
	}
}

func TestPlanSchema_InspectError(t *testing.T) {
	runtimeScope := newSchemaTestScope(t)
	model := &meta.Model{
		Name: "Order", ModelTable: "sales_inspect_err",
		Fields: []*meta.Field{newFieldWithOptions(t, "Status", `{"type":"selection"}`)},
	}
	if err := newModelMigrator(runtimeScope, nil, []*meta.Model{model}).MigrateSchema(); err != nil {
		t.Fatal(err)
	}
	orig := getIndexes
	t.Cleanup(func() { getIndexes = orig })
	getIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return nil, errors.New("inspect boom")
	}
	_, err := newModelMigrator(runtimeScope, nil, []*meta.Model{model}).PlanSchema()
	if err == nil || !strings.Contains(err.Error(), "inspect") {
		t.Fatalf("expected inspect error, got %v", err)
	}
}

func TestMigrateSchema_SaveSnapshotError(t *testing.T) {
	runtimeScope := newSchemaTestScope(t)
	model := &meta.Model{
		Name: "Order", ModelTable: "sales_snap_err",
		Fields: []*meta.Field{newFieldWithOptions(t, "Status", `{"type":"selection"}`)},
	}
	orig := jsonMarshal
	t.Cleanup(func() { jsonMarshal = orig })
	jsonMarshal = func(any) ([]byte, error) { return nil, errors.New("marshal boom") }
	if err := newModelMigrator(runtimeScope, &meta.Module{Name: "sales"}, []*meta.Model{model}).MigrateSchema(); err == nil || !strings.Contains(err.Error(), "save schema snapshots") {
		t.Fatalf("expected snapshot save error, got %v", err)
	}
}

func TestLogPlan_NilLogger(t *testing.T) {
	t.Parallel()
	m := newModelMigrator(&schemaTestScope{}, nil, nil)
	m.logPlan(SchemaPlan{Ops: []PlanOp{{Safety: SafetyAuto}}})
}

func TestLogPlan_CountsSafety(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	m := newModelMigrator(runtimeScope, &meta.Module{Name: "sales"}, nil)
	m.logPlan(SchemaPlan{Module: "sales", Ops: []PlanOp{
		{Safety: SafetyAuto}, {Safety: SafetyGuarded}, {Safety: SafetyManual}, {Safety: SafetyClass("other")},
	}})
}

func TestLogPlan_LevelByContent(t *testing.T) {
	t.Parallel()

	t.Run("empty plan is debug", func(t *testing.T) {
		var buf bytes.Buffer
		runtimeScope := &schemaTestScope{
			ctx:    context.Background(),
			logger: slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})),
		}
		newModelMigrator(runtimeScope, &meta.Module{Name: "core"}, nil).logPlan(SchemaPlan{Module: "core"})
		logs := buf.String()
		if !strings.Contains(logs, `"level":"DEBUG"`) {
			t.Fatalf("expected DEBUG empty plan, got %q", logs)
		}
		if strings.Contains(logs, `"level":"INFO"`) {
			t.Fatalf("empty schema plan must not emit Info, got %q", logs)
		}
		if !strings.Contains(logs, `"msg":"schema plan"`) {
			t.Fatalf("expected schema plan message, got %q", logs)
		}
	})

	t.Run("leftover only is debug", func(t *testing.T) {
		var buf bytes.Buffer
		runtimeScope := &schemaTestScope{
			ctx:    context.Background(),
			logger: slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})),
		}
		newModelMigrator(runtimeScope, &meta.Module{Name: "web"}, nil).logPlan(SchemaPlan{
			Module:   "web",
			Leftover: []Leftover{{Kind: LeftoverColumn, Table: "web_page", Name: "legacy"}},
		})
		logs := buf.String()
		if !strings.Contains(logs, `"level":"DEBUG"`) {
			t.Fatalf("expected DEBUG leftover-only plan, got %q", logs)
		}
		if strings.Contains(logs, `"level":"INFO"`) {
			t.Fatalf("leftover-only schema plan must not emit Info, got %q", logs)
		}
		if !strings.Contains(logs, `"leftover":1`) {
			t.Fatalf("expected leftover count, got %q", logs)
		}
	})

	t.Run("auto-only ops are debug", func(t *testing.T) {
		var buf bytes.Buffer
		runtimeScope := &schemaTestScope{
			ctx:    context.Background(),
			logger: slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelInfo})),
		}
		newModelMigrator(runtimeScope, &meta.Module{Name: "auth"}, nil).logPlan(SchemaPlan{
			Module: "auth",
			Ops:    []PlanOp{{Safety: SafetyAuto}},
		})
		if logs := buf.String(); logs != "" {
			t.Fatalf("pure-auto schema changes must not emit Info, got %q", logs)
		}
	})

	t.Run("auto-only details stay debug", func(t *testing.T) {
		var buf bytes.Buffer
		runtimeScope := &schemaTestScope{
			ctx:    context.Background(),
			logger: slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})),
		}
		newModelMigrator(runtimeScope, &meta.Module{Name: "auth"}, nil).logPlan(SchemaPlan{
			Module: "auth",
			Ops:    []PlanOp{{Safety: SafetyAuto}},
		})
		logs := buf.String()
		if !strings.Contains(logs, `"msg":"schema changes"`) || !strings.Contains(logs, `"level":"DEBUG"`) {
			t.Fatalf("expected DEBUG schema changes, got %q", logs)
		}
		if !strings.Contains(logs, `"msg":"schema plan details"`) {
			t.Fatalf("expected schema plan details at Debug, got %q", logs)
		}
		if !strings.Contains(logs, `"auto":1`) {
			t.Fatalf("expected auto count in details, got %q", logs)
		}
	})

	t.Run("guarded ops keep info", func(t *testing.T) {
		var buf bytes.Buffer
		runtimeScope := &schemaTestScope{
			ctx:    context.Background(),
			logger: slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelInfo})),
		}
		newModelMigrator(runtimeScope, &meta.Module{Name: "auth"}, nil).logPlan(SchemaPlan{
			Module: "auth",
			Ops:    []PlanOp{{Safety: SafetyAuto}, {Safety: SafetyGuarded}},
		})
		logs := buf.String()
		if !strings.Contains(logs, `"level":"INFO"`) {
			t.Fatalf("expected INFO for guarded schema changes, got %q", logs)
		}
		if !strings.Contains(logs, `"msg":"schema changes"`) {
			t.Fatalf("expected schema changes message, got %q", logs)
		}
		if !strings.Contains(logs, `"ops":2`) || !strings.Contains(logs, `"guarded":1`) {
			t.Fatalf("expected ops/guarded counts, got %q", logs)
		}
	})
}

func TestApplyTableCheckConstraints_Coverage(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	model := &meta.Model{
		Name: "Order", ModelTable: "sales_chk_cov",
		Fields: []*meta.Field{
			newFieldWithOptions(t, "Status", `{"type":"selection","column":{"checkConstraint":"status <> ''"}}`),
			{Name: "Skip"},
		},
	}
	m := newModelMigrator(runtimeScope, nil, []*meta.Model{model})
	if err := m.applyTableCheckConstraints("sales_chk_cov", model); err != nil {
		t.Fatal(err) // sqlite ensure is no-op
	}
	field := &meta.Field{Name: "Bare"}
	_ = field.SetResolvedSpec(&meta.FieldResolvedSpec{
		FieldName:  "Bare",
		Structural: meta.FieldStructuralSpec{Name: "Bare", FieldType: "varchar", CheckConstraint: "bare <> ''"},
		Migration:  meta.FieldMigrationDecision{ShouldCreateColumn: true, ResolvedColumnType: "varchar", StorageKind: "physical"},
	})
	// Force empty column name path via columnSpecFromField using Name from structural.
	model2 := &meta.Model{Name: "Order", ModelTable: "t", Fields: []*meta.Field{field}}
	if err := m.applyTableCheckConstraints("t", model2); err != nil {
		t.Fatal(err)
	}
}

func TestSaveSnapshots_MarshalError(t *testing.T) {
	runtimeScope := newSchemaTestScope(t)
	orig := jsonMarshal
	t.Cleanup(func() { jsonMarshal = orig })
	jsonMarshal = func(any) ([]byte, error) { return nil, errors.New("marshal boom") }
	if err := SaveSnapshots(runtimeScope.Session().DB, DesiredSchema{
		Tables: map[string][]ColumnSpec{"t": {{Name: "id", FieldName: "Id", PhysicalType: "int"}}},
	}, nil, nil); err == nil || !strings.Contains(err.Error(), "marshal desired") {
		t.Fatalf("got %v", err)
	}
}

func stringPtr(v string) *string { return &v }
