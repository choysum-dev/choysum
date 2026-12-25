// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import (
	"database/sql"
	"errors"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
	"gorm.io/gorm"
)

func seedDefaultRoleMethodCatalog(t *testing.T, ts *testScope) {
	t.Helper()
	mustExec(t, ts.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	mustExec(t, ts.db, `CREATE TABLE meta_application (id TEXT PRIMARY KEY, name TEXT, deleted_at DATETIME)`)
	mustExec(t, ts.db, `CREATE TABLE meta_model (id TEXT PRIMARY KEY, name TEXT, application TEXT, deleted_at DATETIME)`)
	mustExec(t, ts.db, `CREATE TABLE meta_service (id TEXT PRIMARY KEY, name TEXT, model_id TEXT, deleted_at DATETIME)`)
	if err := ts.db.AutoMigrate(&roleUiResourceGrantRow{}, &roleMethodAccessGrantRow{}); err != nil {
		t.Fatalf("automigrate grant tables failed: %v", err)
	}
	mustExec(t, ts.db, `INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role_user", "auth.user")
	mustExec(t, ts.db, `INSERT INTO meta_model (id, name, application) VALUES (?, ?, ?)`, "model_user", "User", "auth")
	mustExec(t, ts.db, `INSERT INTO meta_service (id, name, model_id) VALUES (?, ?, ?)`, "svc_search", "Search", "model_user")
}

func TestPersistUiResourceDefaultRoleMethodsNilSessionAndMissingTables(t *testing.T) {
	b := &WebModuleBuilder{runtimeScope: newTestScope()}
	if err := b.persistUiResourceDefaultRoleMethods(nil, map[string]string{"auth.user": "role_user"}); err != nil {
		t.Fatalf("nil session: %v", err)
	}

	ts := newTestScopeWithDB(t).(*testScope)
	mustExec(t, ts.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	if err := ts.db.AutoMigrate(&roleUiResourceGrantRow{}); err != nil {
		t.Fatal(err)
	}
	mustExec(t, ts.db, `INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role_user", "auth.user")
	b = &WebModuleBuilder{runtimeScope: ts}
	if err := b.persistUiResourceDefaultRoles([]*meta.UiResource{{
		BaseModel:    meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}},
		Name:         "auth.route.user_list",
		Requires:     []byte(`["rpc:/auth.User/Search"]`),
		DefaultRoles: []byte(`["auth.user"]`),
	}}); err != nil {
		t.Fatalf("missing method tables should skip Method seed, got %v", err)
	}
}

func TestPersistUiResourceDefaultRoleMethodsSeedBranches(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	seedDefaultRoleMethodCatalog(t, ts)
	mustExec(t, ts.db, `INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role_admin", "auth.admin")
	mustExec(t, ts.db, `INSERT INTO meta_service (id, name, model_id) VALUES (?, ?, ?), (?, ?, ?)`, "", "Ghost", "model_user", "svc_blank", "", "model_user")
	if err := ts.db.Table("auth_role_method_access").Create(&roleMethodAccessGrantRow{
		RoleId: sql.NullString{String: "role_admin", Valid: true},
		Allow:  true,
		Source: "manual",
	}).Error; err != nil {
		t.Fatalf("seed global Method allow: %v", err)
	}

	b := &WebModuleBuilder{runtimeScope: ts}
	roleIDs := map[string]string{
		"auth.user":  "role_user",
		"auth.admin": "role_admin",
		"blank":      "   ",
		"missing":    "",
	}

	if err := b.persistUiResourceDefaultRoleMethods([]*meta.UiResource{
		nil,
		{Name: "empty.requires", DefaultRoles: []byte(`["auth.user"]`)},
		{
			Name:         "auth.route.user_list",
			Requires:     []byte(`["oops","rpc:/auth.User/Search","rpc:/auth.User/Search","rpc:/ghost.Model/Search","rpc:/auth.User/Missing"]`),
			DefaultRoles: []byte(`["auth.user","auth.admin","missing","blank"]`),
		},
		{
			Name:         "auth.route.user_dup",
			Requires:     []byte(`["rpc:/auth.User/Search"]`),
			DefaultRoles: []byte(`["auth.user"]`),
		},
		{
			Name:         "auth.route.user_wild",
			Requires:     []byte(`["rpc:/auth.User/*"]`),
			DefaultRoles: []byte(`["auth.user"]`),
		},
	}, roleIDs); err != nil {
		t.Fatalf("seed Method grants: %v", err)
	}

	var rows []roleMethodAccessGrantRow
	if err := ts.db.Table("auth_role_method_access").Order("role_id, meta_service_id, meta_model_id").Find(&rows).Error; err != nil {
		t.Fatal(err)
	}
	var userSearch, userModel bool
	for _, row := range rows {
		if row.RoleId.String == "role_admin" && row.MetaServiceId.Valid {
			t.Fatalf("global Method allow must skip per-service seed, got %#v", rows)
		}
		if row.RoleId.String == "role_user" && row.MetaServiceId.String == "svc_search" {
			userSearch = true
		}
		if row.RoleId.String == "role_user" && row.MetaModelId.String == "model_user" && !row.MetaServiceId.Valid {
			userModel = true
		}
	}
	if !userSearch || !userModel {
		t.Fatalf("expected user Search + wildcard model grants, got %#v", rows)
	}

	if err := b.persistUiResourceDefaultRoleMethods([]*meta.UiResource{{
		Name:         "auth.route.user_list",
		Requires:     []byte(`["rpc:/auth.User/Search","rpc:/auth.User/*"]`),
		DefaultRoles: []byte(`["auth.user"]`),
	}}, roleIDs); err != nil {
		t.Fatalf("re-seed existing coverage: %v", err)
	}
	var after int64
	if err := ts.db.Table("auth_role_method_access").Where("role_id = ?", "role_user").Count(&after).Error; err != nil {
		t.Fatal(err)
	}
	if after != 2 {
		t.Fatalf("existing coverage must skip insert, user rows=%d", after)
	}
}

func TestDefaultRoleMethodAlreadyCovered(t *testing.T) {
	serviceGrant := roleMethodAccessGrantRow{MetaServiceId: sql.NullString{String: "svc_search", Valid: true}}
	modelGrant := roleMethodAccessGrantRow{MetaModelId: sql.NullString{String: "model_user", Valid: true}}
	existing := []existingDefaultRoleMethodRow{
		{RoleId: "role_other", MetaServiceId: sql.NullString{String: "svc_search", Valid: true}},
		{RoleId: "role_user", MetaServiceId: sql.NullString{String: "svc_search", Valid: true}, MetaModelId: sql.NullString{String: "model_user", Valid: true}},
		{RoleId: "role_user", MetaServiceId: sql.NullString{String: "svc_search", Valid: true}},
		{RoleId: "role_user", MetaModelId: sql.NullString{String: "model_user", Valid: true}},
		{RoleId: "role_user", MetaApplicationId: sql.NullString{String: "app_auth", Valid: true}},
	}
	if !defaultRoleMethodAlreadyCovered(existing, "role_user", serviceGrant) {
		t.Fatal("service-only existing row should cover service grant")
	}
	if !defaultRoleMethodAlreadyCovered(existing, "role_user", modelGrant) {
		t.Fatal("model-only existing row should cover model grant")
	}
	if defaultRoleMethodAlreadyCovered(existing[:2], "role_user", serviceGrant) {
		t.Fatal("mismatched role or mixed ids must not cover")
	}
}

func TestPersistUiResourceDefaultRolesInsertErrorWithoutUniqueIndex(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	mustExec(t, ts.db, `CREATE TABLE auth_role (id TEXT PRIMARY KEY, code TEXT)`)
	mustExec(t, ts.db, `CREATE TABLE auth_role_ui_resource (
		id TEXT PRIMARY KEY,
		created_at DATETIME,
		updated_at DATETIME,
		deleted_at DATETIME,
		created_uid TEXT,
		updated_uid TEXT,
		deleted_uid TEXT,
		role_id TEXT NOT NULL,
		allow INTEGER NOT NULL DEFAULT 1,
		meta_application_id TEXT,
		meta_ui_resource_id TEXT
	)`)
	mustExec(t, ts.db, `INSERT INTO auth_role (id, code) VALUES (?, ?)`, "role_user", "auth.user")
	if err := ts.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_auth_role_ui_resource_insert
		BEFORE INSERT ON auth_role_ui_resource
		BEGIN
			SELECT RAISE(ABORT, 'blocked grant insert');
		END`).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ts.db.Exec(`DROP TRIGGER IF EXISTS block_auth_role_ui_resource_insert`) })

	b := &WebModuleBuilder{runtimeScope: ts}
	err := b.persistUiResourceDefaultRoles([]*meta.UiResource{{
		BaseModel:    meta.BaseModel{Id: sql.NullString{String: "ui_1", Valid: true}},
		Name:         "menu.root",
		DefaultRoles: []byte(`["auth.user"]`),
	}})
	if err == nil || !strings.Contains(err.Error(), "insert defaultRoles role UI resources failed") {
		t.Fatalf("expected insert error without unique index, got %v", err)
	}
}

func defaultRoleMethodSeedResources() []*meta.UiResource {
	return []*meta.UiResource{{
		Requires:     []byte(`["rpc:/auth.User/Search"]`),
		DefaultRoles: []byte(`["auth.user"]`),
	}}
}

func TestPersistUiResourceDefaultRoleMethodsGlobalAllowQueryError(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	mustExec(t, ts.db, `CREATE TABLE auth_role_method_access (id TEXT PRIMARY KEY)`)
	mustExec(t, ts.db, `CREATE TABLE meta_model (id TEXT PRIMARY KEY)`)
	mustExec(t, ts.db, `CREATE TABLE meta_service (id TEXT PRIMARY KEY)`)
	mustExec(t, ts.db, `CREATE TABLE meta_application (id TEXT PRIMARY KEY)`)
	b := &WebModuleBuilder{runtimeScope: ts}
	err := b.persistUiResourceDefaultRoleMethods(defaultRoleMethodSeedResources(), map[string]string{"auth.user": "role_user"})
	if err == nil || !strings.Contains(err.Error(), "query global Method allows failed") {
		t.Fatalf("expected global Method query error, got %v", err)
	}
}

func TestPersistUiResourceDefaultRoleMethodsMetaModelQueryError(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&roleMethodAccessGrantRow{}); err != nil {
		t.Fatal(err)
	}
	mustExec(t, ts.db, `CREATE TABLE meta_model (id TEXT PRIMARY KEY)`)
	mustExec(t, ts.db, `CREATE TABLE meta_service (id TEXT PRIMARY KEY, name TEXT, model_id TEXT, deleted_at DATETIME)`)
	mustExec(t, ts.db, `CREATE TABLE meta_application (id TEXT PRIMARY KEY)`)
	b := &WebModuleBuilder{runtimeScope: ts}
	err := b.persistUiResourceDefaultRoleMethods(defaultRoleMethodSeedResources(), map[string]string{"auth.user": "role_user"})
	if err == nil || !strings.Contains(err.Error(), "query meta models for defaultRoles Method seed failed") {
		t.Fatalf("expected meta model query error, got %v", err)
	}
}

func TestPersistUiResourceDefaultRoleMethodsMetaServiceQueryError(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	if err := ts.db.AutoMigrate(&roleMethodAccessGrantRow{}); err != nil {
		t.Fatal(err)
	}
	mustExec(t, ts.db, `CREATE TABLE meta_model (id TEXT PRIMARY KEY, name TEXT, application TEXT, deleted_at DATETIME)`)
	mustExec(t, ts.db, `CREATE TABLE meta_service (id TEXT PRIMARY KEY)`)
	mustExec(t, ts.db, `CREATE TABLE meta_application (id TEXT PRIMARY KEY)`)
	b := &WebModuleBuilder{runtimeScope: ts}
	err := b.persistUiResourceDefaultRoleMethods(defaultRoleMethodSeedResources(), map[string]string{"auth.user": "role_user"})
	if err == nil || !strings.Contains(err.Error(), "query meta services for defaultRoles Method seed failed") {
		t.Fatalf("expected meta service query error, got %v", err)
	}
}

func TestPersistUiResourceDefaultRoleMethodsExistingQueryError(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	seedDefaultRoleMethodCatalog(t, ts)
	var hits int
	cbName := "fail_existing_default_role_method_query"
	if err := ts.db.Callback().Query().After("gorm:query").Register(cbName, func(db *gorm.DB) {
		if db.Statement == nil {
			return
		}
		sqlText := db.Statement.SQL.String()
		if !strings.Contains(sqlText, "auth_role_method_access") {
			return
		}
		hits++
		if hits >= 2 {
			_ = db.AddError(errors.New("forced existing Method query failure"))
		}
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ts.db.Callback().Query().Remove(cbName) })

	b := &WebModuleBuilder{runtimeScope: ts}
	err := b.persistUiResourceDefaultRoleMethods(defaultRoleMethodSeedResources(), map[string]string{"auth.user": "role_user"})
	if err == nil || !strings.Contains(err.Error(), "query existing defaultRoles Method rows failed") {
		t.Fatalf("expected existing Method query error, got %v hits=%d", err, hits)
	}
}

func TestPersistUiResourceDefaultRoleMethodsInsertError(t *testing.T) {
	ts := newTestScopeWithDB(t).(*testScope)
	seedDefaultRoleMethodCatalog(t, ts)
	if err := ts.db.Exec(`CREATE TRIGGER IF NOT EXISTS block_auth_role_method_access_insert
		BEFORE INSERT ON auth_role_method_access
		BEGIN
			SELECT RAISE(ABORT, 'blocked method insert');
		END`).Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ts.db.Exec(`DROP TRIGGER IF EXISTS block_auth_role_method_access_insert`) })
	b := &WebModuleBuilder{runtimeScope: ts}
	err := b.persistUiResourceDefaultRoleMethods(defaultRoleMethodSeedResources(), map[string]string{"auth.user": "role_user"})
	if err == nil || !strings.Contains(err.Error(), "insert defaultRoles Method allows failed") {
		t.Fatalf("expected Method insert error, got %v", err)
	}
}
