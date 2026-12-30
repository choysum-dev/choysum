// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package store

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

type raceTestScope struct {
	ctx     context.Context
	logger  *slog.Logger
	session *scope.Session
}

func (s *raceTestScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *raceTestScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(s)
}
func (s *raceTestScope) Session() *scope.Session { return s.session }
func (s *raceTestScope) WithContext(ctx context.Context) scope.Scope {
	if ctx == nil {
		ctx = s.ctx
	}
	return &raceTestScope{ctx: ctx, logger: s.logger, session: s.session}
}
func (s *raceTestScope) Context() context.Context {
	if s.ctx != nil {
		return s.ctx
	}
	return context.Background()
}
func (s *raceTestScope) Logger() *slog.Logger { return s.logger }

func TestWarmLanguageRetriesAfterConcurrentOverride(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "race.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	rs := &raceTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	table := rs.Session().Table("auth_translation_term")
	for _, row := range []i18nmodels.TranslationTerm{
		{
			Application: "auth", Module: "auth", Lang: "zh_CN",
			Scope: "web/a@t", Src: "Hello", Value: "你好",
			Kind: i18nmodels.KindLiteral, Source: i18nmodels.SourcePackaged,
		},
		{
			Application: "auth", Module: "auth", Lang: "zh_CN",
			Scope: "web/a@t", Src: "Bye", Value: "再见",
			Kind: i18nmodels.KindLiteral, Source: i18nmodels.SourcePackaged,
		},
	} {
		if err := table.Create(&row).Error; err != nil {
			t.Fatalf("seed: %v", err)
		}
	}

	ts := NewTermStore(rs, "auth")
	if err := ts.WarmLanguage("zh_CN"); err != nil {
		t.Fatalf("warm: %v", err)
	}

	// Inject a concurrent DB update + Invalidate after WarmLanguage has read the
	// snapshot but before it installs the cache. WarmLanguage must retry and reload.
	prev := warmAfterLoadHook
	t.Cleanup(func() { warmAfterLoadHook = prev })
	var injected bool
	warmAfterLoadHook = func(lang string) {
		if lang != "zh_CN" || injected {
			return
		}
		injected = true
		if err := rs.Session().Table("auth_translation_term").
			Where("module = ? AND lang = ? AND scope = ? AND src = ?", "auth", "zh_CN", "web/a@t", "Hello").
			Update("value", "您好").Error; err != nil {
			t.Errorf("update during warm: %v", err)
			return
		}
		ts.InvalidateModule("auth")
	}

	if err := ts.WarmLanguage("zh_CN"); err != nil {
		t.Fatalf("warm with barrier: %v", err)
	}
	got, ok := ts.Lookup("auth", "zh_CN", "web/a@t", "Hello", "")
	if !ok || got != "您好" {
		t.Fatalf("Lookup Hello = %q ok=%v, want override after retry", got, ok)
	}
	gotBye, okBye := ts.Lookup("auth", "zh_CN", "web/a@t", "Bye", "")
	if !okBye || gotBye != "再见" {
		t.Fatalf("Lookup Bye = %q ok=%v, want sibling key retained after retry", gotBye, okBye)
	}
}

func TestWarmLanguageErrorsAfterExhaustedRetries(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "race.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	rs := &raceTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	if err := rs.Session().Table("auth_translation_term").Create(&i18nmodels.TranslationTerm{
		Application: "auth", Module: "auth", Lang: "zh_CN",
		Scope: "web/a@t", Src: "Hello", Value: "你好",
		Kind: i18nmodels.KindLiteral, Source: i18nmodels.SourcePackaged,
	}).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}

	ts := NewTermStore(rs, "auth")
	prev := warmAfterLoadHook
	t.Cleanup(func() { warmAfterLoadHook = prev })
	warmAfterLoadHook = func(lang string) {
		ts.mu.Lock()
		ts.warmEpoch[lang]++
		ts.mu.Unlock()
	}

	err = ts.WarmLanguage("zh_CN")
	if err == nil || !strings.Contains(err.Error(), "failed after") {
		t.Fatalf("WarmLanguage error = %v, want exhausted retries", err)
	}
}

func TestWarmLanguageNilCtxAndSessionForEdges(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "nil-ctx.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	rs := &raceTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	ts := NewTermStore(rs, "auth")
	if err := ts.warmLanguage(nil, "zh_CN"); err != nil {
		t.Fatalf("nil ctx warmLanguage: %v", err)
	}
	if (*TermStore)(nil).sessionFor(context.Background()) != nil {
		t.Fatal("nil TermStore sessionFor must be nil")
	}
	if NewTermStore(nil, "auth").sessionFor(context.Background()) != nil {
		t.Fatal("nil runtimeScope sessionFor must be nil")
	}
	if ts.sessionFor(nil) == nil {
		t.Fatal("sessionFor(nil) must use runtimeScope.Session()")
	}
}

func TestWarmLanguageKeepsFailedWarmUncached(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "retry.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	rs := &raceTestScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	ts := NewTermStore(rs, "auth")
	prev := warmAfterLoadHook
	t.Cleanup(func() { warmAfterLoadHook = prev })
	warmAfterLoadHook = func(lang string) {
		ts.mu.Lock()
		ts.warmEpoch[lang]++
		ts.mu.Unlock()
	}

	if err := ts.WarmLanguage("zh_CN"); err == nil {
		t.Fatal("expected WarmLanguage to fail after exhausted retries")
	}
	if _, warmed := ts.cache["zh_CN"]; warmed {
		t.Fatal("failed warm must not install a permanent empty cache")
	}
	if _, ok := ts.Lookup("auth", "zh_CN", "a", "x", ""); ok {
		t.Fatal("Lookup must miss when warm failed")
	}
}

func TestWarmAfterLoadHookForTests_andBumpEpoch(t *testing.T) {
	t.Parallel()
	prev := WarmAfterLoadHookForTests()
	t.Cleanup(func() { SetWarmAfterLoadHookForTests(prev) })

	called := ""
	SetWarmAfterLoadHookForTests(func(lang string) { called = lang })
	if WarmAfterLoadHookForTests() == nil {
		t.Fatal("hook not set")
	}
	WarmAfterLoadHookForTests()("zh_CN")
	if called != "zh_CN" {
		t.Fatalf("called=%q", called)
	}
	SetWarmAfterLoadHookForTests(nil)
	if WarmAfterLoadHookForTests() != nil {
		t.Fatal("hook not cleared")
	}

	s := &TermStore{warmEpoch: map[string]uint64{}}
	s.TestBumpWarmEpoch("en_US")
	if s.warmEpoch["en_US"] != 1 {
		t.Fatalf("epoch=%v", s.warmEpoch)
	}
}
