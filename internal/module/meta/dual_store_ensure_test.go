// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package meta

import (
	"fmt"

	pkgmeta "github.com/choysum-dev/choysum/pkg/meta"
	"gorm.io/gorm"
)

// ensureDualStoreTables creates raw + effective catalog tables (idempotent)
// and ensures the live (application, name) unique index on meta_model (SPL12).
// Production catalog bootstrap uses CatalogEntities; this helper is test-only.
func ensureDualStoreTables(db *gorm.DB) error {
	if db == nil {
		return fmt.Errorf("db is nil")
	}
	ents := append([]any{
		&pkgmeta.Model{},
		&pkgmeta.Field{},
		&pkgmeta.Service{},
		&pkgmeta.TypeParameter{},
		&pkgmeta.Parameter{},
		&pkgmeta.Decorator{},
		&pkgmeta.Argument{},
	}, DualStoreRawEntities()...)
	if err := db.AutoMigrate(ents...); err != nil {
		return fmt.Errorf("ensure dual-store catalog tables: %w", err)
	}
	if err := ensureEffectiveAppNameUniqueIndex(db); err != nil {
		return err
	}
	return nil
}
