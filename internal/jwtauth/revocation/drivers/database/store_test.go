// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package database

import (
	"context"
	"io"
	"log/slog"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/jwtauth/revocation"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/auth/autherrors"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type databaseTestScope struct {
	ctx        context.Context
	cfg        *config.Config
	logger     *slog.Logger
	session    *scope.Session
	runSession *scope.Session
	runCalls   *int
	runCtx     *context.Context
	props      *[]scope.Propagation
}

type databaseTestTransaction struct {
	ctx     context.Context
	session *scope.Session
}

type databaseTestTransactor struct {
	runtimeScope *databaseTestScope
}

func (e *databaseTestScope) Run(fn func(scope.Scope) error) error {
	if e.runCalls != nil {
		*e.runCalls++
	}
	if e.runCtx != nil {
		*e.runCtx = e.ctx
	}
	if e.runSession != nil {
		clone := *e
		clone.session = e.runSession
		return fn(&clone)
	}
	return fn(e)
}

func (e *databaseTestScope) Transactor() scope.Transactor {
	return &databaseTestTransactor{runtimeScope: e}
}

func (e *databaseTestScope) Session() *scope.Session { return e.session }

func (e *databaseTestScope) WithContext(ctx context.Context) scope.Scope {
	clone := *e
	clone.ctx = ctx
	return &clone
}

func (e *databaseTestScope) Context() context.Context { return e.ctx }
func (e *databaseTestScope) Logger() *slog.Logger     { return e.logger }
func (e *databaseTestScope) Config() *config.Config   { return e.cfg }
func (e *databaseTestScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.Config())
}

func (u *databaseTestTransactor) Do(ctx context.Context, opts scope.TransactionOptions, fn scope.TxFunc) error {
	if opts.Propagation == "" {
		opts.Propagation = scope.PropagationRequired
	}
	if u.runtimeScope.props != nil {
		*u.runtimeScope.props = append(*u.runtimeScope.props, opts.Propagation)
	}
	txCtx := ctx
	if txCtx == nil {
		txCtx = u.runtimeScope.Context()
	}
	if u.runtimeScope.runCtx != nil {
		*u.runtimeScope.runCtx = txCtx
	}
	if u.runtimeScope.runCalls != nil {
		*u.runtimeScope.runCalls++
	}
	txScope, _ := u.runtimeScope.WithContext(txCtx).(*databaseTestScope)
	if u.runtimeScope.runSession != nil {
		txScope.session = u.runtimeScope.runSession
	}
	tx := &databaseTestTransaction{session: txScope.Session()}
	tx.ctx = scope.ContextWithTransaction(txCtx, tx)
	txScope.ctx = tx.ctx
	return fn(txScope, tx)
}

func (u *databaseTestTransactor) Required(ctx context.Context, fn scope.TxFunc) error {
	return u.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationRequired}, fn)
}

func (u *databaseTestTransactor) RequiresNew(ctx context.Context, fn scope.TxFunc) error {
	return u.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationRequiresNew}, fn)
}

func (u *databaseTestTransactor) Nested(ctx context.Context, fn scope.TxFunc) error {
	return u.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationNested}, fn)
}

func (tx *databaseTestTransaction) Context() context.Context {
	if tx == nil {
		return nil
	}
	return tx.ctx
}

func (tx *databaseTestTransaction) Session() *scope.Session {
	if tx == nil {
		return nil
	}
	return tx.session
}

func (tx *databaseTestTransaction) Savepoint(string) error           { return nil }
func (tx *databaseTestTransaction) RollbackToSavepoint(string) error { return nil }
func (tx *databaseTestTransaction) ReleaseSavepoint(string) error    { return nil }

func newDatabaseTestSession(t *testing.T, name string) *scope.Session {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), name)), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	return &scope.Session{DB: db}
}

func newDatabaseTestScope(session *scope.Session) *databaseTestScope {
	return &databaseTestScope{
		ctx:     context.Background(),
		cfg:     &config.Config{Auth: config.NewDefaultAuthConfig(), Log: config.NewDefaultLogConfig(), Server: config.NewDefaultServerConfig(), Db: config.NewDefaultDbConfig()},
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: session,
	}
}

func precreateAuthTokenTable(t *testing.T, session *scope.Session) {
	t.Helper()
	if session == nil {
		t.Fatal("session is required to create auth_token")
	}
	if err := session.Migrator().CreateTable(&revokedTokenRecord{}); err != nil {
		t.Fatalf("precreate auth_token table: %v", err)
	}
}

func authTokenTableSQL(t *testing.T, session *scope.Session) string {
	t.Helper()
	var sqlText string
	if err := session.Raw(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'auth_token'`).Scan(&sqlText).Error; err != nil {
		t.Fatalf("read auth_token schema: %v", err)
	}
	return sqlText
}

func TestDatabaseDriverRegistrationAndStoreLifecycle(t *testing.T) {
	factory, ok := revocation.GetDriver("database")
	if !ok || factory == nil {
		t.Fatal("expected database revocation driver to be registered")
	}

	session := newDatabaseTestSession(t, "registration.db")
	precreateAuthTokenTable(t, session)
	runtimeScope := newDatabaseTestScope(session)
	store, err := NewDatabaseStore(runtimeScope)
	if err != nil {
		t.Fatalf("NewDatabaseStore() error = %v", err)
	}
	defer store.Close()

	if (revokedTokenRecord{}).TableName() != "auth_token" {
		t.Fatalf("unexpected table name: %q", (revokedTokenRecord{}).TableName())
	}
	if !session.Migrator().HasTable("auth_token") {
		t.Fatal("expected fixture to create auth_token")
	}
	if !session.Migrator().HasColumn("auth_token", "created_uid") {
		t.Fatal("expected fixture auth_token table to include DesiredSchema columns")
	}
	if err := store.Close(); err != nil {
		t.Fatalf("Close() error = %v", err)
	}
}

func TestNewDatabaseStoreUsesExistingTableAndSurfacesInitFailures(t *testing.T) {
	t.Run("checks existing auth_token table via requires-new seam", func(t *testing.T) {
		session := newDatabaseTestSession(t, "bootstrap.db")
		precreateAuthTokenTable(t, session)
		propagations := make([]scope.Propagation, 0, 4)
		runtimeScope := newDatabaseTestScope(session)
		runtimeScope.props = &propagations

		store, err := NewDatabaseStore(runtimeScope)
		if err != nil {
			t.Fatalf("NewDatabaseStore() error = %v", err)
		}
		defer store.Close()

		if len(propagations) == 0 {
			t.Fatal("expected init to record transaction propagation")
		}
		if got := propagations[0]; got != scope.PropagationRequiresNew {
			t.Fatalf("init propagation = %q, want requires_new", got)
		}
	})

	t.Run("fails when auth_token table is missing", func(t *testing.T) {
		session := newDatabaseTestSession(t, "missing.db")
		_, err := NewDatabaseStore(newDatabaseTestScope(session))
		if err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
			t.Fatalf("expected revocation store init failure, got %v", err)
		}
		if !strings.Contains(err.Error(), "install the auth module") {
			t.Fatalf("expected missing-table error to point at installing auth, got %v", err)
		}
		if session.Migrator().HasTable("auth_token") {
			t.Fatal("store init must not create auth_token")
		}
	})

	t.Run("does not change schema of an existing auth_token table", func(t *testing.T) {
		session := newDatabaseTestSession(t, "zero-ddl.db")
		precreateAuthTokenTable(t, session)
		before := authTokenTableSQL(t, session)

		store, err := NewDatabaseStore(newDatabaseTestScope(session))
		if err != nil {
			t.Fatalf("NewDatabaseStore() error = %v", err)
		}
		defer store.Close()

		if after := authTokenTableSQL(t, session); after != before {
			t.Fatalf("store init changed auth_token schema:\nbefore: %s\nafter: %s", before, after)
		}
	})

	t.Run("reuses existing auth_token table", func(t *testing.T) {
		session := newDatabaseTestSession(t, "existing.db")
		if err := session.AutoMigrate(&revokedTokenRecord{}); err != nil {
			t.Fatalf("precreate auth_token table: %v", err)
		}

		store, err := NewDatabaseStore(newDatabaseTestScope(session))
		if err != nil {
			t.Fatalf("NewDatabaseStore() error = %v", err)
		}
		defer store.Close()
	})

	t.Run("does not automigrate columns on an existing auth_token table", func(t *testing.T) {
		session := newDatabaseTestSession(t, "existing-no-automigrate.db")
		if err := session.AutoMigrate(&revokedTokenRecord{}); err != nil {
			t.Fatalf("precreate auth_token table: %v", err)
		}
		if err := session.Migrator().DropColumn(&revokedTokenRecord{}, "metadata"); err != nil {
			t.Fatalf("drop metadata column: %v", err)
		}
		if err := session.Migrator().DropColumn(&revokedTokenRecord{}, "created_uid"); err != nil {
			t.Fatalf("drop created_uid column: %v", err)
		}

		store, err := NewDatabaseStore(newDatabaseTestScope(session))
		if err != nil {
			t.Fatalf("NewDatabaseStore() error = %v", err)
		}
		defer store.Close()

		if session.Migrator().HasColumn("auth_token", "metadata") {
			t.Fatal("existing auth_token table gained metadata via AutoMigrate")
		}
		if session.Migrator().HasColumn("auth_token", "created_uid") {
			t.Fatal("existing auth_token table gained created_uid via AutoMigrate")
		}

		storeDB := store.(*DatabaseStore)
		if err := storeDB.RevokeToken(context.Background(), "token-existing", "user-1", auth.AccessToken, time.Now().Add(time.Hour), "logout"); err != nil {
			t.Fatalf("RevokeToken on existing table missing columns: %v", err)
		}
		if session.Migrator().HasColumn("auth_token", "metadata") || session.Migrator().HasColumn("auth_token", "created_uid") {
			t.Fatal("revocation insert must not add missing columns")
		}
	})

	t.Run("revokes tokens on a merge-base auth_token table without audit uid columns", func(t *testing.T) {
		session := newDatabaseTestSession(t, "merge-base-schema.db")
		if err := session.AutoMigrate(&revokedTokenRecord{}); err != nil {
			t.Fatalf("precreate auth_token table: %v", err)
		}
		for _, column := range []string{"created_uid", "updated_uid", "deleted_uid"} {
			if err := session.Migrator().DropColumn(&revokedTokenRecord{}, column); err != nil {
				t.Fatalf("drop %s: %v", column, err)
			}
		}
		if err := session.Exec(`INSERT INTO auth_token(id, user_id, token_id, token_type, expires_at, revoked) VALUES ('1','u','t','access', datetime('now'), 0)`).Error; err != nil {
			t.Fatalf("insert merge-base row: %v", err)
		}

		storeIface, err := NewDatabaseStore(newDatabaseTestScope(session))
		if err != nil {
			t.Fatalf("NewDatabaseStore() error = %v", err)
		}
		defer storeIface.Close()

		if session.Migrator().HasColumn("auth_token", "created_uid") {
			t.Fatal("expected merge-base table to keep missing audit uid columns")
		}
		store := storeIface.(*DatabaseStore)
		if err := store.RevokeToken(context.Background(), "token-merge-base", "user-1", auth.AccessToken, time.Now().Add(time.Hour), "logout"); err != nil {
			t.Fatalf("RevokeToken on merge-base table: %v", err)
		}
		revoked, err := store.IsRevoked(context.Background(), "token-merge-base")
		if err != nil || !revoked {
			t.Fatalf("IsRevoked = (%v, %v), want revoked", revoked, err)
		}
	})

	t.Run("rejects existing auth_token table missing required store columns", func(t *testing.T) {
		session := newDatabaseTestSession(t, "legacy-missing-columns.db")
		if err := session.Exec(`CREATE TABLE auth_token (
			id varchar(20) PRIMARY KEY,
			user_id varchar(20),
			token_id varchar(36),
			token_type varchar(10),
			expires_at datetime
		)`).Error; err != nil {
			t.Fatalf("precreate legacy auth_token: %v", err)
		}

		_, err := NewDatabaseStore(newDatabaseTestScope(session))
		if err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
			t.Fatalf("expected revocation store init error for incomplete legacy table, got %v", err)
		}
		if !strings.Contains(err.Error(), "missing required columns") {
			t.Fatalf("expected missing required columns error, got %v", err)
		}
	})

	t.Run("keeps populated compatible auth_token schema", func(t *testing.T) {
		session := newDatabaseTestSession(t, "compatible-populated.db")
		if err := session.AutoMigrate(&revokedTokenRecord{}); err != nil {
			t.Fatalf("precreate compatible auth_token: %v", err)
		}
		if err := session.Exec(`INSERT INTO auth_token(id, user_id, token_id, token_type, expires_at, revoked) VALUES ('1','u','t','access', datetime('now'), 0)`).Error; err != nil {
			t.Fatalf("insert compatible row: %v", err)
		}
		store, err := NewDatabaseStore(newDatabaseTestScope(session))
		if err != nil {
			t.Fatalf("NewDatabaseStore() error = %v", err)
		}
		defer store.Close()
	})

	t.Run("rejects existing auth_token table missing revocation columns", func(t *testing.T) {
		session := newDatabaseTestSession(t, "missing-revoked.db")
		if err := session.AutoMigrate(&revokedTokenRecord{}); err != nil {
			t.Fatalf("precreate auth_token table: %v", err)
		}
		if err := session.Migrator().DropColumn(&revokedTokenRecord{}, "revoked"); err != nil {
			t.Fatalf("drop revoked column: %v", err)
		}
		if err := session.Exec(`INSERT INTO auth_token(id, user_id, token_id, token_type, expires_at) VALUES ('1','u','t','access', datetime('now'))`).Error; err != nil {
			t.Fatalf("insert row: %v", err)
		}

		_, err := NewDatabaseStore(newDatabaseTestScope(session))
		if err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
			t.Fatalf("expected init error for table missing revoked, got %v", err)
		}
		if !strings.Contains(err.Error(), "auth_token.revoked") {
			t.Fatalf("expected missing revoked column error, got %v", err)
		}
		if session.Migrator().HasColumn("auth_token", "revoked") {
			t.Fatal("store must not add missing revocation columns on an existing table")
		}
	})

	t.Run("rejects populated auth_token table with short char id columns", func(t *testing.T) {
		session := newDatabaseTestSession(t, "short-char-id.db")
		if err := session.Exec(`CREATE TABLE auth_token (
			id char(1) PRIMARY KEY,
			created_at datetime,
			updated_at datetime,
			deleted_at datetime,
			user_id char(1),
			token_id varchar(36) NOT NULL,
			token_type varchar(16) NOT NULL,
			revoked boolean,
			revoked_at datetime,
			revocation_reason varchar(255),
			expires_at datetime NOT NULL
		)`).Error; err != nil {
			t.Fatalf("precreate short char auth_token: %v", err)
		}
		if err := session.Exec(`INSERT INTO auth_token(id, user_id, token_id, token_type, expires_at, revoked) VALUES ('1','2','t','access', datetime('now'), 0)`).Error; err != nil {
			t.Fatalf("insert short char row: %v", err)
		}

		_, err := NewDatabaseStore(newDatabaseTestScope(session))
		if err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
			t.Fatalf("expected init error for short char id columns, got %v", err)
		}
		if !strings.Contains(err.Error(), "incompatible id columns") {
			t.Fatalf("expected incompatible id columns error, got %v", err)
		}
		cols, colErr := session.Migrator().ColumnTypes("auth_token")
		if colErr != nil {
			t.Fatalf("column types: %v", colErr)
		}
		for _, col := range cols {
			if col.Name() == "id" && !strings.EqualFold(col.DatabaseTypeName(), "char(1)") {
				t.Fatalf("store must not rewrite short char id, got %q", col.DatabaseTypeName())
			}
		}
	})

	t.Run("rejects populated auth_token table with integer id columns", func(t *testing.T) {
		session := newDatabaseTestSession(t, "integer-id.db")
		if err := session.Exec(`CREATE TABLE auth_token (
			id integer PRIMARY KEY,
			created_at datetime,
			updated_at datetime,
			deleted_at datetime,
			user_id integer,
			token_id varchar(36) NOT NULL,
			token_type varchar(16) NOT NULL,
			revoked boolean,
			revoked_at datetime,
			revocation_reason varchar(255),
			expires_at datetime NOT NULL
		)`).Error; err != nil {
			t.Fatalf("precreate integer auth_token: %v", err)
		}
		if err := session.Exec(`INSERT INTO auth_token(id, user_id, token_id, token_type, expires_at, revoked) VALUES (1, 2, 't', 'access', datetime('now'), 0)`).Error; err != nil {
			t.Fatalf("insert integer row: %v", err)
		}

		_, err := NewDatabaseStore(newDatabaseTestScope(session))
		if err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
			t.Fatalf("expected init error for integer id columns, got %v", err)
		}
		if !strings.Contains(err.Error(), "incompatible id columns") {
			t.Fatalf("expected incompatible id columns error, got %v", err)
		}
		cols, colErr := session.Migrator().ColumnTypes("auth_token")
		if colErr != nil {
			t.Fatalf("column types: %v", colErr)
		}
		for _, col := range cols {
			if col.Name() == "id" && !strings.Contains(strings.ToLower(col.DatabaseTypeName()), "int") {
				t.Fatalf("store must not rewrite integer id, got %q", col.DatabaseTypeName())
			}
		}
	})

	t.Run("returns init errors when database session is unavailable", func(t *testing.T) {
		session := newDatabaseTestSession(t, "closed.db")
		sqlDB, err := session.DB.DB()
		if err != nil {
			t.Fatalf("session.DB.DB() error = %v", err)
		}
		if err := sqlDB.Close(); err != nil {
			t.Fatalf("close sql db: %v", err)
		}

		_, err = NewDatabaseStore(newDatabaseTestScope(session))
		if err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
			t.Fatalf("expected revocation store init error, got %v", err)
		}
	})

}

func TestDatabaseStoreCRUDAndCleanup(t *testing.T) {
	session := newDatabaseTestSession(t, "crud.db")
	precreateAuthTokenTable(t, session)
	runtimeScope := newDatabaseTestScope(session)
	storeIface, err := NewDatabaseStore(runtimeScope)
	if err != nil {
		t.Fatalf("NewDatabaseStore() error = %v", err)
	}
	defer storeIface.Close()
	store := storeIface.(*DatabaseStore)
	var nilCtx context.Context

	if _, err := store.IsRevoked(context.Background(), ""); err == nil || !autherrors.IsAuthError(err, autherrors.ErrInvalidTokenID) {
		t.Fatalf("expected invalid token id error, got %v", err)
	}
	if err := store.RevokeToken(context.Background(), "", "user-1", auth.AccessToken, time.Now().Add(time.Hour), "bad"); err == nil || !autherrors.IsAuthError(err, autherrors.ErrInvalidTokenID) {
		t.Fatalf("expected invalid token id revoke error, got %v", err)
	}
	if err := store.RevokeToken(context.Background(), "token-1", "", auth.AccessToken, time.Now().Add(time.Hour), "bad"); err == nil || !autherrors.IsAuthError(err, autherrors.ErrInvalidUserID) {
		t.Fatalf("expected invalid user id revoke error, got %v", err)
	}
	if _, err := store.RevokeAllUserTokens(context.Background(), "", "", ""); err == nil || !autherrors.IsAuthError(err, autherrors.ErrInvalidUserID) {
		t.Fatalf("expected invalid user id bulk revoke error, got %v", err)
	}

	revoked, err := store.IsRevoked(context.Background(), "token-1")
	if err != nil || revoked {
		t.Fatalf("IsRevoked(token-1) = %v, %v; want false, nil", revoked, err)
	}

	expiresAt := time.Now().Add(2 * time.Hour).Round(time.Second)
	if err := store.RevokeToken(nilCtx, "token-1", "user-1", auth.AccessToken, expiresAt, "manual revoke"); err != nil {
		t.Fatalf("RevokeToken(insert) error = %v", err)
	}

	var inserted revokedTokenRecord
	if err := session.Where("token_id = ?", "token-1").Take(&inserted).Error; err != nil {
		t.Fatalf("load inserted token: %v", err)
	}
	if !inserted.Revoked || inserted.UserID != "user-1" || inserted.TokenType != string(auth.AccessToken) || inserted.RevocationReason != "manual revoke" {
		t.Fatalf("unexpected inserted record: %#v", inserted)
	}

	revoked, err = store.IsRevoked(context.Background(), "token-1")
	if err != nil || !revoked {
		t.Fatalf("IsRevoked(token-1) = %v, %v; want true, nil", revoked, err)
	}
	if err := store.RevokeToken(context.Background(), "token-1", "user-1", auth.AccessToken, expiresAt, "again"); err == nil || !autherrors.IsAuthError(err, autherrors.ErrTokenAlreadyRevoked) {
		t.Fatalf("expected token already revoked error, got %v", err)
	}

	updatable := revokedTokenRecord{UserID: "user-update", TokenID: "token-update", TokenType: string(auth.RefreshToken), Revoked: false, ExpiresAt: time.Now().Add(4 * time.Hour)}
	if err := session.Create(&updatable).Error; err != nil {
		t.Fatalf("seed updatable token: %v", err)
	}
	if err := store.RevokeToken(context.Background(), "token-update", "user-update", auth.RefreshToken, time.Now().Add(4*time.Hour), "updated in place"); err != nil {
		t.Fatalf("RevokeToken(update existing) error = %v", err)
	}
	var updated revokedTokenRecord
	if err := session.Where("token_id = ?", "token-update").Take(&updated).Error; err != nil {
		t.Fatalf("load updated token: %v", err)
	}
	if !updated.Revoked || updated.RevocationReason != "updated in place" {
		t.Fatalf("unexpected updated token: %#v", updated)
	}
	var updatedCount int64
	if err := session.Model(&revokedTokenRecord{}).Where("token_id = ?", "token-update").Count(&updatedCount).Error; err != nil {
		t.Fatalf("count updated token rows: %v", err)
	}
	if updatedCount != 1 {
		t.Fatalf("expected existing token to be updated in place, rows = %d", updatedCount)
	}

	rows := []revokedTokenRecord{
		{UserID: "user-1", TokenID: "keep", TokenType: string(auth.AccessToken), Revoked: false, ExpiresAt: time.Now().Add(3 * time.Hour)},
		{UserID: "user-1", TokenID: "revoke-me", TokenType: string(auth.RefreshToken), Revoked: false, ExpiresAt: time.Now().Add(3 * time.Hour)},
		{UserID: "user-2", TokenID: "other-user", TokenType: string(auth.AccessToken), Revoked: false, ExpiresAt: time.Now().Add(3 * time.Hour)},
		{UserID: "user-3", TokenID: "expired", TokenType: string(auth.AccessToken), Revoked: false, ExpiresAt: time.Now().Add(-time.Hour)},
		{UserID: "user-4", TokenID: "future", TokenType: string(auth.AccessToken), Revoked: false, ExpiresAt: time.Now().Add(time.Hour)},
	}
	if err := session.Create(&rows).Error; err != nil {
		t.Fatalf("seed rows: %v", err)
	}

	count, err := store.RevokeAllUserTokens(context.Background(), "user-1", "keep", "")
	if err != nil {
		t.Fatalf("RevokeAllUserTokens() error = %v", err)
	}
	if count != 1 {
		t.Fatalf("RevokeAllUserTokens() count = %d, want 1", count)
	}

	var keep revokedTokenRecord
	if err := session.Where("token_id = ?", "keep").Take(&keep).Error; err != nil {
		t.Fatalf("load keep token: %v", err)
	}
	if keep.Revoked {
		t.Fatal("expected except token to remain active")
	}

	var bulkRevoked revokedTokenRecord
	if err := session.Where("token_id = ?", "revoke-me").Take(&bulkRevoked).Error; err != nil {
		t.Fatalf("load bulk revoked token: %v", err)
	}
	if !bulkRevoked.Revoked || bulkRevoked.RevocationReason != "bulk revocation" {
		t.Fatalf("unexpected bulk revoked token: %#v", bulkRevoked)
	}

	var expiredBefore revokedTokenRecord
	if err := session.Where("token_id = ?", "expired").Take(&expiredBefore).Error; err != nil {
		t.Fatalf("load expired token before cleanup: %v", err)
	}
	if expiredBefore.Revoked {
		t.Fatal("expected expired token to be active before cleanup")
	}

	cleaned, err := store.CleanExpired(context.Background())
	if err != nil {
		t.Fatalf("CleanExpired() error = %v", err)
	}
	if cleaned < 1 {
		t.Fatalf("CleanExpired() count = %d, want at least 1", cleaned)
	}

	var expired revokedTokenRecord
	if err := session.Where("token_id = ?", "expired").Take(&expired).Error; err != nil {
		t.Fatalf("load expired token: %v", err)
	}
	if !expired.Revoked || expired.RevocationReason != "token expired" {
		t.Fatalf("unexpected expired cleanup token: %#v", expired)
	}

	var future revokedTokenRecord
	if err := session.Where("token_id = ?", "future").Take(&future).Error; err != nil {
		t.Fatalf("load future token: %v", err)
	}
	if future.Revoked {
		t.Fatal("expected unexpired token to remain active")
	}

	count, err = store.RevokeAllUserTokens(context.Background(), "user-2", "", "manual batch")
	if err != nil {
		t.Fatalf("RevokeAllUserTokens(all) error = %v", err)
	}
	if count != 1 {
		t.Fatalf("RevokeAllUserTokens(all) count = %d, want 1", count)
	}

	var otherUser revokedTokenRecord
	if err := session.Where("token_id = ?", "other-user").Take(&otherUser).Error; err != nil {
		t.Fatalf("load other-user token: %v", err)
	}
	if !otherUser.Revoked || otherUser.RevocationReason != "manual batch" {
		t.Fatalf("unexpected full-batch revoked token: %#v", otherUser)
	}
}

func TestDatabaseStoreReturnsWrappedDatabaseErrors(t *testing.T) {
	session := newDatabaseTestSession(t, "missing-table.db")
	store := &DatabaseStore{runtimeScope: newDatabaseTestScope(session), tableName: "missing_table", ctx: context.Background(), cancel: func() {}}

	if _, err := store.IsRevoked(context.Background(), "token-missing"); err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
		t.Fatalf("expected wrapped IsRevoked database error, got %v", err)
	}

	if err := store.RevokeToken(context.Background(), "token-missing", "user-missing", auth.AccessToken, time.Now().Add(time.Hour), "missing table"); err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
		t.Fatalf("expected wrapped RevokeToken database error, got %v", err)
	}

	if _, err := store.RevokeAllUserTokens(context.Background(), "user-missing", "", "missing table"); err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
		t.Fatalf("expected wrapped RevokeAllUserTokens database error, got %v", err)
	}

	if _, err := store.CleanExpired(context.Background()); err == nil || !autherrors.IsAuthError(err, autherrors.ErrTokenCleanupFailed) {
		t.Fatalf("expected wrapped CleanExpired database error, got %v", err)
	}
}

func TestDatabaseStoreWithDBUsesContextScopeAndTransactorFallback(t *testing.T) {
	t.Run("nil store or env returns auth error", func(t *testing.T) {
		var store *DatabaseStore
		if err := store.withDB(context.Background(), func(db *gorm.DB) error { return nil }); err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
			t.Fatalf("expected uninitialized store error, got %v", err)
		}
	})

	t.Run("context scope overrides env session", func(t *testing.T) {
		baseSession := newDatabaseTestSession(t, "base.db")
		ctxSession := newDatabaseTestSession(t, "ctx.db")
		propagations := make([]scope.Propagation, 0, 2)
		store := &DatabaseStore{runtimeScope: newDatabaseTestScope(baseSession), tableName: "auth_token", ctx: context.Background(), cancel: func() {}}
		store.runtimeScope.(*databaseTestScope).props = &propagations
		ctx := scope.ContextWithScope(context.Background(), newDatabaseTestScope(ctxSession))

		err := store.withDB(ctx, func(db *gorm.DB) error {
			return db.Exec("CREATE TABLE ctx_only (id integer)").Error
		})
		if err != nil {
			t.Fatalf("withDB(context scope) error = %v", err)
		}
		if !ctxSession.Migrator().HasTable("ctx_only") {
			t.Fatal("expected context-bound session to receive write")
		}
		if baseSession.Migrator().HasTable("ctx_only") {
			t.Fatal("expected env session not to be used when context session exists")
		}
		if len(propagations) != 0 {
			t.Fatalf("expected no transactor fallback when context scope exists, got %#v", propagations)
		}
	})

	t.Run("env unit-of-work fallback executes when session is nil", func(t *testing.T) {
		runSession := newDatabaseTestSession(t, "run.db")
		runCalls := 0
		propagations := make([]scope.Propagation, 0, 4)
		runtimeScope := newDatabaseTestScope(nil)
		runtimeScope.runSession = runSession
		runtimeScope.runCalls = &runCalls
		runtimeScope.props = &propagations
		store := &DatabaseStore{runtimeScope: runtimeScope, tableName: "auth_token", ctx: context.Background(), cancel: func() {}}
		var nilCtx context.Context

		err := store.withDB(nilCtx, func(db *gorm.DB) error {
			return db.Exec("CREATE TABLE run_only (id integer)").Error
		})
		if err != nil {
			t.Fatalf("withDB(run fallback) error = %v", err)
		}
		if runCalls != 1 {
			t.Fatalf("expected unit-of-work fallback to be called once, got %d", runCalls)
		}
		if len(propagations) != 1 || propagations[0] != scope.PropagationRequired {
			t.Fatalf("fallback propagation = %#v, want [required]", propagations)
		}
		if !runSession.Migrator().HasTable("run_only") {
			t.Fatal("expected run fallback session to receive write")
		}
	})
}

func TestDatabaseStoreBackgroundCleanupStopsWhenCanceled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	store := &DatabaseStore{ctx: ctx, cancel: cancel}
	done := make(chan struct{})
	go func() {
		store.backgroundCleanup()
		close(done)
	}()
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("backgroundCleanup did not stop after cancellation")
	}
}

func TestEnsureAuthTokenStoreColumnTypes(t *testing.T) {
	if err := ensureAuthTokenStoreColumnTypes(nil, "auth_token"); err == nil || !strings.Contains(err.Error(), "database session is unavailable") {
		t.Fatalf("nil session error = %v", err)
	}

	missing := newDatabaseTestSession(t, "missing-table-types.db")
	if err := ensureAuthTokenStoreColumnTypes(missing, "auth_token"); err == nil {
		t.Fatal("expected column type lookup to fail for a missing table")
	}

	incomplete := newDatabaseTestSession(t, "missing-id-types.db")
	if err := incomplete.Exec(`CREATE TABLE auth_token (token_id varchar(36))`).Error; err != nil {
		t.Fatalf("create incomplete auth_token: %v", err)
	}
	if err := ensureAuthTokenStoreColumnTypes(incomplete, "auth_token"); err == nil || !strings.Contains(err.Error(), "auth_token.id") {
		t.Fatalf("missing id error = %v", err)
	}

	userMismatch := newDatabaseTestSession(t, "user-id-mismatch.db")
	if err := userMismatch.Exec(`CREATE TABLE auth_token (
		id char(20) PRIMARY KEY,
		user_id integer
	)`).Error; err != nil {
		t.Fatalf("create user_id mismatch table: %v", err)
	}
	if err := ensureAuthTokenStoreColumnTypes(userMismatch, "auth_token"); err == nil || !strings.Contains(err.Error(), "auth_token.user_id") {
		t.Fatalf("user_id mismatch error = %v", err)
	}

	shortChar := newDatabaseTestSession(t, "short-char-types.db")
	if err := shortChar.Exec(`CREATE TABLE auth_token (
		id char(1) PRIMARY KEY,
		user_id char(1)
	)`).Error; err != nil {
		t.Fatalf("create short char table: %v", err)
	}
	if err := ensureAuthTokenStoreColumnTypes(shortChar, "auth_token"); err == nil || !strings.Contains(err.Error(), "auth_token.id") {
		t.Fatalf("short char error = %v", err)
	}

	unsized := newDatabaseTestSession(t, "unsized-char-types.db")
	if err := unsized.Exec(`CREATE TABLE auth_token (
		id char PRIMARY KEY,
		user_id character
	)`).Error; err != nil {
		t.Fatalf("create unsized char table: %v", err)
	}
	if err := ensureAuthTokenStoreColumnTypes(unsized, "auth_token"); err != nil {
		t.Fatalf("unsized char types error = %v", err)
	}

	compatible := newDatabaseTestSession(t, "compatible-types.db")
	if err := compatible.AutoMigrate(&revokedTokenRecord{}); err != nil {
		t.Fatalf("precreate compatible auth_token: %v", err)
	}
	if err := ensureAuthTokenStoreColumnTypes(compatible, "auth_token"); err != nil {
		t.Fatalf("compatible types error = %v", err)
	}
}

func TestAuthTokenIDTypeCompatible(t *testing.T) {
	for _, raw := range []string{"char", "CHAR(20)", " character ", "bpchar", "nchar(20)"} {
		if !authTokenIDTypeCompatible(raw) {
			t.Fatalf("%q should match char(20) identifiers", raw)
		}
	}
	for _, raw := range []string{"", "integer", "varchar(20)", "text"} {
		if authTokenIDTypeCompatible(raw) {
			t.Fatalf("%q should not match char(20) identifiers", raw)
		}
	}
}

func TestAuthTokenIDColumnCompatible(t *testing.T) {
	if authTokenIDColumnCompatible(nil) {
		t.Fatal("nil column must be incompatible")
	}
	if authTokenIDColumnTypeLabel(nil) != "" {
		t.Fatal("nil column label must be empty")
	}
	if _, known := authTokenIDColumnLength(nil); known {
		t.Fatal("nil column length must be unknown")
	}

	if !authTokenIDColumnCompatible(fakeAuthTokenColumnType{dbType: "char", length: 20, lengthOK: true}) {
		t.Fatal("char(20) must be compatible")
	}
	if authTokenIDColumnCompatible(fakeAuthTokenColumnType{dbType: "char", length: 1, lengthOK: true}) {
		t.Fatal("char(1) must be incompatible")
	}
	if !authTokenIDColumnCompatible(fakeAuthTokenColumnType{dbType: "bpchar", columnType: "character(20)", columnTypeOK: true}) {
		t.Fatal("character(20) from ColumnType must be compatible")
	}
	if !authTokenIDColumnCompatible(fakeAuthTokenColumnType{dbType: "char(20)", columnType: "char", columnTypeOK: true}) {
		t.Fatal("char(20) from DatabaseTypeName must be compatible")
	}
	if !authTokenIDColumnCompatible(fakeAuthTokenColumnType{dbType: "char", columnType: "char(20)", columnTypeOK: true, length: 1, lengthOK: true}) {
		t.Fatal("declared char(20) must win over a shorter driver Length()")
	}
	if authTokenIDColumnCompatible(fakeAuthTokenColumnType{dbType: "nchar", dbTypeOnly: "nchar(8)"}) {
		t.Fatal("nchar(8) from DatabaseTypeName must be incompatible")
	}
	if !authTokenIDColumnCompatible(fakeAuthTokenColumnType{dbType: "char", length: 0, lengthOK: true}) {
		t.Fatal("unknown zero length on a char column must stay compatible")
	}
	if authTokenIDColumnCompatible(fakeAuthTokenColumnType{dbType: "integer", length: 20, lengthOK: true}) {
		t.Fatal("integer must be incompatible")
	}
	if got := authTokenIDColumnTypeLabel(fakeAuthTokenColumnType{dbType: "char", columnType: "char(20)", columnTypeOK: true}); got != "char(20)" {
		t.Fatalf("column type label = %q", got)
	}
	if got := authTokenIDColumnTypeLabel(fakeAuthTokenColumnType{dbType: "char"}); got != "char" {
		t.Fatalf("database type label = %q", got)
	}
}

func TestAuthTokenIDTypeLength(t *testing.T) {
	if length, ok := authTokenIDTypeLength("CHAR(20)"); !ok || length != 20 {
		t.Fatalf("CHAR(20) length = %d ok=%v", length, ok)
	}
	if length, ok := authTokenIDTypeLength("char(20) character set utf8"); !ok || length != 20 {
		t.Fatalf("charset suffix length = %d ok=%v", length, ok)
	}
	if length, ok := authTokenIDTypeLength("numeric(20,0)"); !ok || length != 20 {
		t.Fatalf("numeric precision length = %d ok=%v", length, ok)
	}
	for _, raw := range []string{"", "char", "char()", "char(0)", "char(x)", "char(20"} {
		if _, ok := authTokenIDTypeLength(raw); ok {
			t.Fatalf("%q should not parse a length", raw)
		}
	}
}

type fakeAuthTokenColumnType struct {
	dbType       string
	dbTypeOnly   string
	columnType   string
	columnTypeOK bool
	length       int64
	lengthOK     bool
}

func (f fakeAuthTokenColumnType) Name() string { return "id" }
func (f fakeAuthTokenColumnType) DatabaseTypeName() string {
	if f.dbTypeOnly != "" {
		return f.dbTypeOnly
	}
	return f.dbType
}
func (f fakeAuthTokenColumnType) ColumnType() (string, bool) { return f.columnType, f.columnTypeOK }
func (f fakeAuthTokenColumnType) PrimaryKey() (bool, bool)   { return false, false }
func (f fakeAuthTokenColumnType) AutoIncrement() (bool, bool) {
	return false, false
}
func (f fakeAuthTokenColumnType) Length() (int64, bool) { return f.length, f.lengthOK }
func (f fakeAuthTokenColumnType) DecimalSize() (int64, int64, bool) {
	return 0, 0, false
}
func (f fakeAuthTokenColumnType) Nullable() (bool, bool)       { return true, true }
func (f fakeAuthTokenColumnType) Unique() (bool, bool)         { return false, false }
func (f fakeAuthTokenColumnType) ScanType() reflect.Type       { return nil }
func (f fakeAuthTokenColumnType) Comment() (string, bool)      { return "", false }
func (f fakeAuthTokenColumnType) DefaultValue() (string, bool) { return "", false }
