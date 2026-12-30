// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package store

import (
	"context"
	"fmt"
	"io"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"

	i18nmodels "github.com/choysum-dev/choysum/internal/i18n/models"
	"github.com/choysum-dev/choysum/internal/i18n/termfixture"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestWarmLanguageEarlyExitNilSession(t *testing.T) {
	rs := &raceTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: nil,
	}
	ts := NewTermStore(rs, "auth")
	if err := ts.warmLanguage(context.Background(), "zh_CN"); err != nil {
		t.Fatalf("nil session warm: %v", err)
	}
}

func TestWarmLanguageFindError(t *testing.T) {
	rs := &raceTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: mustOpenSQLite(t)},
	}
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	prev := warmListTermsFn
	t.Cleanup(func() { warmListTermsFn = prev })
	warmListTermsFn = func(_ *scope.Session, tableName, lang string) ([]i18nmodels.TranslationTerm, error) {
		return nil, fmt.Errorf("list boom")
	}

	ts := NewTermStore(rs, "auth")
	err := ts.WarmLanguage("zh_CN")
	if err == nil || !strings.Contains(err.Error(), "warm auth_translation_term") {
		t.Fatalf("WarmLanguage error = %v", err)
	}
}

func mustOpenSQLite(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "warm.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	return db
}

func TestLookupMissesOnKindAndSrc(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "lookup.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	rs := &raceTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	if err := rs.Session().Table("auth_translation_term").Create(&i18nmodels.TranslationTerm{
		Application: "auth",
		Module:      "auth",
		Lang:        "zh_CN",
		Scope:       "web/a@t",
		Src:         "Hello",
		Value:       "你好",
		Kind:        i18nmodels.KindLiteral,
		Source:      i18nmodels.SourcePackaged,
	}).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}
	ts := NewTermStore(rs, "auth")
	if err := ts.WarmLanguage("zh_CN"); err != nil {
		t.Fatalf("warm: %v", err)
	}
	if _, ok := ts.Lookup("auth", "zh_CN", "web/missing@t", "Hello", ""); ok {
		t.Fatal("wrong scope must miss")
	}
	if _, ok := ts.Lookup("auth", "zh_CN", "web/a@t", "Hello", "custom_title"); ok {
		t.Fatal("wrong kind must miss")
	}
	if _, ok := ts.Lookup("auth", "zh_CN", "web/a@t", "Missing", ""); ok {
		t.Fatal("wrong src must miss")
	}
}

func TestComputeTermHashTieBreaksAndDefaultSource(t *testing.T) {
	rows := []i18nmodels.TranslationTerm{
		{Module: "z-mod", Scope: "s", Src: "x", Value: "v", Kind: i18nmodels.KindLiteral},
		{Module: "a-mod", Scope: "s", Src: "x", Value: "v1", Kind: i18nmodels.KindLiteral, Source: i18nmodels.SourceOverride},
		{Module: "m", Scope: "s", Src: "x", Value: "v1", Kind: i18nmodels.KindLiteral, Source: i18nmodels.SourceOverride},
		{Module: "m", Scope: "s", Src: "x", Value: "v2", Kind: i18nmodels.KindLiteral, Source: ""},
		{Module: "m", Scope: "s", Src: "x", Value: "v2", Kind: i18nmodels.KindLiteral, Source: i18nmodels.SourcePackaged},
	}
	hash := computeTermHash(rows)
	if hash == "" || hash == emptyTermHash() {
		t.Fatalf("hash = %q", hash)
	}
}
