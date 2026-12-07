// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultengine

import (
	"context"
	"io"
	"log/slog"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type envOnlyScope struct {
	ctx    context.Context
	logger *slog.Logger
}

func (e *envOnlyScope) Run(fn func(scope.Scope) error) error { return fn(e) }
func (e *envOnlyScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(e)
}
func (e *envOnlyScope) Session() *scope.Session { return nil }
func (e *envOnlyScope) WithContext(ctx context.Context) scope.Scope {
	clone := *e
	clone.ctx = ctx
	return &clone
}
func (e *envOnlyScope) Context() context.Context { return e.ctx }
func (e *envOnlyScope) Logger() *slog.Logger     { return e.logger }
func (e *envOnlyScope) Config() *config.Config   { return nil }
func (e *envOnlyScope) FactoryInput() scope.FactoryInput {
	return envOnlyFactoryInput{}
}

type envOnlyFactoryInput struct{}

func (envOnlyFactoryInput) Environment() string { return "default" }

func TestRuntimeOptionsGuardsNilScopeAndDatabaseInput(t *testing.T) {
	t.Parallel()

	if got := runtimeOptionsFromScope(nil); got.dbDialect != "" {
		t.Fatalf("nil scope = %#v", got)
	}

	if got := newRuntimeOptions(scope.DatabaseRuntimeOptions{Dialect: "sqlite"}, true); got.dbDialect != "sqlite" {
		t.Fatalf("ok=true dialect = %#v", got)
	}
	if got := newRuntimeOptions(scope.DatabaseRuntimeOptions{Dialect: "postgres"}, false); got.dbDialect != "" {
		t.Fatalf("ok=false should ignore dialect, got %#v", got)
	}
	if got := newRuntimeOptions(scope.DatabaseRuntimeOptions{Dialect: ""}, true); got.dbDialect != "" {
		t.Fatalf("ok=true empty dialect = %#v", got)
	}

	noDB := &envOnlyScope{
		ctx:    context.Background(),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	if got := runtimeOptionsFromScope(noDB); got.dbDialect != "" {
		t.Fatalf("scope without database input = %#v", got)
	}

	dbInputNoDialect := &defaultEngineTestScope{
		ctx:    context.Background(),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg: &config.Config{
			Db:     &config.DbConfig{},
			Server: config.NewDefaultServerConfig(),
		},
	}
	if got := runtimeOptionsFromScope(dbInputNoDialect); got.dbDialect != "" {
		t.Fatalf("scope with database input but no dialect = %#v", got)
	}

	withDB := &defaultEngineTestScope{
		ctx:    context.Background(),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg: &config.Config{
			Db:     &config.DbConfig{Dialect: "sqlite"},
			Server: config.NewDefaultServerConfig(),
		},
	}
	if got := runtimeOptionsFromScope(withDB); got.dbDialect != "sqlite" {
		t.Fatalf("scope with dialect = %#v", got)
	}
}
