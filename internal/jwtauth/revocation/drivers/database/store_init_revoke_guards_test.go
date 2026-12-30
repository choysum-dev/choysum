// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package database

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/auth/autherrors"
	"gorm.io/gorm"
)

func TestNewDatabaseStoreFailsWhenTableMissingAfterMigrate(t *testing.T) {
	original := databaseStoreTableExists
	t.Cleanup(func() { databaseStoreTableExists = original })
	databaseStoreTableExists = func(gorm.Migrator, string) bool { return false }

	session := newDatabaseTestSession(t, "missing-after-migrate.db")
	precreateAuthTokenTable(t, session)
	_, err := NewDatabaseStore(newDatabaseTestScope(session))
	if err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
		t.Fatalf("NewDatabaseStore() error = %v, want revocation store init failure", err)
	}
	if !strings.Contains(err.Error(), "install the auth module") {
		t.Fatalf("expected missing-table error to point at installing auth, got %v", err)
	}
}

func TestDatabaseRevokeTokenCountRevokedReportsQueryError(t *testing.T) {
	session := newDatabaseTestSession(t, "revoke-count-error.db")
	_, err := databaseRevokeTokenCountRevoked(session.DB, "missing_auth_token", "token-missing")
	if err == nil {
		t.Fatal("expected query error for missing revocation table")
	}
}

func TestDatabaseStoreRevokeTokenCheckAndCreateFailures(t *testing.T) {
	t.Run("check query failure after zero-row update", func(t *testing.T) {
		session := newDatabaseTestSession(t, "revoke-check.db")
		if err := session.AutoMigrate(&revokedTokenRecord{}); err != nil {
			t.Fatal(err)
		}
		original := databaseRevokeTokenCountRevoked
		t.Cleanup(func() { databaseRevokeTokenCountRevoked = original })
		databaseRevokeTokenCountRevoked = func(*gorm.DB, string, string) (int64, error) {
			return 0, errors.New("check boom")
		}

		store := &DatabaseStore{
			runtimeScope: newDatabaseTestScope(session),
			tableName:    "auth_token",
			ctx:          context.Background(),
			cancel:       func() {},
		}
		if err := store.RevokeToken(context.Background(), "token-check-fail", "user-1", auth.AccessToken, time.Now().Add(time.Hour), "broken"); err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
			t.Fatalf("RevokeToken(check query fail) error = %v", err)
		}
	})

	t.Run("insert failure after zero-row update", func(t *testing.T) {
		session := newDatabaseTestSession(t, "revoke-create.db")
		if err := session.AutoMigrate(&revokedTokenRecord{}); err != nil {
			t.Fatal(err)
		}
		cb := "fail_revoke_create"
		if err := session.Callback().Create().Before("gorm:create").Register(cb, func(tx *gorm.DB) {
			_ = tx.AddError(errors.New("create boom"))
		}); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = session.Callback().Create().Remove(cb) })

		store := &DatabaseStore{
			runtimeScope: newDatabaseTestScope(session),
			tableName:    "auth_token",
			ctx:          context.Background(),
			cancel:       func() {},
		}
		if err := store.RevokeToken(context.Background(), "token-create-fail", "user-1", auth.AccessToken, time.Now().Add(time.Hour), "broken"); err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
			t.Fatalf("RevokeToken(create fail) error = %v", err)
		}
	})
}

func TestDatabaseStoreBackgroundCleanupRunsOnTicker(t *testing.T) {
	original := databaseRevocationCleanupInterval
	t.Cleanup(func() { databaseRevocationCleanupInterval = original })
	databaseRevocationCleanupInterval = 5 * time.Millisecond

	session := newDatabaseTestSession(t, "cleanup-ticker.db")
	precreateAuthTokenTable(t, session)
	storeIface, err := NewDatabaseStore(newDatabaseTestScope(session))
	if err != nil {
		t.Fatalf("NewDatabaseStore: %v", err)
	}
	store := storeIface.(*DatabaseStore)
	t.Cleanup(func() { _ = store.Close() })

	expired := time.Now().Add(-time.Hour)
	if err := session.Exec(`INSERT INTO auth_token (
		id, user_id, token_id, token_type, revoked, expires_at
	) VALUES ('1','user-1','token-expired','access',0, ?)`, expired).Error; err != nil {
		t.Fatal(err)
	}

	deadline := time.After(2 * time.Second)
	for {
		var row revokedTokenRecord
		err := session.Where("token_id = ?", "token-expired").Take(&row).Error
		if err == nil && row.Revoked {
			return
		}
		select {
		case <-deadline:
			t.Fatal("background cleanup did not revoke expired row")
		case <-time.After(10 * time.Millisecond):
		}
	}
}

func TestDatabaseStoreBackgroundCleanupContinuesWhenCleanExpiredFails(t *testing.T) {
	original := databaseRevocationCleanupInterval
	t.Cleanup(func() { databaseRevocationCleanupInterval = original })
	databaseRevocationCleanupInterval = 5 * time.Millisecond

	ctx, cancel := context.WithCancel(context.Background())
	store := &DatabaseStore{
		runtimeScope: newDatabaseTestScope(newDatabaseTestSession(t, "cleanup-fail.db")),
		tableName:    "missing_cleanup_table",
		ctx:          ctx,
		cancel:       cancel,
	}
	done := make(chan struct{})
	go func() {
		store.backgroundCleanup()
		close(done)
	}()
	time.Sleep(25 * time.Millisecond)
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("backgroundCleanup did not stop after cancellation")
	}
}
