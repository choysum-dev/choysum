// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"strings"

	"github.com/choysum-dev/choysum/internal/module/evolution/systemidentity"
	"github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/meta"
	xfmt "golang.org/x/exp/errors/fmt"
)

// prepareSystemUserForInstallWave schemas every not-yet-installed module in the
// wave before any seed data when auth is part of that wave, then ensures choybot.
// Later module installs that already have auth only ensure the system user.
func (m *ModuleManager) prepareSystemUserForInstallWave(ctx context.Context, opPlan plan.Plan, opCtx *opContext) error {
	if m == nil {
		return nil
	}
	authInstalled := false
	if existing, err := m.Load("auth"); err != nil {
		return err
	} else if existing != nil && existing.Status == meta.Installed {
		authInstalled = true
	}

	waveHasAuth := false
	for _, name := range opPlan.ModuleOrder {
		if strings.TrimSpace(name) == "auth" {
			waveHasAuth = true
			break
		}
	}

	if !authInstalled && waveHasAuth {
		for _, name := range opPlan.ModuleOrder {
			name = strings.TrimSpace(name)
			if name == "" {
				continue
			}
			mod, err := m.resolveInstallModuleFromOrigin(ctx, name)
			if err != nil {
				return xfmt.Errorf("schema-first resolve %s: %w", name, err)
			}
			if mod == nil {
				continue
			}
			installer := newModuleInstaller(m.runtimeScope, m.compilerExecutor, mod, m, opCtx)
			if err := installer.installSchemaOnly(); err != nil {
				return xfmt.Errorf("schema-first install %s: %w", name, err)
			}
		}
	}

	if _, err := systemidentity.EnsureSystemUser(ctx, m.runtimeScope); err != nil {
		return err
	}
	return nil
}
