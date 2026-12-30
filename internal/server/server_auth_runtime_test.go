// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"context"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type authRuntimeDBScope struct {
	*serverTestScope
	session *scope.Session
}

type authRuntimeDBTransaction struct {
	ctx     context.Context
	session *scope.Session
}

type authRuntimeDBTransactor struct {
	runtimeScope *authRuntimeDBScope
}

func (s *authRuntimeDBScope) Session() *scope.Session { return s.session }

func (s *authRuntimeDBScope) WithContext(ctx context.Context) scope.Scope {
	clone := *s
	base := *s.serverTestScope
	base.ctx = ctx
	clone.serverTestScope = &base
	return &clone
}

func (s *authRuntimeDBScope) Transactor() scope.Transactor {
	return &authRuntimeDBTransactor{runtimeScope: s}
}

func (u *authRuntimeDBTransactor) Do(ctx context.Context, opts scope.TransactionOptions, fn scope.TxFunc) error {
	txCtx := ctx
	if txCtx == nil {
		txCtx = u.runtimeScope.Context()
	}
	txScope, _ := u.runtimeScope.WithContext(txCtx).(*authRuntimeDBScope)
	tx := &authRuntimeDBTransaction{session: txScope.Session(), ctx: txCtx}
	txScope.serverTestScope.ctx = scope.ContextWithTransaction(txCtx, tx)
	return fn(txScope, tx)
}

func (u *authRuntimeDBTransactor) Required(ctx context.Context, fn scope.TxFunc) error {
	return u.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationRequired}, fn)
}

func (u *authRuntimeDBTransactor) RequiresNew(ctx context.Context, fn scope.TxFunc) error {
	return u.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationRequiresNew}, fn)
}

func (u *authRuntimeDBTransactor) Nested(ctx context.Context, fn scope.TxFunc) error {
	return u.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationNested}, fn)
}

func (tx *authRuntimeDBTransaction) Context() context.Context {
	if tx == nil {
		return nil
	}
	return tx.ctx
}

func (tx *authRuntimeDBTransaction) Session() *scope.Session {
	if tx == nil {
		return nil
	}
	return tx.session
}

func (tx *authRuntimeDBTransaction) Savepoint(string) error           { return nil }
func (tx *authRuntimeDBTransaction) RollbackToSavepoint(string) error { return nil }
func (tx *authRuntimeDBTransaction) ReleaseSavepoint(string) error    { return nil }

func newAuthRuntimeDBScope(t *testing.T) (*authRuntimeDBScope, *gorm.DB) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "auth-runtime.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	base := newRichServerTestScope(t)
	base.cfg.Auth.Enabled = true
	base.cfg.Auth.Type = "jwt"
	keyDir := t.TempDir()
	base.cfg.Auth.JWT.PrivateKeyFile = filepath.Join(keyDir, "private.pem")
	base.cfg.Auth.JWT.PublicKeyFile = filepath.Join(keyDir, "public.pem")
	base.cfg.Auth.JWT.RevokeStore = "database"
	base.cfg.Auth.JWT.IdentityCache.Enabled = false
	return &authRuntimeDBScope{
		serverTestScope: base,
		session:         &scope.Session{DB: db},
	}, db
}

func markAuthInstalled(t *testing.T, db *gorm.DB) {
	t.Helper()
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatalf("migrate meta_module: %v", err)
	}
	if err := db.Create(&meta.Module{Name: "auth", Status: meta.Installed, Version: "1.0.0"}).Error; err != nil {
		t.Fatalf("insert auth module: %v", err)
	}
	if err := db.Exec(`CREATE TABLE auth_app_setting (
		id TEXT PRIMARY KEY,
		key TEXT NOT NULL UNIQUE,
		value TEXT,
		created_at DATETIME,
		updated_at DATETIME
	)`).Error; err != nil {
		t.Fatalf("create auth_app_setting: %v", err)
	}
}

func createCompatibleAuthTokenTable(t *testing.T, db *gorm.DB) {
	t.Helper()
	if err := db.Exec(`CREATE TABLE auth_token (
		id char(20) PRIMARY KEY,
		created_at datetime,
		updated_at datetime,
		deleted_at datetime,
		created_uid char(20),
		updated_uid char(20),
		deleted_uid char(20),
		user_id char(20),
		token_id varchar(36) NOT NULL UNIQUE,
		token_type varchar(16) NOT NULL,
		revoked boolean,
		revoked_at datetime,
		revocation_reason varchar(255),
		expires_at datetime NOT NULL,
		metadata text
	)`).Error; err != nil {
		t.Fatalf("create auth_token: %v", err)
	}
}

func TestStartAuthRuntimeDefersOnEmptyWorkspace(t *testing.T) {
	runtimeScope, db := newAuthRuntimeDBScope(t)
	srv := &GRPCWebServer{runtimeScope: runtimeScope}

	result := srv.startAuthRuntime(srv.resolvedRuntimeOptions())
	assertAuthRuntimeSetupResult(t, result, true, false, false, false, "empty workspace defers auth runtime")
	if srv.authenticator != nil {
		t.Fatal("expected empty workspace to leave authenticator unset")
	}
	if db.Migrator().HasTable("auth_token") {
		t.Fatal("deferred auth runtime must not create auth_token")
	}
}

func TestStartAuthRuntimeFailsWhenAuthInstalledAndTokenTableMissing(t *testing.T) {
	runtimeScope, db := newAuthRuntimeDBScope(t)
	markAuthInstalled(t, db)
	srv := &GRPCWebServer{runtimeScope: runtimeScope}

	result := srv.startAuthRuntime(srv.resolvedRuntimeOptions())
	assertAuthRuntimeSetupResult(t, result, true, false, true, true, "installed auth missing auth_token")
	if result.Err == nil || !strings.Contains(result.Err.Error(), "auth_token table is missing") {
		t.Fatalf("expected missing auth_token error, got %v", result.Err)
	}
	if srv.authenticator != nil {
		t.Fatal("expected missing auth_token to leave authenticator unset")
	}
	if db.Migrator().HasTable("auth_token") {
		t.Fatal("failed auth runtime must not create auth_token")
	}
}

func TestStartAuthRuntimeInitializesAfterAuthSchemaExists(t *testing.T) {
	runtimeScope, db := newAuthRuntimeDBScope(t)
	markAuthInstalled(t, db)
	createCompatibleAuthTokenTable(t, db)
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	t.Cleanup(func() {
		_ = srv.stopAuthRuntime()
	})

	result := srv.startAuthRuntime(srv.resolvedRuntimeOptions())
	assertAuthRuntimeSetupResult(t, result, true, true, false, false, "installed auth with auth_token")
	if srv.authenticator == nil {
		t.Fatal("expected authenticator after auth schema exists")
	}
}

func TestDeferAuthRuntimeUntilSchemaIgnoresSchemaErrors(t *testing.T) {
	var nilServer *GRPCWebServer
	if nilServer.deferAuthRuntimeUntilSchema() {
		t.Fatal("nil server must not defer auth runtime")
	}

	srv := &GRPCWebServer{}
	if srv.deferAuthRuntimeUntilSchema() {
		t.Fatal("nil runtime scope must not defer auth runtime")
	}

	if _, err := shouldDeferAuthRuntime(nil); err == nil {
		t.Fatal("nil scope must report a schema inspection error")
	}

	srv.runtimeScope = &noSessionServerScope{serverTestScope: newRichServerTestScope(t)}
	if srv.deferAuthRuntimeUntilSchema() {
		t.Fatal("schema inspection errors must not defer auth runtime")
	}

	nilLoggerScope := &nilLoggerAuthRuntimeScope{
		noSessionServerScope: &noSessionServerScope{serverTestScope: newRichServerTestScope(t)},
	}
	srv.runtimeScope = nilLoggerScope
	if srv.deferAuthRuntimeUntilSchema() {
		t.Fatal("schema inspection errors with a nil logger must not defer auth runtime")
	}

	runtimeScope, db := newAuthRuntimeDBScope(t)
	runtimeScope.session = &scope.Session{}
	srv.runtimeScope = runtimeScope
	if srv.deferAuthRuntimeUntilSchema() {
		t.Fatal("a nil database handle must not defer auth runtime")
	}

	runtimeScope, db = newAuthRuntimeDBScope(t)
	markAuthInstalled(t, db)
	srv.runtimeScope = runtimeScope
	if srv.deferAuthRuntimeUntilSchema() {
		t.Fatal("installed auth must not defer auth runtime")
	}
}

func TestStartAuthRuntimeDoesNotDeferWhenAuthTokenExists(t *testing.T) {
	runtimeScope, db := newAuthRuntimeDBScope(t)
	createCompatibleAuthTokenTable(t, db)
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	t.Cleanup(func() {
		_ = srv.stopAuthRuntime()
	})

	result := srv.startAuthRuntime(srv.resolvedRuntimeOptions())
	assertAuthRuntimeSetupResult(t, result, true, true, false, false, "auth_token present without auth module")
	if srv.authenticator == nil {
		t.Fatal("expected authenticator when auth_token already exists")
	}
}

func TestStartAuthRuntimeFailsWhenAuthInstalledMissingAppSetting(t *testing.T) {
	runtimeScope, db := newAuthRuntimeDBScope(t)
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatalf("migrate meta_module: %v", err)
	}
	if err := db.Create(&meta.Module{Name: "auth", Status: meta.Installed, Version: "1.0.0"}).Error; err != nil {
		t.Fatalf("insert auth module: %v", err)
	}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}

	result := srv.startAuthRuntime(srv.resolvedRuntimeOptions())
	assertAuthRuntimeSetupResult(t, result, true, false, true, true, "installed auth missing auth_app_setting")
	if srv.authenticator != nil {
		t.Fatal("expected missing schema to leave authenticator unset")
	}
	if srv.deferAuthRuntimeUntilSchema() {
		t.Fatal("installed auth must not defer just because auth_app_setting is missing")
	}
}

func TestDeferAuthRuntimeUntilSchemaWhenModuleTableHasNoAuthRow(t *testing.T) {
	runtimeScope, db := newAuthRuntimeDBScope(t)
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatalf("migrate meta_module: %v", err)
	}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	if !srv.deferAuthRuntimeUntilSchema() {
		t.Fatal("missing auth module row and auth_token should defer auth runtime")
	}
}

func TestDeferAuthRuntimeUntilSchemaOnMalformedModuleTable(t *testing.T) {
	runtimeScope, db := newAuthRuntimeDBScope(t)
	if err := db.Exec(`CREATE TABLE meta_module (id TEXT)`).Error; err != nil {
		t.Fatalf("create malformed meta_module: %v", err)
	}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	if srv.deferAuthRuntimeUntilSchema() {
		t.Fatal("module table query errors must not defer auth runtime")
	}
}

type nilLoggerAuthRuntimeScope struct {
	*noSessionServerScope
}

func (s *nilLoggerAuthRuntimeScope) Logger() *slog.Logger { return nil }
