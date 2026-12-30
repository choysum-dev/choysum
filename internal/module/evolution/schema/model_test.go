// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package schema

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	gschema "gorm.io/gorm/schema"
)

type fakeDialector struct {
	name string
}

func (d fakeDialector) Name() string                                          { return d.name }
func (d fakeDialector) Initialize(*gorm.DB) error                             { return nil }
func (d fakeDialector) Migrator(*gorm.DB) gorm.Migrator                       { return nil }
func (d fakeDialector) DataTypeOf(*gschema.Field) string                      { return "" }
func (d fakeDialector) DefaultValueOf(*gschema.Field) clause.Expression       { return nil }
func (d fakeDialector) BindVarTo(clause.Writer, *gorm.Statement, interface{}) {}
func (d fakeDialector) QuoteTo(clause.Writer, string)                         {}
func (d fakeDialector) Explain(sql string, vars ...interface{}) string        { return sql }

func TestModelMigratorRuntimePaths(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	disabledAutoMigrate := false
	active := &meta.Model{
		Name:       "Order",
		Path:       "sales/order.ts",
		ModelTable: "sales_order",
		Fields: []*meta.Field{
			newFieldWithOptions(t, "Status", `{"type":"selection","column":{"checkConstraint":" status in ('draft','done') "}}`),
		},
	}
	readonly := &meta.Model{Name: "Readonly", Path: "sales/readonly.ts", ModelTable: "sales_readonly", Readonly: true, Fields: []*meta.Field{newFieldWithOptions(t, "Ignored", `{"type":"selection"}`)}}
	disabled := &meta.Model{Name: "Disabled", Path: "sales/disabled.ts", ModelTable: "sales_disabled", AutoMigrate: &disabledAutoMigrate, Fields: []*meta.Field{newFieldWithOptions(t, "Ignored", `{"type":"selection"}`)}}

	migrator := newModelMigrator(runtimeScope, nil, []*meta.Model{active, readonly, disabled})
	if err := migrator.MigrateSchema(); err != nil {
		t.Fatalf("MigrateSchema() error = %v", err)
	}
	if !runtimeScope.Session().Migrator().HasTable("sales_order") {
		t.Fatal("expected active model table to be created")
	}
	if runtimeScope.Session().Migrator().HasTable("sales_readonly") {
		t.Fatal("expected readonly model table to be skipped")
	}
	if runtimeScope.Session().Migrator().HasTable("sales_disabled") {
		t.Fatal("expected automigrate=false model table to be skipped")
	}
	if runtimeScope.Session().Migrator().HasTable("task_job_execution") {
		t.Fatal("expected task_job_execution to be owned by the task module schema, not MigrateSchema of unrelated models")
	}
}

func TestMigrateSchema_TaskJobExecutionOwnedByModuleModel(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	model := &meta.Model{
		Application: "task",
		Name:        "JobExecution",
		Path:        "task/execution.ts",
		ModelTable:  "task_job_execution",
		Fields: []*meta.Field{
			newFieldWithOptions(t, "Id", `{"type":"char","size":20}`),
			newFieldWithOptions(t, "JobId", `{"type":"ManyToOneId","size":64,"notNull":true,"unique":true,"relation":{"targetModel":"task.Job"}}`),
			newFieldWithOptions(t, "Status", `{"type":"selection","size":32,"index":true}`),
		},
	}
	if err := newModelMigrator(runtimeScope, &meta.Module{Name: "task"}, []*meta.Model{model}).MigrateSchema(); err != nil {
		t.Fatalf("MigrateSchema() error = %v", err)
	}
	if !runtimeScope.Session().Migrator().HasTable("task_job_execution") {
		t.Fatal("expected task module schema to create task_job_execution")
	}
	if !runtimeScope.Session().Migrator().HasColumn("task_job_execution", "id") {
		t.Fatal("expected task_job_execution.id")
	}
	if !runtimeScope.Session().Migrator().HasColumn("task_job_execution", "job_id") {
		t.Fatal("expected task_job_execution.job_id")
	}
	indexes, err := getIndexes(runtimeScope.Session().DB, "task_job_execution")
	if err != nil {
		t.Fatalf("getIndexes() error = %v", err)
	}
	uniqueJobId := false
	for _, idx := range indexes {
		if idx == nil {
			continue
		}
		unique, ok := idx.Unique()
		cols := idx.Columns()
		if ok && unique && len(cols) == 1 && cols[0] == "job_id" {
			uniqueJobId = true
			break
		}
	}
	if !uniqueJobId {
		t.Fatalf("expected UNIQUE index on job_id, indexes=%#v", indexes)
	}
}

func TestMigrateSchema_TranslationTermUniqueIndexPerTable(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	termFields := func() []*meta.Field {
		return []*meta.Field{
			newFieldWithOptions(t, "Module", `{"type":"varchar","size":255,"notNull":true,"index":true,"uniqueIndex":"uq_translation_term_key"}`),
			newFieldWithOptions(t, "Lang", `{"type":"varchar","size":32,"notNull":true,"index":true,"uniqueIndex":"uq_translation_term_key"}`),
			newFieldWithOptions(t, "Scope", `{"type":"varchar","size":512,"notNull":true,"index":true,"uniqueIndex":"uq_translation_term_key"}`),
			newFieldWithOptions(t, "Src", `{"type":"text","notNull":true,"uniqueIndex":"uq_translation_term_key"}`),
			newFieldWithOptions(t, "Kind", `{"type":"varchar","size":64,"notNull":true,"index":true,"uniqueIndex":"uq_translation_term_key"}`),
		}
	}
	models := []*meta.Model{
		{Application: "auth", Name: "TranslationTerm", Path: "auth/translation_term.ts", ModelTable: "auth_translation_term", Fields: termFields()},
		{Application: "core", Name: "TranslationTerm", Path: "core/translation_term.ts", ModelTable: "core_translation_term", Fields: termFields()},
	}
	if err := newModelMigrator(runtimeScope, &meta.Module{Name: "auth"}, models).MigrateSchema(); err != nil {
		t.Fatalf("MigrateSchema() error = %v", err)
	}
	for _, table := range []string{"auth_translation_term", "core_translation_term"} {
		if !runtimeScope.Session().Migrator().HasTable(table) {
			t.Fatalf("expected %s", table)
		}
		indexes, err := getIndexes(runtimeScope.Session().DB, table)
		if err != nil {
			t.Fatalf("getIndexes(%s): %v", table, err)
		}
		want := "uq_" + table + "_key"
		found := false
		for _, idx := range indexes {
			if idx == nil {
				continue
			}
			unique, ok := idx.Unique()
			if ok && unique && strings.EqualFold(idx.Name(), want) {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("expected unique index %s on %s, indexes=%#v", want, table, indexes)
		}
	}

	// Existing empty table missing the unique key must recreate it through add-index.
	if err := runtimeScope.Session().Exec("DROP INDEX IF EXISTS `uq_auth_translation_term_key`").Error; err != nil {
		t.Fatalf("drop unique: %v", err)
	}
	if err := newModelMigrator(runtimeScope, &meta.Module{Name: "auth"}, models).MigrateSchema(); err != nil {
		t.Fatalf("MigrateSchema recreate unique: %v", err)
	}
	if !runtimeScope.Session().Migrator().HasIndex("auth_translation_term", "uq_auth_translation_term_key") {
		t.Fatal("expected unique index after remigrate")
	}
}

func TestMigrateSchema_TranslationTermAcceptsRenamedUniqueKey(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	models := []*meta.Model{translationTermTestModel(t, "auth", "auth_translation_term")}
	migrator := newModelMigrator(runtimeScope, &meta.Module{Name: "auth"}, models)
	if err := migrator.MigrateSchema(); err != nil {
		t.Fatalf("MigrateSchema: %v", err)
	}
	if err := runtimeScope.Session().Exec("DROP INDEX IF EXISTS `uq_auth_translation_term_key`").Error; err != nil {
		t.Fatalf("drop canonical: %v", err)
	}
	if err := runtimeScope.Session().Exec(`CREATE UNIQUE INDEX legacy_term_key ON auth_translation_term (module, lang, scope, src, kind)`).Error; err != nil {
		t.Fatalf("legacy unique: %v", err)
	}
	if err := runtimeScope.Session().Exec(`INSERT INTO auth_translation_term (application, module, lang, scope, src, kind, source) VALUES ('auth', 'auth', 'zh_CN', 's', 'Sign in', 'literal', 'packaged')`).Error; err != nil {
		t.Fatalf("insert: %v", err)
	}
	if err := migrator.MigrateSchema(); err != nil {
		t.Fatalf("upgrade with renamed unique key: %v", err)
	}
}

func TestMigrateSchema_TranslationTermPartialUniqueDoesNotSatisfy(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	models := []*meta.Model{translationTermTestModel(t, "auth", "auth_translation_term")}
	migrator := newModelMigrator(runtimeScope, &meta.Module{Name: "auth"}, models)
	if err := migrator.MigrateSchema(); err != nil {
		t.Fatalf("MigrateSchema: %v", err)
	}
	if err := runtimeScope.Session().Exec("DROP INDEX IF EXISTS `uq_auth_translation_term_key`").Error; err != nil {
		t.Fatalf("drop canonical: %v", err)
	}
	if err := runtimeScope.Session().Exec(`CREATE UNIQUE INDEX partial_term_key ON auth_translation_term (module, lang, scope, src, kind) WHERE source = 'override'`).Error; err != nil {
		t.Fatalf("partial unique: %v", err)
	}
	if err := migrator.MigrateSchema(); err != nil {
		t.Fatalf("empty table should recreate full unique: %v", err)
	}
	if !runtimeScope.Session().Migrator().HasIndex("auth_translation_term", "uq_auth_translation_term_key") {
		t.Fatal("expected full unique index after partial-only table remigrate")
	}
}

func TestApplyPlan_MySQLTranslationTermCreateStripsOnlyTermUnique(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	cols := translationTermCreateColumns("auth_translation_term")
	cols = append(cols, ColumnSpec{
		Name: "external_id", FieldName: "ExternalId", PhysicalType: "varchar",
		UniqueIndex: true, UniqueIndexNames: []string{"uq_term_external_id"},
	})
	plan := SchemaPlan{Ops: []PlanOp{{
		Kind: OpCreateTable, Safety: SafetyAuto, Table: "auth_translation_term", Columns: cols,
	}}}
	if err := applyPlan(runtimeScope, "mysql", plan); err != nil {
		t.Fatalf("applyPlan mysql create: %v", err)
	}
	if !runtimeScope.Session().Migrator().HasIndex("auth_translation_term", "uq_auth_translation_term_key") {
		t.Fatal("expected terminology unique after mysql create path")
	}
}

func TestEnsureIndexesForColumn_TranslationTermUnique(t *testing.T) {
	runtimeScope := newSchemaTestScope(t)
	models := []*meta.Model{translationTermTestModel(t, "auth", "auth_translation_term")}
	if err := newModelMigrator(runtimeScope, &meta.Module{Name: "auth"}, models).MigrateSchema(); err != nil {
		t.Fatalf("MigrateSchema: %v", err)
	}
	db := runtimeScope.Session().DB
	if err := runtimeScope.Session().Exec("DROP INDEX IF EXISTS `uq_auth_translation_term_key`").Error; err != nil {
		t.Fatalf("drop unique: %v", err)
	}
	src := ColumnSpec{Name: "src", FieldName: "Src", PhysicalType: "text", UniqueIndex: true, UniqueIndexNames: []string{"uq_auth_translation_term_key"}}
	if err := ensureIndexesForColumn(db, "auth_translation_term", src, "sqlite"); err != nil {
		t.Fatalf("ensure src unique: %v", err)
	}
	module := ColumnSpec{Name: "module", FieldName: "Module", PhysicalType: "varchar", Indexed: true, UniqueIndex: true, UniqueIndexNames: []string{"uq_auth_translation_term_key"}}
	if err := ensureIndexesForColumn(db, "auth_translation_term", module, "sqlite"); err != nil {
		t.Fatalf("ensure module indexes: %v", err)
	}

	orig := ensureTranslationTermUniqueIndexFn
	t.Cleanup(func() { ensureTranslationTermUniqueIndexFn = orig })
	ensureTranslationTermUniqueIndexFn = func(*gorm.DB, string) error { return forcedUniqueEnsureError("forced unique ensure") }
	if err := ensureIndexesForColumn(db, "auth_translation_term", src, "sqlite"); err == nil || !strings.Contains(err.Error(), "forced unique ensure") {
		t.Fatalf("expected ensureIndexesForColumn unique error, got %v", err)
	}
	plan := SchemaPlan{Ops: []PlanOp{{
		Kind: OpCreateTable, Safety: SafetyAuto, Table: "web_translation_term",
		Columns: translationTermCreateColumns("web_translation_term"),
	}}}
	if err := applyPlan(runtimeScope, "sqlite", plan); err == nil || !strings.Contains(err.Error(), "ensure web_translation_term unique index") {
		t.Fatalf("expected create unique wrap, got %v", err)
	}
	if err := newModelMigrator(runtimeScope, &meta.Module{Name: "auth"}, models).MigrateSchema(); err == nil || !strings.Contains(err.Error(), "unique index") {
		t.Fatalf("expected migrate unique wrap, got %v", err)
	}
}

func TestWithoutTranslationTermUniqueIndexTagsKeepsOtherUniques(t *testing.T) {
	t.Parallel()
	cols := []ColumnSpec{
		{Name: "module", UniqueIndex: true, UniqueIndexNames: []string{"uq_auth_translation_term_key", "uq_term_module_extra"}},
		{Name: "src", UniqueIndex: true, UniqueIndexNames: []string{"uq_translation_term_key"}},
		{Name: "code", Unique: true},
		{Name: "external_id", UniqueIndex: true},
	}
	got := withoutTranslationTermUniqueIndexTags("auth_translation_term", cols)
	if !got[0].UniqueIndex || len(got[0].UniqueIndexNames) != 1 || got[0].UniqueIndexNames[0] != "uq_term_module_extra" {
		t.Fatalf("module unique names = %#v", got[0])
	}
	if got[1].UniqueIndex || len(got[1].UniqueIndexNames) != 0 {
		t.Fatalf("src should drop only terminology unique, got %#v", got[1])
	}
	if !got[2].Unique {
		t.Fatal("unrelated Unique constraint must stay")
	}
	if !got[3].UniqueIndex || len(got[3].UniqueIndexNames) != 0 {
		t.Fatalf("unnamed uniqueIndex must stay, got %#v", got[3])
	}
	if columnHasTranslationTermUnique("auth_translation_term", ColumnSpec{UniqueIndex: true, UniqueIndexNames: []string{"uq_other"}}) {
		t.Fatal("unrelated unique name must not count as terminology key")
	}
}

func translationTermTestModel(t *testing.T, app, table string) *meta.Model {
	t.Helper()
	return &meta.Model{
		Application: app, Name: "TranslationTerm", Path: app + "/translation_term.ts", ModelTable: table,
		Fields: []*meta.Field{
			newFieldWithOptions(t, "Application", `{"type":"varchar","size":255,"notNull":true,"index":true}`),
			newFieldWithOptions(t, "Module", `{"type":"varchar","size":255,"notNull":true,"index":true,"uniqueIndex":"uq_translation_term_key"}`),
			newFieldWithOptions(t, "Lang", `{"type":"varchar","size":32,"notNull":true,"index":true,"uniqueIndex":"uq_translation_term_key"}`),
			newFieldWithOptions(t, "Scope", `{"type":"varchar","size":512,"notNull":true,"index":true,"uniqueIndex":"uq_translation_term_key"}`),
			newFieldWithOptions(t, "Src", `{"type":"text","notNull":true,"uniqueIndex":"uq_translation_term_key"}`),
			newFieldWithOptions(t, "Value", `{"type":"text"}`),
			newFieldWithOptions(t, "Kind", `{"type":"varchar","size":64,"notNull":true,"index":true,"uniqueIndex":"uq_translation_term_key"}`),
			newFieldWithOptions(t, "Source", `{"type":"varchar","size":32,"notNull":true}`),
		},
	}
}

func translationTermCreateColumns(table string) []ColumnSpec {
	uniq := "uq_" + table + "_key"
	return []ColumnSpec{
		{Name: "id", FieldName: "Id", PhysicalType: "varchar", PrimaryKey: true, NotNull: true},
		{Name: "application", FieldName: "Application", PhysicalType: "varchar", NotNull: true, Indexed: true},
		{Name: "module", FieldName: "Module", PhysicalType: "varchar", NotNull: true, Indexed: true, UniqueIndex: true, UniqueIndexNames: []string{uniq}},
		{Name: "lang", FieldName: "Lang", PhysicalType: "varchar", NotNull: true, Indexed: true, UniqueIndex: true, UniqueIndexNames: []string{uniq}},
		{Name: "scope", FieldName: "Scope", PhysicalType: "varchar", NotNull: true, Indexed: true, UniqueIndex: true, UniqueIndexNames: []string{uniq}},
		{Name: "src", FieldName: "Src", PhysicalType: "text", NotNull: true, UniqueIndex: true, UniqueIndexNames: []string{uniq}},
		{Name: "kind", FieldName: "Kind", PhysicalType: "varchar", NotNull: true, Indexed: true, UniqueIndex: true, UniqueIndexNames: []string{uniq}},
		{Name: "source", FieldName: "Source", PhysicalType: "varchar", NotNull: true},
	}
}

type forcedUniqueEnsureError string

func (e forcedUniqueEnsureError) Error() string { return string(e) }

func TestPlanSchema_MetaCatalogDependAutoMigrateFalseSkipsDDL(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	disabled := false
	join := &meta.Model{
		Application: "meta",
		Name:        "MetaModuleCatalogDepend",
		Path:        "meta/module_catalog_depend.ts",
		ModelTable:  "meta_module_catalog_depend",
		AutoMigrate: &disabled,
		Fields: []*meta.Field{
			newFieldWithOptions(t, "ModuleId", `{"type":"ManyToOne","notNull":true,"index":true,"relation":{"targetModel":"meta.MetaModuleCatalog"}}`),
			newFieldWithOptions(t, "DependId", `{"type":"ManyToOne","notNull":true,"index":true,"relation":{"targetModel":"meta.MetaModuleCatalog"}}`),
		},
	}
	if err := runtimeScope.Session().Migrator().DropTable("meta_module_catalog_depend"); err != nil {
		t.Fatalf("drop catalog depend table: %v", err)
	}
	plan, err := newModelMigrator(runtimeScope, &meta.Module{Name: "meta"}, []*meta.Model{join}).PlanSchema()
	if err != nil {
		t.Fatalf("PlanSchema() error = %v", err)
	}
	for _, op := range plan.Ops {
		if op.Table != "meta_module_catalog_depend" {
			continue
		}
		if op.Kind == OpCreateTable || op.Kind == OpAddColumn || op.Kind == OpCreateJoinTable {
			t.Fatalf("meta_module_catalog_depend must not be planned by module schema: %+v", op)
		}
	}
	if runtimeScope.Session().Migrator().HasTable("meta_module_catalog_depend") {
		t.Fatal("PlanSchema must not recreate meta_module_catalog_depend")
	}
}

func TestModelMigratorErrorPaths(t *testing.T) {
	t.Parallel()
	t.Run("field metadata errors bubble up", func(t *testing.T) {
		runtimeScope := newSchemaTestScope(t)
		broken := &meta.Model{
			Name:       "Broken",
			Path:       "sales/broken.ts",
			ModelTable: "sales_broken",
			Fields: []*meta.Field{
				newFieldWithOptions(t, "Broken", `{invalid}`),
			},
		}

		migrator := newModelMigrator(runtimeScope, nil, []*meta.Model{broken})
		if err := migrator.MigrateSchema(); err == nil || !strings.Contains(err.Error(), "error unmarshal field resolved spec") {
			t.Fatalf("MigrateSchema() error = %v", err)
		}
		if err := migrator.applyTableCheckConstraints("sales_broken", broken); err == nil || !strings.Contains(err.Error(), "error unmarshal field resolved spec") {
			t.Fatalf("applyTableCheckConstraints() error = %v", err)
		}
	})

	t.Run("unknown dialect skips check constraints", func(t *testing.T) {
		model := &meta.Model{
			Name:       "Order",
			Path:       "sales/order.ts",
			ModelTable: "sales_order",
			Fields: []*meta.Field{
				newFieldWithOptions(t, "Status", `{"type":"selection","column":{"checkConstraint":"status <> ''"}}`),
			},
		}

		fakeRuntimeScope := &schemaTestScope{session: &scope.Session{DB: &gorm.DB{Config: &gorm.Config{Dialector: fakeDialector{name: "oracle"}}}}}
		if err := newModelMigrator(fakeRuntimeScope, nil, nil).applyTableCheckConstraints("sales_order", model); err != nil {
			t.Fatalf("applyTableCheckConstraints(unknown dialect) error = %v", err)
		}
	})

	t.Run("closed database surfaces migration errors", func(t *testing.T) {
		runtimeScope := newSchemaTestScope(t)
		sqlDB, err := runtimeScope.Session().DB.DB()
		if err != nil {
			t.Fatalf("DB() error = %v", err)
		}
		if err := sqlDB.Close(); err != nil {
			t.Fatalf("Close() error = %v", err)
		}

		active := &meta.Model{
			Name:       "Order",
			Path:       "sales/order.ts",
			ModelTable: "sales_order",
			Fields: []*meta.Field{
				newFieldWithOptions(t, "Status", `{"type":"selection"}`),
			},
		}

		migrator := newModelMigrator(runtimeScope, nil, []*meta.Model{active})
		if err := migrator.MigrateSchema(); err == nil || !strings.Contains(err.Error(), "database is closed") {
			t.Fatalf("MigrateSchema(closed DB) error = %v", err)
		}
		if err := newModelMigrator(runtimeScope, nil, nil).MigrateSchema(); err == nil {
			t.Fatal("expected MigrateSchema() to fail on closed DB")
		}
	})
}

func TestGetDialect(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name      string
		dialector string
		want      string
	}{
		{name: "postgres alias", dialector: "postgresql", want: "postgres"},
		{name: "mysql alias", dialector: "mariadb", want: "mysql"},
		{name: "sqlite", dialector: "sqlite", want: "sqlite"},
		{name: "sqlserver", dialector: "sqlserver", want: "sqlserver"},
		{name: "unknown", dialector: "oracle", want: "unknown"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fakeRuntimeScope := &schemaTestScope{session: &scope.Session{DB: &gorm.DB{Config: &gorm.Config{Dialector: fakeDialector{name: tc.dialector}}}}}
			if got := newModelMigrator(fakeRuntimeScope, nil, nil).getDialect(); got != tc.want {
				t.Fatalf("getDialect() = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestColumnSpecFromFieldEdgeCases(t *testing.T) {
	t.Parallel()
	t.Run("nil field and missing resolved spec", func(t *testing.T) {
		if col, err := columnSpecFromField(nil, nil); err != nil || col != nil {
			t.Fatalf("nil field = (%v, %v)", col, err)
		}
		fieldWithoutDecorators := &meta.Field{Name: "Plain"}
		col, err := columnSpecFromField(fieldWithoutDecorators, nil)
		if err != nil || col != nil {
			t.Fatalf("no decorators = (%v, %v)", col, err)
		}
	})

	t.Run("invalid JSON", func(t *testing.T) {
		invalidJSON := newFieldWithOptions(t, "Broken", `{invalid}`)
		if _, err := columnSpecFromField(invalidJSON, nil); err == nil || !strings.Contains(err.Error(), "error unmarshal field resolved spec") {
			t.Fatalf("expected invalid JSON error, got %v", err)
		}
	})

	t.Run("isStorageBlobCarrierModel covers all document carriers", func(t *testing.T) {
		carriers := []struct {
			app   string
			name  string
			table string
		}{
			{app: "document", name: "UploadSession", table: ""},
			{app: "document", name: "StoredContent", table: ""},
			{app: "other", name: "User", table: "document_upload_session"},
			{app: "other", name: "User", table: "document_stored_content"},
		}
		for _, c := range carriers {
			model := &meta.Model{Application: c.app, Name: c.name, ModelTable: c.table}
			if !isStorageBlobCarrierModel(model) {
				t.Fatalf("expected isStorageBlobCarrierModel=true for app=%q name=%q table=%q", c.app, c.name, c.table)
			}
		}
		notCarrier := &meta.Model{Application: "auth", Name: "User", ModelTable: "auth_user"}
		if isStorageBlobCarrierModel(notCarrier) {
			t.Fatal("expected auth.User not to be a blob carrier")
		}
		if isStorageBlobCarrierModel(&meta.Model{Application: "document", Name: "Attachment", ModelTable: "document_attachment"}) {
			t.Fatal("expected document.Attachment not to be a blob carrier")
		}
		if isStorageBlobCarrierModel(nil) {
			t.Fatal("expected nil model not to be a blob carrier")
		}
	})
}

func translationTermIndexedTestModel(t *testing.T, app, table string) *meta.Model {
	t.Helper()
	model := translationTermTestModel(t, app, table)
	model.Fields = []*meta.Field{
		newFieldWithOptions(t, "Application", `{"type":"varchar","size":255,"notNull":true,"indexed":true}`),
		newFieldWithOptions(t, "Module", `{"type":"varchar","size":255,"notNull":true,"indexed":true,"uniqueIndex":"uq_translation_term_key"}`),
		newFieldWithOptions(t, "Lang", `{"type":"varchar","size":32,"notNull":true,"indexed":true,"uniqueIndex":"uq_translation_term_key"}`),
		newFieldWithOptions(t, "Scope", `{"type":"varchar","size":512,"notNull":true,"indexed":true,"uniqueIndex":"uq_translation_term_key"}`),
		newFieldWithOptions(t, "Src", `{"type":"text","notNull":true,"uniqueIndex":"uq_translation_term_key"}`),
		newFieldWithOptions(t, "Value", `{"type":"text"}`),
		newFieldWithOptions(t, "Kind", `{"type":"varchar","size":64,"notNull":true,"indexed":true,"uniqueIndex":"uq_translation_term_key"}`),
		newFieldWithOptions(t, "Source", `{"type":"varchar","size":32,"notNull":true}`),
	}
	return model
}

func TestMigrateSchema_TranslationTermAddsMissingKindBeforeUnique(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	if err := runtimeScope.Session().Exec(`CREATE TABLE auth_translation_term (
		id text primary key,
		application text,
		module text,
		lang text,
		scope text,
		src text,
		source text
	)`).Error; err != nil {
		t.Fatalf("create incomplete table: %v", err)
	}
	model := translationTermIndexedTestModel(t, "auth", "auth_translation_term")
	migrator := newModelMigrator(runtimeScope, &meta.Module{Name: "auth"}, []*meta.Model{model})
	plan, err := migrator.PlanSchema()
	if err != nil {
		t.Fatalf("PlanSchema: %v", err)
	}
	kindAt, uniqueAt, ordinaryAt := -1, -1, -1
	for i, op := range plan.Ops {
		if op.Kind == OpAddColumn && op.Column != nil && op.Column.Name == "kind" {
			kindAt = i
		}
		if op.Kind == OpAddIndex && op.IndexName == "uq_auth_translation_term_key" && uniqueAt < 0 {
			uniqueAt = i
		}
		if op.Kind == OpAddIndex && op.Column != nil && op.Column.Name == "module" && op.IndexName != "uq_auth_translation_term_key" && ordinaryAt < 0 {
			ordinaryAt = i
		}
	}
	if kindAt < 0 || uniqueAt < 0 || kindAt > uniqueAt {
		t.Fatalf("kind add_column must precede unique add_index, kindAt=%d uniqueAt=%d ops=%#v", kindAt, uniqueAt, plan.Ops)
	}
	if ordinaryAt < 0 || ordinaryAt > kindAt {
		t.Fatalf("ordinary module index is expected before kind add, ordinaryAt=%d kindAt=%d ops=%#v", ordinaryAt, kindAt, plan.Ops)
	}
	if err := migrator.MigrateSchema(); err != nil {
		t.Fatalf("MigrateSchema missing kind: %v", err)
	}
	if !runtimeScope.Session().Migrator().HasColumn("auth_translation_term", "kind") {
		t.Fatal("expected kind column")
	}
	if !runtimeScope.Session().Migrator().HasIndex("auth_translation_term", "uq_auth_translation_term_key") {
		t.Fatal("expected unique index after adding kind")
	}
}

func TestMigrateSchema_TranslationTermExpressionUniqueDoesNotSatisfy(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	models := []*meta.Model{translationTermTestModel(t, "auth", "auth_translation_term")}
	migrator := newModelMigrator(runtimeScope, &meta.Module{Name: "auth"}, models)
	if err := migrator.MigrateSchema(); err != nil {
		t.Fatalf("MigrateSchema: %v", err)
	}
	if err := runtimeScope.Session().Exec("DROP INDEX IF EXISTS `uq_auth_translation_term_key`").Error; err != nil {
		t.Fatalf("drop canonical: %v", err)
	}
	if err := runtimeScope.Session().Exec(`CREATE UNIQUE INDEX expr_term_key ON auth_translation_term (module, lang, scope, src, kind, lower(src))`).Error; err != nil {
		t.Fatalf("expression unique: %v", err)
	}
	if err := migrator.MigrateSchema(); err != nil {
		t.Fatalf("empty table should recreate five-column unique: %v", err)
	}
	if !runtimeScope.Session().Migrator().HasIndex("auth_translation_term", "uq_auth_translation_term_key") {
		t.Fatal("expression unique must not satisfy the terminology key")
	}
}

func TestMigrateSchema_PartialUniqueIsReplacedByFullUnique(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	if err := runtimeScope.Session().Exec(`CREATE TABLE sales_partial (id text primary key, code text)`).Error; err != nil {
		t.Fatalf("create table: %v", err)
	}
	if err := runtimeScope.Session().Exec(`CREATE UNIQUE INDEX idx_code ON sales_partial (code) WHERE code <> ''`).Error; err != nil {
		t.Fatalf("partial unique: %v", err)
	}
	model := &meta.Model{
		Application: "sales", Name: "Partial", Path: "sales/partial.ts", ModelTable: "sales_partial",
		Fields: []*meta.Field{
			newFieldWithOptions(t, "Code", `{"type":"varchar","size":16,"uniqueIndex":"idx_code"}`),
		},
	}
	migrator := newModelMigrator(runtimeScope, &meta.Module{Name: "sales"}, []*meta.Model{model})
	if err := migrator.MigrateSchema(); err != nil {
		t.Fatalf("MigrateSchema: %v", err)
	}
	indexes, err := sqliteGetIndexes(runtimeScope.Session().DB, "sales_partial")
	if err != nil {
		t.Fatalf("sqliteGetIndexes: %v", err)
	}
	foundFull := false
	for _, idx := range indexes {
		if !strings.EqualFold(idx.Name(), "idx_code") {
			continue
		}
		unique, ok := idx.Unique()
		if ok && unique && !indexLooksPartial(idx) {
			foundFull = true
		}
	}
	if !foundFull {
		t.Fatalf("expected full unique idx_code, indexes=%#v", indexes)
	}
}

func TestMigrateSchema_ClosedDatabaseFailure(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	db, _ := runtimeScope.Session().DB.DB()
	if err := db.Close(); err != nil {
		t.Fatalf("close db: %v", err)
	}

	migrator := newModelMigrator(runtimeScope, nil, nil)
	if err := migrator.MigrateSchema(); err == nil {
		t.Fatal("expected MigrateSchema to fail with closed database")
	}
}
