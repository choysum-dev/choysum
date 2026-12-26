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
