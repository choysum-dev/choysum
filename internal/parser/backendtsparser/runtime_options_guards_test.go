// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendtsparser

import (
	"context"
	"log/slog"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type plainNoFactoryScope struct{}

func (plainNoFactoryScope) Run(func(scope.Scope) error) error         { return nil }
func (plainNoFactoryScope) Transactor() scope.Transactor              { return nil }
func (plainNoFactoryScope) Session() *scope.Session                   { return nil }
func (plainNoFactoryScope) WithContext(context.Context) scope.Scope   { return plainNoFactoryScope{} }
func (plainNoFactoryScope) Context() context.Context                  { return context.Background() }
func (plainNoFactoryScope) Logger() *slog.Logger                      { return slog.Default() }
func (plainNoFactoryScope) Config() *config.Config                    { return nil }

func TestNewRuntimeOptionsAndFromScopeGuards(t *testing.T) {
	t.Parallel()
	if got := newRuntimeOptions(scope.PathsRuntimeOptions{ModulesPath: "/ignored"}, false); got.modulesPath != "" {
		t.Fatalf("ok=false = %#v", got)
	}
	if got := newRuntimeOptions(scope.PathsRuntimeOptions{ModulesPath: "/m"}, true); got.modulesPath != "/m" {
		t.Fatalf("ok=true = %#v", got)
	}
	if got := runtimeOptionsFromScope(nil); got.modulesPath != "" {
		t.Fatalf("nil scope = %#v", got)
	}
	if got := runtimeOptionsFromScope(plainNoFactoryScope{}); got.modulesPath != "" {
		t.Fatalf("plain scope without factory input = %#v", got)
	}
	got := runtimeOptionsFromScope(newBackendParserTestScope())
	if got.modulesPath != "/virtual/modules" {
		t.Fatalf("carrier scope modulesPath = %#v", got)
	}
}
