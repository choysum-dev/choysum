// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package systemidentity

import (
	"context"
	"errors"
	"testing"

	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
)

func TestListActiveCompanyIDs(t *testing.T) {
	t.Parallel()
	if ids, err := ListActiveCompanyIDs(context.Background(), nil); err == nil || ids != nil {
		t.Fatalf("nil scope = %#v %v", ids, err)
	}
	if ids, err := ListActiveCompanyIDs(context.Background(), newScope(t, nil)); err == nil || ids != nil {
		t.Fatalf("nil session db = %#v %v", ids, err)
	}

	db := openDB(t)
	runtimeScope := newScope(t, db)
	if ids, err := ListActiveCompanyIDs(context.Background(), runtimeScope); err != nil || ids != nil {
		t.Fatalf("missing company table = %#v %v", ids, err)
	}

	if err := db.Exec(`CREATE TABLE base_company (id TEXT PRIMARY KEY, is_active BOOLEAN, deleted_at DATETIME)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(
		`INSERT INTO base_company (id, is_active, deleted_at) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?), (?, ?, ?)`,
		"co-a", true, nil, "co-b", true, nil, "co-dead", false, nil, "co-gone", true, "2026-01-01",
	).Error; err != nil {
		t.Fatal(err)
	}

	ids, err := ListActiveCompanyIDs(context.Background(), runtimeScope)
	if err != nil {
		t.Fatal(err)
	}
	ctxIDs, err := ListActiveCompanyIDs(scope.ContextWithScope(context.Background(), runtimeScope), nil)
	if err != nil || len(ctxIDs) != 2 {
		t.Fatalf("session from ctx = %#v %v", ctxIDs, err)
	}
	seen := map[string]bool{}
	for _, id := range ids {
		seen[id] = true
	}
	if len(ids) != 2 || !seen["co-a"] || !seen["co-b"] || seen["co-dead"] || seen["co-gone"] {
		t.Fatalf("active companies = %#v", ids)
	}

	const failCompany = "fail-system-job-company-list"
	if err := db.Callback().Query().Before("gorm:query").Register(failCompany, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "base_company" {
			_ = tx.AddError(errors.New("company db down"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = db.Callback().Query().Remove(failCompany)
	})
	if ids, err := ListActiveCompanyIDs(context.Background(), runtimeScope); err == nil || ids != nil {
		t.Fatalf("company list error = %#v %v", ids, err)
	}

	plainDB := openDB(t)
	if err := plainDB.Exec(`CREATE TABLE base_company (id TEXT PRIMARY KEY)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := plainDB.Exec(`INSERT INTO base_company (id) VALUES (?), (?)`, "co-b", "co-a").Error; err != nil {
		t.Fatal(err)
	}
	plainIDs, err := ListActiveCompanyIDs(context.Background(), newScope(t, plainDB))
	if err != nil || len(plainIDs) != 2 {
		t.Fatalf("company list without flags = %#v %v", plainIDs, err)
	}
}

func TestStampSystemJobCompanyContext(t *testing.T) {
	t.Parallel()
	StampSystemJobCompanyContext(nil, []string{"co-a"}, "co-a")

	empty := map[string]any{}
	StampSystemJobCompanyContext(empty, nil, "co-a")
	if _, ok := empty["ctx"]; ok {
		t.Fatalf("empty company list should leave jsCtx unchanged: %#v", empty)
	}

	jsCtx := map[string]any{"ctx": map[string]any{"lang": "en"}}
	StampSystemJobCompanyContext(jsCtx, []string{" co-b ", "co-a", "co-b", ""}, "co-a")
	ctxMap := jsCtx["ctx"].(map[string]any)
	if ctxMap["activeCompanyId"] != "co-a" {
		t.Fatalf("home company should stay active: %#v", ctxMap)
	}
	enabled, ok := ctxMap["enabledCompanyIds"].([]string)
	if !ok || len(enabled) != 2 || enabled[0] != "co-b" || enabled[1] != "co-a" {
		t.Fatalf("enabled companies = %#v", ctxMap["enabledCompanyIds"])
	}
	if ctxMap["lang"] != "en" {
		t.Fatalf("existing ctx keys should stay: %#v", ctxMap)
	}

	fallback := map[string]any{}
	StampSystemJobCompanyContext(fallback, []string{"co-b", "co-a"}, "co-missing")
	fallbackCtx := fallback["ctx"].(map[string]any)
	if fallbackCtx["activeCompanyId"] != "co-b" {
		t.Fatalf("missing home should use the first listed company: %#v", fallbackCtx)
	}
	if containsCompanyID([]string{"co-a"}, "  ") {
		t.Fatal("blank company id should not match")
	}
}
