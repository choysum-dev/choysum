// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package store_test

import (
	"context"
	"io"
	"log/slog"
	"path/filepath"
	"testing"

	i18nmodels "github.com/choysum-dev/choysum/internal/i18n/models"
	"github.com/choysum-dev/choysum/internal/i18n/store"
	"github.com/choysum-dev/choysum/internal/i18n/termfixture"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/meta"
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
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "store.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	return &testScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
}

func TestTermStoreWarmLookupInvalidate(t *testing.T) {
	rs := newTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	table := rs.Session().Table("auth_translation_term")
	if err := table.Create(&i18nmodels.TranslationTerm{
		Application: "auth",
		Module:      "auth",
		Lang:        "zh_CN",
		Scope:       "web/pages/Login@title",
		Src:         "Sign in",
		Value:       "登录",
		Kind:        i18nmodels.KindLiteral,
		Source:      i18nmodels.SourcePackaged,
	}).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}

	ts := store.NewTermStore(rs, "auth")
	if err := ts.WarmLanguage("zh_CN"); err != nil {
		t.Fatalf("warm: %v", err)
	}
	val, ok := ts.Lookup("auth", "zh_CN", "web/pages/Login@title", "Sign in", "")
	if !ok || val != "登录" {
		t.Fatalf("Lookup = %q ok=%v", val, ok)
	}
	hash := ts.TermHash("zh_CN")
	if hash == "" {
		t.Fatal("expected non-empty termHash after warm")
	}

	ts.InvalidateModule("auth")
	if _, ok := ts.Lookup("auth", "zh_CN", "web/pages/Login@title", "Sign in", ""); ok {
		t.Fatal("expected miss after InvalidateModule")
	}
	if ts.TermHash("zh_CN") == hash {
		t.Fatal("expected termHash bump after InvalidateModule")
	}

	ts.EvictLanguage("zh_CN")
	if ts.TermHash("zh_CN") != "" {
		t.Fatal("expected empty hash after EvictLanguage")
	}
	// Lookup is memory-only; evicted langs stay cold until WarmLanguage.
	if _, ok := ts.Lookup("auth", "zh_CN", "web/pages/Login@title", "Sign in", ""); ok {
		t.Fatal("Lookup must not sync-reload after EvictLanguage")
	}
	if err := ts.WarmLanguage("zh_CN"); err != nil {
		t.Fatalf("rewarm: %v", err)
	}
	val, ok = ts.Lookup("auth", "zh_CN", "web/pages/Login@title", "Sign in", "")
	if !ok || val != "登录" {
		t.Fatalf("Lookup after rewarm = %q ok=%v", val, ok)
	}
}

func TestTermStoreLookupMissesWithoutWarm(t *testing.T) {
	ts := store.NewTermStore(nil, "auth")
	if _, ok := ts.Lookup("auth", "", "a", "x", ""); ok {
		t.Fatal("empty lang must miss")
	}
	if _, ok := ts.Lookup("auth", "zh_CN", "a", "x", ""); ok {
		t.Fatal("unwarmed lang must miss without sync DB")
	}

	// DB-backed store with a seeded row must still miss when never warmed
	// (guards against reintroducing sync warm on Lookup).
	rs := newTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	if err := rs.Session().Table("auth_translation_term").Create(&i18nmodels.TranslationTerm{
		Application: "auth", Module: "auth", Lang: "zh_CN",
		Scope: "a@b", Src: "Hello", Value: "你好",
		Kind: i18nmodels.KindLiteral, Source: i18nmodels.SourcePackaged,
	}).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}
	dbTS := store.NewTermStore(rs, "auth")
	if _, ok := dbTS.Lookup("auth", "zh_CN", "a@b", "Hello", ""); ok {
		t.Fatal("DB-backed Lookup must miss without WarmLanguage")
	}
}

func TestTermStoreLookupConcurrentAfterWarm(t *testing.T) {
	rs := newTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	if err := rs.Session().Table("auth_translation_term").Create(&i18nmodels.TranslationTerm{
		Application: "auth",
		Module:      "auth",
		Lang:        "zh_CN",
		Scope:       "a@b",
		Src:         "Hello",
		Value:       "你好",
		Kind:        i18nmodels.KindLiteral,
		Source:      i18nmodels.SourcePackaged,
	}).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}
	ts := store.NewTermStore(rs, "auth")
	if err := ts.WarmLanguage("zh_CN"); err != nil {
		t.Fatalf("warm: %v", err)
	}
	done := make(chan string, 8)
	for i := 0; i < 8; i++ {
		go func() {
			val, ok := ts.Lookup("auth", "zh_CN", "a@b", "Hello", "")
			if !ok {
				done <- ""
				return
			}
			done <- val
		}()
	}
	for i := 0; i < 8; i++ {
		if got := <-done; got != "你好" {
			t.Fatalf("concurrent Lookup = %q", got)
		}
	}
}

func TestTermStoreLookupDoesNotReloadAfterInvalidate(t *testing.T) {
	rs := newTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	if err := rs.Session().Table("auth_translation_term").Create(&i18nmodels.TranslationTerm{
		Application: "auth",
		Module:      "auth",
		Lang:        "zh_CN",
		Scope:       "a@b",
		Src:         "Hello",
		Value:       "你好",
		Kind:        i18nmodels.KindLiteral,
		Source:      i18nmodels.SourcePackaged,
	}).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}

	ts := store.NewTermStore(rs, "auth")
	if err := ts.WarmLanguage("zh_CN"); err != nil {
		t.Fatalf("warm: %v", err)
	}
	if val, ok := ts.Lookup("auth", "zh_CN", "a@b", "Hello", ""); !ok || val != "你好" {
		t.Fatalf("Lookup = %q ok=%v", val, ok)
	}
	ts.InvalidateModule("auth")
	if _, ok := ts.Lookup("auth", "zh_CN", "a@b", "Hello", ""); ok {
		t.Fatal("InvalidateModule must keep lang warmed and not silently reload from DB")
	}
}

func TestRegistryLookupViaModuleMapping(t *testing.T) {
	rs := newTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	if err := rs.Session().Table("auth_translation_term").Create(&i18nmodels.TranslationTerm{
		Application: "auth",
		Module:      "auth",
		Lang:        "zh_CN",
		Scope:       "a@b",
		Src:         "Hello",
		Value:       "你好",
		Kind:        i18nmodels.KindLiteral,
		Source:      i18nmodels.SourcePackaged,
	}).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}

	reg := store.NewRegistry(rs)
	reg.RememberModuleApplication("auth", "auth")
	if err := reg.StoreFor("auth").WarmLanguage("zh_CN"); err != nil {
		t.Fatalf("warm: %v", err)
	}
	val, ok := reg.Lookup("auth", "zh_CN", "a@b", "Hello", "")
	if !ok || val != "你好" {
		t.Fatalf("Registry.Lookup = %q ok=%v", val, ok)
	}
}

func TestRegistryLookupFrameworkModuleInCoreStore(t *testing.T) {
	rs := newTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "core"); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	if err := rs.Session().Table("core_translation_term").Create(&i18nmodels.TranslationTerm{
		Application: "core",
		Module:      "core",
		Lang:        "zh_CN",
		Scope:       "service/a@m",
		Src:         "Denied",
		Value:       "拒绝",
		Kind:        i18nmodels.KindLiteral,
		Source:      i18nmodels.SourcePackaged,
	}).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}

	reg := store.NewRegistry(rs)
	reg.RememberModuleApplication("core", "core")
	if err := reg.StoreFor("core").WarmLanguage("zh_CN"); err != nil {
		t.Fatalf("warm: %v", err)
	}
	val, ok := reg.Lookup("core", "zh_CN", "service/a@m", "Denied", "")
	if !ok || val != "拒绝" {
		t.Fatalf("framework Lookup = %q ok=%v", val, ok)
	}
}

func TestTermStoreExplicitKindLookup(t *testing.T) {
	rs := newTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	table := rs.Session().Table("auth_translation_term")
	rows := []i18nmodels.TranslationTerm{
		{
			Application: "auth", Module: "auth", Lang: "zh_CN",
			Scope: "web/menu/menus.ts@base.menu.company", Src: "Company Management", Value: "公司管理",
			Kind: "custom_title", Source: i18nmodels.SourcePackaged,
		},
		{
			Application: "auth", Module: "auth", Lang: "zh_CN",
			Scope: "web/pages/Login@title", Src: "Sign in", Value: "登录",
			Kind: i18nmodels.KindLiteral, Source: i18nmodels.SourcePackaged,
		},
		{
			Application: "auth", Module: "auth", Lang: "zh_CN",
			Scope: "web/pages/Login@title", Src: "Sign in", Value: "登录字段",
			Kind: "custom_label", Source: i18nmodels.SourcePackaged,
		},
	}
	for i := range rows {
		if err := table.Create(&rows[i]).Error; err != nil {
			t.Fatalf("seed %d: %v", i, err)
		}
	}

	ts := store.NewTermStore(rs, "auth")
	if err := ts.WarmLanguage("zh_CN"); err != nil {
		t.Fatalf("warm: %v", err)
	}

	titleVal, ok := ts.Lookup("auth", "zh_CN", "web/menu/menus.ts@base.menu.company", "Company Management", "custom_title")
	if !ok || titleVal != "公司管理" {
		t.Fatalf("custom kind Lookup = %q ok=%v", titleVal, ok)
	}
	fieldVal, ok := ts.Lookup("auth", "zh_CN", "web/pages/Login@title", "Sign in", "custom_label")
	if !ok || fieldVal != "登录字段" {
		t.Fatalf("custom label Lookup = %q ok=%v", fieldVal, ok)
	}
	litVal, ok := ts.Lookup("auth", "zh_CN", "web/pages/Login@title", "Sign in", "")
	if !ok || litVal != "登录" {
		t.Fatalf("literal Lookup = %q ok=%v", litVal, ok)
	}
}

func TestEmptyTermHashAndApplication(t *testing.T) {
	rs := newTestScope(t)
	ts := store.NewTermStore(rs, "auth")
	if ts.Application() != "auth" {
		t.Fatalf("Application = %q", ts.Application())
	}
	hash := store.EmptyTermHash()
	if hash == "" || hash != store.EmptyTermHash() {
		t.Fatalf("EmptyTermHash unstable: %q", hash)
	}
	store.ResetSharedRegistryForTests()
	reg := store.RegistryFor(rs)
	if reg == nil {
		t.Fatal("RegistryFor nil")
	}
	if _, ok := reg.ApplicationForModule(""); ok {
		t.Fatal("empty module should miss")
	}
}

func TestWarmCoreStoreAndEmptyLangNoop(t *testing.T) {
	rs := newTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "core"); err != nil {
		t.Fatal(err)
	}
	core := store.NewTermStore(rs, "core")
	if err := core.WarmLanguage("zh_CN"); err != nil {
		t.Fatal(err)
	}
	if core.TermHash("zh_CN") == "" {
		t.Fatal("expected empty hash after warm with empty table")
	}
	if err := store.NewTermStore(rs, "auth").WarmLanguage(""); err != nil {
		t.Fatal(err)
	}
}

func TestRegistryApplicationForModuleMemoryOnly(t *testing.T) {
	rs := newTestScope(t)
	if err := rs.Session().AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := rs.Session().Create(&meta.Module{
		Name: "auth", ApplicationStr: "auth", Status: meta.Installed,
	}).Error; err != nil {
		t.Fatal(err)
	}

	reg := store.NewRegistry(rs)
	// DB row alone must not populate Lookup's module→app map.
	if _, ok := reg.ApplicationForModule("auth"); ok {
		t.Fatal("ApplicationForModule must miss before Remember/Warm")
	}
	reg.RememberModuleApplication("auth", "auth")
	app, ok := reg.ApplicationForModule("auth")
	if !ok || app != "auth" {
		t.Fatalf("ApplicationForModule auth = %q ok=%v", app, ok)
	}
	app2, ok := reg.ApplicationForModule("auth")
	if !ok || app2 != "auth" {
		t.Fatalf("cached = %q ok=%v", app2, ok)
	}
	if _, ok := reg.ApplicationForModule("missing"); ok {
		t.Fatal("missing module")
	}

	nilReg := store.NewRegistry(nil)
	if _, ok := nilReg.ApplicationForModule("auth"); ok {
		t.Fatal("nil registry cache should miss")
	}
	reg.RememberModuleApplication("", "x")
	reg.RememberModuleApplication("m", "")
}

func TestRegistryLookupCoreMissWithoutWarm(t *testing.T) {
	rs := newTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "core"); err != nil {
		t.Fatal(err)
	}
	reg := store.NewRegistry(rs)
	reg.RememberModuleApplication("core", "core")
	if _, ok := reg.Lookup("core", "zh_CN", "a", "x", ""); ok {
		t.Fatal("unexpected hit without warm")
	}
}

func TestTermStoreWarmMissingTableAndBumpInvalidate(t *testing.T) {
	rs := newTestScope(t)
	ts := store.NewTermStore(rs, "auth")
	if err := ts.WarmLanguage("zh_CN"); err != nil {
		t.Fatal(err)
	}
	if ts.TermHash("zh_CN") == "" {
		t.Fatal("expected emptyTermHash after warm without table")
	}

	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatal(err)
	}
	if err := rs.Session().Table("auth_translation_term").Create(&i18nmodels.TranslationTerm{
		Application: "auth", Module: "auth", Lang: "zh_CN",
		Scope: "a@t", Src: "Hello", Value: "你好",
		Kind: i18nmodels.KindLiteral, Source: i18nmodels.SourcePackaged,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := ts.WarmLanguage("zh_CN"); err != nil {
		t.Fatal(err)
	}
	val, ok := ts.Lookup("auth", "zh_CN", "a@t", "Hello", "")
	if !ok || val != "你好" {
		t.Fatalf("lookup=%q ok=%v", val, ok)
	}
	hash := ts.TermHash("zh_CN")
	bumped := ts.BumpTermHash("zh_CN")
	if bumped == "" || bumped == hash {
		t.Fatalf("BumpTermHash = %q, previous %q", bumped, hash)
	}
	ts.InvalidateModule("auth")
	if _, ok := ts.Lookup("auth", "zh_CN", "a@t", "Hello", ""); ok {
		t.Fatal("expected miss after InvalidateModule")
	}
	if ts.TermHash("zh_CN") == bumped {
		t.Fatal("expected hash change after InvalidateModule")
	}
}
