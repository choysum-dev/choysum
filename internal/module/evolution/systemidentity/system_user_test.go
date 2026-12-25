// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package systemidentity

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"testing"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
	"gorm.io/gorm"
)

type nilWithContextScope struct{ *identityTestScope }

func (s *nilWithContextScope) WithContext(context.Context) scope.Scope { return nil }
func (s *nilWithContextScope) Transactor() scope.Transactor {
	return s.identityTestScope.Transactor()
}

type nilTransactorScope struct{ *identityTestScope }

func (s *nilTransactorScope) Transactor() scope.Transactor { return nil }
func (s *nilTransactorScope) WithContext(ctx context.Context) scope.Scope {
	return &nilTransactorScope{s.identityTestScope.WithContext(ctx).(*identityTestScope)}
}

type nilSessionScope struct{ *identityTestScope }

func (s *nilSessionScope) Session() *scope.Session { return nil }
func (s *nilSessionScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(s)
}
func (s *nilSessionScope) WithContext(ctx context.Context) scope.Scope {
	return &nilSessionScope{s.identityTestScope.WithContext(ctx).(*identityTestScope)}
}

func registerFailUpdatesOnTable(t *testing.T, db *gorm.DB, table string, fail error) {
	t.Helper()
	name := "fail_update_" + table
	if err := db.Callback().Update().Before("gorm:update").Register(name, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == table {
			tx.AddError(fail)
		}
	}); err != nil {
		t.Fatalf("register update callback: %v", err)
	}
	t.Cleanup(func() { _ = db.Callback().Update().Remove(name) })
}

func registerFailCreatesOnTable(t *testing.T, db *gorm.DB, table string, fail error) {
	t.Helper()
	name := "fail_create_" + table
	if err := db.Callback().Create().Before("gorm:create").Register(name, func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == table {
			tx.AddError(fail)
		}
	}); err != nil {
		t.Fatalf("register create callback: %v", err)
	}
	t.Cleanup(func() { _ = db.Callback().Create().Remove(name) })
}

func TestEnsureSystemUserCreatesInactiveMappedUser(t *testing.T) {
	t.Parallel()
	db := openDB(t)
	if err := db.AutoMigrate(&meta.Module{}, &modmeta.ModelData{}, &meta.Model{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}
	modelID := xid.New().String()
	if err := db.Create(&meta.Model{
		BaseModel:   meta.BaseModel{Id: sql.NullString{String: modelID, Valid: true}},
		Name:        "User",
		Application: "auth",
		ModelTable:  "auth_user_ensure",
		Path:        "@/auth/service/models/user.ts",
	}).Error; err != nil {
		t.Fatalf("auth.User model: %v", err)
	}
	if err := db.Exec(`CREATE TABLE auth_user_ensure (
		id TEXT PRIMARY KEY,
		created_at DATETIME,
		updated_at DATETIME,
		username TEXT,
		password_hash TEXT,
		has_usable_password BOOLEAN,
		is_active BOOLEAN,
		created_uid TEXT,
		updated_uid TEXT,
		company_id TEXT
	)`).Error; err != nil {
		t.Fatalf("user table: %v", err)
	}
	if err := db.Exec(`CREATE TABLE base_company_ensure (id TEXT PRIMARY KEY, created_uid TEXT, updated_uid TEXT)`).Error; err != nil {
		t.Fatalf("company table: %v", err)
	}
	if err := db.Exec(`INSERT INTO base_company_ensure (id) VALUES ('company-main')`).Error; err != nil {
		t.Fatalf("insert company: %v", err)
	}
	if err := db.Create(&modmeta.ModelData{
		Module: "base", Name: "company_main", Application: "base",
		ModelName: "Company", ModelId: xid.New().String(), ResID: "company-main",
	}).Error; err != nil {
		t.Fatalf("company mapping: %v", err)
	}

	scope := newScope(t, db)
	id, err := EnsureSystemUser(context.Background(), scope)
	if err != nil {
		t.Fatal(err)
	}
	if id == "" {
		t.Fatal("expected choybot id")
	}
	again, err := EnsureSystemUser(context.Background(), scope)
	if err != nil || again != id {
		t.Fatalf("second ensure = %q %v, want %q", again, err, id)
	}
	if got := LookupSystemUserID(context.Background(), scope); got != id {
		t.Fatalf("lookup = %q, want %q", got, id)
	}

	var row struct {
		Username          string
		IsActive          bool   `gorm:"column:is_active"`
		HasUsablePassword bool   `gorm:"column:has_usable_password"`
		CreatedUID        string `gorm:"column:created_uid"`
		UpdatedUID        string `gorm:"column:updated_uid"`
		CompanyID         string `gorm:"column:company_id"`
	}
	if err := db.Table("auth_user_ensure").Where("id = ?", id).Take(&row).Error; err != nil {
		t.Fatalf("load choybot: %v", err)
	}
	if row.Username != "choybot" || row.IsActive || row.HasUsablePassword {
		t.Fatalf("choybot row = %+v", row)
	}
	if row.CreatedUID != id || row.UpdatedUID != id {
		t.Fatalf("self audit = %q/%q", row.CreatedUID, row.UpdatedUID)
	}
	if row.CompanyID != "company-main" {
		t.Fatalf("company = %q", row.CompanyID)
	}

	var companyUID string
	if err := db.Table("base_company_ensure").Select("created_uid").Where("id = ?", "company-main").Scan(&companyUID).Error; err != nil {
		t.Fatal(err)
	}
	if companyUID != id {
		t.Fatalf("stamped company created_uid = %q, want %q", companyUID, id)
	}
}

func TestEnsureSystemUserNoopsWithoutUserTable(t *testing.T) {
	t.Parallel()
	db := openDB(t)
	id, err := EnsureSystemUser(context.Background(), newScope(t, db))
	if err != nil || id != "" {
		t.Fatalf("id=%q err=%v, want empty", id, err)
	}
}

func TestResolveSystemUserHappyNilAndFallback(t *testing.T) {
	t.Parallel()

	t.Run("nil scope", func(t *testing.T) {
		got, ok, err := ResolveSystemUser(context.Background(), nil)
		if err != nil || ok || got != (SystemUser{}) {
			t.Fatalf("got=%#v ok=%v err=%v", got, ok, err)
		}
	})

	t.Run("nil ctx and happy company", func(t *testing.T) {
		db := openDB(t)
		userID := xid.New().String()
		companyID := xid.New().String()
		seedSystemUser(t, db, userID, companyID)
		got, ok, err := ResolveSystemUser(nil, newScope(t, db))
		if err != nil || !ok {
			t.Fatalf("ok=%v err=%v", ok, err)
		}
		if got.UserID != userID || got.CompanyID != companyID {
			t.Fatalf("got %#v", got)
		}
	})

	t.Run("empty user company falls back to company_main", func(t *testing.T) {
		db := openDB(t)
		userID := xid.New().String()
		seedSystemUser(t, db, userID, "")
		if err := db.Create(&modmeta.ModelData{
			Module: "base", Name: "company_main", Application: "base",
			ModelName: "Company", ModelId: xid.New().String(), ResID: "company-main",
		}).Error; err != nil {
			t.Fatal(err)
		}
		got, ok, err := ResolveSystemUser(context.Background(), newScope(t, db))
		if err != nil || !ok || got.CompanyID != "company-main" {
			t.Fatalf("got=%#v ok=%v err=%v", got, ok, err)
		}
	})

	t.Run("withContext nil still resolves", func(t *testing.T) {
		db := openDB(t)
		userID := xid.New().String()
		seedSystemUser(t, db, userID, "co-1")
		got, ok, err := ResolveSystemUser(context.Background(), &nilWithContextScope{newScope(t, db)})
		if err != nil || !ok || got.UserID != userID {
			t.Fatalf("got=%#v ok=%v err=%v", got, ok, err)
		}
	})

	t.Run("nil transactor session and missing tables", func(t *testing.T) {
		db := openDB(t)
		if _, ok, err := ResolveSystemUser(context.Background(), &nilTransactorScope{newScope(t, db)}); err != nil || ok {
			t.Fatalf("nil transactor ok=%v err=%v", ok, err)
		}
		if _, ok, err := ResolveSystemUser(context.Background(), &nilSessionScope{newScope(t, db)}); err != nil || ok {
			t.Fatalf("nil session ok=%v err=%v", ok, err)
		}
		if _, ok, err := ResolveSystemUser(context.Background(), newScope(t, db)); err != nil || ok {
			t.Fatalf("empty db ok=%v err=%v", ok, err)
		}
	})

	t.Run("auth module missing", func(t *testing.T) {
		db := openDB(t)
		if err := db.AutoMigrate(&meta.Module{}); err != nil {
			t.Fatal(err)
		}
		if _, ok, err := ResolveSystemUser(context.Background(), newScope(t, db)); err != nil || ok {
			t.Fatalf("ok=%v err=%v", ok, err)
		}
	})
}

func TestResolveSystemUserOperationalErrors(t *testing.T) {
	t.Parallel()
	forced := errors.New("forced query failure")
	userID := xid.New().String()

	t.Run("auth module take fails", func(t *testing.T) {
		db := openDB(t)
		if err := db.AutoMigrate(&meta.Module{}); err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&meta.Module{Name: "auth", Status: meta.Installed, Version: "1.0.0"}).Error; err != nil {
			t.Fatal(err)
		}
		registerFailQueriesOnTable(t, db, (&meta.Module{}).TableName(), forced)
		_, ok, err := ResolveSystemUser(context.Background(), newScope(t, db))
		if err == nil || ok || !strings.Contains(err.Error(), "load auth module") {
			t.Fatalf("ok=%v err=%v", ok, err)
		}
	})

	t.Run("mapping take fails", func(t *testing.T) {
		db := openDB(t)
		if err := db.AutoMigrate(&meta.Module{}, &modmeta.ModelData{}); err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&meta.Module{Name: "auth", Status: meta.Installed, Version: "1.0.0"}).Error; err != nil {
			t.Fatal(err)
		}
		registerFailQueriesOnTable(t, db, (&modmeta.ModelData{}).TableName(), forced)
		_, ok, err := ResolveSystemUser(context.Background(), newScope(t, db))
		if err == nil || ok || !strings.Contains(err.Error(), "user_choybot mapping") {
			t.Fatalf("ok=%v err=%v", ok, err)
		}
	})

	t.Run("company lookup fails", func(t *testing.T) {
		db := openDB(t)
		seedSystemUser(t, db, userID, "co-1")
		registerFailQueriesOnTable(t, db, (&meta.Model{}).TableName(), forced)
		_, ok, err := ResolveSystemUser(context.Background(), newScope(t, db))
		if err == nil || ok || !strings.Contains(err.Error(), "lookup auth.User") {
			t.Fatalf("ok=%v err=%v", ok, err)
		}
	})
}

func TestLookupSystemUserIDNilScopeAndSessionFallback(t *testing.T) {
	t.Parallel()
	if got := LookupSystemUserID(context.Background(), nil); got != "" {
		t.Fatalf("nil scope = %q", got)
	}
	if got := LookupSystemUserID(nil, nil); got != "" {
		t.Fatalf("nil ctx = %q", got)
	}

	db := openDB(t)
	userID := xid.New().String()
	seedSystemUser(t, db, userID, "co-1")
	runtimeScope := newScope(t, db)
	ctx := scope.ContextWithScope(context.Background(), runtimeScope)
	if got := LookupSystemUserID(ctx, nil); got != userID {
		t.Fatalf("nil scope session = %q, want %q", got, userID)
	}
	if got := LookupSystemUserID(ctx, &nilSessionScope{runtimeScope}); got != userID {
		t.Fatalf("session fallback = %q, want %q", got, userID)
	}
	if got := LookupSystemUserID(context.Background(), &nilSessionScope{runtimeScope}); got != "" {
		t.Fatalf("missing session = %q", got)
	}
	if id, err := lookupSystemUserID(nil); err != nil || id != "" {
		t.Fatalf("nil session lookup = %q %v", id, err)
	}
}

func TestSystemUserPresentPaths(t *testing.T) {
	t.Parallel()
	if SystemUserPresent(context.Background(), nil) {
		t.Fatal("nil scope must be absent")
	}

	db := openDB(t)
	userID := xid.New().String()
	seedSystemUser(t, db, userID, "co-1")
	runtimeScope := newScope(t, db)
	if !SystemUserPresent(context.Background(), runtimeScope) {
		t.Fatal("seeded choybot must be present")
	}
	ctx := scope.ContextWithScope(context.Background(), runtimeScope)
	if !SystemUserPresent(ctx, nil) {
		t.Fatal("nil scope must load session from context")
	}
	if !SystemUserPresent(ctx, &nilSessionScope{runtimeScope}) {
		t.Fatal("session fallback must find the user row")
	}

	if err := db.Exec(`DELETE FROM auth_user_sysid_choybot`).Error; err != nil {
		t.Fatal(err)
	}
	if SystemUserPresent(context.Background(), runtimeScope) {
		t.Fatal("missing user row must be absent")
	}

	empty := openDB(t)
	if err := empty.AutoMigrate(&modmeta.ModelData{}); err != nil {
		t.Fatal(err)
	}
	if err := empty.Create(&modmeta.ModelData{
		Module: "auth", Name: "user_choybot", Application: "auth",
		ModelName: "User", ModelId: xid.New().String(), ResID: userID,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if SystemUserPresent(context.Background(), newScope(t, empty)) {
		t.Fatal("missing user table must be absent")
	}

	forced := errors.New("forced count failure")
	failDB := openDB(t)
	seedSystemUser(t, failDB, userID, "co-1")
	registerFailQueriesOnTable(t, failDB, "auth_user_sysid_choybot", forced)
	if SystemUserPresent(context.Background(), newScope(t, failDB)) {
		t.Fatal("count error must report absent")
	}
}

func TestLookupUserCompanyIDGuards(t *testing.T) {
	t.Parallel()
	db := openDB(t)
	if err := db.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	session := newScope(t, db).Session()
	if got, err := lookupUserCompanyID(session, "missing"); err != nil || got != "" {
		t.Fatalf("missing model = %q %v", got, err)
	}

	if err := db.Create(&meta.Model{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: xid.New().String(), Valid: true}},
		Name:      "User", Application: "auth", ModelTable: "",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if got, err := lookupUserCompanyID(session, "u1"); err != nil || got != "" {
		t.Fatalf("empty table = %q %v", got, err)
	}

	db2 := openDB(t)
	userID := xid.New().String()
	seedSystemUser(t, db2, userID, "")
	session2 := newScope(t, db2).Session()
	if got, err := lookupUserCompanyID(session2, "no-such-user"); err != nil || got != "" {
		t.Fatalf("missing row = %q %v", got, err)
	}
	if got, err := lookupUserCompanyID(session2, userID); err != nil || got != "" {
		t.Fatalf("empty company without mapping = %q %v", got, err)
	}

	if err := db2.Migrator().DropTable((&modmeta.ModelData{}).TableName()); err != nil {
		t.Fatal(err)
	}
	if got, err := lookupUserCompanyID(session2, userID); err != nil || got != "" {
		t.Fatalf("no model data table = %q %v", got, err)
	}

	db3 := openDB(t)
	seedSystemUser(t, db3, userID, "co-1")
	registerFailQueriesOnTable(t, db3, "auth_user_sysid_choybot", errors.New("forced row failure"))
	if _, err := lookupUserCompanyID(newScope(t, db3).Session(), userID); err == nil || !strings.Contains(err.Error(), "user_choybot row") {
		t.Fatalf("row error = %v", err)
	}

	db4 := openDB(t)
	seedSystemUser(t, db4, userID, "")
	registerFailQueriesOnTable(t, db4, (&modmeta.ModelData{}).TableName(), errors.New("forced company mapping failure"))
	if _, err := lookupUserCompanyID(newScope(t, db4).Session(), userID); err == nil || !strings.Contains(err.Error(), "company_main mapping") {
		t.Fatalf("company mapping error = %v", err)
	}
}

func TestEnsureSystemUserGuardsAndSecondBind(t *testing.T) {
	t.Parallel()

	if id, err := EnsureSystemUser(context.Background(), nil); err != nil || id != "" {
		t.Fatalf("nil scope = %q %v", id, err)
	}
	if id, err := ensureSystemUserOnScope(nil); err != nil || id != "" {
		t.Fatalf("nil on-scope = %q %v", id, err)
	}

	db := openDB(t)
	if err := db.AutoMigrate(&meta.Module{}, &modmeta.ModelData{}, &meta.Model{}); err != nil {
		t.Fatal(err)
	}
	modelID := xid.New().String()
	if err := db.Create(&meta.Model{
		BaseModel:   meta.BaseModel{Id: sql.NullString{String: modelID, Valid: true}},
		Name:        "User",
		Application: "auth",
		ModelTable:  "auth_user_bind_later",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TABLE auth_user_bind_later (
		id TEXT PRIMARY KEY,
		created_at DATETIME,
		updated_at DATETIME,
		username TEXT,
		password_hash TEXT,
		has_usable_password BOOLEAN,
		is_active BOOLEAN,
		created_uid TEXT,
		updated_uid TEXT,
		company_id TEXT,
		active_company_id TEXT
	)`).Error; err != nil {
		t.Fatal(err)
	}

	runtimeScope := newScope(t, db)
	id, err := EnsureSystemUser(nil, runtimeScope)
	if err != nil || id == "" {
		t.Fatalf("create = %q %v", id, err)
	}
	var company sql.NullString
	if err := db.Table("auth_user_bind_later").Select("company_id").Where("id = ?", id).Scan(&company).Error; err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(company.String) != "" {
		t.Fatalf("company before mapping = %q", company.String)
	}

	if err := db.Create(&modmeta.ModelData{
		Module: "base", Name: "company_main", Application: "base",
		ModelName: "Company", ModelId: xid.New().String(), ResID: "company-later",
	}).Error; err != nil {
		t.Fatal(err)
	}
	again, err := EnsureSystemUser(context.Background(), runtimeScope)
	if err != nil || again != id {
		t.Fatalf("second ensure = %q %v", again, err)
	}
	var bound struct {
		CompanyID       string `gorm:"column:company_id"`
		ActiveCompanyID string `gorm:"column:active_company_id"`
	}
	if err := db.Table("auth_user_bind_later").Where("id = ?", id).Take(&bound).Error; err != nil {
		t.Fatal(err)
	}
	if bound.CompanyID != "company-later" || bound.ActiveCompanyID != "company-later" {
		t.Fatalf("bound = %+v", bound)
	}

	if id, err := EnsureSystemUser(context.Background(), &nilWithContextScope{runtimeScope}); err != nil || id == "" {
		t.Fatalf("nil withContext = %q %v", id, err)
	}
	if id, err := EnsureSystemUser(context.Background(), &nilTransactorScope{runtimeScope}); err != nil || id == "" {
		t.Fatalf("nil transactor = %q %v", id, err)
	}
	if id, err := EnsureSystemUser(context.Background(), &nilSessionScope{runtimeScope}); err != nil || id != "" {
		t.Fatalf("nil session = %q %v", id, err)
	}
}

func TestEnsureSystemUserNoUsernameAndEmptyModel(t *testing.T) {
	t.Parallel()
	db := openDB(t)
	if err := db.AutoMigrate(&meta.Model{}, &modmeta.ModelData{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Model{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: xid.New().String(), Valid: true}},
		Name:      "User", Application: "auth", ModelTable: "auth_user_nousercol",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TABLE auth_user_nousercol (id TEXT PRIMARY KEY)`).Error; err != nil {
		t.Fatal(err)
	}
	if id, err := EnsureSystemUser(context.Background(), newScope(t, db)); err != nil || id != "" {
		t.Fatalf("no username = %q %v", id, err)
	}

	db2 := openDB(t)
	if err := db2.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	if table, modelID, err := lookupAuthUserTable(newScope(t, db2).Session()); err != nil || table != "" || modelID != "" {
		t.Fatalf("missing user model = %q %q %v", table, modelID, err)
	}
	if err := db2.Session(&gorm.Session{SkipHooks: true}).Create(&meta.Model{
		Name: "User", Application: "auth", ModelTable: "auth_user_empty_id",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db2.Exec(`UPDATE meta_model SET id = '' WHERE name = ? AND application = ?`, "User", "auth").Error; err != nil {
		t.Fatal(err)
	}
	if err := db2.Exec(`CREATE TABLE auth_user_empty_id (id TEXT PRIMARY KEY, username TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	if _, _, err := lookupAuthUserTable(newScope(t, db2).Session()); err == nil || !strings.Contains(err.Error(), "model id is empty") {
		t.Fatalf("empty model id err=%v", err)
	}
	if table, _, err := lookupAuthUserTable(nil); err != nil || table != "" {
		t.Fatalf("nil session table = %q %v", table, err)
	}

	db3 := openDB(t)
	if err := db3.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	if err := db3.Create(&meta.Model{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: xid.New().String(), Valid: true}},
		Name:      "User", Application: "auth", ModelTable: "auth_user_absent",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if table, _, err := lookupAuthUserTable(newScope(t, db3).Session()); err != nil || table != "" {
		t.Fatalf("missing user table = %q %v", table, err)
	}
}

func TestBindAndStampHelpers(t *testing.T) {
	t.Parallel()
	if err := bindSystemUserCompany(nil, "", ""); err != nil {
		t.Fatal(err)
	}
	if err := stampEmptyAuditActors(nil, ""); err != nil {
		t.Fatal(err)
	}
	db := openDB(t)
	session := newScope(t, db).Session()
	if got, err := lookupMainCompanyID(session); err != nil || got != "" {
		t.Fatalf("no table = %q %v", got, err)
	}
	if err := db.AutoMigrate(&modmeta.ModelData{}); err != nil {
		t.Fatal(err)
	}
	if got, err := lookupMainCompanyID(session); err != nil || got != "" {
		t.Fatalf("missing mapping = %q %v", got, err)
	}

	if err := db.Exec(`CREATE TABLE auth_user_no_company (id TEXT PRIMARY KEY)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO auth_user_no_company (id) VALUES ('u1')`).Error; err != nil {
		t.Fatal(err)
	}
	if err := bindSystemUserCompany(session, "auth_user_no_company", "u1"); err != nil {
		t.Fatal(err)
	}
	if err := bindSystemUserCompany(session, "auth_user_no_company", "missing"); err != nil {
		t.Fatal(err)
	}

	db2 := openDB(t)
	if err := db2.Exec(`CREATE TABLE auth_user_bind_missing (id TEXT PRIMARY KEY, company_id TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := bindSystemUserCompany(newScope(t, db2).Session(), "auth_user_bind_missing", "gone"); err != nil {
		t.Fatal(err)
	}
}

func TestEnsureSystemUserWriteErrors(t *testing.T) {
	t.Parallel()
	forced := errors.New("forced write failure")

	openUserDB := func(t *testing.T, table string) *gorm.DB {
		t.Helper()
		db := openDB(t)
		if err := db.AutoMigrate(&meta.Module{}, &modmeta.ModelData{}, &meta.Model{}); err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&meta.Model{
			BaseModel: meta.BaseModel{Id: sql.NullString{String: xid.New().String(), Valid: true}},
			Name:      "User", Application: "auth", ModelTable: table,
		}).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Exec(`CREATE TABLE ` + table + ` (
			id TEXT PRIMARY KEY, created_at DATETIME, updated_at DATETIME, username TEXT,
			password_hash TEXT, has_usable_password BOOLEAN, is_active BOOLEAN,
			created_uid TEXT, updated_uid TEXT, company_id TEXT
		)`).Error; err != nil {
			t.Fatal(err)
		}
		return db
	}

	t.Run("insert user fails", func(t *testing.T) {
		db := openUserDB(t, "auth_user_insert_fail")
		registerFailCreatesOnTable(t, db, "auth_user_insert_fail", forced)
		if _, err := EnsureSystemUser(context.Background(), newScope(t, db)); err == nil || !strings.Contains(err.Error(), "insert auth.user_choybot") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("map xml id fails", func(t *testing.T) {
		db := openUserDB(t, "auth_user_map_fail")
		registerFailCreatesOnTable(t, db, (&modmeta.ModelData{}).TableName(), forced)
		if _, err := EnsureSystemUser(context.Background(), newScope(t, db)); err == nil || !strings.Contains(err.Error(), "map auth.user_choybot") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("stamp fails", func(t *testing.T) {
		db := openUserDB(t, "auth_user_stamp_fail")
		if err := db.Exec(`CREATE TABLE stamp_target (id TEXT PRIMARY KEY, created_uid TEXT, updated_uid TEXT)`).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Exec(`INSERT INTO stamp_target (id) VALUES ('row-1')`).Error; err != nil {
			t.Fatal(err)
		}
		registerFailUpdatesOnTable(t, db, "stamp_target", forced)
		if _, err := EnsureSystemUser(context.Background(), newScope(t, db)); err == nil || !strings.Contains(err.Error(), "stamp empty") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("bind fails", func(t *testing.T) {
		db := openDB(t)
		if err := db.AutoMigrate(&meta.Module{}, &modmeta.ModelData{}, &meta.Model{}); err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&meta.Model{
			BaseModel: meta.BaseModel{Id: sql.NullString{String: xid.New().String(), Valid: true}},
			Name:      "User", Application: "auth", ModelTable: "auth_user_bind_fail",
		}).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Exec(`CREATE TABLE auth_user_bind_fail (
			id TEXT PRIMARY KEY, created_at DATETIME, updated_at DATETIME, username TEXT,
			password_hash TEXT, has_usable_password BOOLEAN, is_active BOOLEAN,
			created_uid TEXT, updated_uid TEXT, company_id TEXT
		)`).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Create(&modmeta.ModelData{
			Module: "base", Name: "company_main", Application: "base",
			ModelName: "Company", ModelId: xid.New().String(), ResID: "co-bind",
		}).Error; err != nil {
			t.Fatal(err)
		}
		name := "fail_bind_company_update"
		if err := db.Callback().Update().Before("gorm:update").Register(name, func(tx *gorm.DB) {
			if tx.Statement == nil || tx.Statement.Table != "auth_user_bind_fail" {
				return
			}
			if dest, ok := tx.Statement.Dest.(map[string]any); ok {
				if _, has := dest["company_id"]; has {
					tx.AddError(forced)
				}
			}
		}); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = db.Callback().Update().Remove(name) })
		if _, err := EnsureSystemUser(context.Background(), newScope(t, db)); err == nil || !strings.Contains(err.Error(), "bind choybot company") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("lookup mapping fails on second ensure", func(t *testing.T) {
		db := openUserDB(t, "auth_user_lookup_fail")
		id, err := EnsureSystemUser(context.Background(), newScope(t, db))
		if err != nil || id == "" {
			t.Fatalf("seed = %q %v", id, err)
		}
		registerFailQueriesOnTable(t, db, (&modmeta.ModelData{}).TableName(), forced)
		if _, err := EnsureSystemUser(context.Background(), newScope(t, db)); err == nil || !strings.Contains(err.Error(), "user_choybot mapping") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("read company fails on second ensure", func(t *testing.T) {
		db := openUserDB(t, "auth_user_read_co_fail")
		id, err := EnsureSystemUser(context.Background(), newScope(t, db))
		if err != nil || id == "" {
			t.Fatalf("seed = %q %v", id, err)
		}
		registerFailQueriesOnTable(t, db, "auth_user_read_co_fail", forced)
		if _, err := EnsureSystemUser(context.Background(), newScope(t, db)); err == nil || !strings.Contains(err.Error(), "read choybot company") {
			t.Fatalf("err=%v", err)
		}
	})
}

func TestLookupMainCompanyIDQueryError(t *testing.T) {
	t.Parallel()
	db := openDB(t)
	if err := db.AutoMigrate(&modmeta.ModelData{}); err != nil {
		t.Fatal(err)
	}
	registerFailQueriesOnTable(t, db, (&modmeta.ModelData{}).TableName(), errors.New("forced query failure"))
	if _, err := lookupMainCompanyID(newScope(t, db).Session()); err == nil || !strings.Contains(err.Error(), "company_main mapping") {
		t.Fatalf("err=%v", err)
	}
}

func TestLookupAuthUserTableQueryError(t *testing.T) {
	t.Parallel()
	db := openDB(t)
	if err := db.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	registerFailQueriesOnTable(t, db, (&meta.Model{}).TableName(), errors.New("forced query failure"))
	if _, _, err := lookupAuthUserTable(newScope(t, db).Session()); err == nil || !strings.Contains(err.Error(), "lookup auth.User") {
		t.Fatalf("err=%v", err)
	}
}

func TestStampUpdatedUIDWhenCreatedAlreadySet(t *testing.T) {
	t.Parallel()
	db := openDB(t)
	if err := db.Exec(`CREATE TABLE stamp_partial (id TEXT PRIMARY KEY, created_uid TEXT, updated_uid TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO stamp_partial (id, created_uid, updated_uid) VALUES ('r1', '', '')`).Error; err != nil {
		t.Fatal(err)
	}
	if err := stampEmptyAuditActors(newScope(t, db).Session(), "actor-1"); err != nil {
		t.Fatal(err)
	}
	var row struct {
		CreatedUID string `gorm:"column:created_uid"`
		UpdatedUID string `gorm:"column:updated_uid"`
	}
	if err := db.Table("stamp_partial").Take(&row).Error; err != nil {
		t.Fatal(err)
	}
	if row.CreatedUID != "actor-1" || row.UpdatedUID != "actor-1" {
		t.Fatalf("stamped = %+v", row)
	}
}

func TestStampUpdatedUIDErrorAndGetTablesError(t *testing.T) {
	t.Parallel()
	db := openDB(t)
	if err := db.Exec(`CREATE TABLE stamp_updated_only (id TEXT PRIMARY KEY, created_uid TEXT, updated_uid TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO stamp_updated_only (id, created_uid, updated_uid) VALUES ('r1', 'actor-1', '')`).Error; err != nil {
		t.Fatal(err)
	}
	name := "fail_updated_uid_only"
	if err := db.Callback().Update().Before("gorm:update").Register(name, func(tx *gorm.DB) {
		if tx.Statement == nil || tx.Statement.Table != "stamp_updated_only" {
			return
		}
		if dest, ok := tx.Statement.Dest.(map[string]any); ok {
			if _, hasCreated := dest["created_uid"]; hasCreated {
				return
			}
		}
		tx.AddError(errors.New("forced updated_uid failure"))
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Callback().Update().Remove(name) })
	if err := stampEmptyAuditActors(newScope(t, db).Session(), "actor-1"); err == nil || !strings.Contains(err.Error(), "stamp empty updated_uid") {
		t.Fatalf("err=%v", err)
	}

	closed := openDB(t)
	sqlDB, err := closed.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	if err := stampEmptyAuditActors(newScope(t, closed).Session(), "actor-1"); err == nil || !strings.Contains(err.Error(), "list tables") {
		t.Fatalf("closed db err=%v", err)
	}
}

func TestUnusablePasswordHashErrors(t *testing.T) {
	prevRand := systemUserRandRead
	prevHash := systemUserHashPassword
	t.Cleanup(func() {
		systemUserCryptoMu.Lock()
		systemUserRandRead = prevRand
		systemUserHashPassword = prevHash
		systemUserCryptoMu.Unlock()
	})

	systemUserCryptoMu.Lock()
	systemUserRandRead = func([]byte) (int, error) { return 0, errors.New("rand down") }
	systemUserCryptoMu.Unlock()
	if _, err := unusablePasswordHash(); err == nil || !strings.Contains(err.Error(), "generate choybot password secret") {
		t.Fatalf("rand err=%v", err)
	}

	systemUserCryptoMu.Lock()
	systemUserRandRead = prevRand
	systemUserHashPassword = func([]byte, int) ([]byte, error) { return nil, errors.New("hash down") }
	systemUserCryptoMu.Unlock()
	if _, err := unusablePasswordHash(); err == nil || !strings.Contains(err.Error(), "hash choybot password") {
		t.Fatalf("hash err=%v", err)
	}
}

func TestEnsureSystemUserHashError(t *testing.T) {
	db := openDB(t)
	if err := db.AutoMigrate(&meta.Module{}, &modmeta.ModelData{}, &meta.Model{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Model{
		BaseModel: meta.BaseModel{Id: sql.NullString{String: xid.New().String(), Valid: true}},
		Name:      "User", Application: "auth", ModelTable: "auth_user_hash_fail",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TABLE auth_user_hash_fail (
		id TEXT PRIMARY KEY, created_at DATETIME, updated_at DATETIME, username TEXT,
		password_hash TEXT, has_usable_password BOOLEAN, is_active BOOLEAN,
		created_uid TEXT, updated_uid TEXT, company_id TEXT
	)`).Error; err != nil {
		t.Fatal(err)
	}

	prevRand := systemUserRandRead
	systemUserCryptoMu.Lock()
	systemUserRandRead = func([]byte) (int, error) { return 0, errors.New("rand down") }
	systemUserCryptoMu.Unlock()
	t.Cleanup(func() {
		systemUserCryptoMu.Lock()
		systemUserRandRead = prevRand
		systemUserCryptoMu.Unlock()
	})
	if _, err := EnsureSystemUser(context.Background(), newScope(t, db)); err == nil || !strings.Contains(err.Error(), "generate choybot password secret") {
		t.Fatalf("err=%v", err)
	}
}

func TestSystemUserLookupQueryError(t *testing.T) {
	t.Parallel()
	db := openDB(t)
	if err := db.AutoMigrate(&modmeta.ModelData{}); err != nil {
		t.Fatal(err)
	}
	registerFailQueriesOnTable(t, db, (&modmeta.ModelData{}).TableName(), errors.New("forced query failure"))
	if _, err := lookupSystemUserID(newScope(t, db).Session()); err == nil || !strings.Contains(err.Error(), "user_choybot mapping") {
		t.Fatalf("err=%v", err)
	}
}
