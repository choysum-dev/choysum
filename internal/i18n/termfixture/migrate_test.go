// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package termfixture

import (
	"context"
	"io"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type testScope struct {
	ctx     context.Context
	logger  *slog.Logger
	session *scope.Session
}

func (s *testScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *testScope) Transactor() scope.Transactor         { return scopetest.NewPassthroughTransactor(s) }
func (s *testScope) Session() *scope.Session              { return s.session }
func (s *testScope) WithContext(ctx context.Context) scope.Scope {
	if ctx == nil {
		ctx = s.ctx
	}
	return &testScope{ctx: ctx, logger: s.logger, session: s.session}
}
func (s *testScope) Context() context.Context {
	if s.ctx != nil {
		return s.ctx
	}
	return context.Background()
}
func (s *testScope) Logger() *slog.Logger { return s.logger }

func newTestScope(t *testing.T) *testScope {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "termfixture.db")
	db, err := gorm.Open(sqlite.Open(dbPath), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	return &testScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
}

func TestMigrateTranslationTermTableRejectsUnsafeApplication(t *testing.T) {
	rs := newTestScope(t)
	err := MigrateTranslationTermTable(rs, `auth"; drop table users; --`)
	if err == nil || !strings.Contains(err.Error(), "invalid application name") {
		t.Fatalf("expected invalid application name error, got %v", err)
	}
}

func TestMigrateTranslationTermTableCreatesAuthTable(t *testing.T) {
	rs := newTestScope(t)
	if err := MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("MigrateTranslationTermTable(auth): %v", err)
	}
	if !rs.Session().Migrator().HasTable("auth_translation_term") {
		t.Fatal("expected auth_translation_term table")
	}
	if err := MigrateTranslationTermTable(rs, ""); err != nil {
		t.Fatalf("empty application: %v", err)
	}
	if err := MigrateTranslationTermTable(nil, "auth"); err != nil {
		t.Fatalf("nil scope: %v", err)
	}
	if err := MigrateTranslationTermTable(&testScope{}, "auth"); err != nil {
		t.Fatalf("nil session: %v", err)
	}
}

func TestMigrateTranslationTermTableReportsAutoMigrateError(t *testing.T) {
	rs := newTestScope(t)
	sqlDB, err := rs.Session().DB.DB()
	if err != nil {
		t.Fatalf("sql db: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close sqlite: %v", err)
	}
	err = MigrateTranslationTermTable(rs, "auth")
	if err == nil || !strings.Contains(err.Error(), "migrate auth_translation_term:") {
		t.Fatalf("expected automigrate error, got %v", err)
	}
}

func TestMigrateTranslationTermTableReportsUniqueIndexError(t *testing.T) {
	rs := newTestScope(t)
	if err := MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("MigrateTranslationTermTable(auth): %v", err)
	}
	db := rs.Session().DB
	indexName := "uq_auth_translation_term_key"
	if err := db.Exec("DROP INDEX IF EXISTS " + indexName).Error; err != nil {
		t.Fatalf("drop unique index: %v", err)
	}
	if err := db.Exec("CREATE INDEX " + indexName + " ON auth_translation_term(module)").Error; err != nil {
		t.Fatalf("create conflicting index: %v", err)
	}
	err := MigrateTranslationTermTable(rs, "auth")
	if err == nil || !strings.Contains(err.Error(), "migrate auth_translation_term unique index:") {
		t.Fatalf("expected unique index error, got %v", err)
	}
}
