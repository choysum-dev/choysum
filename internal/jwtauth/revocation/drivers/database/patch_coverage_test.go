// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package database

import (
	"strings"
	"testing"

	"gorm.io/gorm"
)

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
