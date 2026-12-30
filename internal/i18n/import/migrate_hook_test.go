// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package i18nimport

import (
	"context"
	"io"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"

	i18nmodels "github.com/choysum-dev/choysum/internal/i18n/models"
	"github.com/choysum-dev/choysum/internal/i18n/termfixture"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestUpsertPackagedTermsFailsWhenUniqueIndexMissing(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "hook.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	rs := &hookScope{
		ctx:     context.Background(),
		session: &scope.Session{DB: db},
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("fixture migrate: %v", err)
	}
	indexName := i18nmodels.TranslationTermUniqueIndexName("auth_translation_term")
	if err := db.Exec("DROP INDEX IF EXISTS `" + indexName + "`").Error; err != nil {
		t.Fatalf("drop index: %v", err)
	}

	_, err = UpsertPackagedTerms(rs, nil, "auth", "auth", "zh_CN", []byte(`
msgctxt "web/a@new"
msgid "Hello"
msgstr "你好"
`))
	if err == nil || !strings.Contains(err.Error(), "unique index") {
		t.Fatalf("expected missing unique index error, got %v", err)
	}
}

func TestUpsertPackagedTermsDoesNotAutoMigrateMissingAuditUidColumns(t *testing.T) {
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
	if err := db.Exec("CREATE UNIQUE INDEX `uq_audit_translation_term_key` ON `audit_translation_term` (module, lang, scope, src, kind)").Error; err != nil {
		t.Fatalf("unique index: %v", err)
	}
	rs := &hookScope{
		ctx:     context.Background(),
		session: &scope.Session{DB: db},
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
	}

	_, err = UpsertPackagedTerms(rs, nil, "audit", "audit", "zh_CN", []byte(`
msgctxt "web/a@title"
msgid "Hello"
msgstr "你好"
`))
	if err == nil {
		t.Fatal("expected import to fail on drifted table without AutoMigrate")
	}
	if db.Migrator().HasColumn("audit_translation_term", "created_uid") {
		t.Fatal("import must not add created_uid")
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
