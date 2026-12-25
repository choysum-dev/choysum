// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package meta

import (
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestServiceModelIdHasStandaloneIndex(t *testing.T) {
	field, ok := reflect.TypeOf(Service{}).FieldByName("ModelId")
	if !ok {
		t.Fatal("Service missing ModelId")
	}
	tag := field.Tag.Get("gorm")
	if !strings.Contains(tag, "index:idx_model_service_name,unique") {
		t.Fatalf("ModelId gorm tag = %q, want unique (name, model_id)", tag)
	}
	if !strings.Contains(tag, ";index") && !strings.HasSuffix(tag, "index") {
		t.Fatalf("ModelId gorm tag = %q, want standalone index", tag)
	}

	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "meta_service.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&Model{}, &Service{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}
	if !db.Migrator().HasIndex(&Service{}, "idx_model_service_name") {
		t.Fatal("missing unique index idx_model_service_name")
	}
	if !db.Migrator().HasIndex(&Service{}, "idx_meta_service_model_id") {
		t.Fatal("missing standalone index idx_meta_service_model_id")
	}
}
