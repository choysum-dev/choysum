// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"testing"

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
}
