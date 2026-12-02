// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package term

import (
	"context"
	"fmt"
	"os"
	"strings"

	i18nimport "github.com/choysum-dev/choysum/internal/i18n/import"
	"github.com/choysum-dev/choysum/internal/i18n/store"
	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/import/plan"
	termplan "github.com/choysum-dev/choysum/internal/import/plan/term"
	"github.com/choysum-dev/choysum/internal/import/registry"
	importpkg "github.com/choysum-dev/choysum/pkg/import"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func init() {
	registry.RegisterWriter(importpkg.ProfileTerminology, Writer{})
}

// Writer applies terminology units. When an ORM caller is on ctx, each PO is
// written once via TranslationTerm.ImportPackaged (Go CreateInBatches under the
// bridge); otherwise UpsertPackagedTerms runs directly. Host apps that lack a
// callable TranslationTerm.ImportPackaged fall back to the Go path.
type Writer struct{}

// Write implements registry.Writer.
func (Writer) Write(ctx context.Context, txScope scope.Scope, units []plan.Unit) error {
	reg := store.RegistryFor(txScope)
	caller, useORM := importcaller.CallerFromContext(ctx)
	for _, unit := range units {
		u, ok := unit.(termplan.Unit)
		if !ok {
			return importpkg.Errorf(importpkg.CodeInvalidFormat, fmt.Sprintf("unexpected unit type %T for terminology writer", unit))
		}
		raw, err := os.ReadFile(u.PoPath)
		if err != nil {
			return importpkg.ErrorfWrap(importpkg.CodeInvalidFormat, fmt.Sprintf("read PO %s", u.PoPath), err)
		}
		var stats *i18nimport.ImportStats
		if useORM {
			stats, err = importPackagedViaORM(ctx, caller, u.Application, u.ModuleName, u.Lang, raw)
			if err != nil && isTranslationTermServiceUnavailable(err) {
				stats, err = i18nimport.UpsertPackagedTerms(txScope, reg, u.Application, u.ModuleName, u.Lang, raw)
			}
		} else {
			stats, err = i18nimport.UpsertPackagedTerms(txScope, reg, u.Application, u.ModuleName, u.Lang, raw)
		}
		if err != nil {
			return err
		}
		i18nimport.AccumulateImportStats(ctx, stats)
	}
	return nil
}

func isTranslationTermServiceUnavailable(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "service not found") ||
		strings.Contains(msg, "is not defined") ||
		strings.Contains(msg, "importpackaged") ||
		strings.Contains(msg, "translationterm.search")
}
