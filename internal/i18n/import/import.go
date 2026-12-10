// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

// Package i18nimport loads module PO catalogs into per-application TranslationTerm rows.
// PO text is parsed with leonelquinteros/gotext (Po.Parse / Domain iteration only).
// Kind is read from `#. kind:` via internal/i18n/po (gotext does not expose extracted comments).
// Runtime lookup never uses gotext Get() — only TermStore cache after Warm/Invalidate.
package i18nimport

import (
	"bytes"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"

	i18nmodels "github.com/choysum-dev/choysum/internal/i18n/models"
	"github.com/choysum-dev/choysum/internal/i18n/po"
	"github.com/choysum-dev/choysum/internal/i18n/store"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/leonelquinteros/gotext"
	"gorm.io/gorm"
)

// ImportStats summarizes one PO import.
type ImportStats struct {
	Upserted        int
	SkippedOverride int
	RejectedNoCtxt  int
	SkippedObsolete int
	PurgedRetired   int
	Lang            string
}

var retiredS7Kinds = []string{
	"field_label",
	"selection_label",
	"menu",
	"route",
	"action",
}

type poTerm struct {
	scope    string
	src      string
	value    string
	kind     string
	comments string
}

// ParsedPoTerm is one contexted PO entry after parse (msgctxt + msgid required).
type ParsedPoTerm struct {
	Scope    string
	Src      string
	Value    string
	Kind     string
	Comments string
}

// ParsePoTerms parses packaged PO bytes into term rows.
// rejectedNoCtxt counts msgid entries lacking msgctxt (excluding the header).
// obsolete counts #~ msgid lines (observability only; they do not prune rows).
func ParsePoTerms(poText []byte) (terms []ParsedPoTerm, rejectedNoCtxt int, obsolete int) {
	raw, rejectedNoCtxt, obsolete := parsePoTerms(poText)
	terms = make([]ParsedPoTerm, 0, len(raw))
	for _, t := range raw {
		terms = append(terms, ParsedPoTerm{
			Scope:    t.scope,
			Src:      t.src,
			Value:    t.value,
			Kind:     t.kind,
			Comments: t.comments,
		})
	}
	return terms, rejectedNoCtxt, obsolete
}

// UpsertPackagedTerms is the sole packaged-term write helper: parse PO → upsert rows
// (skip Source=override) → purge retired S7 kinds → InvalidateModule + WarmLanguage.
// Install/CLI call this path only; do not dial model gRPC for packaged import.
// Obsolete (#~) entries do not prune ordinary rows (D12a). Entries without msgctxt
// are rejected and logged (D12c). Kind defaults to literal; `#. kind: <name>` overrides.
//
// Dual-track schema contract (TranslationTerm only among per-app platform stores):
//   - MetaModel track: product ORM / UI / normal module upgrade column evolution.
//   - Go import track: AutoMigrate the same Go TranslationTerm (full meta.BaseModel
//     embed) then CreateInBatches — write contract is the Go struct, not a slim DTO.
func UpsertPackagedTerms(runtimeScope scope.Scope, reg *store.Registry, application, module, lang string, poText []byte) (*ImportStats, error) {
	application = strings.TrimSpace(application)
	module = strings.TrimSpace(module)
	lang = strings.TrimSpace(lang)
	stats := &ImportStats{Lang: lang}

	if application == "" || module == "" || lang == "" {
		return stats, nil
	}
	if runtimeScope == nil || runtimeScope.Session() == nil {
		return stats, fmt.Errorf("import po: missing runtime session")
	}

	terms, rejectedNoCtxt, obsolete := parsePoTerms(poText)
	stats.RejectedNoCtxt = rejectedNoCtxt
	stats.SkippedObsolete = obsolete

	tableName := i18nmodels.TranslationTermTableName(application)
	if migrateErr := ensureTranslationTermTable(runtimeScope, application); migrateErr != nil {
		return stats, migrateErr
	}
	logger := runtimeScope.Logger()
	if logger == nil {
		logger = slog.Default()
	}
	if rejectedNoCtxt > 0 {
		logger.Warn("i18n import rejected PO entries without msgctxt",
			"application", application, "module", module, "lang", lang, "count", rejectedNoCtxt)
	}

	var affectedLangs map[string]struct{}
	err := runtimeScope.Transactor().Required(runtimeScope.Context(), func(txScope scope.Scope, _ scope.Transaction) error {
		session := txScope.Session()
		if session == nil {
			return fmt.Errorf("import po: missing transaction session")
		}

		existingRows, err := listExistingModuleTermsFn(session, tableName, module, lang)
		if err != nil {
			return fmt.Errorf("list existing terms: %w", err)
		}
		existingByKey := make(map[string]*i18nmodels.TranslationTerm, len(existingRows))
		for i := range existingRows {
			row := &existingRows[i]
			existingByKey[termLookupKey(row.Scope, row.Src, row.Kind)] = row
		}

		toCreate := make([]i18nmodels.TranslationTerm, 0)
		toUpdate := make([]i18nmodels.TranslationTerm, 0)
		for _, term := range terms {
			kind := i18nmodels.NormalizeKind(term.kind)
			key := termLookupKey(term.scope, term.src, kind)
			if existing, ok := existingByKey[key]; ok {
				if existing.Source == i18nmodels.SourceOverride {
					stats.SkippedOverride++
					continue
				}
				existing.Value = term.value
				existing.Source = i18nmodels.SourcePackaged
				existing.Application = application
				existing.Kind = kind
				if term.comments != "" {
					existing.Comments = term.comments
				}
				toUpdate = append(toUpdate, *existing)
				stats.Upserted++
				continue
			}

			toCreate = append(toCreate, i18nmodels.TranslationTerm{
				Application: application,
				Module:      module,
				Lang:        lang,
				Scope:       term.scope,
				Src:         term.src,
				Value:       term.value,
				Kind:        kind,
				Source:      i18nmodels.SourcePackaged,
				Comments:    term.comments,
			})
		}
		const importBatchSize = 100
		for i := 0; i < len(toUpdate); i += importBatchSize {
			end := i + importBatchSize
			if end > len(toUpdate) {
				end = len(toUpdate)
			}
			batch := toUpdate[i:end]
			if err := saveTranslationTermsFn(session, tableName, module, batch); err != nil {
				return fmt.Errorf("update terms: %w", err)
			}
		}
		if len(toCreate) > 0 {
			if err := createTranslationTermsFn(session, tableName, module, toCreate); err != nil {
				return fmt.Errorf("create terms: %w", err)
			}
			stats.Upserted += len(toCreate)
		}

		langs, purged, err := purgeRetiredS7TermsFn(session, tableName, module)
		if err != nil {
			return err
		}
		stats.PurgedRetired = purged
		affectedLangs = langs
		return nil
	})
	if err != nil {
		return stats, err
	}

	if reg != nil {
		reg.RememberModuleApplication(module, application)
		ts := reg.StoreFor(application)
		ts.InvalidateModule(module)
		if affectedLangs == nil {
			affectedLangs = map[string]struct{}{}
		}
		affectedLangs[lang] = struct{}{}
		for affectedLang := range affectedLangs {
			if err := warmLanguageAfterImportFn(ts, affectedLang); err != nil {
				return stats, fmt.Errorf("warm terminology cache for %s: %w", affectedLang, err)
			}
		}
	}
	return stats, nil
}

// Swapped in tests to force migrate failures without closing the DB.
var migrateTranslationTermTable = i18nmodels.MigrateTranslationTermTable

var listExistingModuleTermsFn = func(session *scope.Session, tableName, module, lang string) ([]i18nmodels.TranslationTerm, error) {
	var existingRows []i18nmodels.TranslationTerm
	err := session.Table(tableName).Where("module = ? AND lang = ?", module, lang).Find(&existingRows).Error
	return existingRows, err
}

var saveTranslationTermsFn = func(session *scope.Session, tableName string, _ string, batch []i18nmodels.TranslationTerm) error {
	return session.Table(tableName).Save(&batch).Error
}

var createTranslationTermsFn = func(session *scope.Session, tableName string, _ string, batch []i18nmodels.TranslationTerm) error {
	const importBatchSize = 100
	return session.Table(tableName).CreateInBatches(batch, importBatchSize).Error
}

var purgeRetiredS7TermsFn = purgeRetiredS7Terms

var warmLanguageAfterImportFn = func(ts *store.TermStore, lang string) error {
	return ts.WarmLanguage(lang)
}

var deleteModuleTermsQueryFn = func(session *scope.Session, tableName, module string) error {
	return session.Table(tableName).Where("module = ?", module).
		Unscoped().Delete(&i18nmodels.TranslationTerm{}).Error
}

var poGetDomainForParse = func(poObj *gotext.Po) *gotext.Domain {
	return poObj.GetDomain()
}

var poCtxTranslationsFn = func(domain *gotext.Domain) map[string]map[string]*gotext.Translation {
	return domain.GetCtxTranslations()
}

// ensureTranslationTermTable AutoMigrates {application}_translation_term so the
// physical table matches Go TranslationTerm + meta.BaseModel before CreateInBatches.
func ensureTranslationTermTable(runtimeScope scope.Scope, application string) error {
	return migrateTranslationTermTable(runtimeScope, application)
}

func termLookupKey(scopeName, src, kind string) string {
	return scopeName + "\x00" + src + "\x00" + kind
}

var purgeRetiredS7PluckLangsFn = func(session *scope.Session, tableName, module string) ([]string, error) {
	var langs []string
	baseQuery := session.Table(tableName).Where("module = ? AND kind IN ?", module, retiredS7Kinds)
	err := baseQuery.Session(&gorm.Session{}).Distinct("lang").Pluck("lang", &langs).Error
	return langs, err
}

var purgeRetiredS7DeleteFn = func(session *scope.Session, tableName, module string) (int64, error) {
	baseQuery := session.Table(tableName).Where("module = ? AND kind IN ?", module, retiredS7Kinds)
	result := baseQuery.Session(&gorm.Session{}).Unscoped().Delete(&i18nmodels.TranslationTerm{})
	return result.RowsAffected, result.Error
}

func purgeRetiredS7Terms(session *scope.Session, tableName, module string) (map[string]struct{}, int, error) {
	langs, err := purgeRetiredS7PluckLangsFn(session, tableName, module)
	if err != nil {
		return nil, 0, fmt.Errorf("list retired S7 term languages: %w", err)
	}
	rowsAffected, err := purgeRetiredS7DeleteFn(session, tableName, module)
	if err != nil {
		return nil, 0, fmt.Errorf("purge retired S7 terms: %w", err)
	}
	affected := make(map[string]struct{}, len(langs))
	for _, affectedLang := range langs {
		affectedLang = strings.TrimSpace(affectedLang)
		if affectedLang != "" {
			affected[affectedLang] = struct{}{}
		}
	}
	return affected, int(rowsAffected), nil
}

// parsePoTerms uses gotext Po.Parse for msgstr values and internal po.Parse for Kind
// (`#. kind:`). Returns contexted terms, count of no-msgctxt msgid entries (excluding
// header), and count of obsolete #~ msgid lines (D12a observability).
func parsePoTerms(poText []byte) (terms []poTerm, rejectedNoCtxt int, obsolete int) {
	obsolete = countObsoleteMsgid(poText)
	kindByKey := kindIndexFromPO(poText)

	poObj := gotext.NewPo()
	poObj.Parse(poText)
	domain := poGetDomainForParse(poObj)
	if domain == nil {
		return nil, 0, obsolete
	}

	for msgid := range domain.GetTranslations() {
		if msgid == "" {
			continue // header
		}
		rejectedNoCtxt++
	}

	for ctx, byID := range poCtxTranslationsFn(domain) {
		ctx = strings.TrimSpace(ctx)
		for msgid, tr := range byID {
			if msgid == "" || tr == nil {
				continue
			}
			kind := kindByKey[poEntryKey(ctx, msgid)]
			terms = append(terms, poTerm{
				scope:    ctx,
				src:      msgid,
				value:    msgstrValue(tr),
				kind:     kind,
				comments: strings.Join(tr.Refs, " "),
			})
		}
	}
	return terms, rejectedNoCtxt, obsolete
}

func kindIndexFromPO(poText []byte) map[string]string {
	out := map[string]string{}
	entries, err := po.Parse(bytes.NewReader(poText))
	if err != nil {
		return out
	}
	for _, e := range entries {
		if po.IsHeader(e) || e.Obsolete || e.Msgctxt == "" || e.Msgid == "" {
			continue
		}
		if kind := kindFromExtractedComments(e.ExtractedComments); kind != "" {
			out[poEntryKey(e.Msgctxt, e.Msgid)] = kind
		}
	}
	return out
}

func kindFromExtractedComments(comments []string) string {
	for _, c := range comments {
		c = strings.TrimSpace(c)
		if strings.HasPrefix(strings.ToLower(c), "kind:") {
			return i18nmodels.NormalizeKind(strings.TrimSpace(c[len("kind:"):]))
		}
	}
	return ""
}

func poEntryKey(msgctxt, msgid string) string {
	return msgctxt + "\x00" + msgid
}

func msgstrValue(tr *gotext.Translation) string {
	if tr == nil || tr.Trs == nil {
		return ""
	}
	// Prefer raw msgstr[0]; do not use Translation.Get() (falls back to msgid when empty).
	return tr.Trs[0]
}

func countObsoleteMsgid(poText []byte) int {
	count := 0
	for _, line := range strings.Split(string(poText), "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "#~") && strings.Contains(trimmed, "msgid") && !strings.Contains(trimmed, "msgid_plural") {
			// Match "#~ msgid" / "#~msgid"
			rest := strings.TrimSpace(strings.TrimPrefix(trimmed, "#~"))
			if strings.HasPrefix(rest, "msgid") && !strings.HasPrefix(rest, "msgid_plural") {
				count++
			}
		}
	}
	return count
}

// ImportModuleI18nDir imports all *.po files under moduleRoot/i18n (skip if missing).
func ImportModuleI18nDir(runtimeScope scope.Scope, reg *store.Registry, application, module, moduleRoot string) error {
	i18nDir := filepath.Join(moduleRoot, "i18n")
	entries, err := os.ReadDir(i18nDir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if !strings.HasSuffix(strings.ToLower(name), ".po") {
			continue
		}
		lang := strings.TrimSuffix(name, filepath.Ext(name))
		if lang == "" {
			continue
		}
		raw, err := os.ReadFile(filepath.Join(i18nDir, name))
		if err != nil {
			return err
		}
		if _, err := UpsertPackagedTerms(runtimeScope, reg, application, module, lang, raw); err != nil {
			return fmt.Errorf("import %s: %w", name, err)
		}
	}
	return nil
}

// DeleteModuleTerms removes all terminology rows for module in the application table
// and invalidates the Go cache.
func DeleteModuleTerms(runtimeScope scope.Scope, reg *store.Registry, application, module string) error {
	application = strings.TrimSpace(application)
	module = strings.TrimSpace(module)
	if application == "" || module == "" {
		return nil
	}
	if runtimeScope == nil || runtimeScope.Session() == nil {
		return fmt.Errorf("delete terms: missing runtime session")
	}
	tableName := i18nmodels.TranslationTermTableName(application)
	if !runtimeScope.Session().Migrator().HasTable(tableName) {
		return nil
	}
	if err := deleteModuleTermsQueryFn(runtimeScope.Session(), tableName, module); err != nil {
		return err
	}
	if reg != nil {
		reg.StoreFor(application).InvalidateModule(module)
	}
	return nil
}
