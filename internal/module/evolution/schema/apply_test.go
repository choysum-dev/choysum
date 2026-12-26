// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package schema

import (
	"fmt"
	"os"
	"os/user"
	"strings"
	"testing"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func TestPostgresWidenColumnSQL(t *testing.T) {
	t.Parallel()
	sql, err := postgresWidenColumnSQL("auth_token", ColumnSpec{
		Name: "token_type", FieldName: "TokenType", PhysicalType: "varchar", Size: intPtrValue(16),
	})
	if err != nil {
		t.Fatal(err)
	}
	want := `ALTER TABLE "auth_token" ALTER COLUMN "token_type" TYPE varchar(16) USING "token_type"::varchar(16)`
	if sql != want {
		t.Fatalf("sql = %q, want %q", sql, want)
	}
	charSQL, err := postgresWidenColumnSQL("auth_token", ColumnSpec{
		Name: "token_type", FieldName: "TokenType", PhysicalType: "char", Size: intPtrValue(8),
	})
	if err != nil {
		t.Fatal(err)
	}
	charWant := `ALTER TABLE "auth_token" ALTER COLUMN "token_type" TYPE char(8) USING "token_type"::char(8)`
	if charSQL != charWant {
		t.Fatalf("char sql = %q, want %q", charSQL, charWant)
	}
	if _, err := postgresWidenColumnSQL("", ColumnSpec{Name: "token_type", Size: intPtrValue(16)}); err == nil {
		t.Fatal("expected missing table error")
	}
	if _, err := postgresWidenColumnSQL("auth_token", ColumnSpec{Name: "token_type", PhysicalType: "varchar"}); err == nil {
		t.Fatal("expected missing size error")
	}
	if _, err := postgresWidenColumnSQL("auth_token", ColumnSpec{Name: "token_type", Size: intPtrValue(16)}); err == nil || !strings.Contains(err.Error(), "unsupported type") {
		t.Fatal("expected unsupported type error")
	}
	if _, err := postgresWidenColumnSQL("auth_token", ColumnSpec{
		Name: "token_type", PhysicalType: "integer", Size: intPtrValue(16),
	}); err == nil || !strings.Contains(err.Error(), "unsupported type") {
		t.Fatal("expected non varchar/char widen type to be rejected")
	}
	if validPostgresWidenType("varchar(16);drop") || validPostgresWidenType("varchar()") || validPostgresWidenType("varchar(1a)") || validPostgresWidenType("char(0)") || validPostgresWidenType("text") {
		t.Fatal("expected crafted or unsized types to be rejected")
	}
	if !validPostgresWidenType("varchar(16)") || !validPostgresWidenType("char(8)") {
		t.Fatal("expected sized varchar/char types to be accepted")
	}
}

func TestApplyAlterColumnWiden_PostgresUsesTypeOnlySQL(t *testing.T) {
	// Not parallel: stubs helperExec.
	orig := helperExec
	t.Cleanup(func() { helperExec = orig })
	var got string
	helperExec = func(_ *gorm.DB, sql string) error {
		got = sql
		return nil
	}
	runtimeScope := newSchemaTestScope(t)
	col := ColumnSpec{
		Name: "token_type", FieldName: "TokenType", PhysicalType: "varchar", Size: intPtrValue(16), NotNull: true,
	}
	if err := applyAlterColumnWiden(runtimeScope.Session().DB, "auth_token", col, "postgres"); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(got, `TYPE varchar(16)`) || strings.Contains(strings.ToUpper(got), "DROP NOT NULL") {
		t.Fatalf("postgres widen SQL = %q", got)
	}
	helperExec = func(_ *gorm.DB, sql string) error {
		return fmt.Errorf("exec boom")
	}
	if err := applyAlterColumnWiden(runtimeScope.Session().DB, "auth_token", col, "postgresql"); err == nil || !strings.Contains(err.Error(), "exec boom") {
		t.Fatalf("exec error: %v", err)
	}
	if err := applyAlterColumnWiden(runtimeScope.Session().DB, "auth_token", ColumnSpec{
		Name: "token_type", FieldName: "TokenType", PhysicalType: "varchar",
	}, "postgres"); err == nil || !strings.Contains(err.Error(), "positive size") {
		t.Fatalf("missing size: %v", err)
	}
}

func TestApplyAlterColumnWiden_PostgresPreservesNotNullAndDefault(t *testing.T) {
	db := openSchemaPostgres(t)
	table := "schema_widen_token_type"
	if err := db.Exec(`DROP TABLE IF EXISTS ` + table).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Exec(`DROP TABLE IF EXISTS ` + table).Error })
	if err := db.Exec(`CREATE TABLE ` + table + ` (token_type varchar(10) NOT NULL DEFAULT 'access')`).Error; err != nil {
		t.Fatal(err)
	}
	col := ColumnSpec{
		Name: "token_type", FieldName: "TokenType", PhysicalType: "varchar", Size: intPtrValue(16), NotNull: true,
	}
	if err := applyAlterColumnWiden(db, table, col, "postgres"); err != nil {
		t.Fatal(err)
	}
	var nullable, dataType string
	var charMax int
	var def *string
	row := db.Raw(`
		SELECT is_nullable, data_type, character_maximum_length, column_default
		FROM information_schema.columns
		WHERE table_schema = current_schema() AND table_name = ? AND column_name = 'token_type'
	`, table).Row()
	if err := row.Scan(&nullable, &dataType, &charMax, &def); err != nil {
		t.Fatal(err)
	}
	if nullable != "NO" {
		t.Fatalf("token_type is_nullable = %q, want NO", nullable)
	}
	if charMax != 16 {
		t.Fatalf("token_type length = %d, want 16", charMax)
	}
	if def == nil || !strings.Contains(*def, "access") {
		t.Fatalf("token_type default = %v, want access", def)
	}
}

func openSchemaPostgres(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := strings.TrimSpace(os.Getenv("CHOYSUM_SCHEMA_TEST_POSTGRES_DSN"))
	if dsn == "" {
		userName := "postgres"
		if u, err := user.Current(); err == nil && strings.TrimSpace(u.Username) != "" {
			userName = u.Username
		}
		dsn = fmt.Sprintf("postgres://%s@localhost:5432/postgres?sslmode=disable", userName)
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Skipf("postgres unavailable: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Skipf("postgres unavailable: %v", err)
	}
	if err := sqlDB.Ping(); err != nil {
		t.Skipf("postgres unavailable: %v", err)
	}
	return db
}
