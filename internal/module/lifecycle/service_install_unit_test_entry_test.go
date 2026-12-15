// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"io"
	"log/slog"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/defaultscope"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestNewModuleInstallerHonorsUnitTestServiceEntryOverride(t *testing.T) {
	t.Parallel()
	modulesPath := t.TempDir()
	cfg := &config.Config{
		ModulesPath: modulesPath,
		Db:          &config.DbConfig{Dialect: "sqlite", DSN: filepath.Join(t.TempDir(), "installer.db")},
	}
	runtimeScope := defaultscope.NewDefaultScope(
		context.Background(),
		scopetest.FactoryInputFromConfig(cfg),
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)

	mod := &meta.Module{Name: "auth", ServiceEntryPoint: "service/index.ts"}
	opCtx := newOpContext()
	opCtx.unitTestServiceEntryOverrides = map[string]string{
		"auth": "service/tests/unit_test_service_entry.ts",
	}
	installer := newModuleInstaller(runtimeScope, nil, mod, nil, opCtx)
	want := filepath.Join(modulesPath, "auth", "service", "tests", "unit_test_service_entry.ts")
	if installer.module.ServiceEntryPoint != want {
		t.Fatalf("ServiceEntryPoint=%q want %q", installer.module.ServiceEntryPoint, want)
	}
}
