// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package term

import (
	"context"
	"fmt"
	"strings"

	i18nimport "github.com/choysum-dev/choysum/internal/i18n/import"
	i18nmodels "github.com/choysum-dev/choysum/internal/i18n/models"
	"github.com/choysum-dev/choysum/internal/i18n/store"
	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/import/writer/ormupsert"
	"github.com/choysum-dev/choysum/pkg/scope"
)

var purgeRetiredS7TermsORMHook = purgeRetiredS7TermsORM
var parsePackagedPoTerms = i18nimport.ParsePoTerms

var retiredS7Kinds = []string{
	"field_label",
	"selection_label",
	"menu",
	"route",
	"action",
}

// upsertPackagedTermsORM parses PO text and writes TranslationTerm rows through TS ORM.
// Keeps Go-side PO parse + cache invalidate/warm; only the row write path uses ORM.
func upsertPackagedTermsORM(
	ctx context.Context,
	runtimeScope scope.Scope,
	caller importcaller.Caller,
	reg *store.Registry,
	application, module, lang string,
	poText []byte,
) (*i18nimport.ImportStats, error) {
	application = strings.TrimSpace(application)
	module = strings.TrimSpace(module)
	lang = strings.TrimSpace(lang)
	stats := &i18nimport.ImportStats{Lang: lang}
	if application == "" || module == "" || lang == "" {
		return stats, nil
	}
	if caller == nil {
		return stats, fmt.Errorf("term orm upsert: caller is required")
	}
	if runtimeScope == nil || runtimeScope.Session() == nil {
		return stats, fmt.Errorf("term orm upsert: missing runtime session")
	}

	terms, rejectedNoCtxt, obsolete := parsePackagedPoTerms(poText)
	stats.RejectedNoCtxt = rejectedNoCtxt
	stats.SkippedObsolete = obsolete

	tableName := i18nmodels.TranslationTermTableName(application)
	if err := migrateTranslationTermTableIfMissing(runtimeScope, application, tableName); err != nil {
		return stats, err
	}

	model := application + ".TranslationTerm"
	existing, err := searchExistingTerms(ctx, caller, model, module, lang)
	if err != nil {
		return stats, err
	}

	for _, term := range terms {
		kind := i18nmodels.NormalizeKind(term.Kind)
		key := termLookupKey(term.Scope, term.Src, kind)
		if row, ok := existing[key]; ok {
			if row.Source == i18nmodels.SourceOverride {
				stats.SkippedOverride++
				continue
			}
			vals := map[string]any{
				"Value":       term.Value,
				"Source":      i18nmodels.SourcePackaged,
				"Application": application,
				"Kind":        kind,
			}
			if term.Comments != "" {
				vals["Comments"] = term.Comments
			}
			if err := ormupsert.UpdateById(ctx, caller, model, row.ID, vals); err != nil {
				return stats, fmt.Errorf("update term %s: %w", key, err)
			}
			stats.Upserted++
			continue
		}
		vals := map[string]any{
			"Application": application,
			"Module":      module,
			"Lang":        lang,
			"Scope":       term.Scope,
			"Src":         term.Src,
			"Value":       term.Value,
			"Kind":        kind,
			"Source":      i18nmodels.SourcePackaged,
			"Comments":    term.Comments,
		}
		if _, err := ormupsert.Create(ctx, caller, model, vals); err != nil {
			return stats, fmt.Errorf("create term: %w", err)
		}
		stats.Upserted++
	}

	affectedLangs, purged, err := purgeRetiredS7TermsORMHook(ctx, caller, model, module)
	if err != nil {
		return stats, err
	}
	stats.PurgedRetired = purged
	if affectedLangs == nil {
		affectedLangs = map[string]struct{}{}
	}
	affectedLangs[lang] = struct{}{}

	if reg != nil {
		reg.RememberModuleApplication(module, application)
		ts := reg.StoreFor(application)
		ts.InvalidateModule(module)
		for affectedLang := range affectedLangs {
			if err := ts.WarmLanguage(affectedLang); err != nil {
				return stats, fmt.Errorf("warm terminology cache for %s: %w", affectedLang, err)
			}
		}
	}
	return stats, nil
}

type existingTermRow struct {
	ID     string
	Source string
}

func searchExistingTerms(
	ctx context.Context,
	caller importcaller.Caller,
	model, module, lang string,
) (map[string]existingTermRow, error) {
	result, err := caller.Call(ctx, importcaller.CallRequest{
		Model:  model,
		Method: "Search",
		Args: []any{
			map[string]any{
				"And": []any{
					[]any{"Module", "=", module},
					[]any{"Lang", "=", lang},
				},
			},
			map[string]any{
				"fields": []string{"Id", "Scope", "Src", "Kind", "Source"},
				"limit":  0,
			},
		},
	})
	if err != nil {
		return nil, fmt.Errorf("list existing terms: %w", err)
	}
	rows := asObjectRows(result)
	out := make(map[string]existingTermRow, len(rows))
	for _, row := range rows {
		id, _ := stringField(row, "Id", "id")
		scopeName, _ := stringField(row, "Scope", "scope")
		src, _ := stringField(row, "Src", "src")
		kind := i18nmodels.NormalizeKind(mustStringField(row, "Kind", "kind"))
		source, _ := stringField(row, "Source", "source")
		if id == "" {
			continue
		}
		out[termLookupKey(scopeName, src, kind)] = existingTermRow{ID: id, Source: source}
	}
	return out, nil
}

func purgeRetiredS7TermsORM(
	ctx context.Context,
	caller importcaller.Caller,
	model, module string,
) (map[string]struct{}, int, error) {
	result, err := caller.Call(ctx, importcaller.CallRequest{
		Model:  model,
		Method: "Search",
		Args: []any{
			map[string]any{
				"And": []any{
					[]any{"Module", "=", module},
					[]any{"Kind", "in", retiredS7Kinds},
				},
			},
			map[string]any{
				"fields": []string{"Id", "Lang"},
				"limit":  0,
			},
		},
	})
	if err != nil {
		return nil, 0, fmt.Errorf("list retired S7 terms: %w", err)
	}
	rows := asObjectRows(result)
	if len(rows) == 0 {
		return map[string]struct{}{}, 0, nil
	}
	affected := map[string]struct{}{}
	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		id, _ := stringField(row, "Id", "id")
		lang, _ := stringField(row, "Lang", "lang")
		if id == "" {
			continue
		}
		ids = append(ids, id)
		if lang != "" {
			affected[lang] = struct{}{}
		}
	}
	if len(ids) == 0 {
		return affected, 0, nil
	}
	_, err = caller.Call(ctx, importcaller.CallRequest{
		Model:  model,
		Method: "Delete",
		Args: []any{
			map[string]any{
				"And": []any{[]any{"Id", "in", ids}},
			},
		},
	})
	if err != nil {
		return nil, 0, fmt.Errorf("purge retired S7 terms: %w", err)
	}
	return affected, len(ids), nil
}

func termLookupKey(scopeName, src, kind string) string {
	return strings.TrimSpace(scopeName) + "\x00" + strings.TrimSpace(src) + "\x00" + strings.TrimSpace(kind)
}

func migrateTranslationTermTableIfMissing(runtimeScope scope.Scope, application, tableName string) error {
	if runtimeScope.Session().Migrator().HasTable(tableName) {
		return nil
	}
	return i18nmodels.MigrateTranslationTermTable(runtimeScope, application)
}

func asObjectRows(result any) []map[string]any {
	switch v := result.(type) {
	case []any:
		out := make([]map[string]any, 0, len(v))
		for _, item := range v {
			if m, ok := item.(map[string]any); ok {
				out = append(out, m)
			}
		}
		return out
	case map[string]any:
		if records, ok := v["records"].([]any); ok {
			return asObjectRows(records)
		}
		if records, ok := v["Records"].([]any); ok {
			return asObjectRows(records)
		}
		return []map[string]any{v}
	default:
		return nil
	}
}

func stringField(row map[string]any, keys ...string) (string, bool) {
	for _, key := range keys {
		if raw, ok := row[key]; ok {
			switch t := raw.(type) {
			case string:
				t = strings.TrimSpace(t)
				return t, t != ""
			}
		}
	}
	return "", false
}

func mustStringField(row map[string]any, keys ...string) string {
	s, _ := stringField(row, keys...)
	return s
}
