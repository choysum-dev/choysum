// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package meta

import (
	"database/sql"
	"errors"
	"strings"
	"testing"

	pkgmeta "github.com/choysum-dev/choysum/pkg/meta"
	"gorm.io/gorm"
)

type menuRouteWrapDialector struct {
	gorm.Dialector
	migrator gorm.Migrator
}

func (d menuRouteWrapDialector) Migrator(db *gorm.DB) gorm.Migrator {
	if d.migrator != nil {
		return d.migrator
	}
	return d.Dialector.Migrator(db)
}

type menuRouteFailMigrator struct {
	gorm.Migrator
	getIndexesErr error
	dropIndexErr  error
	indexes       []gorm.Index
	forceIndexes  bool
	afterDrop     func()
}

func (m menuRouteFailMigrator) GetIndexes(dst any) ([]gorm.Index, error) {
	if m.getIndexesErr != nil {
		return nil, m.getIndexesErr
	}
	if m.forceIndexes {
		return m.indexes, nil
	}
	return m.Migrator.GetIndexes(dst)
}

func (m menuRouteFailMigrator) DropIndex(dst any, name string) error {
	if m.dropIndexErr != nil {
		return m.dropIndexErr
	}
	err := m.Migrator.DropIndex(dst, name)
	if m.afterDrop != nil {
		m.afterDrop()
	}
	return err
}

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

func TestEnsureUiResourceMenuRouteManyToMany_listDropRestoreErrors(t *testing.T) {
	db := openDualStoreTestDB(t)
	if err := db.AutoMigrate(&pkgmeta.UiResourceMenuRoute{}); err != nil {
		t.Fatalf("auto migrate: %v", err)
	}
	inner := db.Dialector

	db.Dialector = menuRouteWrapDialector{
		Dialector: inner,
		migrator: menuRouteFailMigrator{
			Migrator:      inner.Migrator(db),
			getIndexesErr: errors.New("list boom"),
		},
	}
	err := EnsureUiResourceMenuRouteManyToMany(db)
	if err == nil || !strings.Contains(err.Error(), "list menu_route indexes") {
		t.Fatalf("list error: %v", err)
	}

	db.Dialector = menuRouteWrapDialector{
		Dialector: inner,
		migrator: menuRouteFailMigrator{
			Migrator:     inner.Migrator(db),
			forceIndexes: true,
			indexes:      []gorm.Index{nil},
		},
	}
	if err := EnsureUiResourceMenuRouteManyToMany(db); err != nil {
		t.Fatalf("nil index continue: %v", err)
	}

	_ = db.Exec(`DROP INDEX IF EXISTS idx_meta_ui_resource_menu_route_route_ui_resource_id`)
	if err := db.Exec(`CREATE UNIQUE INDEX idx_exclusive_menu_route_route_err ON meta_ui_resource_menu_route (route_ui_resource_id)`).Error; err != nil {
		t.Fatalf("seed exclusive unique index: %v", err)
	}

	db.Dialector = menuRouteWrapDialector{
		Dialector: inner,
		migrator: menuRouteFailMigrator{
			Migrator:     inner.Migrator(db),
			dropIndexErr: errors.New("drop boom"),
		},
	}
	err = EnsureUiResourceMenuRouteManyToMany(db)
	if err == nil || !strings.Contains(err.Error(), "drop exclusive route unique index") {
		t.Fatalf("drop error: %v", err)
	}

	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	db.Dialector = menuRouteWrapDialector{
		Dialector: inner,
		migrator: menuRouteFailMigrator{
			Migrator: inner.Migrator(db),
			afterDrop: func() {
				_ = sqlDB.Close()
			},
		},
	}
	err = EnsureUiResourceMenuRouteManyToMany(db)
	if err == nil || !strings.Contains(err.Error(), "restore menu_route indexes") {
		t.Fatalf("restore error: %v", err)
	}
}
