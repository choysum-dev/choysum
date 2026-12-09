// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scripts

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"

	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/evanw/esbuild/pkg/api"
	"gorm.io/gorm"
)

type nilSessionScope struct{}

func (e *nilSessionScope) Run(fn func(scope.Scope) error) error { return fn(e) }
func (e *nilSessionScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(e)
}
func (e *nilSessionScope) Session() *scope.Session                 { return nil }
func (e *nilSessionScope) WithContext(context.Context) scope.Scope { return e }
func (e *nilSessionScope) Context() context.Context                { return context.Background() }
func (e *nilSessionScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}
func (e *nilSessionScope) Config() *config.Config { return &config.Config{} }
func (e *nilSessionScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.Config())
}

func TestFilterRegistry_SkipsAndBoundsAndSort(t *testing.T) {
	t.Parallel()

	entries := []RegistryEntry{
		{Version: "", Name: "empty-ver", Phase: PhasePre, Order: 1},
		{Version: "1.0.0", Name: "", Phase: PhasePre, Order: 1},
		{Version: "0.9.0", Name: "too-old", Phase: PhasePre, Order: 1},
		{Version: "2.0.0", Name: "too-new", Phase: PhasePre, Order: 1},
		{Version: "1.1.0", Name: "b", Phase: PhasePost, Order: 2},
		{Version: "1.1.0", Name: "a", Phase: PhasePre, Order: 2},
		{Version: "1.2.0", Name: "mid", Phase: PhasePre, Order: 1},
		{Version: "1.1.0", Name: "c", Phase: PhasePre, Order: 1},
	}
	got := filterRegistry(entries, "1.0.0", "1.2.0", PhasePre)
	if len(got) != 3 {
		t.Fatalf("filtered = %#v, want 3 pre entries in (1.0,1.2]", got)
	}
	// same version 1.1.0: order 1 then 2 → c then a; then mid at 1.2.0
	if got[0].Name != "c" || got[1].Name != "a" || got[2].Name != "mid" {
		t.Fatalf("sort order = %#v, want c,a,mid", got)
	}
}

func TestDecodeRegistry_RejectsNonArrayPayload(t *testing.T) {
	t.Parallel()
	_, err := decodeRegistry(map[string]any{"not": "array"})
	if err == nil {
		t.Fatal("expected decodeRegistry failure for object payload")
	}
}

func TestScriptFromBuildResult_SkipsEmptyContents(t *testing.T) {
	t.Parallel()
	script, err := ScriptFromBuildResult(&module.BuildResult{EsbuildResult: &api.BuildResult{
		OutputFiles: []api.OutputFile{
			{Path: "index.js", Contents: nil},
			{Path: "chunk.js", Contents: []byte("console.log(1)")},
		},
	}})
	if err != nil || script == nil || script.FileName != "chunk.js" {
		t.Fatalf("script = %#v err=%v", script, err)
	}
}

func TestHistoryStore_MarkSuccessFailedInvalidDB(t *testing.T) {
	t.Parallel()
	store := NewHistoryStore(&nilSessionScope{})
	entry := &modmeta.ModuleMigration{ModuleName: "auth", Version: "1.0.0", Phase: "pre", Script: "s"}
	if err := store.MarkSuccess(context.Background(), entry); !errors.Is(err, gorm.ErrInvalidDB) {
		t.Fatalf("MarkSuccess = %v, want ErrInvalidDB", err)
	}
	if err := store.MarkFailed(context.Background(), entry, "boom"); !errors.Is(err, gorm.ErrInvalidDB) {
		t.Fatalf("MarkFailed = %v, want ErrInvalidDB", err)
	}
}

func TestHistoryStore_MarkRunningInvalidDB(t *testing.T) {
	t.Parallel()
	store := NewHistoryStore(&nilSessionScope{})
	_, _, err := store.markRunning(context.Background(), &modmeta.ModuleMigration{ModuleName: "auth"}, Script{Name: "s", Checksum: "c"})
	if !errors.Is(err, gorm.ErrInvalidDB) {
		t.Fatalf("markRunning = %v, want ErrInvalidDB", err)
	}
}

func TestHistoryStore_PrepareInvalidDB(t *testing.T) {
	t.Parallel()
	store := NewHistoryStore(&nilSessionScope{})
	_, _, err := store.Prepare(context.Background(), Script{Name: "s"})
	if !errors.Is(err, gorm.ErrInvalidDB) {
		t.Fatalf("Prepare = %v, want ErrInvalidDB", err)
	}
}
