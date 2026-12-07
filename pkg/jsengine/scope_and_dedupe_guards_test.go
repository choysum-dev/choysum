// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jsengine

import (
	"context"
	"testing"

	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestStaticScopeProviderAndResolveScopeGuards(t *testing.T) {
	t.Parallel()
	if got := StaticScopeProvider(nil)(context.Background()); got != nil {
		t.Fatalf("nil base = %#v", got)
	}
	base := &stubScope{ctx: context.Background()}
	provider := StaticScopeProvider(base)
	if got := provider(nil); got != base {
		t.Fatal("nil ctx must return base scope")
	}
	type key struct{}
	marker := context.WithValue(context.Background(), key{}, "x")
	got := provider(marker)
	if got == nil || got.Context().Value(key{}) != "x" {
		t.Fatalf("WithContext scope = %#v", got)
	}
	if ResolveScope(nil, marker) != nil {
		t.Fatal("nil provider must resolve to nil")
	}
	if ResolveScope(provider, marker) == nil {
		t.Fatal("provider resolve must succeed")
	}
}

func TestRuntimeOptionsFromScopeNil(t *testing.T) {
	t.Parallel()
	got := runtimeOptionsFromScope(nil)
	if got.serverJsEngineFactory != "" {
		t.Fatalf("nil scope options = %#v", got)
	}
	if got := newRuntimeOptions(scope.ServerRuntimeOptions{JsEngineFactory: "quickjs"}, false); got.serverJsEngineFactory != "" {
		t.Fatalf("hasServerOpts=false = %#v", got)
	}
	if got := newRuntimeOptions(scope.ServerRuntimeOptions{JsEngineFactory: "quickjs"}, true); got.serverJsEngineFactory != "quickjs" {
		t.Fatalf("hasServerOpts=true = %#v", got)
	}
}

func TestDedupeInitScripts_NilAndEmpty(t *testing.T) {
	t.Parallel()
	out, err := DedupeInitScripts(nil)
	if err != nil || out != nil {
		t.Fatalf("nil scripts = (%v,%v)", out, err)
	}
	out, err = DedupeInitScripts([]*JsScript{nil, {Content: "a", FileName: "a.js"}, nil, {Content: "a", FileName: "b.js"}})
	if err != nil {
		t.Fatalf("dedupe: %v", err)
	}
	if len(out) != 1 || out[0].FileName != "a.js" {
		t.Fatalf("dedupe out = %#v", out)
	}
}

func TestRuntimePluginOptionsNilProvider(t *testing.T) {
	t.Parallel()
	plugin := NewRuntimePlugin("demo", nil)
	if got := plugin.Options(nil, nil); got != nil {
		t.Fatalf("nil options = %#v", got)
	}
	concrete, ok := plugin.(runtimePlugin)
	if !ok {
		t.Fatalf("unexpected plugin type %T", plugin)
	}
	if got := concrete.OptionsWithProvider(nil, nil); got != nil {
		t.Fatalf("nil provider options = %#v", got)
	}
	if got := runtimePluginNameIndex([]RuntimePlugin{nil, NewRuntimePlugin("  ", nil), NewRuntimePlugin("demo", nil), NewRuntimePlugin("demo", nil)}); len(got) != 1 || got["demo"] != 2 {
		t.Fatalf("name index = %#v", got)
	}
}
