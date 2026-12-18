// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scripts

import (
	"context"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/jsexecutortest"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type nilWithContextScope struct {
	*testScope
}

func (s *nilWithContextScope) WithContext(ctx context.Context) scope.Scope {
	_ = ctx
	return nil
}

func TestDeriveRuntimeScopeFallsBackWhenWithContextNil(t *testing.T) {
	t.Parallel()
	base := &nilWithContextScope{testScope: newTestScope(t).(*testScope)}
	got := deriveRuntimeScope(context.Background(), base)
	if got != base {
		t.Fatalf("nil WithContext must fall back to base, got %#v", got)
	}
}

func TestBuildMigrationWrapperScriptNilGuards(t *testing.T) {
	t.Parallel()
	if got := (*Runner)(nil).buildMigrationWrapperScript("core", "base", true); got != nil {
		t.Fatalf("nil runner = %#v", got)
	}
	if got := (&Runner{}).buildMigrationWrapperScript("core", "base", true); got != nil {
		t.Fatalf("nil module = %#v", got)
	}
	scripts := []*jsengine.JsScript{{FileName: "entry.ts"}}
	if got := (&Runner{}).withMigrationWrapper(scripts, true); len(got) != 1 || got[0] != scripts[0] {
		t.Fatalf("nil wrapper should leave scripts unchanged, got %#v", got)
	}
}

func TestResolveScriptsPreferRuntimeEmptyFallsThrough(t *testing.T) {
	t.Parallel()
	runner := &Runner{
		runtimeScope: newTestScope(t),
		module:       &meta.Module{Name: "auth"},
	}
	got, _, err := runner.resolveScripts(context.Background(), true)
	if err != nil {
		t.Fatalf("resolveScripts prefer-runtime empty: %v", err)
	}
	if got != nil {
		t.Fatalf("expected nil scripts, got %#v", got)
	}

	got, _, err = runner.resolveScripts(context.Background(), false)
	if err != nil {
		t.Fatalf("resolveScripts source-first empty: %v", err)
	}
	if got != nil {
		t.Fatalf("expected nil scripts source-first, got %#v", got)
	}
}

func TestEntryScriptCacheKeyAndValidateEmptyScripts(t *testing.T) {
	t.Parallel()
	if got := entryScriptCacheKey("entry.ts", nil); got != "entry.ts|" {
		t.Fatalf("nil scope key = %q", got)
	}
	runtimeScope := newTestScope(t)
	key := entryScriptCacheKey("entry.ts", runtimeScope)
	if key == "entry.ts|" || key == "" {
		t.Fatalf("session-bearing key = %q", key)
	}

	runner := &Runner{
		runtimeScope: runtimeScope,
		module:       &meta.Module{Name: "auth"},
		jsExecutor:   jsexecutortest.NewUninitializedExecutor(),
	}
	if err := runner.Validate(context.Background(), "1.0.0", "1.1.0", false); err != nil {
		t.Fatalf("Validate with no scripts = %v", err)
	}
}
