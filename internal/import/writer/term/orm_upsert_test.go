// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package term

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/defaultscope"
	i18nimport "github.com/choysum-dev/choysum/internal/i18n/import"
	i18nmodels "github.com/choysum-dev/choysum/internal/i18n/models"
	"github.com/choysum-dev/choysum/internal/i18n/store"
	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type recordingTermCaller struct {
	creates    []map[string]any
	updates    []map[string]any
	search     []map[string]any
	searchResp any
	err        error
}

func (c *recordingTermCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	if c.err != nil {
		return nil, c.err
	}
	switch req.Method {
	case "Search":
		if c.searchResp != nil {
			return c.searchResp, nil
		}
		out := make([]any, 0, len(c.search))
		for _, row := range c.search {
			out = append(out, row)
		}
		return out, nil
	case "Create":
		vals, _ := req.Args[0].(map[string]any)
		c.creates = append(c.creates, vals)
		return map[string]any{"Id": "new-1"}, nil
	case "UpdateById":
		id, _ := req.Args[0].(string)
		vals, _ := req.Args[1].(map[string]any)
		row := map[string]any{"Id": id}
		for k, v := range vals {
			row[k] = v
		}
		c.updates = append(c.updates, row)
		return map[string]any{"Id": id}, nil
	case "Delete":
		return nil, nil
	default:
		return nil, nil
	}
}

func newTermORMScope(t *testing.T) scope.Scope {
	t.Helper()
	store.ResetSharedRegistryForTests()
	cfg := &config.Config{
		Db: &config.DbConfig{
			Dialect: "sqlite",
			DSN:     filepath.Join(t.TempDir(), "term_orm.db"),
		},
	}
	runtimeScope := defaultscope.NewDefaultScope(
		context.Background(),
		scopetest.FactoryInputFromConfig(cfg),
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)
	if sqlDB, err := runtimeScope.Session().DB.DB(); err == nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
	return runtimeScope
}

func TestUpsertPackagedTermsORM_CreatesAndSkipsOverride(t *testing.T) {
	t.Parallel()
	rs := newTermORMScope(t)
	caller := &recordingTermCaller{
		search: []map[string]any{
			{
				"Id":     "ovr-1",
				"Scope":  "web/a@title",
				"Src":    "Keep",
				"Kind":   i18nmodels.KindLiteral,
				"Source": i18nmodels.SourceOverride,
			},
		},
	}
	poBody := []byte(`
msgid ""
msgstr "Language: zh_CN\n"

msgctxt "web/a@title"
msgid "Keep"
msgstr "保留"

msgctxt "web/b@title"
msgid "Hello"
msgstr "你好"
`)
	stats, err := upsertPackagedTermsORM(context.Background(), rs, caller, store.RegistryFor(rs), "auth", "demo", "zh_CN", poBody)
	if err != nil {
		t.Fatalf("upsertPackagedTermsORM: %v", err)
	}
	if stats.SkippedOverride != 1 {
		t.Fatalf("SkippedOverride=%d want 1", stats.SkippedOverride)
	}
	if stats.Upserted != 1 {
		t.Fatalf("Upserted=%d want 1", stats.Upserted)
	}
	if len(caller.creates) != 1 {
		t.Fatalf("creates=%d want 1", len(caller.creates))
	}
	if got := caller.creates[0]["Src"]; got != "Hello" {
		t.Fatalf("created Src=%v want Hello", got)
	}
	if len(caller.updates) != 0 {
		t.Fatalf("updates=%d want 0 (override skipped)", len(caller.updates))
	}
}

func TestUpsertPackagedTermsORM_ValidationAndUpdate(t *testing.T) {
	t.Parallel()
	rs := newTermORMScope(t)
	stats, err := upsertPackagedTermsORM(context.Background(), rs, nil, nil, "", "demo", "zh_CN", nil)
	if err != nil {
		t.Fatalf("empty application: %v", err)
	}
	if stats.Lang != "zh_CN" {
		t.Fatalf("stats=%+v", stats)
	}

	_, err = upsertPackagedTermsORM(context.Background(), rs, nil, nil, "auth", "demo", "zh_CN", nil)
	if err == nil || !strings.Contains(err.Error(), "caller is required") {
		t.Fatalf("nil caller err=%v", err)
	}

	caller := &recordingTermCaller{
		searchResp: map[string]any{
			"Records": []any{
				map[string]any{
					"Id": "pkg-1", "Scope": "web/b@title", "Src": "Hello", "Kind": i18nmodels.KindLiteral,
					"Source": i18nmodels.SourcePackaged,
				},
			},
		},
	}
	poBody := []byte(`
msgctxt "web/b@title"
msgid "Hello"
msgstr "更新"
#. kind: literal
`)
	stats, err = upsertPackagedTermsORM(context.Background(), rs, caller, store.RegistryFor(rs), "auth", "demo", "zh_CN", poBody)
	if err != nil {
		t.Fatalf("update: %v", err)
	}
	if stats.Upserted != 1 || len(caller.updates) != 1 {
		t.Fatalf("upserted=%d updates=%d", stats.Upserted, len(caller.updates))
	}
}

func TestUpsertPackagedTermsORM_PurgeRetiredS7(t *testing.T) {
	t.Parallel()
	rs := newTermORMScope(t)
	caller := &recordingTermCaller{
		searchResp: map[string]any{
			"records": []any{
				map[string]any{"Id": "old-1", "Lang": "zh_CN", "Kind": "menu"},
			},
		},
	}
	poBody := []byte(``)
	stats, err := upsertPackagedTermsORM(context.Background(), rs, caller, nil, "auth", "demo", "zh_CN", poBody)
	if err != nil {
		t.Fatalf("purge: %v", err)
	}
	if stats.PurgedRetired != 1 {
		t.Fatalf("purged=%d", stats.PurgedRetired)
	}
}

func TestUpsertPackagedTermsORM_UpdatesExistingAndPurges(t *testing.T) {
	t.Parallel()
	rs := newTermORMScope(t)
	// First Search returns existing packaged; second Search (purge) returns retired kind.
	searchN := 0
	flex := &flexTermCaller{
		fn: func(req importcaller.CallRequest) (any, error) {
			switch req.Method {
			case "Search":
				searchN++
				if searchN == 1 {
					return []any{map[string]any{
						"Id": "pack-1", "Scope": "web/a@title", "Src": "Hello",
						"Kind": i18nmodels.KindLiteral, "Source": i18nmodels.SourcePackaged,
					}}, nil
				}
				return []any{map[string]any{"Id": "old-1", "Lang": "zh_CN", "Kind": "field_label"}}, nil
			case "UpdateById":
				return map[string]any{"Id": req.Args[0]}, nil
			case "Delete":
				return nil, nil
			default:
				return nil, nil
			}
		},
	}
	poBody := []byte(`
msgid ""
msgstr "Language: zh_CN\n"

#. kind:literal
#. comments: note
msgctxt "web/a@title"
msgid "Hello"
msgstr "你好2"
`)
	stats, err := upsertPackagedTermsORM(context.Background(), rs, flex, store.RegistryFor(rs), "auth", "demo", "zh_CN", poBody)
	if err != nil {
		t.Fatalf("upsert: %v", err)
	}
	if stats.Upserted < 1 || stats.PurgedRetired != 1 {
		t.Fatalf("stats=%+v", stats)
	}
}

type flexTermCaller struct {
	fn func(importcaller.CallRequest) (any, error)
}

func (c *flexTermCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	return c.fn(req)
}

func TestUpsertPackagedTermsORM_Guards(t *testing.T) {
	t.Parallel()
	rs := newTermORMScope(t)
	stats, err := upsertPackagedTermsORM(context.Background(), rs, &recordingTermCaller{}, nil, "", "demo", "zh_CN", nil)
	if err != nil || stats.Upserted != 0 {
		t.Fatalf("empty app: %+v %v", stats, err)
	}
	if _, err := upsertPackagedTermsORM(context.Background(), rs, nil, nil, "auth", "demo", "zh_CN", nil); err == nil {
		t.Fatal("nil caller")
	}
	if _, err := upsertPackagedTermsORM(context.Background(), nil, &recordingTermCaller{}, nil, "auth", "demo", "zh_CN", nil); err == nil {
		t.Fatal("nil scope")
	}
}

func TestUpsertPackagedTermsORM_SearchError(t *testing.T) {
	t.Parallel()
	rs := newTermORMScope(t)
	caller := &flexTermCaller{fn: func(importcaller.CallRequest) (any, error) {
		return nil, errors.New("search boom")
	}}
	if _, err := upsertPackagedTermsORM(context.Background(), rs, caller, nil, "auth", "demo", "zh_CN", []byte(`
msgid ""
msgstr "Language: zh_CN\n"
msgctxt "a@t"
msgid "x"
msgstr "y"
`)); err == nil {
		t.Fatal("want search error")
	}
}

func TestAsObjectRowsAndHelpers(t *testing.T) {
	t.Parallel()
	rows := asObjectRows([]any{map[string]any{"Id": "1"}, "skip"})
	if len(rows) != 1 {
		t.Fatalf("slice rows=%d", len(rows))
	}
	rows = asObjectRows(map[string]any{"records": []any{map[string]any{"Id": "2"}}})
	if len(rows) != 1 || rows[0]["Id"] != "2" {
		t.Fatalf("records=%#v", rows)
	}
	rows = asObjectRows(map[string]any{"Records": []any{map[string]any{"Id": "3"}}})
	if len(rows) != 1 || rows[0]["Id"] != "3" {
		t.Fatalf("Records=%#v", rows)
	}
	rows = asObjectRows(map[string]any{"Id": "solo"})
	if len(rows) != 1 {
		t.Fatalf("solo=%#v", rows)
	}
	if asObjectRows(42) != nil {
		t.Fatal("default nil")
	}
	if s, ok := stringField(map[string]any{"Id": "  a  "}, "Id"); !ok || s != "a" {
		t.Fatalf("stringField=%q %v", s, ok)
	}
	if mustStringField(map[string]any{}, "Id") != "" {
		t.Fatal("mustStringField empty")
	}
	if got := termLookupKey(" a ", " b ", " c "); got != "a\x00b\x00c" {
		t.Fatalf("termLookupKey=%q", got)
	}
}

func TestUpsertPackagedTermsORM_CreateAndUpdateErrors(t *testing.T) {
	rs := newTermORMScope(t)
	poBody := []byte(`
msgctxt "web/c@title"
msgid "New"
msgstr "新"
`)
	flex := &flexTermCaller{fn: func(req importcaller.CallRequest) (any, error) {
		if req.Method == "Search" {
			return []any{}, nil
		}
		if req.Method == "Create" {
			return nil, errors.New("create boom")
		}
		return nil, nil
	}}
	if _, err := upsertPackagedTermsORM(context.Background(), rs, flex, nil, "auth", "demo", "zh_CN", poBody); err == nil {
		t.Fatal("want create error")
	}
	flex = &flexTermCaller{fn: func(req importcaller.CallRequest) (any, error) {
		switch req.Method {
		case "Search":
			return []any{map[string]any{
				"Id": "p1", "Scope": "web/c@title", "Src": "New", "Kind": i18nmodels.KindLiteral, "Source": i18nmodels.SourcePackaged,
			}}, nil
		case "UpdateById":
			return nil, errors.New("update boom")
		default:
			return []any{}, nil
		}
	}}
	if _, err := upsertPackagedTermsORM(context.Background(), rs, flex, nil, "auth", "demo", "zh_CN", poBody); err == nil {
		t.Fatal("want update error")
	}
}

func TestPurgeRetiredS7TermsORM_EmptyAndDeleteError(t *testing.T) {
	t.Parallel()
	caller := &flexTermCaller{fn: func(req importcaller.CallRequest) (any, error) {
		if req.Method == "Search" {
			return []any{}, nil
		}
		return nil, nil
	}}
	aff, n, err := purgeRetiredS7TermsORM(context.Background(), caller, "auth.TranslationTerm", "demo")
	if err != nil || n != 0 || len(aff) != 0 {
		t.Fatalf("empty purge=%v %d %#v", err, n, aff)
	}
	caller = &flexTermCaller{fn: func(req importcaller.CallRequest) (any, error) {
		switch req.Method {
		case "Search":
			return []any{map[string]any{"Id": "x", "Lang": "en_US"}}, nil
		case "Delete":
			return nil, errors.New("delete boom")
		default:
			return nil, nil
		}
	}}
	if _, _, err := purgeRetiredS7TermsORM(context.Background(), caller, "auth.TranslationTerm", "demo"); err == nil {
		t.Fatal("want delete error")
	}
}

func TestSearchExistingTerms_skipsEmptyID(t *testing.T) {
	t.Parallel()
	caller := &flexTermCaller{fn: func(importcaller.CallRequest) (any, error) {
		return []any{
			map[string]any{"Id": "", "Scope": "a", "Src": "b", "Kind": "literal"},
			map[string]any{"Id": "ok", "Scope": "a", "Src": "b", "Kind": "literal", "Source": "packaged"},
		}, nil
	}}
	out, err := searchExistingTerms(context.Background(), caller, "auth.TranslationTerm", "demo", "zh_CN")
	if err != nil || len(out) != 1 || out[termLookupKey("a", "b", "literal")].ID != "ok" {
		t.Fatalf("out=%#v err=%v", out, err)
	}
}

func TestPurgeRetiredS7TermsORM_SearchErrorAndEmptyIDs(t *testing.T) {
	t.Parallel()
	caller := &flexTermCaller{fn: func(importcaller.CallRequest) (any, error) {
		return nil, errors.New("list retired boom")
	}}
	if _, _, err := purgeRetiredS7TermsORM(context.Background(), caller, "auth.TranslationTerm", "demo"); err == nil {
		t.Fatal("want search error")
	}
	caller = &flexTermCaller{fn: func(req importcaller.CallRequest) (any, error) {
		if req.Method == "Search" {
			return []any{map[string]any{"Id": "", "Lang": "zh_CN"}}, nil
		}
		return nil, nil
	}}
	aff, n, err := purgeRetiredS7TermsORM(context.Background(), caller, "auth.TranslationTerm", "demo")
	if err != nil || n != 0 {
		t.Fatalf("empty ids: %v %d %#v", err, n, aff)
	}
}

func TestUpsertPackagedTermsORM_UpdateWithCommentsAndPurgeError(t *testing.T) {
	rs := newTermORMScope(t)
	searchN := 0
	flex := &flexTermCaller{fn: func(req importcaller.CallRequest) (any, error) {
		switch req.Method {
		case "Search":
			searchN++
			if searchN == 1 {
				return []any{map[string]any{
					"Id": "p1", "Scope": "web/d@title", "Src": "Hi", "Kind": i18nmodels.KindLiteral, "Source": i18nmodels.SourcePackaged,
				}}, nil
			}
			return nil, errors.New("purge search boom")
		case "UpdateById":
			return map[string]any{"Id": req.Args[0]}, nil
		default:
			return nil, nil
		}
	}}
	po := []byte(`
#. comments: note-line
msgctxt "web/d@title"
msgid "Hi"
msgstr "嗨"
`)
	if _, err := upsertPackagedTermsORM(context.Background(), rs, flex, nil, "auth", "demo", "zh_CN", po); err == nil {
		t.Fatal("want purge error")
	}
}

func TestUpsertPackagedTermsORM_migrateError(t *testing.T) {
	rs := newTermORMScope(t)
	sqlDB, err := rs.Session().DB.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	_, err = upsertPackagedTermsORM(context.Background(), rs, &recordingTermCaller{}, nil, "partner", "demo", "zh_CN", []byte(`
msgctxt "web/m@title"
msgid "X"
msgstr "Y"
`))
	if err == nil {
		t.Fatal("want migrate error")
	}
}

func TestUpsertPackagedTermsORM_updateSetsComments(t *testing.T) {
	// Mutates package-level parsePackagedPoTerms; must not run in parallel.
	rs := newTermORMScope(t)
	prev := parsePackagedPoTerms
	t.Cleanup(func() { parsePackagedPoTerms = prev })
	parsePackagedPoTerms = func([]byte) ([]i18nimport.ParsedPoTerm, int, int) {
		return []i18nimport.ParsedPoTerm{{
			Scope: "web/c@title", Src: "Hello", Value: "你好",
			Kind: i18nmodels.KindLiteral, Comments: "web/c.ts:12",
		}}, 0, 0
	}
	caller := &recordingTermCaller{
		searchResp: []any{map[string]any{
			"Id": "c1", "Scope": "web/c@title", "Src": "Hello",
			"Kind": i18nmodels.KindLiteral, "Source": i18nmodels.SourcePackaged,
		}},
	}
	if _, err := upsertPackagedTermsORM(context.Background(), rs, caller, nil, "auth", "demo", "zh_CN", nil); err != nil {
		t.Fatalf("upsert: %v", err)
	}
	got, _ := caller.updates[0]["Comments"].(string)
	if got != "web/c.ts:12" {
		t.Fatalf("Comments=%#v updates=%#v", got, caller.updates)
	}
}

func TestUpsertPackagedTermsORM_nilAffectedLangsAndWarmError(t *testing.T) {
	rs := newTermORMScope(t)
	prevPurge := purgeRetiredS7TermsORMHook
	t.Cleanup(func() { purgeRetiredS7TermsORMHook = prevPurge })
	purgeRetiredS7TermsORMHook = func(context.Context, importcaller.Caller, string, string) (map[string]struct{}, int, error) {
		return nil, 0, nil
	}
	reg := store.RegistryFor(rs)
	ts := reg.StoreFor("auth")
	prevWarm := store.WarmAfterLoadHookForTests()
	t.Cleanup(func() { store.SetWarmAfterLoadHookForTests(prevWarm) })
	store.SetWarmAfterLoadHookForTests(func(lang string) {
		// Force WarmLanguage retry exhaustion (see term_store_internal_test).
		ts.TestBumpWarmEpoch(lang)
	})
	caller := &flexTermCaller{fn: func(req importcaller.CallRequest) (any, error) {
		switch req.Method {
		case "Search":
			return []any{}, nil
		case "Create":
			return map[string]any{"Id": "t1"}, nil
		default:
			return nil, nil
		}
	}}
	po := []byte(`
msgctxt "web/w@title"
msgid "Warm"
msgstr "热"
`)
	_, err := upsertPackagedTermsORM(context.Background(), rs, caller, reg, "auth", "demo", "zh_CN", po)
	if err == nil || !strings.Contains(err.Error(), "warm terminology cache") {
		t.Fatalf("warm err=%v", err)
	}
}

func TestMigrateTranslationTermTableIfMissing_Migrates(t *testing.T) {
	t.Parallel()
	rs := newTermORMScope(t)
	table := i18nmodels.TranslationTermTableName("partner")
	if rs.Session().Migrator().HasTable(table) {
		t.Fatal("precondition: table should not exist")
	}
	if err := migrateTranslationTermTableIfMissing(rs, "partner", table); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	if !rs.Session().Migrator().HasTable(table) {
		t.Fatal("table not created")
	}
	if err := migrateTranslationTermTableIfMissing(rs, "partner", table); err != nil {
		t.Fatalf("second: %v", err)
	}
}
