// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package systemidentity

import (
	"context"
	"database/sql"
	"testing"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/rs/xid"
)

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
		is_system BOOLEAN,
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
		IsSystem          bool   `gorm:"column:is_system"`
		HasUsablePassword bool   `gorm:"column:has_usable_password"`
		CreatedUID        string `gorm:"column:created_uid"`
		UpdatedUID        string `gorm:"column:updated_uid"`
		CompanyID         string `gorm:"column:company_id"`
	}
	if err := db.Table("auth_user_ensure").Where("id = ?", id).Take(&row).Error; err != nil {
		t.Fatalf("load choybot: %v", err)
	}
	if row.Username != "choybot" || row.IsActive || !row.IsSystem || row.HasUsablePassword {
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
