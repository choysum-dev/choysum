// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package i18nimport

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"

	i18nmodels "github.com/choysum-dev/choysum/internal/i18n/models"
	"github.com/choysum-dev/choysum/internal/i18n/store"
	"github.com/choysum-dev/choysum/internal/i18n/termfixture"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/leonelquinteros/gotext"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func newInternalTestScope(t *testing.T) *hookScope {
	t.Helper()
	rs, _ := newInternalTestScopeClosable(t)
	return rs
}

func newInternalTestScopeClosable(t *testing.T) (*hookScope, func()) {
	t.Helper()
	dir := t.TempDir()
	db, err := gorm.Open(sqlite.Open(filepath.Join(dir, "import-guards.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("db.DB: %v", err)
	}
	var once sync.Once
	closeDB := func() { once.Do(func() { _ = sqlDB.Close() }) }
	t.Cleanup(closeDB)
	return &hookScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}, closeDB
}

func TestUpsertPackagedTermsEmptyArgsNoOp(t *testing.T) {
	stats, err := UpsertPackagedTerms(nil, nil, "", "auth", "zh_CN", nil)
	if err != nil {
		t.Fatalf("empty application: %v", err)
	}
	if stats.Upserted != 0 {
		t.Fatalf("stats=%+v", stats)
	}
	stats, err = UpsertPackagedTerms(nil, nil, "auth", "  ", "zh_CN", nil)
	if err != nil {
		t.Fatalf("empty module: %v", err)
	}
	if stats.Lang != "zh_CN" {
		t.Fatalf("lang should still be set: %+v", stats)
	}
	stats, err = UpsertPackagedTerms(nil, nil, "auth", "auth", "", nil)
	if err != nil {
		t.Fatalf("empty lang: %v", err)
	}
	if stats.Lang != "" {
		t.Fatalf("trimmed empty lang: %+v", stats)
	}
}

func TestMsgstrValueNilGuards(t *testing.T) {
	if got := msgstrValue(nil); got != "" {
		t.Fatalf("nil translation = %q", got)
	}
	tr := &gotext.Translation{}
	if got := msgstrValue(tr); got != "" {
		t.Fatalf("nil Trs = %q", got)
	}
}

func TestKindIndexFromPOParseFailure(t *testing.T) {
	out := kindIndexFromPO([]byte("msgid \"x\"\n@@@\n"))
	if len(out) != 0 {
		t.Fatalf("parse failure should yield empty index: %#v", out)
	}
}

func TestImportModuleI18nDirSkipsDirsAndDotPo(t *testing.T) {
	rs := newInternalTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatal(err)
	}
	reg := store.NewRegistry(rs)
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(filepath.Join(i18nDir, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "notes.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	// Basename ".po" → lang "" after TrimSuffix; must be skipped.
	if err := os.WriteFile(filepath.Join(i18nDir, ".po"), []byte(`msgctxt "a@t"
msgid "Skip"
msgstr "x"
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(`msgctxt "a@t"
msgid "Hello"
msgstr "你好"
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := ImportModuleI18nDir(rs, reg, "auth", "auth", root); err != nil {
		t.Fatalf("ImportModuleI18nDir: %v", err)
	}
	var count int64
	if err := rs.Session().Table("auth_translation_term").Count(&count).Error; err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("expected only zh_CN.po imported, count=%d", count)
	}
}

func TestImportModuleI18nDirUnreadablePo(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("chmod denial not reliable here")
	}
	rs := newInternalTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatal(err)
	}
	reg := store.NewRegistry(rs)
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	poPath := filepath.Join(i18nDir, "zh_CN.po")
	if err := os.WriteFile(poPath, []byte(`msgctxt "a@t"
msgid "Hello"
msgstr "你好"
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(poPath, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(poPath, 0o644) })
	if _, readErr := os.ReadFile(poPath); readErr == nil {
		t.Skip("filesystem ignores mode 000")
	}
	if err := ImportModuleI18nDir(rs, reg, "auth", "auth", root); err == nil || !(errors.Is(err, fs.ErrPermission) || strings.Contains(err.Error(), "zh_CN.po")) {
		t.Fatalf("unreadable po: %v", err)
	}
}

func TestImportModuleI18nDirUpsertError(t *testing.T) {
	rs, closeDB := newInternalTestScopeClosable(t)
	reg := store.NewRegistry(rs)
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(`msgctxt "a@t"
msgid "Hello"
msgstr "你好"
`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatalf("fixture migrate: %v", err)
	}
	closeDB()
	err := ImportModuleI18nDir(rs, reg, "auth", "auth", root)
	if err == nil || !strings.Contains(err.Error(), "zh_CN.po") {
		t.Fatalf("upsert error wrap: %v", err)
	}
}

func TestUpsertPackagedTermsNilLoggerAndCommentUpdate(t *testing.T) {
	rs := newInternalTestScope(t)
	rs.logger = nil
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatal(err)
	}
	table := "auth_translation_term"
	if err := rs.Session().Table(table).Create(&i18nmodels.TranslationTerm{
		Application: "auth",
		Module:      "auth",
		Lang:        "zh_CN",
		Scope:       "web/a@keep",
		Src:         "Keep",
		Value:       "旧",
		Kind:        i18nmodels.KindLiteral,
		Source:      i18nmodels.SourcePackaged,
	}).Error; err != nil {
		t.Fatal(err)
	}
	poText := []byte(`
msgid "NoCtxt"
msgstr "x"

#: web/a.ts:1
msgctxt "web/a@keep"
msgid "Keep"
msgstr "新"
`)
	stats, err := UpsertPackagedTerms(rs, nil, "auth", "auth", "zh_CN", poText)
	if err != nil {
		t.Fatalf("UpsertPackagedTerms: %v", err)
	}
	if stats.RejectedNoCtxt < 1 || stats.Upserted != 1 {
		t.Fatalf("stats=%+v", stats)
	}
	var row i18nmodels.TranslationTerm
	if err := rs.Session().Table(table).Where("src = ?", "Keep").Take(&row).Error; err != nil {
		t.Fatal(err)
	}
	if row.Value != "新" || row.Comments == "" {
		t.Fatalf("updated row=%+v", row)
	}
}

func TestPurgeRetiredS7TermsRecordsAffectedLangs(t *testing.T) {
	rs := newInternalTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatal(err)
	}
	table := i18nmodels.TranslationTermTableName("auth")
	rows := []i18nmodels.TranslationTerm{
		{
			Application: "auth",
			Module:      "auth",
			Lang:        "zh_CN",
			Scope:       "a@t",
			Src:         "Hello",
			Value:       "你好",
			Kind:        "field_label",
			Source:      i18nmodels.SourcePackaged,
		},
		{
			Application: "auth",
			Module:      "auth",
			Lang:        "   ",
			Scope:       "a@blank",
			Src:         "BlankLang",
			Value:       "x",
			Kind:        "menu",
			Source:      i18nmodels.SourcePackaged,
		},
	}
	for i := range rows {
		if err := rs.Session().Table(table).Create(&rows[i]).Error; err != nil {
			t.Fatal(err)
		}
	}
	affected, purged, err := purgeRetiredS7Terms(rs.Session(), table, "auth")
	if err != nil {
		t.Fatalf("purge: %v", err)
	}
	if purged < 2 {
		t.Fatalf("purged=%d", purged)
	}
	if _, ok := affected["zh_CN"]; !ok {
		t.Fatalf("affected=%#v", affected)
	}
	// Whitespace-only langs are purged from the table but omitted from the affected map.
	if _, ok := affected[""]; ok {
		t.Fatalf("blank lang must not appear in affected map: %#v", affected)
	}
	var remaining int64
	if err := rs.Session().Table(table).Where("module = ?", "auth").Count(&remaining).Error; err != nil {
		t.Fatal(err)
	}
	if remaining != 0 {
		t.Fatalf("retired kinds should be deleted, remaining=%d", remaining)
	}
}
