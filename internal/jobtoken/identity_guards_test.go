// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"errors"
	"testing"
	"time"

	"gorm.io/gorm"
)

func TestAttachUserIdentityMetadataGuardPaths(t *testing.T) {
	if err := AttachUserIdentityMetadata(nil, "u1", nil); err != nil {
		t.Fatal("nil metadata should be a no-op")
	}
	if err := AttachUserIdentityMetadata(nil, "  ", map[string]interface{}{}); err != nil {
		t.Fatal("blank user should be a no-op")
	}
	if err := AttachUserIdentityMetadata(nil, "u1", map[string]interface{}{}); err != nil {
		t.Fatal("nil scope should be a no-op")
	}
}

func TestLookupUserIdentitySnapshotGuardAndFallbackPaths(t *testing.T) {
	if LookupUserIdentitySnapshot(nil, "u1").Found {
		t.Fatal("nil scope should miss")
	}
	if LookupUserIdentitySnapshot(newCompanyDBScope(t), "  ").Found {
		t.Fatal("blank user should miss")
	}

	noTable := newCompanyDBScope(t)
	if err := noTable.db.Exec(`DROP TABLE auth_user`).Error; err != nil {
		t.Fatal(err)
	}
	if LookupUserIdentitySnapshot(noTable, "u1").Found {
		t.Fatal("missing user table should miss")
	}

	runtimeScope := newCompanyDBScope(t)
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids) VALUES (?, ?, ?, ?)`,
		"u-fallback", "co-home", "co-home", `[]`,
	).Error; err != nil {
		t.Fatal(err)
	}
	snap := LookupUserIdentitySnapshot(runtimeScope, "u-fallback")
	if !snap.Found || snap.ActiveCompanyID != "co-home" || len(snap.AllowedCompanyIDs) != 1 {
		t.Fatalf("grant-table fallback = %#v", snap)
	}

	meta := map[string]interface{}{}
	if err := AttachUserIdentityMetadata(runtimeScope, "u-fallback", meta); err != nil {
		t.Fatal("fallback attach failed")
	}
}

func TestLookupUserIdentitySnapshotLocaleAndGrantGuards(t *testing.T) {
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

	updated := time.Date(2026, 12, 2, 9, 0, 0, 0, time.UTC)
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user (id, company_id, active_company_id, enabled_company_ids, language_id, timezone, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		"u-locale", "co-b", "co-missing", `["co-a"]`, "lang-off", "Local", updated,
	).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO base_company (id, timezone, is_active) VALUES (?, ?, ?), (?, ?, ?)`,
		"co-a", "Not/A_Zone", true, "co-b", "UTC", true).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO base_language (id, code, is_active) VALUES (?, ?, ?)`, "lang-off", "zh_CN", false).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role-user", "auth.user").Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec(
		`INSERT INTO auth_user_role (id, user_id, role_id, grant_all_companies, grant_company_id, updated_at) VALUES (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?)`,
		"ur-a", "u-locale", "role-user", false, "co-a", updated,
		"ur-b", "u-locale", "role-user", false, "co-b", updated,
		"ur-dup", "u-locale", "role-user", false, "co-a", updated,
		"ur-blank", "u-locale", "role-user", false, "  ", updated,
	).Error; err != nil {
		t.Fatal(err)
	}

	snap := LookupUserIdentitySnapshot(runtimeScope, "u-locale")
	if !snap.Found {
		t.Fatal("expected snapshot")
	}
	if snap.ActiveCompanyID != "co-b" {
		t.Fatalf("home fallback active = %q", snap.ActiveCompanyID)
	}
	if snap.Language != "" || snap.Timezone != "" {
		t.Fatalf("inactive language and Local tz should be dropped: %#v", snap)
	}
	if snap.CompanyTimezone != "UTC" {
		t.Fatalf("company tz = %q", snap.CompanyTimezone)
	}
	if snap.PermStateVersion != updated.UnixMilli() {
		t.Fatalf("permStateVersion = %d want %d", snap.PermStateVersion, updated.UnixMilli())
	}

	meta := map[string]interface{}{}
	if err := AttachUserIdentityMetadata(runtimeScope, "u-locale", meta); err != nil {
		t.Fatal("attach failed")
	}
	if meta["permStateVersion"] != updated.UnixMilli() {
		t.Fatalf("metadata permStateVersion = %#v", meta["permStateVersion"])
	}
}

func TestLookupAllowedCompanyIDsQueryGuards(t *testing.T) {
	if ids, ok, err := lookupAllowedCompanyIDs(nil, "u1"); err != nil || ok || ids != nil {
		t.Fatalf("nil session = %#v %v %v", ids, ok, err)
	}

	noRole := newCompanyDBScope(t)
	if err := noRole.db.Exec(`CREATE TABLE auth_user_role (id TEXT PRIMARY KEY, user_id TEXT, grant_all_companies BOOLEAN, deleted_at DATETIME)`).Error; err != nil {
		t.Fatal(err)
	}
	if ok, err := hasPlatformAdminGrant(noRole.Session(), "u1"); err != nil || ok {
		t.Fatalf("missing auth_role should not count as admin: %v %v", ok, err)
	}
	if err := noRole.db.Exec(`CREATE TABLE auth_role (id TEXT PRIMARY KEY, deleted_at DATETIME)`).Error; err != nil {
		t.Fatal(err)
	}
	if ok, err := hasPlatformAdminGrant(noRole.Session(), "u1"); err == nil || ok {
		t.Fatalf("broken admin join should return a read error: %v %v", ok, err)
	}
	if ids, ok, err := lookupAllowedCompanyIDs(noRole.Session(), "u1"); err == nil || ok || ids != nil {
		t.Fatalf("admin grant read error = %#v %v %v", ids, ok, err)
	}

	brokenGrant := newCompanyDBScope(t)
	if err := brokenGrant.db.Exec(`CREATE TABLE auth_user_role (id TEXT PRIMARY KEY, user_id TEXT, role_id TEXT, grant_all_companies BOOLEAN, deleted_at DATETIME)`).Error; err != nil {
		t.Fatal(err)
	}
	ids, ok, err := lookupAllowedCompanyIDs(brokenGrant.Session(), "u1")
	if err == nil || ok || ids != nil {
		t.Fatalf("broken grant pluck = %#v %v %v", ids, ok, err)
	}

	adminScope := newCompanyDBScope(t)
	for _, stmt := range []string{
		`CREATE TABLE auth_user_role (id TEXT PRIMARY KEY, user_id TEXT, role_id TEXT, grant_all_companies BOOLEAN, grant_company_id TEXT, deleted_at DATETIME)`,
		`CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT, deleted_at DATETIME)`,
		`CREATE TABLE base_company (id TEXT PRIMARY KEY, timezone TEXT, is_active BOOLEAN, deleted_at DATETIME)`,
	} {
		if err := adminScope.db.Exec(stmt).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := adminScope.db.Exec(`INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role-admin", "auth.admin").Error; err != nil {
		t.Fatal(err)
	}
	if err := adminScope.db.Exec(
		`INSERT INTO auth_user_role (id, user_id, role_id, grant_all_companies, grant_company_id) VALUES (?, ?, ?, ?, ?)`,
		"ur-admin", "u-admin", "role-admin", true, "",
	).Error; err != nil {
		t.Fatal(err)
	}
	const failCompany = "fail-admin-company-read"
	if err := adminScope.db.Callback().Query().Before("gorm:query").Register(failCompany, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "base_company" {
			_ = tx.AddError(errors.New("company db down"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = adminScope.db.Callback().Query().Remove(failCompany)
	})
	ids, ok, err = lookupAllowedCompanyIDs(adminScope.Session(), "u-admin")
	if err == nil || ok || ids != nil {
		t.Fatalf("admin company pluck = %#v %v %v", ids, ok, err)
	}
}

func TestIdentityHelpersCoverBlankDuplicateAndInvalidTimezone(t *testing.T) {
	if got := uniqueCompanyIDs([]string{"", " co-a ", "co-a", "co-b"}); len(got) != 2 || got[0] != "co-a" || got[1] != "co-b" {
		t.Fatalf("unique = %#v", got)
	}
	if _, ok := normalizeIANATimezone("Local"); ok {
		t.Fatal("Local should be rejected")
	}
	if _, ok := normalizeIANATimezone("Not/A_Zone"); ok {
		t.Fatal("invalid zone should be rejected")
	}
	if unixMilliFromTimestamp("") != 0 || unixMilliFromTimestamp("nope") != 0 {
		t.Fatal("empty timestamps should be 0")
	}
	now := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	if unixMilliFromTimestamp(now.Format(time.RFC3339)) != now.UnixMilli() {
		t.Fatal("timestamp conversion")
	}

	active, enabled := computeTokenCompanyScope([]string{"co-a", "co-b"}, "gone", []string{"co-a"}, "also-gone")
	if active != "co-a" {
		t.Fatalf("allowed fallback active = %q", active)
	}
	if len(enabled) != 1 || enabled[0] != "co-a" {
		t.Fatalf("enabled should keep granted companies: %#v", enabled)
	}
	active, enabled = computeTokenCompanyScope([]string{"co-a", "co-b"}, "co-b", []string{"co-a"}, "co-a")
	if active != "co-b" || len(enabled) != 2 || enabled[0] != "co-b" {
		t.Fatalf("active should be prepended: %q %#v", active, enabled)
	}

	if got := storedCompanyFallback(userIdentityRow{CompanyID: "co-home"}); len(got) != 1 || got[0] != "co-home" {
		t.Fatalf("stored fallback = %#v", got)
	}

	runtimeScope := newCompanyDBScope(t)
	if code, err := lookupLanguageCode(runtimeScope.Session(), "missing"); err != nil || code != "" {
		t.Fatal("missing language table")
	}
	missingLangRow := newCompanyDBScope(t)
	if err := missingLangRow.db.Exec(`CREATE TABLE base_language (id TEXT PRIMARY KEY, code TEXT, is_active BOOLEAN)`).Error; err != nil {
		t.Fatal(err)
	}
	if code, err := lookupLanguageCode(missingLangRow.Session(), "missing"); err != nil || code != "" {
		t.Fatal("missing language row")
	}
	brokenLang := newCompanyDBScope(t)
	if err := brokenLang.db.Exec(`CREATE TABLE base_language (id TEXT PRIMARY KEY)`).Error; err != nil {
		t.Fatal(err)
	}
	if code, err := lookupLanguageCode(brokenLang.Session(), "lang-1"); err == nil || code != "" {
		t.Fatalf("broken language table = %q %v", code, err)
	}
	failLangScope := newCompanyDBScope(t)
	if err := failLangScope.db.Exec(`CREATE TABLE base_language (id TEXT PRIMARY KEY, code TEXT, is_active BOOLEAN)`).Error; err != nil {
		t.Fatal(err)
	}
	const failLangRead = "fail-language-code-read"
	if err := failLangScope.db.Callback().Query().Before("gorm:query").Register(failLangRead, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "base_language" {
			_ = tx.AddError(errors.New("language db down"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = failLangScope.db.Callback().Query().Remove(failLangRead)
	})
	if code, err := lookupLanguageCode(failLangScope.Session(), "lang-1"); err == nil || code != "" {
		t.Fatalf("language read error = %q %v", code, err)
	}
	if tz, err := lookupCompanyTimezone(runtimeScope.Session(), "co-1"); err != nil || tz != "" {
		t.Fatal("missing company table")
	}
	if ver, err := lookupPermStateVersion(runtimeScope.Session(), "u1"); err != nil || ver != 0 {
		t.Fatal("missing role table")
	}
	if err := runtimeScope.db.Exec(`CREATE TABLE auth_user_role (id TEXT PRIMARY KEY, user_id TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	if ver, err := lookupPermStateVersion(runtimeScope.Session(), "u1"); err != nil || ver != 0 {
		t.Fatal("missing updated_at")
	}
	if err := runtimeScope.db.Exec(`CREATE TABLE base_company (id TEXT PRIMARY KEY)`).Error; err != nil {
		t.Fatal(err)
	}
	if tz, err := lookupCompanyTimezone(runtimeScope.Session(), "co-1"); err != nil || tz != "" {
		t.Fatal("missing timezone column")
	}
	if err := runtimeScope.db.Exec(`ALTER TABLE base_company ADD COLUMN timezone TEXT`).Error; err != nil {
		t.Fatal(err)
	}
	if tz, err := lookupCompanyTimezone(runtimeScope.Session(), "missing"); err != nil || tz != "" {
		t.Fatal("missing company row")
	}
	if err := runtimeScope.db.Exec(`INSERT INTO base_company (id, timezone) VALUES (?, ?)`, "co-bad", "Not/A_Zone").Error; err != nil {
		t.Fatal(err)
	}
	if tz, err := lookupCompanyTimezone(runtimeScope.Session(), "co-bad"); err != nil || tz != "" {
		t.Fatal("invalid company timezone")
	}

	brokenCompany := newCompanyDBScope(t)
	if err := brokenCompany.db.Exec(`CREATE TABLE base_company (id TEXT PRIMARY KEY, timezone TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	const failCompanyTz = "fail-company-tz-read"
	if err := brokenCompany.db.Callback().Query().Before("gorm:query").Register(failCompanyTz, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "base_company" {
			_ = tx.AddError(errors.New("company tz db down"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = brokenCompany.db.Callback().Query().Remove(failCompanyTz)
	})
	if tz, err := lookupCompanyTimezone(brokenCompany.Session(), "co-1"); err == nil || tz != "" {
		t.Fatalf("company timezone read error = %q %v", tz, err)
	}

	brokenPerm := newCompanyDBScope(t)
	if err := brokenPerm.db.Exec(`CREATE TABLE auth_user_role (id TEXT PRIMARY KEY, user_id TEXT, updated_at DATETIME)`).Error; err != nil {
		t.Fatal(err)
	}
	const failPerm = "fail-perm-state-read"
	failPermRead := func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == "auth_user_role" {
			_ = tx.AddError(errors.New("perm db down"))
		}
	}
	if err := brokenPerm.db.Callback().Query().Before("gorm:query").Register(failPerm, failPermRead); err != nil {
		t.Fatal(err)
	}
	if err := brokenPerm.db.Callback().Row().Before("gorm:row").Register(failPerm, failPermRead); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = brokenPerm.db.Callback().Query().Remove(failPerm)
		_ = brokenPerm.db.Callback().Row().Remove(failPerm)
	})
	if ver, err := lookupPermStateVersion(brokenPerm.Session(), "u1"); err == nil || ver != 0 {
		t.Fatalf("perm state read error = %d %v", ver, err)
	}
}
