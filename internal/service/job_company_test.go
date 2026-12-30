// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/config"
)

func TestHydrateJobCompanyContext(t *testing.T) {
	hydrateJobCompanyContext(nil, nil, "u1")

	cfg := &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()}
	runtimeScope := taskFlowScope(t, cfg)
	if err := runtimeScope.db.Exec(`CREATE TABLE auth_user (
		id TEXT PRIMARY KEY,
		company_id TEXT,
		active_company_id TEXT,
		enabled_company_ids TEXT
	)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids) VALUES (?, ?, ?, ?)`,
		"scheduler-1", "co-1", "co-1", `["co-1"]`,
	).Error; err != nil {
		t.Fatal(err)
	}

	kept := map[string]interface{}{"ctx": map[string]any{"activeCompanyId": "keep-co"}}
	hydrateJobCompanyContext(runtimeScope, kept, "scheduler-1")
	if kept["ctx"].(map[string]any)["activeCompanyId"] != "keep-co" {
		t.Fatalf("existing company overwritten: %#v", kept["ctx"])
	}

	jsCtx := map[string]interface{}{}
	hydrateJobCompanyContext(runtimeScope, jsCtx, "scheduler-1")
	ctxMap := jsCtx["ctx"].(map[string]any)
	if ctxMap["activeCompanyId"] != "co-1" {
		t.Fatalf("hydrated ctx = %#v", ctxMap)
	}
	identitySnap, _ := jsCtx["identity"].(map[string]any)
	allowed, _ := identitySnap["allowedCompanyIds"].([]string)
	if len(allowed) != 1 || allowed[0] != "co-1" {
		t.Fatalf("hydrated allowed = %#v", identitySnap)
	}

	keptIdentity := map[string]interface{}{
		"ctx":      map[string]any{"activeCompanyId": "keep-co", "lang": "en_US", "tz": "UTC"},
		"identity": map[string]any{"allowedCompanyIds": []string{"keep-co"}},
	}
	hydrateJobCompanyContext(runtimeScope, keptIdentity, "scheduler-1")
	if keptIdentity["ctx"].(map[string]any)["activeCompanyId"] != "keep-co" {
		t.Fatalf("token company overwritten: %#v", keptIdentity["ctx"])
	}

	missing := map[string]interface{}{"ctx": map[string]any{}}
	hydrateJobCompanyContext(runtimeScope, missing, "no-such-user")
	if _, ok := missing["ctx"].(map[string]any)["activeCompanyId"]; ok {
		t.Fatalf("missing user should stay empty: %#v", missing["ctx"])
	}

	blankCtx := map[string]interface{}{"ctx": "not-a-map"}
	hydrateJobCompanyContext(runtimeScope, blankCtx, "scheduler-1")
	if blankCtx["ctx"].(map[string]any)["activeCompanyId"] != "co-1" {
		t.Fatalf("replaced ctx = %#v", blankCtx["ctx"])
	}

	complete := map[string]interface{}{
		"ctx":      map[string]any{"activeCompanyId": "keep-co", "lang": "en_US", "tz": "Asia/Shanghai"},
		"identity": map[string]any{"allowedCompanyIds": []any{"keep-co", "  ", 3}},
	}
	hydrateJobCompanyContext(runtimeScope, complete, "scheduler-1")
	if complete["ctx"].(map[string]any)["tz"] != "Asia/Shanghai" {
		t.Fatalf("complete identity rewritten: %#v", complete["ctx"])
	}

	if err := runtimeScope.db.Exec(`ALTER TABLE auth_user ADD COLUMN language_id TEXT`).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`ALTER TABLE auth_user ADD COLUMN timezone TEXT`).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`CREATE TABLE base_language (id TEXT PRIMARY KEY, code TEXT, is_active BOOLEAN)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`CREATE TABLE base_company (id TEXT PRIMARY KEY, timezone TEXT, is_active BOOLEAN)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`UPDATE auth_user SET language_id = ?, timezone = ? WHERE id = ?`, "lang-1", "Asia/Tokyo", "scheduler-1").Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO base_language (id, code, is_active) VALUES (?, ?, ?)`, "lang-1", "zh_CN", true).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO base_company (id, timezone, is_active) VALUES (?, ?, ?)`, "co-1", "Asia/Tokyo", true).Error; err != nil {
		t.Fatal(err)
	}

	legacyUTC := map[string]interface{}{"ctx": map[string]any{"tz": "UTC"}}
	hydrateJobCompanyContext(runtimeScope, legacyUTC, "scheduler-1")
	if legacyUTC["ctx"].(map[string]any)["lang"] != "zh_CN" || legacyUTC["ctx"].(map[string]any)["tz"] != "Asia/Tokyo" {
		t.Fatalf("legacy UTC hydrate = %#v", legacyUTC["ctx"])
	}

	tokenUTC := auth.ContextWithIdentity(context.Background(), &testIdentity{
		userID:  "scheduler-1",
		tokenID: "tok-utc",
		meta:    map[string]any{"timezone": "UTC"},
	})
	explicitUTC := map[string]interface{}{
		"ctx":      map[string]any{"activeCompanyId": "co-1", "lang": "zh_CN", "tz": "UTC"},
		"identity": map[string]any{"allowedCompanyIds": []string{"co-1"}},
	}
	hydrateJobCompanyContext(runtimeScope.WithContext(tokenUTC), explicitUTC, "scheduler-1")
	if explicitUTC["ctx"].(map[string]any)["tz"] != "UTC" {
		t.Fatalf("explicit UTC overwritten: %#v", explicitUTC["ctx"])
	}

	if jobTokenHasTimezone(nil) || jobTokenHasTimezone(runtimeScope) {
		t.Fatal("missing identity should not count as a stamped timezone")
	}
	tzOnly := auth.ContextWithIdentity(context.Background(), &testIdentity{
		userID:  "scheduler-1",
		tokenID: "tok-tz",
		meta:    map[string]any{"tz": "UTC"},
	})
	if !jobTokenHasTimezone(runtimeScope.WithContext(tzOnly)) {
		t.Fatal("tz metadata should count as a stamped timezone")
	}
	nilMeta := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "scheduler-1", tokenID: "tok-nil"})
	if jobTokenHasTimezone(runtimeScope.WithContext(nilMeta)) {
		t.Fatal("nil metadata should not count as a stamped timezone")
	}

	if err := runtimeScope.db.Exec(`UPDATE auth_user SET timezone = ? WHERE id = ?`, "", "scheduler-1").Error; err != nil {
		t.Fatal(err)
	}
	companyTzOnly := map[string]interface{}{"ctx": map[string]any{"tz": "UTC"}}
	hydrateJobCompanyContext(runtimeScope, companyTzOnly, "scheduler-1")
	if companyTzOnly["ctx"].(map[string]any)["tz"] != "Asia/Tokyo" {
		t.Fatalf("company timezone fallback = %#v", companyTzOnly["ctx"])
	}
}

func TestStampSystemJobCompanyContext(t *testing.T) {
	if err := stampSystemJobCompanyContext(context.Background(), nil, nil); err != nil {
		t.Fatal(err)
	}

	cfg := &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()}
	runtimeScope := taskFlowScope(t, cfg)
	jsCtx := map[string]interface{}{"ctx": map[string]any{}}
	if err := stampSystemJobCompanyContext(context.Background(), runtimeScope, jsCtx); err != nil {
		t.Fatal(err)
	}
	if _, ok := jsCtx["ctx"].(map[string]any)["enabledCompanyIds"]; ok {
		t.Fatalf("missing company table should leave ctx empty: %#v", jsCtx["ctx"])
	}

	if err := runtimeScope.db.Exec(`CREATE TABLE base_company (id TEXT PRIMARY KEY, is_active BOOLEAN, deleted_at DATETIME)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(
		`INSERT INTO base_company (id, is_active) VALUES (?, ?), (?, ?), (?, ?)`,
		"co-a", true, "co-b", true, "co-dead", false,
	).Error; err != nil {
		t.Fatal(err)
	}

	if err := stampSystemJobCompanyContext(context.Background(), runtimeScope, jsCtx); err != nil {
		t.Fatal(err)
	}
	ctxMap := jsCtx["ctx"].(map[string]any)
	enabled, _ := ctxMap["enabledCompanyIds"].([]string)
	if len(enabled) != 2 {
		t.Fatalf("system job companies = %#v", ctxMap)
	}
	seen := map[string]bool{}
	for _, id := range enabled {
		seen[id] = true
	}
	if !seen["co-a"] || !seen["co-b"] || seen["co-dead"] {
		t.Fatalf("system job enabled companies = %#v", enabled)
	}
	active, _ := ctxMap["activeCompanyId"].(string)
	if active == "" || !seen[active] {
		t.Fatalf("system job active company = %#v", ctxMap)
	}
	if _, ok := jsCtx["identity"]; ok {
		if identity, _ := jsCtx["identity"].(map[string]any); len(identity) > 0 {
			t.Fatalf("system job stamp should not rewrite identity: %#v", identity)
		}
	}
}
