// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package schema

import (
	"fmt"
	"io"
	"log/slog"
	"strings"
	"testing"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
)

func TestEnsureDialectCheckConstraintAddResidualPaths(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	db := runtimeScope.Session().DB

	origExec := execSQLFn
	origCount := mysqlCheckConstraintCountFn
	t.Cleanup(func() {
		execSQLFn = origExec
		mysqlCheckConstraintCountFn = origCount
	})
	execSQLFn = func(*gorm.DB, string) error { return nil }
	mysqlCheckConstraintCountFn = func(*gorm.DB, string, string) (int64, error) { return 0, nil }

	for _, fn := range []struct {
		name string
		run  func() error
	}{
		{"postgres", func() error {
			return ensurePostgresCheckConstraint(db, "sales_order", "chk_sales_order_status", "status <> ''")
		}},
		{"mysql", func() error {
			return ensureMySQLCheckConstraint(db, "sales_order", "chk_sales_order_status", "status <> ''")
		}},
		{"sqlserver", func() error {
			return ensureSQLServerCheckConstraint(db, "sales_order", "chk_sales_order_status", "status <> ''")
		}},
	} {
		t.Run(fn.name, func(t *testing.T) {
			if err := fn.run(); err != nil {
				t.Fatalf("%s add path: %v", fn.name, err)
			}
		})
	}
}

func TestBuildColumnTypeTagResidualDefaults(t *testing.T) {
	t.Parallel()
	if got := buildColumnTypeTag("postgres", "char", map[string]interface{}{"size": "bad"}); got != "type:char(1)" {
		t.Fatalf("invalid char size = %q", got)
	}
	if got := buildColumnTypeTag("sqlite", "bigint", map[string]interface{}{}); got != "type:bigint" {
		t.Fatalf("bigint = %q", got)
	}
	if isJSFunctionDefaultLiteral("   ") {
		t.Fatal("blank JS literal should be false")
	}
	if got := normalizeDefaultStringLiteral("  "); got != "" {
		t.Fatalf("blank default = %q", got)
	}
}

func TestIntentKindForOpKnownKindIgnoresDetailDrops(t *testing.T) {
	t.Parallel()
	if got := intentKindForOp(PlanOp{Kind: OpCreateTable, Detail: "drop column legacy"}); got != "" {
		t.Fatalf("non-intent kind with drop detail = %q", got)
	}
}

func TestForeignKeyMigratorResidualErrorAndSkipPaths(t *testing.T) {
	t.Parallel()

	t.Run("migrate propagates discovery errors", func(t *testing.T) {
		runtimeScope := newSchemaTestScope(t)
		bad := &meta.Model{
			Path:       "app/order.ts",
			ModelTable: "app_order",
			Fields:     []*meta.Field{newRelationField("OwnerId", "app/user", `{bad}`)},
		}
		migrator := newForeignKeyMigrator(runtimeScope, nil, []*meta.Model{bad}).(*foreignKeyMigrator)
		if err := migrator.MigrateForeignKeys(); err == nil || !strings.Contains(err.Error(), "parse @Field options failed") {
			t.Fatalf("MigrateForeignKeys: %v", err)
		}
		if _, err := migrator.getForeignKeys(); err == nil {
			t.Fatal("expected getForeignKeys error")
		}
	})

	t.Run("skips non object literal field options", func(t *testing.T) {
		runtimeScope := newSchemaTestScope(t)
		target := &meta.Model{Path: "app/user.ts", ModelTable: "app_user"}
		field := &meta.Field{
			Name:           "OwnerId",
			ModuleSpecPath: "app/user",
			Decorators: []*meta.Decorator{{
				Name:      "Field",
				Arguments: []*meta.Argument{{Type: "StringLiteral", Value: `{"type":"ManyToOne"}`}},
			}},
		}
		migrator := newForeignKeyMigrator(runtimeScope, nil, []*meta.Model{
			{Path: "app/order.ts", ModelTable: "app_order", Fields: []*meta.Field{field}},
			target,
		}).(*foreignKeyMigrator)
		keys, err := migrator.getManyToOneKeys()
		if err != nil {
			t.Fatalf("getManyToOneKeys: %v", err)
		}
		if len(keys) != 0 {
			t.Fatalf("expected skip, got %#v", keys)
		}
	})

	t.Run("resolve errors while scanning many-to-one keys", func(t *testing.T) {
		runtimeScope := newSchemaTestScope(t)
		migrateSchemaMetaTables(t, runtimeScope.Session())
		modA := &meta.Module{Name: "mod_a"}
		modB := &meta.Module{Name: "mod_b"}
		if err := runtimeScope.Session().Create(modA).Error; err != nil {
			t.Fatal(err)
		}
		if err := runtimeScope.Session().Create(modB).Error; err != nil {
			t.Fatal(err)
		}
		if _, err := modmeta.ReplaceModuleDeclarations(runtimeScope.Session().DB, modA.Id.String, []*meta.Model{
			{Name: "User", Path: "shared/user.ts", ModelTable: "mod_a_user", ModuleId: modA.Id},
		}); err != nil {
			t.Fatal(err)
		}
		if _, err := modmeta.ReplaceModuleDeclarations(runtimeScope.Session().DB, modB.Id.String, []*meta.Model{
			{Name: "User", Path: "shared/user.ts", ModelTable: "mod_b_user", ModuleId: modB.Id},
		}); err != nil {
			t.Fatal(err)
		}
		source := &meta.Model{
			Path:       "sales/order.ts",
			ModelTable: "sales_order",
			Fields:     []*meta.Field{newRelationField("OwnerId", "shared/user", `{"type":"ManyToOne"}`)},
		}
		migrator := newForeignKeyMigrator(runtimeScope, modA, []*meta.Model{source}).(*foreignKeyMigrator)
		if _, err := migrator.getManyToOneKeys(); err == nil || !strings.Contains(err.Error(), "ambiguous model path") {
			t.Fatalf("getManyToOneKeys resolve: %v", err)
		}
	})
}

func TestApplyTableTranslatedL2IndexesPostgresNoOp(t *testing.T) {
	t.Parallel()
	runtime := &schemaTestScope{
		cfg:     &config.Config{Db: &config.DbConfig{Dialect: "postgres"}, Server: config.NewDefaultServerConfig(), Log: config.NewDefaultLogConfig()},
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: &gorm.DB{Config: &gorm.Config{Dialector: fakeDialector{name: "postgres"}}}},
	}
	m := &modelMigrator{runtimeScope: runtime}
	if err := m.applyTableTranslatedL2Indexes("base_language", &meta.Model{Fields: []*meta.Field{{Name: "Name"}}}); err != nil {
		t.Fatalf("postgres early return: %v", err)
	}
}

func TestEnsureTranslatedTrigramIndexExecSuccessResidual(t *testing.T) {
	t.Parallel()
	db := openPostgresNamedSQLite(t, "file:trigram_pg_exec_ok?mode=memory&cache=shared")
	if err := db.Exec(`CREATE TABLE base_language (id text primary key, name text)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TABLE pg_extension (extname text)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO pg_extension (extname) VALUES ('pg_trgm')`).Error; err != nil {
		t.Fatal(err)
	}

	orig := translatedTrigramIndexExecFn
	t.Cleanup(func() { translatedTrigramIndexExecFn = orig })
	translatedTrigramIndexExecFn = func(*gorm.DB, string) error { return nil }

	if err := ensureTranslatedTrigramIndex(db, "base_language", "Name"); err != nil {
		t.Fatalf("ensure success path: %v", err)
	}
}

func TestEnsureDialectCheckConstraintAddExecFailure(t *testing.T) {
	t.Parallel()
	runtimeScope := newSchemaTestScope(t)
	db := runtimeScope.Session().DB
	boom := fmt.Errorf("exec boom")

	orig := execSQLFn
	t.Cleanup(func() { execSQLFn = orig })
	calls := 0
	execSQLFn = func(_ *gorm.DB, sql string) error {
		calls++
		if strings.Contains(sql, "ADD CONSTRAINT") {
			return boom
		}
		return nil
	}
	if err := ensurePostgresCheckConstraint(db, "t", "chk", "x > 0"); err != boom || calls < 2 {
		t.Fatalf("postgres add failure = %v calls=%d", err, calls)
	}
}
