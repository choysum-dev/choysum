// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package i18nimport

import (
	"context"
	"errors"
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

func TestMigrateTranslationTermTableIfMissingPropagatesMigrateError(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "hook.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	rs := &hookScope{
		ctx:     context.Background(),
		session: &scope.Session{DB: db},
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
	}

	old := migrateTranslationTermTable
	migrateTranslationTermTable = func(scope.Scope, string) error {
		return errors.New("migrate auth_translation_term: forced")
	}
	t.Cleanup(func() { migrateTranslationTermTable = old })

	_, err = UpsertPackagedTerms(rs, nil, "auth", "auth", "zh_CN", []byte(`
msgctxt "web/a@new"
msgid "Hello"
msgstr "你好"
`))
	if err == nil || !strings.Contains(err.Error(), "migrate auth_translation_term") {
		t.Fatalf("expected migrate error, got %v", err)
	}
}

func TestUpsertPackagedTermsAutoMigratesMissingAuditUidColumns(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "drift.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	// Pre-audit-uid physical table: exists but lacks created_uid / updated_uid / deleted_uid.
	if err := db.Exec(`
CREATE TABLE audit_translation_term (
  id varchar(20) PRIMARY KEY,
  created_at datetime,
  updated_at datetime,
  deleted_at datetime,
  application varchar(255) NOT NULL,
  module varchar(255) NOT NULL,
  lang varchar(32) NOT NULL,
  scope varchar(512) NOT NULL,
  src text NOT NULL,
  value text,
  kind varchar(64) NOT NULL DEFAULT 'literal',
  source varchar(32) NOT NULL DEFAULT 'packaged',
  comments text
)`).Error; err != nil {
		t.Fatalf("create drift table: %v", err)
	}
	rs := &hookScope{
		ctx:     context.Background(),
		session: &scope.Session{DB: db},
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
	}

	stats, err := UpsertPackagedTerms(rs, nil, "audit", "audit", "zh_CN", []byte(`
msgctxt "web/a@title"
msgid "Hello"
msgstr "你好"
`))
	if err != nil {
		t.Fatalf("UpsertPackagedTerms on drifted table: %v", err)
	}
	if stats == nil || stats.Upserted != 1 {
		t.Fatalf("expected 1 upserted term, got %+v", stats)
	}
	if !db.Migrator().HasColumn("audit_translation_term", "created_uid") {
		t.Fatal("expected AutoMigrate to add created_uid")
	}
	var count int64
	if err := db.Table("audit_translation_term").Where("src = ?", "Hello").Count(&count).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 1 {
		t.Fatalf("expected 1 Hello row, got %d", count)
	}
}

type hookScope struct {
	ctx     context.Context
	session *scope.Session
	logger  *slog.Logger
}

func (s *hookScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *hookScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(s)
}
func (s *hookScope) Session() *scope.Session { return s.session }
func (s *hookScope) WithContext(ctx context.Context) scope.Scope {
	if ctx == nil {
		ctx = s.ctx
	}
	return &hookScope{ctx: ctx, logger: s.logger, session: s.session}
}
func (s *hookScope) Context() context.Context {
	if s.ctx != nil {
		return s.ctx
	}
	return context.Background()
}
func (s *hookScope) Logger() *slog.Logger { return s.logger }
