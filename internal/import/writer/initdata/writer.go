// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package initdata

import (
	"context"
	"errors"
	"fmt"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/import/plan"
	initdataplan "github.com/choysum-dev/choysum/internal/import/plan/initdata"
	"github.com/choysum-dev/choysum/internal/import/registry"
	dataloader "github.com/choysum-dev/choysum/internal/module/evolution/data"
	importpkg "github.com/choysum-dev/choysum/pkg/import"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func init() {
	registry.RegisterWriter(importpkg.ProfileInitdata, Writer{})
}

// Writer applies initdata file-batch units through the data loader (SQL or ORM).
type Writer struct{}

// Write implements registry.Writer.
func (Writer) Write(ctx context.Context, txScope scope.Scope, units []plan.Unit) error {
	loader := dataloader.New(txScope)
	caller, useORM := importcaller.CallerFromContext(ctx)
	for _, unit := range units {
		u, ok := unit.(initdataplan.Unit)
		if !ok {
			return importpkg.Errorf(importpkg.CodeInvalidFormat, fmt.Sprintf("unexpected unit type %T for initdata writer", unit))
		}
		mod := &meta.Module{
			Name:           u.ModuleName,
			Path:           u.ModulePath,
			ApplicationStr: u.Application,
		}
		var err error
		if useORM {
			err = loader.ApplyFilesORM(ctx, mod, u.Files, caller)
		} else {
			// Fallback when no InstallModeCaller is on ctx (unit tests without a JS
			// executor). Lifecycle, e2e fixtures, and load-demo inject an ORM caller.
			err = loader.ApplyFiles(ctx, mod, u.Files)
		}
		if err != nil {
			return mapLoaderError(err)
		}
	}
	return nil
}

func mapLoaderError(err error) error {
	var loadErr *dataloader.LoadError
	if errors.As(err, &loadErr) {
		msg := LoadErrorToMessage(loadErr)
		return importpkg.ErrorfWrap(msg.Code, msg.Text, err)
	}
	return err
}
