// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backend

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestEnsureUnitTestAuthTokenTableCreatesFixtureWhenAuthMissing(t *testing.T) {
	db := openIdentityTestDB(t)
	runtimeScope := newIdentityTestScope(t, db)

	if err := ensureUnitTestAuthTokenTable(runtimeScope); err != nil {
		t.Fatalf("ensureUnitTestAuthTokenTable() error = %v", err)
	}
	if !db.Migrator().HasTable("auth_token") {
		t.Fatal("expected unit test fixture to create auth_token when auth is not installed")
	}
	if !db.Migrator().HasColumn("auth_token", "token_id") {
		t.Fatal("expected fixture auth_token table to include token_id")
	}

	if err := ensureUnitTestAuthTokenTable(runtimeScope); err != nil {
		t.Fatalf("second ensureUnitTestAuthTokenTable() error = %v", err)
	}
}

func TestEnsureUnitTestAuthTokenTableSkipsWhenAuthInstalled(t *testing.T) {
	db := openIdentityTestDB(t)
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatalf("migrate meta_module: %v", err)
	}
	if err := db.Create(&meta.Module{Name: "auth", Status: meta.Installed, Version: "1.0.0"}).Error; err != nil {
		t.Fatalf("insert auth module: %v", err)
	}
	if err := db.Exec(`CREATE TABLE auth_app_setting (
		id TEXT PRIMARY KEY,
		key TEXT NOT NULL UNIQUE,
		value TEXT
	)`).Error; err != nil {
		t.Fatalf("create auth_app_setting: %v", err)
	}
	runtimeScope := newIdentityTestScope(t, db)

	if err := ensureUnitTestAuthTokenTable(runtimeScope); err != nil {
		t.Fatalf("ensureUnitTestAuthTokenTable() error = %v", err)
	}
	if db.Migrator().HasTable("auth_token") {
		t.Fatal("installed auth must not get a test fixture auth_token table")
	}
}

func TestEnsureUnitTestAuthTokenTableNoopsWithoutSession(t *testing.T) {
	if err := ensureUnitTestAuthTokenTable(nil); err != nil {
		t.Fatalf("nil scope error = %v", err)
	}
	if err := ensureUnitTestAuthTokenTable(&testStubScope{}); err != nil {
		t.Fatalf("stub scope error = %v", err)
	}
	runtimeScope := newIdentityTestScope(t, openIdentityTestDB(t))
	runtimeScope.session = &scope.Session{}
	if err := ensureUnitTestAuthTokenTable(runtimeScope); err != nil {
		t.Fatalf("nil db session error = %v", err)
	}
}

func TestNewUnitTestAuthenticatorFailsWhenFixtureCreateFails(t *testing.T) {
	db := openIdentityTestDB(t)
	if err := db.Exec("PRAGMA query_only = ON").Error; err != nil {
		t.Fatalf("enable query_only: %v", err)
	}
	runtimeScope := newIdentityTestScope(t, db)
	if _, err := newUnitTestAuthenticator(runtimeScope); err == nil {
		t.Fatal("expected fixture create failure on a query-only database")
	}
}
