// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package term

import (
	"context"
	"io"
	"log/slog"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/defaultscope"
	i18nmodels "github.com/choysum-dev/choysum/internal/i18n/models"
	"github.com/choysum-dev/choysum/internal/i18n/store"
	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type recordingTermCaller struct {
	creates []map[string]any
	updates []map[string]any
	search  []map[string]any
}

func (c *recordingTermCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	switch req.Method {
	case "Search":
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
