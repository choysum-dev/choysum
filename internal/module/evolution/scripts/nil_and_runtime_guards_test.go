// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scripts

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestNewHistoryStore_NilScope(t *testing.T) {
	t.Parallel()
	if got := NewHistoryStore(nil); got != nil {
		t.Fatalf("NewHistoryStore(nil) = %#v", got)
	}
}

func TestHistoryStore_SessionAndPrepareNilGuards(t *testing.T) {
	t.Parallel()
	var store *HistoryStore
	if got := store.session(context.Background()); got != nil {
		t.Fatalf("nil store session = %#v", got)
	}
	entry, skip, err := store.Prepare(context.Background(), Script{})
	if entry != nil || skip || err != nil {
		t.Fatalf("nil store Prepare = (%v,%v,%v)", entry, skip, err)
	}

	empty := &HistoryStore{}
	if got := empty.session(context.Background()); got != nil {
		t.Fatalf("nil runtimeScope session = %#v", got)
	}
	entry, skip, err = empty.Prepare(context.Background(), Script{})
	if entry != nil || skip || err != nil {
		t.Fatalf("empty store Prepare = (%v,%v,%v)", entry, skip, err)
	}
}

func TestHistoryStore_MarkSuccessNilEntry(t *testing.T) {
	t.Parallel()
	store := NewHistoryStore(newTestScope(t))
	if err := store.MarkSuccess(context.Background(), nil); err != nil {
		t.Fatalf("MarkSuccess(nil entry) = %v", err)
	}
	if err := (*HistoryStore)(nil).MarkSuccess(context.Background(), (*modmeta.ModuleMigration)(nil)); err != nil {
		t.Fatalf("nil store MarkSuccess = %v", err)
	}
}

func TestTraceIdFromContext_Empty(t *testing.T) {
	t.Parallel()
	if got := traceIdFromContext(context.Background()); got != "" {
		t.Fatalf("traceIdFromContext(background) = %q", got)
	}
	if got := traceIdFromContext(nil); got != "" {
		t.Fatalf("traceIdFromContext(nil) = %q", got)
	}
}

func TestContextWithEffectiveScope_Branches(t *testing.T) {
	t.Parallel()
	runtimeScope := newTestScope(t)
	got := contextWithEffectiveScope(nil, runtimeScope)
	if _, ok := scope.ScopeFromContext(got); !ok {
		t.Fatal("nil ctx must attach runtime scope")
	}
	already := scope.ContextWithScope(context.Background(), runtimeScope)
	if contextWithEffectiveScope(already, nil) != already {
		t.Fatal("existing scope context must be preserved")
	}
	if contextWithEffectiveScope(context.Background(), nil) == nil {
		t.Fatal("nil runtimeScope must still return a context")
	}
}

type pathsConfigScope struct {
	testScope
	cfg *config.Config
}

func (e *pathsConfigScope) Config() *config.Config { return e.cfg }
func (e *pathsConfigScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.cfg)
}

func TestLoadRuntimeScripts_GuardsAndModes(t *testing.T) {
	t.Parallel()
	if _, err := LoadRuntimeScripts(nil, &meta.Module{Name: "auth"}); err == nil {
		t.Fatal("expected error for nil scope")
	}
	if _, err := LoadRuntimeScripts(newTestScope(t), nil); err == nil {
		t.Fatal("expected error for nil module")
	}
	scripts, err := LoadRuntimeScripts(newTestScope(t), &meta.Module{Name: "auth"})
	if err != nil || scripts != nil {
		t.Fatalf("empty ServiceEntryPoint = (%v, %v)", scripts, err)
	}

	dist := t.TempDir()
	bundle := config.BundlesIndexJS(dist)
	if err := os.MkdirAll(filepath.Dir(bundle), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(bundle, []byte("export {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	base := newTestScope(t).(*testScope)
	runtimeScope := &pathsConfigScope{
		testScope: *base,
		cfg: &config.Config{
			DistPath: dist,
			Compile:  &config.CompileConfig{BundleMode: string(config.BundleModeBundle)},
		},
	}
	scripts, err = LoadRuntimeScripts(runtimeScope, &meta.Module{
		Name:              "auth",
		ServiceEntryPoint: "service/index.ts",
	})
	if err != nil || len(scripts) != 1 {
		t.Fatalf("bundle mode LoadRuntimeScripts = (%v, %v)", scripts, err)
	}

	appIndex := config.AppIndexJS(dist, "auth")
	if err := os.MkdirAll(filepath.Dir(appIndex), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(appIndex, []byte("export {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	runtimeScope.cfg.Compile = &config.CompileConfig{BundleMode: string(config.BundleModeApplication)}
	scripts, err = LoadRuntimeScripts(runtimeScope, &meta.Module{
		Name:              "auth",
		ApplicationStr:    "auth",
		ServiceEntryPoint: "service/index.ts",
	})
	if err != nil || len(scripts) != 1 {
		t.Fatalf("app mode LoadRuntimeScripts = (%v, %v)", scripts, err)
	}

	_, err = LoadRuntimeScripts(runtimeScope, &meta.Module{
		Name:              "",
		ApplicationStr:    "",
		ServiceEntryPoint: "service/index.ts",
	})
	if err == nil {
		t.Fatal("empty application must fail in app mode")
	}
}

func TestDeriveRuntimeScopeAndModuleSelector(t *testing.T) {
	t.Parallel()
	if got := deriveRuntimeScope(nil, nil); got != nil {
		t.Fatalf("deriveRuntimeScope(nil,nil)=%#v", got)
	}
	base := newTestScope(t)
	if got := deriveRuntimeScope(nil, base); got != base {
		t.Fatal("nil ctx must return base scope")
	}
	if got := deriveRuntimeScope(context.Background(), base); got == nil {
		t.Fatal("WithContext must return a scope")
	}

	if app, name := (*Runner)(nil).moduleSelector(); app != "" || name != "" {
		t.Fatalf("nil runner selector = %q %q", app, name)
	}
	r := &Runner{module: &meta.Module{Name: "auth"}}
	app, name := r.moduleSelector()
	if app != "auth" || name != "auth" {
		t.Fatalf("fallback app = %q %q", app, name)
	}
	r.module.ApplicationStr = "core"
	app, name = r.moduleSelector()
	if app != "core" || name != "auth" {
		t.Fatalf("explicit app = %q %q", app, name)
	}
}

func TestRunnerValidate_NilGuards(t *testing.T) {
	t.Parallel()
	if err := (*Runner)(nil).Validate(context.Background(), "0.1.0", "0.2.0", false); err != nil {
		t.Fatalf("nil runner Validate = %v", err)
	}
	r := &Runner{module: &meta.Module{Name: "auth"}}
	if err := r.Validate(context.Background(), "0.1.0", "0.2.0", false); err != nil {
		t.Fatalf("nil runtimeScope Validate = %v", err)
	}
	r.runtimeScope = newTestScope(t)
	if err := r.Validate(context.Background(), "0.1.0", "0.2.0", false); err == nil {
		t.Fatal("nil jsExecutor must error")
	}
}
