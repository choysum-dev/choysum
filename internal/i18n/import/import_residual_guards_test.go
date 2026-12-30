// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package i18nimport

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	i18nmodels "github.com/choysum-dev/choysum/internal/i18n/models"
	"github.com/choysum-dev/choysum/internal/i18n/store"
	"github.com/choysum-dev/choysum/internal/i18n/termfixture"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/leonelquinteros/gotext"
)

type nilTxSessionScope struct {
	hookScope
}

func (s *nilTxSessionScope) Session() *scope.Session { return nil }

type nilTxTransactor struct {
	inner *hookScope
}

func (t nilTxTransactor) Do(ctx context.Context, opts scope.TransactionOptions, fn scope.TxFunc) error {
	return t.Required(ctx, fn)
}

func (t nilTxTransactor) Required(ctx context.Context, fn scope.TxFunc) error {
	return fn(&nilTxSessionScope{hookScope: *t.inner}, nil)
}

func (t nilTxTransactor) RequiresNew(ctx context.Context, fn scope.TxFunc) error {
	return scope.ErrRequiresNewUnsupported
}

func (t nilTxTransactor) Nested(ctx context.Context, fn scope.TxFunc) error {
	return scope.ErrNestedUnsupported
}

type nilTxOuterScope struct {
	hookScope
	tx nilTxTransactor
}

func (s *nilTxOuterScope) Transactor() scope.Transactor { return s.tx }

func TestUpsertPackagedTermsMissingTransactionSession(t *testing.T) {
	inner := newInternalTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(inner, "auth"); err != nil {
		t.Fatal(err)
	}
	rs := &nilTxOuterScope{hookScope: *inner, tx: nilTxTransactor{inner: inner}}
	_, err := UpsertPackagedTerms(rs, nil, "auth", "auth", "zh_CN", []byte(`msgctxt "a@t"
msgid "Hi"
msgstr "x"
`))
	if err == nil || !strings.Contains(err.Error(), "missing transaction session") {
		t.Fatalf("err = %v", err)
	}
}

func TestUpsertPackagedTermsListExistingError(t *testing.T) {
	rs := newInternalTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatal(err)
	}
	prev := listExistingModuleTermsFn
	t.Cleanup(func() { listExistingModuleTermsFn = prev })
	listExistingModuleTermsFn = func(_ *scope.Session, _, _, _ string) ([]i18nmodels.TranslationTerm, error) {
		return nil, errors.New("list existing terms: forced")
	}
	_, err := UpsertPackagedTerms(rs, nil, "auth", "auth", "zh_CN", []byte(`msgctxt "a@t"
msgid "Hi"
msgstr "x"
`))
	if err == nil || !strings.Contains(err.Error(), "list existing terms") {
		t.Fatalf("err = %v", err)
	}
}

func TestUpsertPackagedTermsUpdateAndCreateErrors(t *testing.T) {
	rs := newInternalTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatal(err)
	}
	table := "auth_translation_term"
	if err := rs.Session().Table(table).Create(&i18nmodels.TranslationTerm{
		Application: "auth", Module: "auth", Lang: "zh_CN",
		Scope: "web/a@keep", Src: "Keep", Value: "旧",
		Kind: i18nmodels.KindLiteral, Source: i18nmodels.SourcePackaged,
	}).Error; err != nil {
		t.Fatal(err)
	}
	prevSave := saveTranslationTermsFn
	prevCreate := createTranslationTermsFn
	t.Cleanup(func() {
		saveTranslationTermsFn = prevSave
		createTranslationTermsFn = prevCreate
	})
	saveTranslationTermsFn = func(_ *scope.Session, _, _ string, _ []i18nmodels.TranslationTerm) error {
		return errors.New("update terms: forced")
	}
	_, err := UpsertPackagedTerms(rs, nil, "auth", "auth", "zh_CN", []byte(`msgctxt "web/a@keep"
msgid "Keep"
msgstr "新"
`))
	if err == nil || !strings.Contains(err.Error(), "update terms") {
		t.Fatalf("update err = %v", err)
	}

	saveTranslationTermsFn = prevSave
	createTranslationTermsFn = func(_ *scope.Session, _, _ string, _ []i18nmodels.TranslationTerm) error {
		return errors.New("create terms: forced")
	}
	_, err = UpsertPackagedTerms(rs, nil, "auth", "auth", "zh_CN", []byte(`msgctxt "web/a@new"
msgid "New"
msgstr "新"
`))
	if err == nil || !strings.Contains(err.Error(), "create terms") {
		t.Fatalf("create err = %v", err)
	}
}

func TestUpsertPackagedTermsPurgeAndWarmErrors(t *testing.T) {
	rs := newInternalTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatal(err)
	}
	prevPurge := purgeRetiredS7TermsFn
	t.Cleanup(func() { purgeRetiredS7TermsFn = prevPurge })
	purgeRetiredS7TermsFn = func(_ *scope.Session, _, _ string) (map[string]struct{}, int, error) {
		return nil, 0, errors.New("purge boom")
	}
	_, err := UpsertPackagedTerms(rs, nil, "auth", "auth", "zh_CN", []byte(`msgctxt "a@t"
msgid "Hi"
msgstr "x"
`))
	if err == nil || !strings.Contains(err.Error(), "purge boom") {
		t.Fatalf("purge err = %v", err)
	}

	reg := store.NewRegistry(rs)
	purgeRetiredS7TermsFn = prevPurge
	prevWarm := warmLanguageAfterImportFn
	t.Cleanup(func() { warmLanguageAfterImportFn = prevWarm })
	warmLanguageAfterImportFn = func(_ *store.TermStore, _ string) error {
		return errors.New("warm failed")
	}
	_, err = UpsertPackagedTerms(rs, reg, "auth", "auth", "zh_CN", []byte(`msgctxt "a@t"
msgid "Hi"
msgstr "x"
`))
	if err == nil || !strings.Contains(err.Error(), "warm terminology cache") {
		t.Fatalf("warm err = %v", err)
	}
}

func TestParsePoTermsNilDomainAndSkipsNilTranslation(t *testing.T) {
	prevDomain := poGetDomainForParse
	t.Cleanup(func() { poGetDomainForParse = prevDomain })
	poGetDomainForParse = func(_ *gotext.Po) *gotext.Domain {
		return nil
	}
	terms, rejected, _ := parsePoTerms([]byte(`msgctxt "a@t"
msgid "Hi"
msgstr "x"
`))
	if len(terms) != 0 || rejected != 0 {
		t.Fatalf("nil domain = %#v rejected=%d", terms, rejected)
	}

	prevCtx := poCtxTranslationsFn
	t.Cleanup(func() { poCtxTranslationsFn = prevCtx })
	poGetDomainForParse = prevDomain
	poCtxTranslationsFn = func(_ *gotext.Domain) map[string]map[string]*gotext.Translation {
		return map[string]map[string]*gotext.Translation{
			"a@t": {"Hi": nil, "Ok": {Trs: map[int]string{0: "x"}}},
		}
	}
	terms, _, _ = parsePoTerms([]byte(`msgctxt "a@t"
msgid "Ok"
msgstr "x"
`))
	if len(terms) != 1 || terms[0].src != "Ok" {
		t.Fatalf("terms = %#v", terms)
	}
}

func TestUpsertPackagedTermsWarmsWhenPurgeReturnsNilLangMap(t *testing.T) {
	rs := newInternalTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatal(err)
	}
	reg := store.NewRegistry(rs)
	prevPurge := purgeRetiredS7TermsFn
	t.Cleanup(func() { purgeRetiredS7TermsFn = prevPurge })
	purgeRetiredS7TermsFn = func(_ *scope.Session, _, _ string) (map[string]struct{}, int, error) {
		return nil, 0, nil
	}
	stats, err := UpsertPackagedTerms(rs, reg, "auth", "auth", "zh_CN", []byte(`msgctxt "a@t"
msgid "Hi"
msgstr "x"
`))
	if err != nil {
		t.Fatalf("upsert: %v", err)
	}
	if stats == nil || stats.Upserted != 1 {
		t.Fatalf("stats=%+v", stats)
	}
}

func TestImportModuleI18nDirReadDirError(t *testing.T) {
	if runtime.GOOS == "windows" || os.Geteuid() == 0 {
		t.Skip("chmod denial not reliable here")
	}
	rs := newInternalTestScope(t)
	reg := store.NewRegistry(rs)
	root := t.TempDir()
	i18nDir := filepath.Join(root, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(i18nDir, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(i18nDir, 0o755) })
	err := ImportModuleI18nDir(rs, reg, "auth", "auth", root)
	if err == nil || !(errors.Is(err, fs.ErrPermission) || strings.Contains(err.Error(), "permission")) {
		t.Fatalf("readdir error = %v", err)
	}
}

func TestDeleteModuleTermsDeleteError(t *testing.T) {
	rs := newInternalTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatal(err)
	}
	reg := store.NewRegistry(rs)
	prev := deleteModuleTermsQueryFn
	t.Cleanup(func() { deleteModuleTermsQueryFn = prev })
	deleteModuleTermsQueryFn = func(_ *scope.Session, _, _ string) error {
		return errors.New("delete boom")
	}
	if err := DeleteModuleTerms(rs, reg, "auth", "auth"); err == nil || err.Error() != "delete boom" {
		t.Fatalf("delete err = %v", err)
	}
}

func TestPurgeRetiredS7TermsQueryErrors(t *testing.T) {
	rs := newInternalTestScope(t)
	if err := termfixture.MigrateTranslationTermTable(rs, "auth"); err != nil {
		t.Fatal(err)
	}
	table := i18nmodels.TranslationTermTableName("auth")
	prevPluck := purgeRetiredS7PluckLangsFn
	prevDelete := purgeRetiredS7DeleteFn
	t.Cleanup(func() {
		purgeRetiredS7PluckLangsFn = prevPluck
		purgeRetiredS7DeleteFn = prevDelete
	})
	purgeRetiredS7PluckLangsFn = func(_ *scope.Session, _, _ string) ([]string, error) {
		return nil, errors.New("list retired S7 term languages: forced")
	}
	if _, _, err := purgeRetiredS7Terms(rs.Session(), table, "auth"); err == nil {
		t.Fatal("expected pluck error")
	}
	purgeRetiredS7PluckLangsFn = prevPluck
	purgeRetiredS7DeleteFn = func(_ *scope.Session, _, _ string) (int64, error) {
		return 0, errors.New("purge retired S7 terms: forced")
	}
	if _, _, err := purgeRetiredS7Terms(rs.Session(), table, "auth"); err == nil {
		t.Fatal("expected delete error")
	}
}
