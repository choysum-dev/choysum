// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package dataloader

import (
	"testing"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/rs/xid"
)

func TestLoadMetaModel_Caches(t *testing.T) {
	l, db := newTestLoader(t)
	model := &meta.Model{Application: "auth", Name: "Group", ModelTable: "auth_group"}
	model.Id.String = xid.New().String()
	model.Id.Valid = true
	if err := db.Create(model).Error; err != nil {
		t.Fatal(err)
	}
	got, err := l.loadMetaModel(db, "auth", "Group")
	if err != nil || got == nil || got.ModelTable != "auth_group" {
		t.Fatalf("first load: %#v %v", got, err)
	}
	if err := db.Model(model).Update("model_table", "changed").Error; err != nil {
		t.Fatal(err)
	}
	got2, err := l.loadMetaModel(db, "auth", "Group")
	if err != nil {
		t.Fatal(err)
	}
	if got2.ModelTable != "auth_group" {
		t.Fatalf("cache miss wrote through: %q", got2.ModelTable)
	}
	if len(l.metaModelCache) != 1 {
		t.Fatalf("metaModelCache size=%d", len(l.metaModelCache))
	}
}

func TestLookupField_CachesHitAndMiss(t *testing.T) {
	l, db := newTestLoader(t)
	modelID := xid.New().String()
	model := &meta.Model{Application: "demo", Name: "Item", ModelTable: "demo_item"}
	model.Id.String = modelID
	model.Id.Valid = true
	if err := db.Create(model).Error; err != nil {
		t.Fatal(err)
	}
	field := &meta.Field{Name: "Title", FieldType: "varchar"}
	field.ModelId.String = modelID
	field.ModelId.Valid = true
	if err := db.Create(field).Error; err != nil {
		t.Fatal(err)
	}

	got, err := l.lookupField(db, model, "Title")
	if err != nil || got == nil || got.Name != "Title" {
		t.Fatalf("first: %#v %v", got, err)
	}
	if err := db.Where("id = ?", field.Id).Delete(&meta.Field{}).Error; err != nil {
		t.Fatal(err)
	}
	got2, err := l.lookupField(db, model, "Title")
	if err != nil || got2 == nil || got2.Name != "Title" {
		t.Fatalf("cached hit after delete: %#v %v", got2, err)
	}

	miss, err := l.lookupField(db, model, "Missing")
	if err != nil || miss != nil {
		t.Fatalf("miss: %#v %v", miss, err)
	}
	if _, ok := l.fieldCache[fieldCacheKey(modelID, "Missing")]; !ok {
		t.Fatal("expected negative field cache entry")
	}
}

func TestLanguageCodeExists_Caches(t *testing.T) {
	l, db := newTestLoader(t)
	langModel := &meta.Model{Application: "base", Name: "Language", ModelTable: "base_language"}
	langModel.Id.String = xid.New().String()
	langModel.Id.Valid = true
	if err := db.Create(langModel).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TABLE IF NOT EXISTS base_language (id TEXT PRIMARY KEY, code TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO base_language (id, code) VALUES (?, ?)`, xid.New().String(), "zh_CN").Error; err != nil {
		t.Fatal(err)
	}

	ok, err := l.languageCodeExists(db, "zh_CN")
	if err != nil || !ok {
		t.Fatalf("first zh_CN: %v %v", ok, err)
	}
	if err := db.Exec(`DELETE FROM base_language WHERE code = ?`, "zh_CN").Error; err != nil {
		t.Fatal(err)
	}
	ok2, err := l.languageCodeExists(db, "zh_CN")
	if err != nil || !ok2 {
		t.Fatalf("cached zh_CN after delete: %v %v", ok2, err)
	}
	ok3, err := l.languageCodeExists(db, "de_DE")
	if err != nil || ok3 {
		t.Fatalf("missing de_DE: %v %v", ok3, err)
	}
	if _, hit := l.langCodeCache["base_language\x00de_DE"]; hit {
		t.Fatal("negative lang codes must not be cached")
	}
	if !l.langCodeCache["base_language\x00zh_CN"] {
		t.Fatal("expected positive lang cache for zh_CN")
	}
}

func TestResolveRef_UsesRememberedMapping(t *testing.T) {
	l, db := newTestLoader(t)
	resID := xid.New().String()
	if err := db.Create(&modmeta.ModelData{
		Module: "auth", Name: "group_admin", Application: "auth",
		ModelName: "Group", ResID: resID,
	}).Error; err != nil {
		t.Fatal(err)
	}
	got, err := l.resolveRef(db, "auth.group_admin")
	if err != nil || got != resID {
		t.Fatalf("first resolve: %q %v", got, err)
	}
	if err := db.Where("module = ? AND name = ?", "auth", "group_admin").Delete(&modmeta.ModelData{}).Error; err != nil {
		t.Fatal(err)
	}
	got2, err := l.resolveRef(db, "auth.group_admin")
	if err != nil || got2 != resID {
		t.Fatalf("cached resolve after delete: %q %v", got2, err)
	}

	l.rememberRef("auth", "group_user", "from-memory")
	got3, err := l.resolveRef(db, "auth.group_user")
	if err != nil || got3 != "from-memory" {
		t.Fatalf("rememberRef: %q %v", got3, err)
	}
}
