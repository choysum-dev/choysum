// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package dataloader

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/rs/xid"
)

func TestLookupField_positiveInitNilFieldCache(t *testing.T) {
	_, db := newTestLoader(t)
	l := &Loader{}
	modelID := xid.New().String()
	model := &meta.Model{}
	model.Id.String = modelID
	model.Id.Valid = true
	model.Application = "demo"
	model.Name = "Item2"
	if err := db.Create(model).Error; err != nil {
		t.Fatal(err)
	}
	titleField := &meta.Field{Name: "Tag", FieldType: "varchar"}
	titleField.ModelId.String = modelID
	titleField.ModelId.Valid = true
	if err := db.Create(titleField).Error; err != nil {
		t.Fatal(err)
	}
	found, err := l.lookupField(db, model, "Tag")
	if err != nil || found == nil {
		t.Fatalf("lookup: %#v %v", found, err)
	}
}

func TestLookupField_nilFieldCacheInit(t *testing.T) {
	_, db := newTestLoader(t)
	l := &Loader{}
	modelID := xid.New().String()
	model := &meta.Model{}
	model.Id.String = modelID
	model.Id.Valid = true
	model.Application = "demo"
	model.Name = "Item"
	if err := db.Create(model).Error; err != nil {
		t.Fatal(err)
	}
	field, err := l.lookupField(db, model, "Missing")
	if err != nil || field != nil {
		t.Fatalf("missing field: %#v %v", field, err)
	}
	if l.fieldCache == nil {
		t.Fatal("fieldCache should be allocated after negative cache")
	}
	titleField := &meta.Field{Name: "Title", FieldType: "varchar"}
	titleField.ModelId.String = modelID
	titleField.ModelId.Valid = true
	if err := db.Create(titleField).Error; err != nil {
		t.Fatal(err)
	}
	found, err := l.lookupField(db, model, "Title")
	if err != nil || found == nil || found.Name != "Title" {
		t.Fatalf("positive field cache: %#v %v", found, err)
	}
}

func TestRememberPendingLanguageCode_nilMaps(t *testing.T) {
	t.Parallel()
	(*Loader)(nil).rememberPendingLanguageCode("zh_CN")
	l := &Loader{}
	l.rememberPendingLanguageCode("  ")
	l.rememberPendingLanguageCode("de_DE")
	if l.pendingLangCodes == nil {
		t.Fatal("pendingLangCodes should be allocated")
	}
	if _, ok := l.pendingLangCodes["de_DE"]; !ok {
		t.Fatal("expected pending code stored")
	}
	l.clearPendingLanguageCodes()
	if len(l.pendingLangCodes) != 0 {
		t.Fatalf("clearPendingLanguageCodes: %#v", l.pendingLangCodes)
	}
	(*Loader)(nil).clearPendingLanguageCodes()
}

func TestLanguageCodeExists_positiveCachesOnNilMap(t *testing.T) {
	_, db := newTestLoader(t)
	l := &Loader{}
	langModel := &meta.Model{Application: "base", Name: "Language", ModelTable: "base_language_nc"}
	langModel.Id.String = xid.New().String()
	langModel.Id.Valid = true
	if err := db.Create(langModel).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TABLE IF NOT EXISTS base_language_nc (id TEXT PRIMARY KEY, code TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO base_language_nc (id, code) VALUES (?, ?)`, xid.New().String(), "fr_FR").Error; err != nil {
		t.Fatal(err)
	}
	ok, err := l.languageCodeExists(db, "fr_FR")
	if err != nil || !ok {
		t.Fatalf("first lookup: %v %v", ok, err)
	}
	if l.langCodeCache == nil {
		t.Fatal("langCodeCache should be allocated on positive cache")
	}
}

func TestLanguageCodeExists_countDBError(t *testing.T) {
	_, db := newTestLoader(t)
	l := &Loader{}
	langModel := &meta.Model{Application: "base", Name: "Language", ModelTable: "base_language_cnt_err"}
	langModel.Id.String = xid.New().String()
	langModel.Id.Valid = true
	if err := db.Create(langModel).Error; err != nil {
		t.Fatal(err)
	}
	ok, err := l.languageCodeExists(db, "de_DE")
	if err == nil || ok {
		t.Fatalf("missing table should error: %v %v", ok, err)
	}
}
