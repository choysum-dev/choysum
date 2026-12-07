// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package hooks

import (
	"context"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type stubScope struct {
	scope.Scope
	ctx context.Context
}

func (s *stubScope) WithContext(ctx context.Context) scope.Scope {
	cp := *s
	cp.ctx = ctx
	return &cp
}

func (s *stubScope) Context() context.Context { return s.ctx }

func TestDeriveRuntimeScopeGuards(t *testing.T) {
	t.Parallel()
	if got := deriveRuntimeScope(nil, nil); got != nil {
		t.Fatalf("nil,nil = %#v", got)
	}
	base := &stubScope{ctx: context.Background()}
	if got := deriveRuntimeScope(nil, base); got != base {
		t.Fatal("nil ctx must keep base scope")
	}
	type markerKey struct{}
	marker := context.WithValue(context.Background(), markerKey{}, "x")
	got := deriveRuntimeScope(marker, base)
	if got == nil {
		t.Fatal("expected WithContext scope")
	}
	if got.Context().Value(markerKey{}) != "x" {
		t.Fatalf("expected marker value on derived context, got %#v", got.Context())
	}
}

func TestModuleSelectorGuards(t *testing.T) {
	t.Parallel()
	if app, name := (*Runner)(nil).moduleSelector(); app != "" || name != "" {
		t.Fatalf("nil runner = %q %q", app, name)
	}
	r := &Runner{module: &meta.Module{Name: "demo", ApplicationStr: "  "}}
	app, name := r.moduleSelector()
	if app != "demo" || name != "demo" {
		t.Fatalf("blank app fallback = %q %q", app, name)
	}
	r.module.ApplicationStr = "web"
	app, name = r.moduleSelector()
	if app != "web" || name != "demo" {
		t.Fatalf("named app = %q %q", app, name)
	}
}
