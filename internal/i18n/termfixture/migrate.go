// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

// Package termfixture AutoMigrates per-application terminology tables for tests.
// Production import and lifecycle terminology must use models.RequireTranslationTermTable.
package termfixture

import (
	"fmt"
	"strings"

	"github.com/choysum-dev/choysum/internal/i18n/models"
	"github.com/choysum-dev/choysum/pkg/scope"
)

// MigrateTranslationTermTable AutoMigrates {application}_translation_term and
// ensures the unique index. Test fixtures use this helper.
func MigrateTranslationTermTable(runtimeScope scope.Scope, application string) error {
	application = strings.TrimSpace(application)
	if application == "" {
		return nil
	}
	if !models.ValidApplicationIdentifier(application) {
		return fmt.Errorf("invalid application name: %q", application)
	}
	if runtimeScope == nil || runtimeScope.Session() == nil {
		return nil
	}

	tableName := models.TranslationTermTableName(application)
	db := runtimeScope.Session().Table(tableName)
	if err := db.AutoMigrate(&models.TranslationTerm{}); err != nil {
		return fmt.Errorf("migrate %s: %w", tableName, err)
	}
	if err := models.EnsureTranslationTermUniqueIndex(runtimeScope.Session().DB, tableName); err != nil {
		return fmt.Errorf("migrate %s unique index: %w", tableName, err)
	}
	return nil
}
