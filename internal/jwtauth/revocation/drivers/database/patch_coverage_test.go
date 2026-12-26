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
		t.Fatal("nil migrator must not report a unique index")
	}

	closed := newDatabaseTestSession(t, "closed-index.db")
	sqlDB, err := closed.DB.DB()
	if err != nil {
		t.Fatalf("sql db: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close db: %v", err)
	}
	if authTokenHasTokenIDUniqueIndex(closed.Migrator(), "auth_token") {
		t.Fatal("closed database must not report a unique index")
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
