// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultengine

import (
	"context"
	"io"
	"log/slog"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsengine/quickjsengine"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestQuickjsFactoryWithRuntimePluginOverridesBuildsFactory(t *testing.T) {
	t.Parallel()

	runtimeScope := &defaultEngineTestScope{
		ctx:    context.Background(),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg: &config.Config{
			Db:     &config.DbConfig{Dialect: "sqlite"},
			Server: config.NewDefaultServerConfig(),
		},
	}

	override := jsengine.NewRuntimePlugin("custom:legacy-override", func(scope.Scope, auth.Authenticator) []jsengine.JsEngineOption {
		return []jsengine.JsEngineOption{quickjsengine.WithScript(&jsengine.JsScript{
			FileName: "scripts/custom/legacy.js",
			Content: `(function() {
				globalThis.$choysum = globalThis.$choysum || {};
				globalThis.$choysum.__rpc__ = async function(req) {
					return {
						id: req.id,
						result: { service: req.service },
						context: { legacyOverride: true }
					};
				};
			})();`,
		})}
	})

	factory := QuickjsFactoryWithRuntimePluginOverrides(runtimeScope, nil, []jsengine.RuntimePlugin{override})
	if factory == nil {
		t.Fatal("expected QuickjsFactoryWithRuntimePluginOverrides to return a non-nil factory")
	}

	engine, err := factory()
	if err != nil {
		t.Fatalf("factory() error = %v", err)
	}
	defer func() { _ = engine.Close() }()

	resp, err := engine.Execute(context.Background(), &jsengine.JsRequest{Id: "req-legacy", Service: "demo"})
	if err != nil {
		t.Fatalf("Execute() error = %v", err)
	}
	if marked, ok := resp.Context["legacyOverride"].(bool); !ok || !marked {
		t.Fatalf("expected legacy override marker in response context, got %#v", resp.Context)
	}
}

func TestQuickjsFactoryWithRuntimePluginOverridesProviderBuildsFactory(t *testing.T) {
	t.Parallel()

	runtimeScope := &defaultEngineTestScope{
		ctx:    context.Background(),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg: &config.Config{
			Db:     &config.DbConfig{Dialect: "sqlite"},
			Server: config.NewDefaultServerConfig(),
		},
	}

	marker := jsengine.NewRuntimePlugin("custom:provider-marker", func(scope.Scope, auth.Authenticator) []jsengine.JsEngineOption {
		return []jsengine.JsEngineOption{quickjsengine.WithScript(&jsengine.JsScript{
			FileName: "scripts/custom/provider.js",
			Content: `(function() {
				globalThis.$choysum = globalThis.$choysum || {};
				globalThis.$choysum.__rpc__ = async function(req) {
					return {
						id: req.id,
						result: { service: req.service },
						context: { providerMarker: true }
					};
				};
			})();`,
		})}
	})

	factory := QuickjsFactoryWithRuntimePluginOverridesProvider(
		jsengine.StaticScopeProvider(runtimeScope),
		nil,
		[]jsengine.RuntimePlugin{
			jsengine.NewRuntimePlugin(quickjsengine.RuntimePluginConsole, nil),
			marker,
		},
	)
	if factory == nil {
		t.Fatal("expected QuickjsFactoryWithRuntimePluginOverridesProvider to return a non-nil factory")
	}

	engine, err := factory()
	if err != nil {
		t.Fatalf("factory() error = %v", err)
	}
	defer func() { _ = engine.Close() }()

	qjs, ok := engine.(*quickjsengine.QuickjsEngine)
	if !ok || qjs == nil || qjs.Runtime == nil || qjs.Ctx == nil {
		t.Fatalf("expected *quickjsengine.QuickjsEngine with live runtime/context, got %T", engine)
	}

	resp, err := engine.Execute(context.Background(), &jsengine.JsRequest{Id: "req-provider", Service: "demo"})
	if err != nil {
		t.Fatalf("Execute() error = %v", err)
	}
	if marked, ok := resp.Context["providerMarker"].(bool); !ok || !marked {
		t.Fatalf("expected provider override marker in response context, got %#v", resp.Context)
	}
}
