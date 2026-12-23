// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package meta

import (
	"database/sql"
	"testing"

	pkgmeta "github.com/choysum-dev/choysum/pkg/meta"
)

func TestExclusiveRouteUniqueColumns(t *testing.T) {
	if exclusiveRouteUniqueColumns(nil) {
		t.Fatal("empty columns must not match")
	}
	if !exclusiveRouteUniqueColumns([]string{"route_ui_resource_id", "route_ui_resource_id"}) {
		t.Fatal("duplicated route columns should still be exclusive unique")
	}
	if exclusiveRouteUniqueColumns([]string{"menu_ui_resource_id", "route_ui_resource_id"}) {
		t.Fatal("pair unique must be kept")
	}
}

func TestEnsureUiResourceMenuRouteManyToMany_NilAndMissingTable(t *testing.T) {
	if err := EnsureUiResourceMenuRouteManyToMany(nil); err == nil {
		t.Fatal("expected nil db error")
	}
	db := openDualStoreTestDB(t)
	if err := EnsureUiResourceMenuRouteManyToMany(db); err != nil {
		t.Fatalf("missing table: %v", err)
	}
}

func TestEnsureUiResourceMenuRouteManyToMany_DropsExclusiveRouteUnique(t *testing.T) {
	db := openDualStoreTestDB(t)
	if err := db.AutoMigrate(&pkgmeta.UiResourceMenuRoute{}); err != nil {
		t.Fatalf("auto migrate: %v", err)
	}
	_ = db.Exec(`DROP INDEX IF EXISTS idx_meta_ui_resource_menu_route_route_ui_resource_id`)
	if err := db.Exec(`CREATE UNIQUE INDEX idx_exclusive_menu_route_route ON meta_ui_resource_menu_route (route_ui_resource_id)`).Error; err != nil {
		t.Fatalf("seed exclusive unique index: %v", err)
	}

	first := &pkgmeta.UiResourceMenuRoute{
		MenuUiResourceId:  sql.NullString{String: "menu_a", Valid: true},
		RouteUiResourceId: sql.NullString{String: "route_shared", Valid: true},
	}
	second := &pkgmeta.UiResourceMenuRoute{
		MenuUiResourceId:  sql.NullString{String: "menu_b", Valid: true},
		RouteUiResourceId: sql.NullString{String: "route_shared", Valid: true},
	}
	if err := db.Create(first).Error; err != nil {
		t.Fatalf("seed first link: %v", err)
	}
	if err := db.Create(second).Error; err == nil {
		t.Fatal("exclusive unique index should reject a second menu for the same route")
	}

	if err := EnsureUiResourceMenuRouteManyToMany(db); err != nil {
		t.Fatalf("ensure many-to-many: %v", err)
	}
	if err := db.Create(second).Error; err != nil {
		t.Fatalf("second menu link after drop: %v", err)
	}
	if err := EnsureUiResourceMenuRouteManyToMany(db); err != nil {
		t.Fatalf("ensure many-to-many again: %v", err)
	}

	var count int64
	if err := db.Model(&pkgmeta.UiResourceMenuRoute{}).Count(&count).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 2 {
		t.Fatalf("expected 2 menu_route rows, got %d", count)
	}
}
