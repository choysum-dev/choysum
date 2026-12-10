// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jsengine

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestRuntimePluginProviderOptionsAndMergeResiduals(t *testing.T) {
	providerPlugin := NewRuntimePluginWithProvider("prov", func(ScopeProvider, auth.Authenticator) []JsEngineOption {
		return []JsEngineOption{func(JsEngine) error { return nil }}
	})
	// Options() should prefer providerOptions when set.
	if got := providerPlugin.Options(nil, nil); len(got) != 1 {
		t.Fatalf("Options via provider = %d", len(got))
	}

	base := []RuntimePlugin{NewRuntimePlugin("named", nil), NewRuntimePlugin("", nil)}
	replaced := ReplaceRuntimePlugins(base, nil, NewRuntimePlugin("named", func(scope.Scope, auth.Authenticator) []JsEngineOption {
		return nil
	}))
	if len(replaced) != 2 {
		t.Fatalf("ReplaceRuntimePlugins = %#v", replaced)
	}

	// A plugin that only implements RuntimePlugin (not OptionsWithProvider)
	// hits the Options() fallback inside BuildRuntimePluginOptionsWithProvider.
	legacy := legacyOnlyPlugin{name: "legacy"}
	opts := BuildRuntimePluginOptionsWithProvider(nil, nil, nil, legacy)
	if len(opts) != 1 {
		t.Fatalf("BuildRuntimePluginOptionsWithProvider = %d", len(opts))
	}

	merged := MergeRuntimePlugins(nil, nil, NewRuntimePlugin("", nil), NewRuntimePlugin("a", nil), NewRuntimePlugin("a", nil))
	if len(merged) != 2 {
		t.Fatalf("MergeRuntimePlugins = %#v", merged)
	}
}

type legacyOnlyPlugin struct{ name string }

func (p legacyOnlyPlugin) Name() string { return p.name }
func (p legacyOnlyPlugin) Options(scope.Scope, auth.Authenticator) []JsEngineOption {
	return []JsEngineOption{func(JsEngine) error { return nil }}
}
