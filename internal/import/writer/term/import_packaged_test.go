// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package term

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/import/plan"
	termplan "github.com/choysum-dev/choysum/internal/import/plan/term"
)

func TestImportPackagedViaORM_Success(t *testing.T) {
	t.Parallel()
	caller := &importPackagedCaller{
		result: map[string]any{
			"upserted":        2,
			"skippedOverride": 1,
			"rejectedNoCtxt":  3,
			"skippedObsolete": 4,
			"purgedRetired":   5,
			"lang":            "zh_CN",
		},
	}
	stats, err := importPackagedViaORM(context.Background(), caller, "auth", "demo", "zh_CN", []byte("po"))
	if err != nil {
		t.Fatalf("importPackagedViaORM: %v", err)
	}
	if caller.last.Model != "auth.TranslationTerm" || caller.last.Method != "ImportPackaged" {
		t.Fatalf("Call = %+v, want auth.TranslationTerm.ImportPackaged", caller.last)
	}
	if len(caller.last.Args) != 1 {
		t.Fatalf("Args len = %d", len(caller.last.Args))
	}
	req, ok := caller.last.Args[0].(map[string]any)
	if !ok || req["module"] != "demo" || req["lang"] != "zh_CN" || req["poText"] != "po" {
		t.Fatalf("Args[0] = %#v", caller.last.Args[0])
	}
	if stats.Upserted != 2 || stats.SkippedOverride != 1 || stats.RejectedNoCtxt != 3 ||
		stats.SkippedObsolete != 4 || stats.PurgedRetired != 5 || stats.Lang != "zh_CN" {
		t.Fatalf("stats = %+v", stats)
	}
}

func TestImportPackagedViaORM_GuardsAndEmpty(t *testing.T) {
	t.Parallel()
	stats, err := importPackagedViaORM(context.Background(), &importPackagedCaller{}, "", "demo", "zh_CN", nil)
	if err != nil || stats.Upserted != 0 {
		t.Fatalf("empty app: stats=%+v err=%v", stats, err)
	}
	if _, err := importPackagedViaORM(context.Background(), nil, "auth", "demo", "zh_CN", nil); err == nil {
		t.Fatal("expected caller required")
	}
}

func TestImportStatsFromPackagedResult_Types(t *testing.T) {
	t.Parallel()
	stats := importStatsFromPackagedResult(map[string]any{
		"upserted":        int64(1),
		"skippedOverride": float64(2),
		"rejectedNoCtxt":  int32(3),
		"skippedObsolete": float32(4),
		"purgedRetired":   5,
		"lang":            " en_US ",
	}, "zh_CN")
	if stats.Upserted != 1 || stats.SkippedOverride != 2 || stats.RejectedNoCtxt != 3 ||
		stats.SkippedObsolete != 4 || stats.PurgedRetired != 5 || stats.Lang != "en_US" {
		t.Fatalf("stats = %+v", stats)
	}
	if got := importStatsFromPackagedResult("nope", "zh_CN"); got.Lang != "zh_CN" || got.Upserted != 0 {
		t.Fatalf("non-map: %+v", got)
	}
}

type importPackagedCaller struct {
	last   importcaller.CallRequest
	result any
	err    error
}

func (c *importPackagedCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	c.last = req
	if c.err != nil {
		return nil, c.err
	}
	return c.result, nil
}

func TestWriter_ImportPackagedSuccess(t *testing.T) {
	runtimeScope := newWriterTestScope(t)
	poPath := filepath.Join(t.TempDir(), "zh_CN.po")
	if err := os.WriteFile(poPath, []byte(`
msgid ""
msgstr "Language: zh_CN\n"

msgctxt "web/a@title"
msgid "Hello"
msgstr "你好"
`), 0o644); err != nil {
		t.Fatal(err)
	}
	unit := termplan.Unit{
		Application: "auth",
		ModuleName:  "demo",
		Lang:        "zh_CN",
		PoPath:      poPath,
	}
	caller := &importPackagedCaller{
		result: map[string]any{"upserted": 1, "lang": "zh_CN"},
	}
	ctx := importcaller.ContextWithCaller(context.Background(), caller)
	if err := (Writer{}).Write(ctx, runtimeScope, []plan.Unit{unit}); err != nil {
		t.Fatalf("Write: %v", err)
	}
	if caller.last.Method != "ImportPackaged" {
		t.Fatalf("method = %q", caller.last.Method)
	}
}

func TestWriter_ORMFallbackOnImportPackagedUnavailable(t *testing.T) {
	runtimeScope := newWriterTestScope(t)
	poPath := filepath.Join(t.TempDir(), "zh_CN.po")
	if err := os.WriteFile(poPath, []byte(`
msgid ""
msgstr "Language: zh_CN\n"

msgctxt "web/a@title"
msgid "Hello"
msgstr "你好"
`), 0o644); err != nil {
		t.Fatal(err)
	}
	unit := termplan.Unit{
		Application: "auth",
		ModuleName:  "demo",
		Lang:        "zh_CN",
		PoPath:      poPath,
	}
	failCaller := importcaller.Caller(failImportPackagedCaller{})
	ctx := importcaller.ContextWithCaller(context.Background(), failCaller)
	if err := (Writer{}).Write(ctx, runtimeScope, []plan.Unit{unit}); err != nil {
		t.Fatalf("Write with ORM fallback: %v", err)
	}
	var count int64
	if err := runtimeScope.Session().Table("auth_translation_term").Count(&count).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 1 {
		t.Fatalf("row count = %d, want 1 via Go fallback", count)
	}
}

type failImportPackagedCaller struct{}

func (failImportPackagedCaller) Call(context.Context, importcaller.CallRequest) (any, error) {
	return nil, errors.New("service not found: auth.TranslationTerm.ImportPackaged")
}
