// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package meta

import (
	"database/sql"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestBaseModelBeforeCreate(t *testing.T) {
	model := &BaseModel{}
	if err := model.BeforeCreate((*gorm.DB)(nil)); err != nil {
		t.Fatalf("BeforeCreate empty id: %v", err)
	}
	if !model.Id.Valid || model.Id.String == "" {
		t.Fatalf("expected generated id, got %#v", model.Id)
	}

	existing := sql.NullString{String: "preset", Valid: true}
	model = &BaseModel{Id: existing}
	if err := model.BeforeCreate((*gorm.DB)(nil)); err != nil {
		t.Fatalf("BeforeCreate preset id: %v", err)
	}
	if model.Id != existing {
		t.Fatalf("expected preset id to remain unchanged, got %#v", model.Id)
	}
}

func TestBaseModelAuditUidColumns(t *testing.T) {
	typ := reflect.TypeOf(BaseModel{})
	for _, name := range []string{"CreatedUid", "UpdatedUid", "DeletedUid"} {
		field, ok := typ.FieldByName(name)
		if !ok {
			t.Fatalf("BaseModel missing field %s", name)
		}
		if field.Type != reflect.TypeOf(sql.NullString{}) {
			t.Fatalf("%s type = %v, want sql.NullString", name, field.Type)
		}
		tag := field.Tag.Get("gorm")
		if !strings.Contains(tag, "type:char(20)") || !strings.Contains(tag, "index") {
			t.Fatalf("%s gorm tag = %q, want type:char(20);index", name, tag)
		}
	}
}

// Physical columns shared with modules/core/service/orm/model/model.ts BaseModel
// (DisplayName is SqlCompute / virtual — not a physical column). Keeps Go packaged
// TranslationTerm Create aligned with TS MetaModel schema evolution.
func TestBaseModelPhysicalColumnsAlignWithTSBaseModel(t *testing.T) {
	physical := []struct {
		goField string
		column  string
	}{
		{"Id", "id"},
		{"CreatedAt", "created_at"},
		{"UpdatedAt", "updated_at"},
		{"DeletedAt", "deleted_at"},
		{"CreatedUid", "created_uid"},
		{"UpdatedUid", "updated_uid"},
		{"DeletedUid", "deleted_uid"},
	}

	typ := reflect.TypeOf(BaseModel{})
	for _, p := range physical {
		if _, ok := typ.FieldByName(p.goField); !ok {
			t.Fatalf("Go BaseModel missing field %s", p.goField)
		}
	}

	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "basemodel.db")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	type probeRow struct {
		BaseModel
	}
	if err := db.Table("basemodel_probe").AutoMigrate(&probeRow{}); err != nil {
		t.Fatalf("AutoMigrate probe: %v", err)
	}
	for _, p := range physical {
		if !db.Migrator().HasColumn("basemodel_probe", p.column) {
			t.Fatalf("AutoMigrate missing column %s (field %s)", p.column, p.goField)
		}
	}

	tsPath := filepath.Join(repoRootFromMetaTest(t), "modules", "core", "service", "orm", "model", "model.ts")
	tsSrc, err := os.ReadFile(tsPath)
	if err != nil {
		t.Fatalf("read TS BaseModel %s: %v", tsPath, err)
	}
	src := string(tsSrc)
	for _, p := range physical {
		// TS declares `public readonly Id` / `public CreatedUid` etc.
		if !strings.Contains(src, " "+p.goField+":") && !strings.Contains(src, " "+p.goField+"!") {
			t.Fatalf("TS BaseModel (%s) missing field declaration for %s", tsPath, p.goField)
		}
	}
	if !strings.Contains(src, "DisplayName") {
		t.Fatal("TS BaseModel should still declare DisplayName (virtual; not a Go BaseModel column)")
	}
}

func repoRootFromMetaTest(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	// pkg/meta/model_test.go → repo root is ../..
	root := filepath.Clean(filepath.Join(filepath.Dir(file), "..", ".."))
	if _, err := os.Stat(filepath.Join(root, "go.mod")); err != nil {
		t.Fatalf("expected go.mod at %s: %v", root, err)
	}
	return root
}

func TestEntitiesAndTableNames(t *testing.T) {
	entities := Entities()
	expectedTypes := []reflect.Type{
		reflect.TypeOf(&Application{}),
		reflect.TypeOf(&Module{}),
		reflect.TypeOf(&Component{}),
		reflect.TypeOf(&UiResource{}),
		reflect.TypeOf(&UiResourceMenuRoute{}),
		reflect.TypeOf(&UiResourceRouteAction{}),
		reflect.TypeOf(&Model{}),
		reflect.TypeOf(&Field{}),
		reflect.TypeOf(&Service{}),
		reflect.TypeOf(&TypeParameter{}),
		reflect.TypeOf(&Parameter{}),
		reflect.TypeOf(&Decorator{}),
		reflect.TypeOf(&Argument{}),
	}

	if len(entities) != len(expectedTypes) {
		t.Fatalf("Entities() len = %d, want %d", len(entities), len(expectedTypes))
	}
	for index, entity := range entities {
		if reflect.TypeOf(entity) != expectedTypes[index] {
			t.Fatalf("Entities()[%d] type = %v, want %v", index, reflect.TypeOf(entity), expectedTypes[index])
		}
	}

	tableNames := []struct {
		name string
		got  string
		want string
	}{
		{name: "Application", got: (&Application{}).TableName(), want: "meta_application"},
		{name: "Module", got: (&Module{}).TableName(), want: "meta_module"},
		{name: "Component", got: (&Component{}).TableName(), want: "meta_component"},
		{name: "Model", got: (&Model{}).TableName(), want: "meta_model"},
		{name: "Field", got: (&Field{}).TableName(), want: "meta_field"},
		{name: "Service", got: (&Service{}).TableName(), want: "meta_service"},
		{name: "TypeParameter", got: (&TypeParameter{}).TableName(), want: "meta_type_parameter"},
		{name: "Parameter", got: (&Parameter{}).TableName(), want: "meta_parameter"},
		{name: "Decorator", got: (&Decorator{}).TableName(), want: "meta_decorator"},
		{name: "Argument", got: (&Argument{}).TableName(), want: "meta_argument"},
		{name: "UiResource", got: (&UiResource{}).TableName(), want: "meta_ui_resource"},
		{name: "UiResourceMenuRoute", got: (&UiResourceMenuRoute{}).TableName(), want: "meta_ui_resource_menu_route"},
		{name: "UiResourceRouteAction", got: (&UiResourceRouteAction{}).TableName(), want: "meta_ui_resource_route_action"},
	}

	for _, check := range tableNames {
		if check.got != check.want {
			t.Fatalf("%s.TableName() = %q, want %q", check.name, check.got, check.want)
		}
	}
}
