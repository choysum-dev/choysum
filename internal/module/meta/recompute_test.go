// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package meta

import (
	"database/sql"
	"fmt"
	"path/filepath"
	"testing"
	"time"

	pkgmeta "github.com/choysum-dev/choysum/pkg/meta"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

func openRecomputeTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := filepath.Join(t.TempDir(), "recompute.sqlite")
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	if err := ensureDualStoreTables(db); err != nil {
		t.Fatalf("ensure: %v", err)
	}
	return db
}

func TestRecomputeEffective_CreatesPreservesAndDeletes(t *testing.T) {
	db := openRecomputeTestDB(t)
	ts := time.Date(2026, 3, 15, 10, 0, 0, 0, time.UTC)

	base := &rawModel{
		BaseModel:   pkgmeta.BaseModel{Id: sql.NullString{String: "raw-base", Valid: true}, CreatedAt: ts, UpdatedAt: ts},
		Name:        "Partner",
		Application: "partner",
		Path:        "/partner/partner.ts",
		ModuleId:    sql.NullString{String: "mod-base", Valid: true},
	}
	if err := db.Session(&gorm.Session{SkipHooks: true}).Create(base).Error; err != nil {
		t.Fatalf("create base: %v", err)
	}
	if err := db.Session(&gorm.Session{SkipHooks: true}).Create(&rawField{
		BaseModel: pkgmeta.BaseModel{Id: sql.NullString{String: "f-name", Valid: true}, CreatedAt: ts, UpdatedAt: ts},
		Name:      "Name",
		ModelId:   base.Id,
	}).Error; err != nil {
		t.Fatalf("create field: %v", err)
	}

	if err := recomputeEffective(db, "partner", "Partner"); err != nil {
		t.Fatalf("first recompute: %v", err)
	}
	var first pkgmeta.Model
	if err := db.Preload("Fields").Where("application = ? AND name = ?", "partner", "Partner").Take(&first).Error; err != nil {
		t.Fatalf("load first: %v", err)
	}
	if first.Id.String == "" || len(first.Fields) != 1 {
		t.Fatalf("unexpected first effective: %#v", first)
	}
	firstID := first.Id.String

	bank := &rawModel{
		BaseModel:   pkgmeta.BaseModel{Id: sql.NullString{String: "raw-bank", Valid: true}, CreatedAt: ts.Add(time.Hour), UpdatedAt: ts.Add(time.Hour)},
		Name:        "Partner",
		Application: "partner",
		Path:        "/partner_bank/partner.ts",
		Extends:     "/partner/partner.ts",
		ModuleId:    sql.NullString{String: "mod-bank", Valid: true},
	}
	if err := db.Session(&gorm.Session{SkipHooks: true}).Create(bank).Error; err != nil {
		t.Fatalf("create bank: %v", err)
	}
	if err := db.Session(&gorm.Session{SkipHooks: true}).Create(&rawField{
		BaseModel: pkgmeta.BaseModel{Id: sql.NullString{String: "f-bank", Valid: true}, CreatedAt: ts, UpdatedAt: ts},
		Name:      "BankAccounts",
		ModelId:   bank.Id,
	}).Error; err != nil {
		t.Fatalf("create bank field: %v", err)
	}

	if err := recomputeEffective(db, "partner", "Partner"); err != nil {
		t.Fatalf("second recompute: %v", err)
	}
	var second pkgmeta.Model
	if err := db.Preload("Fields").Where("application = ? AND name = ?", "partner", "Partner").Take(&second).Error; err != nil {
		t.Fatalf("load second: %v", err)
	}
	if second.Id.String != firstID {
		t.Fatalf("effective id changed: %q → %q", firstID, second.Id.String)
	}
	names := map[string]bool{}
	for _, f := range second.Fields {
		if f != nil {
			names[f.Name] = true
		}
	}
	if !names["Name"] || !names["BankAccounts"] {
		t.Fatalf("expected union fields, got %#v", names)
	}

	if err := db.Unscoped().Where("id = ?", bank.Id.String).Delete(&rawModel{}).Error; err != nil {
		t.Fatalf("delete bank raw: %v", err)
	}
	if err := db.Unscoped().Where("model_id = ?", bank.Id.String).Delete(&rawField{}).Error; err != nil {
		t.Fatalf("delete bank raw fields: %v", err)
	}

	if err := recomputeEffective(db, "partner", "Partner"); err != nil {
		t.Fatalf("third recompute: %v", err)
	}
	var third pkgmeta.Model
	if err := db.Preload("Fields").Where("application = ? AND name = ?", "partner", "Partner").Take(&third).Error; err != nil {
		t.Fatalf("load third: %v", err)
	}
	if third.Id.String != firstID {
		t.Fatalf("id changed after bank uninstall: %q → %q", firstID, third.Id.String)
	}
	if len(third.Fields) != 1 || third.Fields[0].Name != "Name" {
		t.Fatalf("expected only Name after bank gone, got %#v", third.Fields)
	}

	if err := db.Unscoped().Where("id = ?", base.Id.String).Delete(&rawModel{}).Error; err != nil {
		t.Fatalf("delete base raw: %v", err)
	}
	if err := db.Unscoped().Where("model_id = ?", base.Id.String).Delete(&rawField{}).Error; err != nil {
		t.Fatalf("delete base raw fields: %v", err)
	}
	if err := recomputeEffective(db, "partner", "Partner"); err != nil {
		t.Fatalf("final recompute: %v", err)
	}
	var count int64
	if err := db.Model(&pkgmeta.Model{}).Where("application = ? AND name = ?", "partner", "Partner").Count(&count).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 0 {
		t.Fatalf("expected effective deleted, count=%d", count)
	}
}

func TestRecomputeEffective_PreservesServiceIDsByName(t *testing.T) {
	db := openRecomputeTestDB(t)
	ts := time.Date(2026, 3, 15, 10, 0, 0, 0, time.UTC)

	raw := &rawModel{
		BaseModel:   pkgmeta.BaseModel{Id: sql.NullString{String: "raw-i18n", Valid: true}, CreatedAt: ts, UpdatedAt: ts},
		Name:        "I18n",
		Application: "base",
		Path:        "go://i18n/base",
		Abstract:    true,
		ModuleId:    sql.NullString{String: "mod-base", Valid: true},
	}
	if err := db.Session(&gorm.Session{SkipHooks: true}).Create(raw).Error; err != nil {
		t.Fatalf("create raw: %v", err)
	}
	for _, name := range []string{"SearchTerms", "UpdateTerm"} {
		if err := db.Session(&gorm.Session{SkipHooks: true}).Create(&rawService{
			BaseModel:             pkgmeta.BaseModel{Id: sql.NullString{String: "rs-" + name, Valid: true}, CreatedAt: ts, UpdatedAt: ts},
			Name:                  name,
			AccessibilityModifier: "public",
			IsStatic:              true,
			ModelId:               raw.Id,
		}).Error; err != nil {
			t.Fatalf("create raw service %s: %v", name, err)
		}
	}

	if err := recomputeEffective(db, "base", "I18n"); err != nil {
		t.Fatalf("first recompute: %v", err)
	}
	var first pkgmeta.Model
	if err := db.Preload("Services").Where("application = ? AND name = ?", "base", "I18n").Take(&first).Error; err != nil {
		t.Fatalf("load first: %v", err)
	}
	firstByName := map[string]string{}
	for _, s := range first.Services {
		if s != nil {
			firstByName[s.Name] = s.Id.String
		}
	}
	if firstByName["SearchTerms"] == "" || firstByName["UpdateTerm"] == "" {
		t.Fatalf("missing services: %#v", firstByName)
	}

	if err := recomputeEffective(db, "base", "I18n"); err != nil {
		t.Fatalf("second recompute: %v", err)
	}
	var second pkgmeta.Model
	if err := db.Preload("Services").Where("application = ? AND name = ?", "base", "I18n").Take(&second).Error; err != nil {
		t.Fatalf("load second: %v", err)
	}
	if second.Id.String != first.Id.String {
		t.Fatalf("model id changed: %q → %q", first.Id.String, second.Id.String)
	}
	if len(second.Services) != 2 {
		t.Fatalf("want 2 services after recompute, got %d", len(second.Services))
	}
	for _, s := range second.Services {
		if s == nil {
			continue
		}
		if got, want := s.Id.String, firstByName[s.Name]; got != want {
			t.Fatalf("service %s id rotated: %q → %q", s.Name, want, got)
		}
	}
}

func TestRecomputeEffective_PreservesServiceParameterOrder(t *testing.T) {
	db := openRecomputeTestDB(t)
	ts := time.Date(2026, 3, 15, 10, 0, 0, 0, time.UTC)

	raw := &rawModel{
		BaseModel:   pkgmeta.BaseModel{Id: sql.NullString{String: "raw-user", Valid: true}, CreatedAt: ts, UpdatedAt: ts},
		Name:        "User",
		Application: "auth",
		Path:        "/auth/user.ts",
		ModuleId:    sql.NullString{String: "mod-auth", Valid: true},
	}
	if err := db.Session(&gorm.Session{SkipHooks: true}).Create(raw).Error; err != nil {
		t.Fatalf("create raw: %v", err)
	}
	svc := &rawService{
		BaseModel:             pkgmeta.BaseModel{Id: sql.NullString{String: "rs-UpdateById", Valid: true}, CreatedAt: ts, UpdatedAt: ts},
		Name:                  "UpdateById",
		AccessibilityModifier: "public",
		IsStatic:              true,
		ModelId:               raw.Id,
	}
	if err := db.Session(&gorm.Session{SkipHooks: true}).Create(svc).Error; err != nil {
		t.Fatalf("create service: %v", err)
	}
	// Declaration order (id ASC): id, values, returnFields, options — same as BaseModel.UpdateById.
	for i, name := range []string{"id", "values", "returnFields", "options"} {
		if err := db.Session(&gorm.Session{SkipHooks: true}).Create(&rawParameter{
			BaseModel: pkgmeta.BaseModel{
				Id:        sql.NullString{String: fmt.Sprintf("rp-%02d-%s", i, name), Valid: true},
				CreatedAt: ts,
				UpdatedAt: ts,
			},
			Name:      name,
			ServiceId: svc.Id,
		}).Error; err != nil {
			t.Fatalf("create param %s: %v", name, err)
		}
	}

	if err := recomputeEffective(db, "auth", "User"); err != nil {
		t.Fatalf("recompute: %v", err)
	}
	var eff pkgmeta.Model
	if err := db.Preload("Services", func(tx *gorm.DB) *gorm.DB { return tx.Order("id ASC") }).
		Preload("Services.Parameters", func(tx *gorm.DB) *gorm.DB { return tx.Order("id ASC") }).
		Where("application = ? AND name = ?", "auth", "User").Take(&eff).Error; err != nil {
		t.Fatalf("load effective: %v", err)
	}
	if len(eff.Services) != 1 || eff.Services[0] == nil {
		t.Fatalf("want UpdateById service, got %#v", eff.Services)
	}
	got := make([]string, 0, len(eff.Services[0].Parameters))
	for _, p := range eff.Services[0].Parameters {
		if p != nil {
			got = append(got, p.Name)
		}
	}
	want := []string{"id", "values", "returnFields", "options"}
	if len(got) != len(want) {
		t.Fatalf("param count=%d want %d (%v)", len(got), len(want), got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("param order %v, want %v", got, want)
		}
	}
}

func TestRecomputeKeys_Dedupes(t *testing.T) {
	db := openRecomputeTestDB(t)
	ts := time.Date(2026, 3, 15, 10, 0, 0, 0, time.UTC)
	raw := &rawModel{
		BaseModel:   pkgmeta.BaseModel{Id: sql.NullString{String: "r1", Valid: true}, CreatedAt: ts, UpdatedAt: ts},
		Name:        "X",
		Application: "a",
		Path:        "/x.ts",
		ModuleId:    sql.NullString{String: "m", Valid: true},
	}
	if err := db.Session(&gorm.Session{SkipHooks: true}).Create(raw).Error; err != nil {
		t.Fatalf("create: %v", err)
	}
	if err := recomputeKeys(db, []LogicalKey{
		{Application: "a", Name: "X"},
		{Application: "a", Name: "X"},
		{Application: " ", Name: "X"},
	}); err != nil {
		t.Fatalf("recomputeKeys: %v", err)
	}
	var count int64
	if err := db.Model(&pkgmeta.Model{}).Where("name = ?", "X").Count(&count).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 1 {
		t.Fatalf("count=%d", count)
	}
}
