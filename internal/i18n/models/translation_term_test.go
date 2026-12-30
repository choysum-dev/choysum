// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package models

import (
	"context"
	"database/sql"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/user"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/postgres"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	gormmigrator "gorm.io/gorm/migrator"
)

type testScope struct {
	ctx     context.Context
	logger  *slog.Logger
	session *scope.Session
}

func (s *testScope) Run(fn func(scope.Scope) error) error { return fn(s) }

func (s *testScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(s)
}

func (s *testScope) Session() *scope.Session { return s.session }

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
	dbPath := filepath.Join(t.TempDir(), "translation_term.db")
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

func migrateTranslationTermTableForTest(runtimeScope scope.Scope, application string) error {
	application = strings.TrimSpace(application)
	if application == "" {
		return nil
	}
	if !ValidApplicationIdentifier(application) {
		return fmt.Errorf("invalid application name: %q", application)
	}
	if runtimeScope == nil || runtimeScope.Session() == nil {
		return nil
	}
	tableName := TranslationTermTableName(application)
	db := runtimeScope.Session().Table(tableName)
	if err := db.AutoMigrate(&TranslationTerm{}); err != nil {
		return fmt.Errorf("migrate %s: %w", tableName, err)
	}
	if err := EnsureTranslationTermUniqueIndex(runtimeScope.Session().DB, tableName); err != nil {
		return fmt.Errorf("migrate %s unique index: %w", tableName, err)
	}
	return nil
}

func TestTranslationTermTableName(t *testing.T) {
	if got := TranslationTermTableName("auth"); got != "auth_translation_term" {
		t.Fatalf("TranslationTermTableName(auth) = %q", got)
	}
}

func TestValidApplicationIdentifier(t *testing.T) {
	if !ValidApplicationIdentifier("auth") || !ValidApplicationIdentifier("partner_bank") {
		t.Fatal("expected valid identifiers")
	}
	for _, bad := range []string{"", "auth-web", "auth;drop", `auth"`, "auth table"} {
		if ValidApplicationIdentifier(bad) {
			t.Fatalf("ValidApplicationIdentifier(%q) = true, want false", bad)
		}
	}
}

func TestMigrateTranslationTermTableRejectsUnsafeApplication(t *testing.T) {
	rs := newTestScope(t)
	err := migrateTranslationTermTableForTest(rs, `auth"; drop table users; --`)
	if err == nil || !strings.Contains(err.Error(), "invalid application name") {
		t.Fatalf("expected invalid application name error, got %v", err)
	}
	if rs.Session().Migrator().HasTable(`auth"; drop table users; --_translation_term`) {
		t.Fatal("did not expect unsafe table to be created")
	}
}

func TestMigrateTranslationTermTableSkipsEmpty(t *testing.T) {
	rs := newTestScope(t)

	if err := migrateTranslationTermTableForTest(rs, "core"); err != nil {
		t.Fatalf("migrateTranslationTermTableForTest(core): %v", err)
	}
	if !rs.Session().Migrator().HasTable("core_translation_term") {
		t.Fatal("expected core_translation_term table")
	}

	if err := migrateTranslationTermTableForTest(rs, ""); err != nil {
		t.Fatalf("migrateTranslationTermTableForTest(\"\"): %v", err)
	}
	if err := migrateTranslationTermTableForTest(nil, "auth"); err != nil {
		t.Fatalf("migrateTranslationTermTableForTest(nil scope): %v", err)
	}
	if err := migrateTranslationTermTableForTest(&testScope{}, "auth"); err != nil {
		t.Fatalf("migrateTranslationTermTableForTest(nil session): %v", err)
	}
}

func TestMigrateTranslationTermTableCreatesAuthTable(t *testing.T) {
	rs := newTestScope(t)

	if err := migrateTranslationTermTableForTest(rs, "auth"); err != nil {
		t.Fatalf("migrateTranslationTermTableForTest(auth): %v", err)
	}
	if !rs.Session().Migrator().HasTable("auth_translation_term") {
		t.Fatal("expected auth_translation_term table")
	}
	if rs.Session().Migrator().HasTable("core_translation_term") {
		t.Fatal("ensure auth must not create core_translation_term")
	}

	if err := migrateTranslationTermTableForTest(rs, "auth"); err != nil {
		t.Fatalf("migrateTranslationTermTableForTest(auth) second call: %v", err)
	}
}

func TestNormalizeKind(t *testing.T) {
	if got := NormalizeKind(""); got != KindLiteral {
		t.Fatalf("empty = %q", got)
	}
	if got := NormalizeKind("  "); got != KindLiteral {
		t.Fatalf("whitespace = %q", got)
	}
	if got := NormalizeKind("custom_title"); got != "custom_title" {
		t.Fatalf("custom = %q", got)
	}
}

func TestCreateUniqueIndexSQLMySQLUsesSrcPrefix(t *testing.T) {
	got := createUniqueIndexSQL("mysql", "auth_translation_term", "uq_auth_translation_term_key")
	want := "CREATE UNIQUE INDEX `uq_auth_translation_term_key` ON `auth_translation_term` (module(64), lang, scope(255), src(255), kind)"
	if got != want {
		t.Fatalf("createUniqueIndexSQL(mysql) = %q, want %q", got, want)
	}
	sqlite := createUniqueIndexSQL("sqlite", "auth_translation_term", "uq_auth_translation_term_key")
	if strings.Contains(sqlite, "src(255)") {
		t.Fatalf("sqlite index must not use MySQL prefix length, got %q", sqlite)
	}
	pg := createUniqueIndexSQL("postgres", "auth_translation_term", "uq_auth_translation_term_key")
	wantPG := `CREATE UNIQUE INDEX "uq_auth_translation_term_key" ON "auth_translation_term" (module, lang, scope, src, kind)`
	if pg != wantPG {
		t.Fatalf("createUniqueIndexSQL(postgres) = %q, want %q", pg, wantPG)
	}
}

func TestMigrateTranslationTermTableAutoMigrateError(t *testing.T) {
	rs := newTestScope(t)
	sqlDB, err := rs.Session().DB.DB()
	if err != nil {
		t.Fatalf("db.DB: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	err = migrateTranslationTermTableForTest(rs, "auth")
	if err == nil || !strings.Contains(err.Error(), "migrate auth_translation_term") {
		t.Fatalf("expected AutoMigrate wrap, got %v", err)
	}
}

func TestMigrateTranslationTermTableUniqueIndexError(t *testing.T) {
	rs := newTestScope(t)
	sqlDB, err := rs.Session().DB.DB()
	if err != nil {
		t.Fatalf("db.DB: %v", err)
	}
	// PRAGMA query_only is per-connection; pin the pool so migrate reuses it.
	sqlDB.SetMaxOpenConns(1)
	if err := migrateTranslationTermTableForTest(rs, "auth"); err != nil {
		t.Fatalf("initial migrate: %v", err)
	}
	indexName := TranslationTermUniqueIndexName("auth_translation_term")
	if err := rs.Session().Exec("DROP INDEX IF EXISTS `" + indexName + "`").Error; err != nil {
		t.Fatalf("drop index: %v", err)
	}
	if err := rs.Session().Exec("PRAGMA query_only = ON").Error; err != nil {
		t.Fatalf("query_only: %v", err)
	}
	err = migrateTranslationTermTableForTest(rs, "auth")
	if err == nil || !strings.Contains(err.Error(), "unique index") {
		t.Fatalf("expected unique index wrap, got %v", err)
	}
}

func TestMigrateTranslationTermTableMultiApp(t *testing.T) {
	rs := newTestScope(t)

	for _, app := range []string{"auth", "web"} {
		if err := migrateTranslationTermTableForTest(rs, app); err != nil {
			t.Fatalf("migrateTranslationTermTableForTest(%s): %v", app, err)
		}
	}
	if !rs.Session().Migrator().HasTable("auth_translation_term") || !rs.Session().Migrator().HasTable("web_translation_term") {
		t.Fatal("expected both auth_translation_term and web_translation_term")
	}
}

func TestTranslationTermUniqueKeyAndApplicationColumn(t *testing.T) {
	rs := newTestScope(t)
	if err := migrateTranslationTermTableForTest(rs, "auth"); err != nil {
		t.Fatalf("ensure: %v", err)
	}

	table := rs.Session().Table("auth_translation_term")
	row := &TranslationTerm{
		Application: "auth",
		Module:      "auth",
		Lang:        "zh_CN",
		Scope:       "web/pages/Login@title",
		Src:         "Sign in",
		Value:       "登录",
		Kind:        KindLiteral,
		Source:      SourcePackaged,
	}
	if err := table.Create(row).Error; err != nil {
		t.Fatalf("create first row: %v", err)
	}
	if row.Application != "auth" {
		t.Fatalf("Application column = %q, want auth", row.Application)
	}

	dup := &TranslationTerm{
		Application: "auth-other",
		Module:      "auth",
		Lang:        "zh_CN",
		Scope:       "web/pages/Login@title",
		Src:         "Sign in",
		Value:       "登录2",
		Kind:        KindLiteral,
		Source:      SourceOverride,
	}
	if err := rs.Session().Table("auth_translation_term").Create(dup).Error; err == nil {
		t.Fatal("expected unique constraint violation for duplicate (Module,Lang,Scope,Src,Kind)")
	}

	otherScope := &TranslationTerm{
		Application: "auth",
		Module:      "auth",
		Lang:        "zh_CN",
		Scope:       "web/pages/Login@button",
		Src:         "Sign in",
		Value:       "登录",
		Kind:        KindLiteral,
		Source:      SourcePackaged,
	}
	if err := rs.Session().Table("auth_translation_term").Create(otherScope).Error; err != nil {
		t.Fatalf("create different Scope: %v", err)
	}
}

func TestMigrateTranslationTermTableDoesNotRegisterModel(t *testing.T) {
	rs := newTestScope(t)
	if err := rs.Session().AutoMigrate(&meta.Model{}); err != nil {
		t.Fatalf("migrate Model: %v", err)
	}
	if err := migrateTranslationTermTableForTest(rs, "auth"); err != nil {
		t.Fatalf("ensure: %v", err)
	}

	var count int64
	if err := rs.Session().Model(&meta.Model{}).Where("name = ?", "TranslationTerm").Count(&count).Error; err != nil {
		t.Fatalf("count Model: %v", err)
	}
	if count != 0 {
		t.Fatalf("MVP must not register TranslationTerm Model, got count=%d", count)
	}
}

func TestRequireTranslationTermTableFailsWhenMissing(t *testing.T) {
	rs := newTestScope(t)
	err := RequireTranslationTermTable(rs, "auth")
	if err == nil || !strings.Contains(err.Error(), "auth_translation_term is missing") {
		t.Fatalf("expected missing table, got %v", err)
	}
	if rs.Session().Migrator().HasTable("auth_translation_term") {
		t.Fatal("require must not create the table")
	}
}

func TestRequireTranslationTermTableOKAfterFixtureMigrate(t *testing.T) {
	rs := newTestScope(t)
	if err := migrateTranslationTermTableForTest(rs, "auth"); err != nil {
		t.Fatalf("fixture migrate: %v", err)
	}
	if err := RequireTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("require after fixture: %v", err)
	}
}

func TestRequireTranslationTermTableGuards(t *testing.T) {
	if err := RequireTranslationTermTable(newTestScope(t), "auth-web"); err == nil || !strings.Contains(err.Error(), "invalid application name") {
		t.Fatalf("expected invalid application, got %v", err)
	}
	if err := RequireTranslationTermTable(&testScope{}, "auth"); err == nil || !strings.Contains(err.Error(), "missing runtime session") {
		t.Fatalf("expected missing session, got %v", err)
	}
	if err := RequireTranslationTermTable(nil, ""); err != nil {
		t.Fatalf("empty application should skip: %v", err)
	}

	rs := newTestScope(t)
	if err := rs.Session().Exec(`CREATE TABLE auth_translation_term (module text, lang text, scope text, src text, kind text, source text)`).Error; err != nil {
		t.Fatalf("create table: %v", err)
	}
	err := RequireTranslationTermTable(rs, "auth")
	if err == nil || !strings.Contains(err.Error(), "unique index") {
		t.Fatalf("expected missing unique index, got %v", err)
	}

	if err := rs.Session().Exec(`CREATE UNIQUE INDEX legacy_term_key ON auth_translation_term (module, lang, scope, src, kind)`).Error; err != nil {
		t.Fatalf("legacy unique: %v", err)
	}
	if err := RequireTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("equivalent unique under another name should pass: %v", err)
	}

	if err := rs.Session().Exec(`DROP INDEX legacy_term_key`).Error; err != nil {
		t.Fatalf("drop legacy: %v", err)
	}
	if err := rs.Session().Exec(`CREATE UNIQUE INDEX partial_term_key ON auth_translation_term (module, lang, scope, src, kind) WHERE source = 'override'`).Error; err != nil {
		t.Fatalf("partial unique: %v", err)
	}
	err = RequireTranslationTermTable(rs, "auth")
	if err == nil || !strings.Contains(err.Error(), "unique index") {
		t.Fatalf("partial unique must not satisfy require, got %v", err)
	}

	sqlDB, err := rs.Session().DB.DB()
	if err != nil {
		t.Fatalf("db.DB: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	err = RequireTranslationTermTable(rs, "auth")
	if err == nil {
		t.Fatal("expected require to fail on closed db")
	}

	rs2 := newTestScope(t)
	if err := migrateTranslationTermTableForTest(rs2, "auth"); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	origGet := translationTermGetIndexes
	t.Cleanup(func() { translationTermGetIndexes = origGet })
	translationTermGetIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return nil, errString("forced index list")
	}
	err = RequireTranslationTermTable(rs2, "auth")
	if err == nil || !strings.Contains(err.Error(), "inspect") {
		t.Fatalf("expected inspect wrap, got %v", err)
	}
	translationTermGetIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return []gorm.Index{nil}, nil
	}
	err = RequireTranslationTermTable(rs2, "auth")
	if err == nil || !strings.Contains(err.Error(), "unique index") {
		t.Fatalf("nil index entries must not satisfy require, got %v", err)
	}
}

func TestEnsureTranslationTermUniqueIndexGuards(t *testing.T) {
	if err := EnsureTranslationTermUniqueIndex(nil, "auth_translation_term"); err == nil || !strings.Contains(err.Error(), "database is nil") {
		t.Fatalf("nil db: %v", err)
	}
	rs := newTestScope(t)
	if err := EnsureTranslationTermUniqueIndex(rs.Session().DB, "  "); err != nil {
		t.Fatalf("empty table: %v", err)
	}
	origGet := translationTermGetIndexes
	t.Cleanup(func() { translationTermGetIndexes = origGet })
	translationTermGetIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return nil, errString("forced present")
	}
	if err := EnsureTranslationTermUniqueIndex(rs.Session().DB, "auth_translation_term"); err == nil || !strings.Contains(err.Error(), "forced present") {
		t.Fatalf("expected present error from ensure, got %v", err)
	}
	translationTermGetIndexes = origGet
	ok, err := translationTermUniqueIndexPresent(nil, "auth_translation_term")
	if err == nil || ok || !strings.Contains(err.Error(), "database is nil") {
		t.Fatalf("present nil db = (%v, %v)", ok, err)
	}

	if err := migrateTranslationTermTableForTest(rs, "auth"); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	indexName := TranslationTermUniqueIndexName("auth_translation_term")
	if err := rs.Session().Exec("DROP INDEX IF EXISTS `" + indexName + "`").Error; err != nil {
		t.Fatalf("drop canonical: %v", err)
	}
	if err := rs.Session().Exec(`CREATE UNIQUE INDEX legacy_term_key ON auth_translation_term (module, lang, scope, src, kind)`).Error; err != nil {
		t.Fatalf("legacy unique: %v", err)
	}
	if err := EnsureTranslationTermUniqueIndex(rs.Session().DB, "auth_translation_term"); err != nil {
		t.Fatalf("ensure with equivalent name: %v", err)
	}
	if rs.Session().Migrator().HasIndex("auth_translation_term", indexName) {
		t.Fatal("ensure must not create a second unique when an equivalent full key exists")
	}

	if err := rs.Session().Exec(`DROP INDEX legacy_term_key`).Error; err != nil {
		t.Fatalf("drop legacy: %v", err)
	}
	if err := rs.Session().Exec(`CREATE UNIQUE INDEX ` + indexName + ` ON auth_translation_term (module, lang, scope, src, kind) WHERE source = 'override'`).Error; err != nil {
		t.Fatalf("partial canonical: %v", err)
	}
	if err := EnsureTranslationTermUniqueIndex(rs.Session().DB, "auth_translation_term"); err == nil {
		t.Fatal("expected ensure to fail when the canonical name is a partial index")
	}
}

func TestUniqueIndexColumnsMatch(t *testing.T) {
	want := []string{"module", "lang", "scope", "src", "kind"}
	if uniqueIndexColumnsMatch([]string{"module"}, want) {
		t.Fatal("length mismatch")
	}
	if uniqueIndexColumnsMatch([]string{"module", "lang", "scope", "src", "other"}, want) {
		t.Fatal("column mismatch")
	}
	if !uniqueIndexColumnsMatch([]string{"Module", "LANG", "scope", "src", "kind"}, want) {
		t.Fatal("case-insensitive match")
	}
}

func TestIsTranslationTermTable(t *testing.T) {
	if !IsTranslationTermTable("Auth_Translation_Term") {
		t.Fatal("expected suffix match")
	}
	if IsTranslationTermTable("auth_user") {
		t.Fatal("non terminology table")
	}
}

func TestTranslationTermIndexOptionIsPartial(t *testing.T) {
	if !translationTermIndexOptionIsPartial("partial") || !translationTermIndexOptionIsPartial("WHERE source = 'override'") {
		t.Fatal("expected partial option")
	}
	if translationTermIndexOptionIsPartial("") {
		t.Fatal("empty option is not partial")
	}
	rs := newTestScope(t)
	partial, err := translationTermIndexIsPartial(rs.Session().DB, "", "idx", "")
	if err != nil || partial {
		t.Fatalf("empty names = (%v, %v)", partial, err)
	}
	partial, err = translationTermIndexIsPartial(nil, "t", "idx", "partial")
	if err != nil || !partial {
		t.Fatalf("option short-circuit = (%v, %v)", partial, err)
	}
	partial, err = translationTermIndexIsPartial(nil, "t", "idx", "")
	if err != nil || partial {
		t.Fatalf("nil db = (%v, %v)", partial, err)
	}
	partial, err = translationTermIndexIsPartial(&gorm.DB{}, "t", "idx", "")
	if err != nil || partial {
		t.Fatalf("nil dialector = (%v, %v)", partial, err)
	}

	db := rs.Session().DB
	orig := db.Dialector
	db.Dialector = namedDialector{Dialector: orig, name: "postgres"}
	_, err = translationTermIndexIsPartial(db, "auth_translation_term", "idx", "")
	db.Dialector = orig
	if err == nil {
		t.Fatal("expected postgres partial probe to fail on sqlite")
	}
	db.Dialector = namedDialector{Dialector: orig, name: "mysql"}
	partial, err = translationTermIndexIsPartial(db, "auth_translation_term", "idx", "")
	db.Dialector = orig
	if err != nil || partial {
		t.Fatalf("mysql partial probe = (%v, %v)", partial, err)
	}

	if err := rs.Session().Exec(`CREATE TABLE auth_translation_term (module text, lang text, scope text, src text, kind text)`).Error; err != nil {
		t.Fatalf("create table: %v", err)
	}
	origGet := translationTermGetIndexes
	t.Cleanup(func() { translationTermGetIndexes = origGet })
	translationTermGetIndexes = func(*gorm.DB, string) ([]gorm.Index, error) {
		return []gorm.Index{&gormmigrator.Index{
			NameValue:   "legacy_term_key",
			ColumnList:  []string{"module", "lang", "scope", "src", "kind"},
			UniqueValue: sql.NullBool{Bool: true, Valid: true},
		}}, nil
	}
	db.Dialector = namedDialector{Dialector: orig, name: "postgres"}
	_, err = translationTermUniqueIndexPresent(db, "auth_translation_term")
	db.Dialector = orig
	if err == nil {
		t.Fatal("expected partial probe error to surface from present()")
	}
}

func TestSQLiteTranslationTermIndexesTolerateExpressionAndConstraint(t *testing.T) {
	rs := newTestScope(t)
	if err := rs.Session().Exec(`CREATE TABLE auth_translation_term (
		module text, lang text, scope text, src text, kind text, source text,
		UNIQUE (module, lang, scope, src, kind)
	)`).Error; err != nil {
		t.Fatalf("create constraint table: %v", err)
	}
	if err := rs.Session().Exec(`CREATE INDEX expr_src ON auth_translation_term (lower(src))`).Error; err != nil {
		t.Fatalf("expression index: %v", err)
	}
	ok, err := translationTermUniqueIndexPresent(rs.Session().DB, "auth_translation_term")
	if err != nil || !ok {
		t.Fatalf("sqlite unique constraint must satisfy present, ok=%v err=%v", ok, err)
	}
	if err := RequireTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("require with sqlite unique constraint: %v", err)
	}

	rsExpr := newTestScope(t)
	if err := rsExpr.Session().Exec(`CREATE TABLE auth_translation_term (
		module text, lang text, scope text, src text, kind text, source text
	)`).Error; err != nil {
		t.Fatalf("create table: %v", err)
	}
	if err := rsExpr.Session().Exec(`CREATE UNIQUE INDEX expr_term_key ON auth_translation_term (module, lang, scope, src, kind, lower(src))`).Error; err != nil {
		t.Fatalf("expression unique: %v", err)
	}
	ok, err = translationTermUniqueIndexPresent(rsExpr.Session().DB, "auth_translation_term")
	if err != nil || ok {
		t.Fatalf("expression unique must not satisfy five-column key, ok=%v err=%v", ok, err)
	}

	if _, err := defaultTranslationTermGetIndexes(nil, "auth_translation_term"); err == nil || !strings.Contains(err.Error(), "database is nil") {
		t.Fatalf("nil db: %v", err)
	}
	plain := newTestScope(t)
	if err := migrateTranslationTermTableForTest(plain, "auth"); err != nil {
		t.Fatalf("plain migrate: %v", err)
	}
	db := plain.Session().DB
	orig := db.Dialector
	db.Dialector = namedDialector{Dialector: orig, name: "mysql"}
	if _, err := defaultTranslationTermGetIndexes(db, "auth_translation_term"); err != nil {
		db.Dialector = orig
		t.Fatalf("mysql fallback GetIndexes: %v", err)
	}
	db.Dialector = namedDialector{Dialector: orig, name: "postgresql"}
	if _, err := defaultTranslationTermGetIndexes(db, "auth_translation_term"); err == nil {
		db.Dialector = orig
		t.Fatal("expected postgres catalog scan to fail on sqlite")
	}
	db.Dialector = namedDialector{Dialector: orig, name: "postgres"}
	if _, err := defaultTranslationTermGetIndexes(db, "auth_translation_term"); err == nil {
		db.Dialector = orig
		t.Fatal("expected postgres catalog scan to fail on sqlite")
	}
	db.Dialector = orig
	if _, err := defaultTranslationTermGetIndexes(&gorm.DB{}, "auth_translation_term"); err == nil || !strings.Contains(err.Error(), "database is nil") {
		t.Fatalf("empty DB fallback: %v", err)
	}
	db.Dialector = nil
	if _, err := defaultTranslationTermGetIndexes(db, "auth_translation_term"); err == nil || !strings.Contains(err.Error(), "database is nil") {
		db.Dialector = orig
		t.Fatalf("nil dialector: %v", err)
	}
	db.Dialector = orig

	origList := translationTermSQLiteIndexListScan
	origInfo := translationTermSQLiteIndexInfoScan
	t.Cleanup(func() {
		translationTermSQLiteIndexListScan = origList
		translationTermSQLiteIndexInfoScan = origInfo
	})
	translationTermSQLiteIndexListScan = func(*gorm.DB, string, any) error { return errString("list") }
	if _, err := sqliteTranslationTermGetIndexes(db, "auth_translation_term"); err == nil {
		t.Fatal("expected list scan error")
	}
	translationTermSQLiteIndexListScan = func(_ *gorm.DB, _ string, dest any) error {
		rows := dest.(*[]translationTermSQLiteIndexListRow)
		*rows = []translationTermSQLiteIndexListRow{
			{Name: sql.NullString{Valid: false}, Origin: "c"},
			{Name: sql.NullString{String: "  ", Valid: true}, Origin: "c"},
			{Name: sql.NullString{String: "sqlite_autoindex_auth_translation_term_1", Valid: true}, Origin: "u", Unique: false},
		}
		return nil
	}
	translationTermSQLiteIndexInfoScan = func(*gorm.DB, string, any) error { return errString("info") }
	if _, err := sqliteTranslationTermGetIndexes(db, "auth_translation_term"); err == nil {
		t.Fatal("expected info scan error")
	}
	translationTermSQLiteIndexInfoScan = func(_ *gorm.DB, _ string, dest any) error {
		cols := dest.(*[]sql.NullString)
		*cols = []sql.NullString{
			{String: "module", Valid: true},
			{Valid: false},
		}
		return nil
	}
	out, err := sqliteTranslationTermGetIndexes(db, "auth_translation_term")
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 1 {
		t.Fatalf("expected origin-u index only, got %#v", out)
	}
	unique, okUnique := out[0].Unique()
	if !okUnique || !unique {
		t.Fatal("origin u must count as unique")
	}
	if cols := out[0].Columns(); len(cols) != 2 || cols[1] != "" {
		t.Fatalf("expression column must be retained, got %#v", cols)
	}
}

func TestPostgresTranslationTermIndexesIncludeConstraints(t *testing.T) {
	origScan := translationTermPostgresIndexScan
	t.Cleanup(func() { translationTermPostgresIndexScan = origScan })

	rs := newTestScope(t)
	if err := origScan(rs.Session().DB, "auth_translation_term", &[]translationTermPostgresIndexRow{}); err == nil {
		t.Fatal("expected default postgres catalog scan to fail on sqlite")
	}
	if out, err := postgresTranslationTermGetIndexes(rs.Session().DB, "  "); err != nil || len(out) != 0 {
		t.Fatalf("empty table: %#v %v", out, err)
	}
	translationTermPostgresIndexScan = func(*gorm.DB, string, any) error { return errString("pg scan") }
	if _, err := postgresTranslationTermGetIndexes(rs.Session().DB, "auth_translation_term"); err == nil {
		t.Fatal("expected postgres scan error")
	}
	translationTermPostgresIndexScan = func(_ *gorm.DB, _ string, dest any) error {
		rows := dest.(*[]translationTermPostgresIndexRow)
		*rows = []translationTermPostgresIndexRow{
			{IndexName: "", ColumnName: sql.NullString{String: "skip", Valid: true}},
			{IndexName: "uq_auth_translation_term_key", IsUnique: true, ColumnName: sql.NullString{String: "module", Valid: true}, ColumnOrd: 1},
			{IndexName: "uq_auth_translation_term_key", IsUnique: false, IsPrimary: true, ColumnName: sql.NullString{String: "lang", Valid: true}, ColumnOrd: 2},
			{IndexName: "uq_auth_translation_term_key", IsPartial: true, ColumnName: sql.NullString{Valid: false}, ColumnOrd: 3},
			{IndexName: "auth_translation_term_pkey", IsPrimary: true, ColumnName: sql.NullString{String: "id", Valid: true}, ColumnOrd: 1},
		}
		return nil
	}
	out, err := postgresTranslationTermGetIndexes(rs.Session().DB, "auth_translation_term")
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 2 {
		t.Fatalf("indexes = %#v", out)
	}
	byName := map[string]gorm.Index{}
	for _, idx := range out {
		byName[idx.Name()] = idx
	}
	unique, ok := byName["uq_auth_translation_term_key"].Unique()
	if !ok || !unique {
		t.Fatal("constraint-backed unique must be visible")
	}
	if !translationTermIndexOptionIsPartial(byName["uq_auth_translation_term_key"].Option()) {
		t.Fatal("partial flag must be preserved")
	}
	cols := byName["uq_auth_translation_term_key"].Columns()
	if len(cols) != 3 || cols[2] != "" {
		t.Fatalf("expression column must stay in the key, got %#v", cols)
	}
	pk, pkOK := byName["auth_translation_term_pkey"].PrimaryKey()
	uniquePK, uniquePKOK := byName["auth_translation_term_pkey"].Unique()
	if !pkOK || !pk || !uniquePKOK || !uniquePK {
		t.Fatal("primary key must be unique")
	}

	translationTermPostgresIndexScan = origScan
	pg := openTranslationTermPostgres(t)
	table := fmt.Sprintf("term_constraint_%d", os.Getpid())
	_ = pg.Exec("DROP TABLE IF EXISTS " + table)
	if err := pg.Exec(`CREATE TABLE ` + table + ` (
		module text, lang text, scope text, src text, kind text,
		CONSTRAINT ` + table + `_key UNIQUE (module, lang, scope, src, kind)
	)`).Error; err != nil {
		t.Fatalf("create postgres constraint table: %v", err)
	}
	t.Cleanup(func() { _ = pg.Exec("DROP TABLE IF EXISTS " + table) })
	ok, err = translationTermUniqueIndexPresent(pg, table)
	if err != nil || !ok {
		t.Fatalf("postgres unique constraint must satisfy present, ok=%v err=%v", ok, err)
	}
	if err := EnsureTranslationTermUniqueIndex(pg, table); err != nil {
		t.Fatalf("ensure must accept existing constraint name: %v", err)
	}
}

func openTranslationTermPostgres(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := strings.TrimSpace(os.Getenv("CHOYSUM_SCHEMA_TEST_POSTGRES_DSN"))
	if dsn == "" {
		userName := "postgres"
		if u, err := user.Current(); err == nil && strings.TrimSpace(u.Username) != "" {
			userName = u.Username
		}
		dsn = fmt.Sprintf("postgres://%s@localhost:5432/postgres?sslmode=disable", userName)
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Skipf("postgres unavailable: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Skipf("postgres unavailable: %v", err)
	}
	if err := sqlDB.Ping(); err != nil {
		t.Skipf("postgres unavailable: %v", err)
	}
	return db
}

type errString string

func (e errString) Error() string { return string(e) }

type namedDialector struct {
	gorm.Dialector
	name string
}

func (d namedDialector) Name() string { return d.name }
