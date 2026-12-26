// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package database

import (
	"errors"
	"strings"
	"testing"

	"gorm.io/gorm"
)

var errAuthTokenPostgresIndex = errors.New("postgres index query failed")

func TestCreateAuthTokenTableIfMissingGuards(t *testing.T) {
	if err := createAuthTokenTableIfMissing(nil, "auth_token"); err == nil || !strings.Contains(err.Error(), "database session is unavailable") {
		t.Fatalf("nil session error = %v", err)
	}

	session := newDatabaseTestSession(t, "create-race.db")
	if err := session.Migrator().CreateTable(&revokedTokenRecord{}); err != nil {
		t.Fatalf("precreate auth_token: %v", err)
	}

	original := databaseStoreTableExists
	t.Cleanup(func() { databaseStoreTableExists = original })
	calls := 0
	databaseStoreTableExists = func(migrator gorm.Migrator, tableName string) bool {
		calls++
		if calls == 1 {
			return false
		}
		return original(migrator, tableName)
	}
	if err := createAuthTokenTableIfMissing(session, "auth_token"); err != nil {
		t.Fatalf("competing create should succeed, got %v", err)
	}

	incomplete := newDatabaseTestSession(t, "create-incomplete.db")
	if err := incomplete.DB.Exec(`CREATE TABLE auth_token (id text)`).Error; err != nil {
		t.Fatalf("create incomplete auth_token: %v", err)
	}
	calls = 0
	databaseStoreTableExists = func(migrator gorm.Migrator, tableName string) bool {
		calls++
		if calls == 1 {
			return false
		}
		return original(migrator, tableName)
	}
	if err := createAuthTokenTableIfMissing(incomplete, "auth_token"); err == nil {
		t.Fatal("expected incomplete competing table without token_id unique index to fail")
	}
	if authTokenHasTokenIDUniqueIndex(nil, "auth_token") {
		t.Fatal("nil session must not report a unique index")
	}
	if authTokenIndexesHaveTokenIDUnique([]gorm.Index{nil}) {
		t.Fatal("nil index entries must be ignored")
	}
	if authTokenSQLiteHasTokenIDUnique(nil, "auth_token") {
		t.Fatal("nil db must not report a sqlite unique constraint")
	}
	nonUnique := newDatabaseTestSession(t, "nonunique-index.db")
	if err := nonUnique.DB.Exec(`CREATE TABLE auth_token (id text, token_id text, user_id text)`).Error; err != nil {
		t.Fatalf("create nonunique auth_token: %v", err)
	}
	if err := nonUnique.DB.Exec(`CREATE INDEX idx_auth_token_user_id ON auth_token(user_id)`).Error; err != nil {
		t.Fatalf("create nonunique index: %v", err)
	}
	if authTokenSQLiteHasTokenIDUnique(nonUnique.DB, "auth_token") {
		t.Fatal("non-unique sqlite index must not count as token_id uniqueness")
	}

	closed := newDatabaseTestSession(t, "closed-index.db")
	sqlDB, err := closed.DB.DB()
	if err != nil {
		t.Fatalf("sql db: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close db: %v", err)
	}
	if authTokenHasTokenIDUniqueIndex(closed, "auth_token") {
		t.Fatal("closed database must not report a unique index")
	}

	composite := newDatabaseTestSession(t, "create-composite.db")
	if err := composite.DB.Exec(`CREATE TABLE auth_token (id text, token_id text, user_id text)`).Error; err != nil {
		t.Fatalf("create composite auth_token: %v", err)
	}
	if err := composite.DB.Exec(`CREATE UNIQUE INDEX idx_auth_token_token_user ON auth_token(token_id, user_id)`).Error; err != nil {
		t.Fatalf("create composite unique index: %v", err)
	}
	if authTokenHasTokenIDUniqueIndex(composite, "auth_token") {
		t.Fatal("composite unique index must not count as token_id uniqueness")
	}
	calls = 0
	databaseStoreTableExists = func(migrator gorm.Migrator, tableName string) bool {
		calls++
		if calls == 1 {
			return false
		}
		return original(migrator, tableName)
	}
	if err := createAuthTokenTableIfMissing(composite, "auth_token"); err == nil {
		t.Fatal("expected competing table with only a composite unique index to fail")
	}

	constraint := newDatabaseTestSession(t, "create-constraint.db")
	if err := constraint.DB.Exec(`CREATE TABLE auth_token (id text primary key, token_id text not null unique)`).Error; err != nil {
		t.Fatalf("create constraint-backed auth_token: %v", err)
	}
	if !authTokenHasTokenIDUniqueIndex(constraint, "auth_token") {
		t.Fatal("sqlite UNIQUE constraint on token_id must count as unique")
	}
	calls = 0
	databaseStoreTableExists = func(migrator gorm.Migrator, tableName string) bool {
		calls++
		if calls == 1 {
			return false
		}
		return original(migrator, tableName)
	}
	if err := createAuthTokenTableIfMissing(constraint, "auth_token"); err != nil {
		t.Fatalf("constraint-backed competing table should succeed, got %v", err)
	}

	partial := newDatabaseTestSession(t, "create-partial.db")
	if err := partial.DB.Exec(`CREATE TABLE auth_token (id text, token_id text, revoked boolean)`).Error; err != nil {
		t.Fatalf("create partial auth_token: %v", err)
	}
	if err := partial.DB.Exec(`CREATE UNIQUE INDEX idx_auth_token_token_id_revoked ON auth_token(token_id) WHERE revoked = 1`).Error; err != nil {
		t.Fatalf("create partial unique index: %v", err)
	}
	if authTokenHasTokenIDUniqueIndex(partial, "auth_token") {
		t.Fatal("partial unique index must not count as token_id uniqueness")
	}
	if authTokenSQLiteHasTokenIDUnique(partial.DB, "auth_token") {
		t.Fatal("sqlite partial unique index must not count as token_id uniqueness")
	}
	calls = 0
	databaseStoreTableExists = func(migrator gorm.Migrator, tableName string) bool {
		calls++
		if calls == 1 {
			return false
		}
		return original(migrator, tableName)
	}
	if err := createAuthTokenTableIfMissing(partial, "auth_token"); err == nil {
		t.Fatal("expected competing table with only a partial unique index to fail")
	}
}

func TestAuthTokenPostgresHasTokenIDUnique(t *testing.T) {
	if authTokenPostgresHasTokenIDUnique(nil, "auth_token") {
		t.Fatal("nil db must not report a postgres unique index")
	}

	session := newDatabaseTestSession(t, "postgres-unique.db")
	origDialect := authTokenDialectName
	origCols := authTokenPostgresUniqueColumns
	t.Cleanup(func() {
		authTokenDialectName = origDialect
		authTokenPostgresUniqueColumns = origCols
	})

	authTokenDialectName = func(*gorm.DB) string { return "postgres" }
	authTokenPostgresUniqueColumns = func(*gorm.DB, string) ([]authTokenIndexColumn, error) {
		return nil, errAuthTokenPostgresIndex
	}
	if authTokenHasTokenIDUniqueIndex(session, "auth_token") {
		t.Fatal("postgres index query errors must not count as uniqueness")
	}

	authTokenPostgresUniqueColumns = func(*gorm.DB, string) ([]authTokenIndexColumn, error) {
		return []authTokenIndexColumn{
			{IndexName: "idx_token_user", ColumnName: "token_id"},
			{IndexName: "idx_token_user", ColumnName: "user_id"},
		}, nil
	}
	if authTokenPostgresHasTokenIDUnique(session.DB, "auth_token") {
		t.Fatal("composite postgres unique index must not count as token_id uniqueness")
	}

	authTokenPostgresUniqueColumns = func(*gorm.DB, string) ([]authTokenIndexColumn, error) {
		return []authTokenIndexColumn{{IndexName: "idx_token_id", ColumnName: "token_id"}}, nil
	}
	if !authTokenHasTokenIDUniqueIndex(session, "auth_token") {
		t.Fatal("single-column postgres unique index on token_id must count")
	}

	authTokenDialectName = origDialect
	authTokenPostgresUniqueColumns = origCols
	if authTokenPostgresHasTokenIDUnique(session.DB, "auth_token") {
		t.Fatal("sqlite session must not satisfy the postgres catalog query")
	}

	indexed := newDatabaseTestSession(t, "mysql-unique.db")
	if err := indexed.Migrator().CreateTable(&revokedTokenRecord{}); err != nil {
		t.Fatalf("create indexed auth_token: %v", err)
	}
	authTokenDialectName = func(*gorm.DB) string { return "mysql" }
	if !authTokenHasTokenIDUniqueIndex(indexed, "auth_token") {
		t.Fatal("mysql unique index on token_id must count")
	}

	composite := newDatabaseTestSession(t, "mysql-composite.db")
	if err := composite.DB.Exec(`CREATE TABLE auth_token (id text, token_id text, user_id text)`).Error; err != nil {
		t.Fatalf("create mysql composite auth_token: %v", err)
	}
	if err := composite.DB.Exec(`CREATE UNIQUE INDEX idx_auth_token_token_user ON auth_token(token_id, user_id)`).Error; err != nil {
		t.Fatalf("create mysql composite unique index: %v", err)
	}
	if authTokenHasTokenIDUniqueIndex(composite, "auth_token") {
		t.Fatal("mysql composite unique index must not count as token_id uniqueness")
	}

	closed := newDatabaseTestSession(t, "mysql-closed.db")
	sqlDB, err := closed.DB.DB()
	if err != nil {
		t.Fatalf("sql db: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close db: %v", err)
	}
	if authTokenHasTokenIDUniqueIndex(closed, "auth_token") {
		t.Fatal("closed mysql database must not report a unique index")
	}

	authTokenDialectName = func(*gorm.DB) string { return "postgresql" }
	authTokenPostgresUniqueColumns = func(*gorm.DB, string) ([]authTokenIndexColumn, error) {
		return []authTokenIndexColumn{{IndexName: "idx_token_id", ColumnName: "token_id"}}, nil
	}
	if !authTokenHasTokenIDUniqueIndex(indexed, "auth_token") {
		t.Fatal("postgresql dialect alias must use the postgres uniqueness query")
	}
}

func TestEnsureAuthTokenStoreColumnsNilSession(t *testing.T) {
	if err := ensureAuthTokenStoreColumns(nil, "auth_token"); err == nil || !strings.Contains(err.Error(), "database session is unavailable") {
		t.Fatalf("nil session error = %v", err)
	}
}

func TestDefaultAuthTokenLockTable(t *testing.T) {
	if err := defaultAuthTokenLockTable(nil, "auth_token"); err != nil {
		t.Fatalf("nil db lock error = %v", err)
	}

	session := newDatabaseTestSession(t, "lock-postgres.db")
	origDialect := authTokenDialectName
	origExec := authTokenExecSQL
	t.Cleanup(func() {
		authTokenDialectName = origDialect
		authTokenExecSQL = origExec
	})

	var got string
	authTokenExecSQL = func(_ *gorm.DB, sql string) error {
		got = sql
		return nil
	}
	for _, dialect := range []string{"postgres", "postgresql"} {
		got = ""
		authTokenDialectName = func(*gorm.DB) string { return dialect }
		if err := defaultAuthTokenLockTable(session.DB, "auth_token"); err != nil {
			t.Fatalf("%s lock error = %v", dialect, err)
		}
		if got != `LOCK TABLE "auth_token" IN ACCESS EXCLUSIVE MODE` {
			t.Fatalf("%s lock SQL = %q", dialect, got)
		}
	}
}
