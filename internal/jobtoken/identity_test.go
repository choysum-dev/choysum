// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/dynamicpb"
	"gorm.io/gorm"
)

func TestLookupUserIdentitySnapshotUsesGrantAllowedCompanies(t *testing.T) {
	runtimeScope := newCompanyDBScope(t)
	if err := runtimeScope.db.Exec(`ALTER TABLE auth_user ADD COLUMN language_id TEXT`).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`ALTER TABLE auth_user ADD COLUMN timezone TEXT`).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`ALTER TABLE auth_user ADD COLUMN updated_at DATETIME`).Error; err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{
		`CREATE TABLE auth_user_role (id TEXT PRIMARY KEY, user_id TEXT, role_id TEXT, grant_all_companies BOOLEAN, grant_company_id TEXT, deleted_at DATETIME, updated_at DATETIME)`,
		`CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT, deleted_at DATETIME)`,
		`CREATE TABLE base_company (id TEXT PRIMARY KEY, timezone TEXT, is_active BOOLEAN, deleted_at DATETIME)`,
		`CREATE TABLE base_language (id TEXT PRIMARY KEY, code TEXT, is_active BOOLEAN)`,
	} {
		if err := runtimeScope.db.Exec(stmt).Error; err != nil {
			t.Fatal(err)
		}
	}

	updated := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids, language_id, timezone, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		"u-grant", "co-home", "co-home", `["co-home","co-extra"]`, "lang-1", "Asia/Shanghai", updated,
	).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO base_company (id, timezone, is_active) VALUES (?, ?, ?), (?, ?, ?)`,
		"co-home", "Asia/Shanghai", true, "co-extra", "UTC", true).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO base_language (id, code, is_active) VALUES (?, ?, ?)`, "lang-1", "zh_CN", true).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role-user", "auth.user").Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user_role (id, user_id, role_id, grant_all_companies, grant_company_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
		"ur-1", "u-grant", "role-user", false, "co-home", updated,
	).Error; err != nil {
		t.Fatal(err)
	}

	snap := LookupUserIdentitySnapshot(runtimeScope, "u-grant")
	if !snap.Found {
		t.Fatal("expected snapshot")
	}
	if snap.ActiveCompanyID != "co-home" {
		t.Fatalf("active = %q", snap.ActiveCompanyID)
	}
	if len(snap.AllowedCompanyIDs) != 1 || snap.AllowedCompanyIDs[0] != "co-home" {
		t.Fatalf("allowed = %#v", snap.AllowedCompanyIDs)
	}
	if len(snap.EnabledCompanyIDs) != 1 || snap.EnabledCompanyIDs[0] != "co-home" {
		t.Fatalf("enabled should drop companies outside allowed: %#v", snap.EnabledCompanyIDs)
	}
	if snap.Language != "zh_CN" || snap.Timezone != "Asia/Shanghai" || snap.CompanyTimezone != "Asia/Shanghai" {
		t.Fatalf("locale = %#v", snap)
	}

	meta := map[string]interface{}{"purpose": "task_job"}
	if err := AttachUserIdentityMetadata(runtimeScope, "u-grant", meta); err != nil {
		t.Fatal("attach failed")
	}
	if meta["allowedCompanyIds"].([]string)[0] != "co-home" {
		t.Fatalf("metadata = %#v", meta)
	}
	if _, ok := meta["enabledCompanyIds"].([]string); !ok {
		t.Fatalf("enabled missing: %#v", meta)
	}
}

func TestAttachUserIdentityMetadataMissingUser(t *testing.T) {
	runtimeScope := newCompanyDBScope(t)
	meta := map[string]interface{}{"purpose": "task_job"}
	if err := AttachUserIdentityMetadata(runtimeScope, "missing", meta); err != ErrSchedulerUserNotFound {
		t.Fatalf("missing user should fail closed: %v", err)
	}
}

func TestIssueTaskJobTokenRejectsMissingSchedulerUser(t *testing.T) {
	methodDesc, err := MethodDesc()
	if err != nil {
		t.Fatalf("MethodDesc: %v", err)
	}
	runtimeScope := newCompanyDBScope(t)
	handler := NewService(runtimeScope, &fakeAuthenticator{issueToken: "issued", issueExp: 1}).unaryHandler(methodDesc)
	req := dynamicpb.NewMessage(methodDesc.Input())
	if err := converter.MapToMessage(map[string]interface{}{
		"job_id":               "job-missing-user",
		"target_app":           "meta",
		"full_method":          "meta.MetaModuleOperation/Execute",
		"scheduler_user_id":    "missing",
		"triggered_by_user_id": "u-2",
		"attempt":              int64(1),
		"ttl_ms":               int64(5000),
	}, req); err != nil {
		t.Fatal(err)
	}
	_, err = handler(metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret")), req)
	if status.Code(err) != codes.InvalidArgument {
		t.Fatalf("missing scheduler user = %v", err)
	}
}

func TestIssueTaskJobTokenRetriesIdentityReadError(t *testing.T) {
	methodDesc, err := MethodDesc()
	if err != nil {
		t.Fatalf("MethodDesc: %v", err)
	}
	runtimeScope := newCompanyDBScope(t)
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids) VALUES (?, ?, ?, ?)`,
		"u-live", "co-1", "co-1", `["co-1"]`,
	).Error; err != nil {
		t.Fatal(err)
	}
	const failRead = "fail-scheduler-user-read"
	if err := runtimeScope.db.Callback().Query().Before("gorm:query").Register(failRead, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "auth_user" {
			_ = tx.AddError(errors.New("db down"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = runtimeScope.db.Callback().Query().Remove(failRead)
	})

	handler := NewService(runtimeScope, &fakeAuthenticator{issueToken: "issued", issueExp: 1}).unaryHandler(methodDesc)
	req := dynamicpb.NewMessage(methodDesc.Input())
	if err := converter.MapToMessage(map[string]interface{}{
		"job_id":               "job-read-error",
		"target_app":           "meta",
		"full_method":          "meta.MetaModuleOperation/Execute",
		"scheduler_user_id":    "u-live",
		"triggered_by_user_id": "u-2",
		"attempt":              int64(1),
		"ttl_ms":               int64(5000),
	}, req); err != nil {
		t.Fatal(err)
	}
	_, err = handler(metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret")), req)
	if status.Code(err) != codes.Unavailable {
		t.Fatalf("identity read error = %v", err)
	}
}

func TestIssueTaskJobTokenRetriesGrantReadError(t *testing.T) {
	methodDesc, err := MethodDesc()
	if err != nil {
		t.Fatalf("MethodDesc: %v", err)
	}
	runtimeScope := newCompanyDBScope(t)
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids) VALUES (?, ?, ?, ?)`,
		"u-live", "co-1", "co-1", `["co-1"]`,
	).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`CREATE TABLE auth_user_role (id TEXT PRIMARY KEY, user_id TEXT, role_id TEXT, grant_all_companies BOOLEAN, grant_company_id TEXT, deleted_at DATETIME)`).Error; err != nil {
		t.Fatal(err)
	}
	const failGrant = "fail-scheduler-grant-read"
	if err := runtimeScope.db.Callback().Query().Before("gorm:query").Register(failGrant, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "auth_user_role" {
			_ = tx.AddError(errors.New("grant db down"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = runtimeScope.db.Callback().Query().Remove(failGrant)
	})

	authn := &fakeAuthenticator{issueToken: "issued", issueExp: 1}
	handler := NewService(runtimeScope, authn).unaryHandler(methodDesc)
	req := dynamicpb.NewMessage(methodDesc.Input())
	if err := converter.MapToMessage(map[string]interface{}{
		"job_id":               "job-grant-read-error",
		"target_app":           "meta",
		"full_method":          "meta.MetaModuleOperation/Execute",
		"scheduler_user_id":    "u-live",
		"triggered_by_user_id": "u-2",
		"attempt":              int64(1),
		"ttl_ms":               int64(5000),
	}, req); err != nil {
		t.Fatal(err)
	}
	_, err = handler(metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret")), req)
	if status.Code(err) != codes.Unavailable {
		t.Fatalf("grant read error = %v", err)
	}
	if authn.lastUserID != "" {
		t.Fatalf("grant read error must not issue a token, lastUserID=%q", authn.lastUserID)
	}
	if LookupUserIdentitySnapshot(runtimeScope, "u-live").Found {
		t.Fatal("grant read error should yield an empty lookup snapshot")
	}
}

func TestIssueTaskJobTokenRetriesCompanyTimezoneReadError(t *testing.T) {
	methodDesc, err := MethodDesc()
	if err != nil {
		t.Fatalf("MethodDesc: %v", err)
	}
	runtimeScope := newCompanyDBScope(t)
	if err := runtimeScope.db.Exec(`ALTER TABLE auth_user ADD COLUMN language_id TEXT`).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`ALTER TABLE auth_user ADD COLUMN timezone TEXT`).Error; err != nil {
		t.Fatal(err)
	}
	for _, stmt := range []string{
		`CREATE TABLE auth_user_role (id TEXT PRIMARY KEY, user_id TEXT, role_id TEXT, grant_all_companies BOOLEAN, grant_company_id TEXT, deleted_at DATETIME, updated_at DATETIME)`,
		`CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT, deleted_at DATETIME)`,
		`CREATE TABLE base_company (id TEXT PRIMARY KEY, timezone TEXT, is_active BOOLEAN, deleted_at DATETIME)`,
		`CREATE TABLE base_language (id TEXT PRIMARY KEY, code TEXT, is_active BOOLEAN)`,
	} {
		if err := runtimeScope.db.Exec(stmt).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids, language_id, timezone) VALUES (?, ?, ?, ?, ?, ?)`,
		"u-live", "co-1", "co-1", `["co-1"]`, "lang-1", "UTC",
	).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO base_company (id, timezone, is_active) VALUES (?, ?, ?)`, "co-1", "Asia/Shanghai", true).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO base_language (id, code, is_active) VALUES (?, ?, ?)`, "lang-1", "zh_CN", true).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role-user", "auth.user").Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user_role (id, user_id, role_id, grant_all_companies, grant_company_id) VALUES (?, ?, ?, ?, ?)`,
		"ur-live", "u-live", "role-user", false, "co-1",
	).Error; err != nil {
		t.Fatal(err)
	}
	const failCompanyTz = "fail-issue-company-tz-read"
	if err := runtimeScope.db.Callback().Query().Before("gorm:query").Register(failCompanyTz, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "base_company" {
			_ = tx.AddError(errors.New("company tz db down"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = runtimeScope.db.Callback().Query().Remove(failCompanyTz)
	})

	authn := &fakeAuthenticator{issueToken: "issued", issueExp: 1}
	handler := NewService(runtimeScope, authn).unaryHandler(methodDesc)
	req := dynamicpb.NewMessage(methodDesc.Input())
	if err := converter.MapToMessage(map[string]interface{}{
		"job_id":               "job-company-tz-read-error",
		"target_app":           "meta",
		"full_method":          "meta.MetaModuleOperation/Execute",
		"scheduler_user_id":    "u-live",
		"triggered_by_user_id": "u-2",
		"attempt":              int64(1),
		"ttl_ms":               int64(5000),
	}, req); err != nil {
		t.Fatal(err)
	}
	_, err = handler(metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret")), req)
	if status.Code(err) != codes.Unavailable {
		t.Fatalf("company timezone read error = %v", err)
	}
	if authn.lastUserID != "" {
		t.Fatalf("company timezone read error must not issue a token, lastUserID=%q", authn.lastUserID)
	}
}

func TestAttachUserIdentityMetadataRetriesLocaleAndPermReadErrors(t *testing.T) {
	setup := func(t *testing.T) *companyDBScope {
		t.Helper()
		runtimeScope := newCompanyDBScope(t)
		if err := runtimeScope.db.Exec(`ALTER TABLE auth_user ADD COLUMN language_id TEXT`).Error; err != nil {
			t.Fatal(err)
		}
		if err := runtimeScope.db.Exec(`ALTER TABLE auth_user ADD COLUMN timezone TEXT`).Error; err != nil {
			t.Fatal(err)
		}
		if err := runtimeScope.db.Exec(`ALTER TABLE auth_user ADD COLUMN updated_at DATETIME`).Error; err != nil {
			t.Fatal(err)
		}
		for _, stmt := range []string{
			`CREATE TABLE auth_user_role (id TEXT PRIMARY KEY, user_id TEXT, role_id TEXT, grant_all_companies BOOLEAN, grant_company_id TEXT, deleted_at DATETIME, updated_at DATETIME)`,
			`CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT, deleted_at DATETIME)`,
			`CREATE TABLE base_company (id TEXT PRIMARY KEY, timezone TEXT, is_active BOOLEAN, deleted_at DATETIME)`,
			`CREATE TABLE base_language (id TEXT PRIMARY KEY, code TEXT, is_active BOOLEAN)`,
		} {
			if err := runtimeScope.db.Exec(stmt).Error; err != nil {
				t.Fatal(err)
			}
		}
		if err := runtimeScope.db.Exec(
			`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids, language_id, timezone) VALUES (?, ?, ?, ?, ?, ?)`,
			"u-live", "co-1", "co-1", `["co-1"]`, "lang-1", "UTC",
		).Error; err != nil {
			t.Fatal(err)
		}
		if err := runtimeScope.db.Exec(`INSERT INTO base_company (id, timezone, is_active) VALUES (?, ?, ?)`, "co-1", "UTC", true).Error; err != nil {
			t.Fatal(err)
		}
		if err := runtimeScope.db.Exec(`INSERT INTO base_language (id, code, is_active) VALUES (?, ?, ?)`, "lang-1", "zh_CN", true).Error; err != nil {
			t.Fatal(err)
		}
		if err := runtimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role-user", "auth.user").Error; err != nil {
			t.Fatal(err)
		}
		if err := runtimeScope.db.Exec(
			`INSERT INTO auth_user_role (id, user_id, role_id, grant_all_companies, grant_company_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
			"ur-live", "u-live", "role-user", false, "co-1", time.Now().UTC(),
		).Error; err != nil {
			t.Fatal(err)
		}
		return runtimeScope
	}

	langScope := setup(t)
	const failLang = "fail-language-read"
	if err := langScope.db.Callback().Query().Before("gorm:query").Register(failLang, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "base_language" {
			_ = tx.AddError(errors.New("language db down"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = langScope.db.Callback().Query().Remove(failLang)
	})
	if err := AttachUserIdentityMetadata(langScope, "u-live", map[string]interface{}{}); err == nil {
		t.Fatal("language read error should fail attach")
	}

	permScope := setup(t)
	const failPerm = "fail-perm-max-read"
	failPermMax := func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "auth_user_role" {
			_ = tx.AddError(errors.New("perm db down"))
		}
	}
	if err := permScope.db.Callback().Row().Before("gorm:row").Register(failPerm, failPermMax); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = permScope.db.Callback().Row().Remove(failPerm)
	})
	if err := AttachUserIdentityMetadata(permScope, "u-live", map[string]interface{}{}); err == nil {
		t.Fatal("perm state read error should fail attach")
	}
}

func TestLookupUserIdentitySnapshotPlatformAdminGetsActiveCompanies(t *testing.T) {
	runtimeScope := newCompanyDBScope(t)
	for _, stmt := range []string{
		`CREATE TABLE auth_user_role (id TEXT PRIMARY KEY, user_id TEXT, role_id TEXT, grant_all_companies BOOLEAN, grant_company_id TEXT, deleted_at DATETIME, updated_at DATETIME)`,
		`CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT, deleted_at DATETIME)`,
		`CREATE TABLE base_company (id TEXT PRIMARY KEY, timezone TEXT, is_active BOOLEAN, deleted_at DATETIME)`,
	} {
		if err := runtimeScope.db.Exec(stmt).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids) VALUES (?, ?, ?, ?)`,
		"u-admin", "co-a", "co-a", `["co-a"]`,
	).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO base_company (id, timezone, is_active) VALUES (?, ?, ?), (?, ?, ?), (?, ?, ?)`,
		"co-a", "UTC", true, "co-b", "UTC", true, "co-dead", "UTC", false).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?), (?, ?)`, "role-admin", "auth.admin", "role-user", "auth.user").Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user_role (id, user_id, role_id, grant_all_companies, grant_company_id) VALUES (?, ?, ?, ?, ?)`,
		"ur-admin", "u-admin", "role-admin", true, "",
	).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids) VALUES (?, ?, ?, ?)`,
		"u-global-user", "co-a", "co-a", `["co-a"]`,
	).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user_role (id, user_id, role_id, grant_all_companies, grant_company_id) VALUES (?, ?, ?, ?, ?)`,
		"ur-global-user", "u-global-user", "role-user", true, "",
	).Error; err != nil {
		t.Fatal(err)
	}

	admin := LookupUserIdentitySnapshot(runtimeScope, "u-admin")
	if !admin.Found || len(admin.AllowedCompanyIDs) != 2 {
		t.Fatalf("admin allowed = %#v", admin)
	}
	seen := map[string]bool{}
	for _, id := range admin.AllowedCompanyIDs {
		seen[id] = true
	}
	if !seen["co-a"] || !seen["co-b"] || seen["co-dead"] {
		t.Fatalf("admin allowed companies = %#v", admin.AllowedCompanyIDs)
	}

	globalUser := LookupUserIdentitySnapshot(runtimeScope, "u-global-user")
	if !globalUser.Found || len(globalUser.AllowedCompanyIDs) != 0 {
		t.Fatalf("non-admin global grant should not expand companies: %#v", globalUser.AllowedCompanyIDs)
	}
}

func TestLookupUserIdentitySnapshotUngrantedUsersStayCompanyEmpty(t *testing.T) {
	runtimeScope := newCompanyDBScope(t)
	for _, stmt := range []string{
		`CREATE TABLE auth_user_role (id TEXT PRIMARY KEY, user_id TEXT, role_id TEXT, grant_all_companies BOOLEAN, grant_company_id TEXT, deleted_at DATETIME)`,
		`CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT, deleted_at DATETIME)`,
		`CREATE TABLE base_company (id TEXT PRIMARY KEY, timezone TEXT, is_active BOOLEAN, deleted_at DATETIME)`,
		`CREATE TABLE meta_model_data (id TEXT PRIMARY KEY, module TEXT, name TEXT, res_id TEXT)`,
	} {
		if err := runtimeScope.db.Exec(stmt).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids) VALUES (?, ?, ?, ?), (?, ?, ?, ?)`,
		"u-choybot", "co-a", "co-a", `[]`,
		"u-plain", "co-a", "co-a", `["co-a"]`,
	).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO base_company (id, timezone, is_active) VALUES (?, ?, ?), (?, ?, ?)`,
		"co-a", "UTC", true, "co-b", "UTC", true).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO meta_model_data (id, module, name, res_id) VALUES (?, ?, ?, ?)`,
		"md-choybot", "auth", "user_choybot", "u-choybot").Error; err != nil {
		t.Fatal(err)
	}

	bot := LookupUserIdentitySnapshot(runtimeScope, "u-choybot")
	if !bot.Found || bot.ActiveCompanyID != "" || len(bot.AllowedCompanyIDs) != 0 || len(bot.EnabledCompanyIDs) != 0 {
		t.Fatalf("system user snapshot should stay grant-empty: %#v", bot)
	}
	plain := LookupUserIdentitySnapshot(runtimeScope, "u-plain")
	if !plain.Found || plain.ActiveCompanyID != "" || len(plain.AllowedCompanyIDs) != 0 || len(plain.EnabledCompanyIDs) != 0 {
		t.Fatalf("ungranted user should stay company-empty: %#v", plain)
	}

	meta := map[string]interface{}{}
	if err := AttachUserIdentityMetadata(runtimeScope, "u-choybot", meta); err != nil {
		t.Fatal(err)
	}
	if _, ok := meta["activeCompanyId"]; ok {
		t.Fatalf("system user token should omit company scope: %#v", meta)
	}
	if _, ok := meta["enabledCompanyIds"]; ok {
		t.Fatalf("system user token should omit enabled companies: %#v", meta)
	}
}

func TestComputeTokenCompanyScopeMatchesLoginRules(t *testing.T) {
	active, enabled := computeTokenCompanyScope([]string{"co-a", "co-b"}, "co-b", []string{"co-b", "co-x"}, "co-a")
	if active != "co-b" || len(enabled) != 1 || enabled[0] != "co-b" {
		t.Fatalf("scope = %q %#v", active, enabled)
	}
	active, enabled = computeTokenCompanyScope(nil, "co-a", []string{"co-a"}, "co-a")
	if active != "" || len(enabled) != 0 {
		t.Fatalf("empty allowed should clear company scope, got %q %#v", active, enabled)
	}
}
