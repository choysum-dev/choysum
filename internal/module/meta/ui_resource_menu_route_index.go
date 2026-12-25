// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package meta

import (
	"fmt"
	"strings"

	pkgmeta "github.com/choysum-dev/choysum/pkg/meta"
	"gorm.io/gorm"
)

// EnsureUiResourceMenuRouteManyToMany drops the exclusive unique index on
// route_ui_resource_id so one ROUTE may link to many MENUs. Pair uniqueness
// (menu, route) stays. AutoMigrate does not remove leftover unique indexes.
func EnsureUiResourceMenuRouteManyToMany(db *gorm.DB) error {
	if db == nil {
		return fmt.Errorf("ensure menu_route many-to-many: db is nil")
	}
	migrator := db.Migrator()
	model := &pkgmeta.UiResourceMenuRoute{}
	if !migrator.HasTable(model) {
		return nil
	}

	dropped := false
	indexes, err := migrator.GetIndexes(model)
	if err != nil {
		return fmt.Errorf("list menu_route indexes: %w", err)
	}
	for _, idx := range indexes {
		if idx == nil {
			continue
		}
		unique, ok := idx.Unique()
		if !ok || !unique {
			continue
		}
		if !exclusiveRouteUniqueColumns(idx.Columns()) {
			continue
		}
		if err := migrator.DropIndex(model, idx.Name()); err != nil {
			return fmt.Errorf("drop exclusive route unique index %q: %w", idx.Name(), err)
		}
		dropped = true
	}

	if dropped {
		if err := db.AutoMigrate(model); err != nil {
			return fmt.Errorf("restore menu_route indexes: %w", err)
		}
	}
	return nil
}

func exclusiveRouteUniqueColumns(cols []string) bool {
	if len(cols) == 0 {
		return false
	}
	for _, name := range cols {
		if !isUiResourceMenuRouteColumn(name) {
			return false
		}
	}
	return true
}

func isUiResourceMenuRouteColumn(name string) bool {
	col := strings.ToLower(strings.TrimSpace(name))
	return col == "route_ui_resource_id" || col == "routeuiresourceid"
}
