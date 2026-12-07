// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jsengine

import (
	"context"
	"strings"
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
	if ResolveScope(func(context.Context) scope.Scope { return nil }, marker) != nil {
		t.Fatal("non-nil provider returning nil must stay nil")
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
	first := &JsScript{Content: "a", FileName: "a.js"}
	out, err = DedupeInitScripts([]*JsScript{nil, first, nil, {Content: "a", FileName: "b.js"}})
	if err != nil {
		t.Fatalf("dedupe: %v", err)
	}
	if len(out) != 1 || out[0] != first {
		t.Fatalf("dedupe must keep first content winner: %#v", out)
	}
	_, err = DedupeInitScripts([]*JsScript{
		{Content: "one", FileName: "same.js"},
		{Content: "two", FileName: "same.js"},
	})
	if err == nil || !strings.Contains(err.Error(), "initScripts name conflict") {
		t.Fatalf("name conflict = %v", err)
	}
}

func TestRuntimePluginOptionsNilProvider(t *testing.T) {
	t.Parallel()
	plugin := NewRuntimePlugin("demo", nil)
	if got := plugin.Options(nil, nil); got != nil {
		t.Fatalf("nil options = %#v", got)
	}
	withProvider, ok := plugin.(runtimePluginWithProvider)
	if !ok {
		t.Fatalf("expected OptionsWithProvider on %T", plugin)
	}
	if got := withProvider.OptionsWithProvider(nil, nil); got != nil {
		t.Fatalf("nil provider options = %#v", got)
	}
	firstDemo := NewRuntimePlugin("demo", nil)
	got := runtimePluginNameIndex([]RuntimePlugin{nil, NewRuntimePlugin("  ", nil), firstDemo, NewRuntimePlugin("demo", nil)})
	if len(got) != 1 || got["demo"] != 2 {
		t.Fatalf("first-wins name index = %#v", got)
	}
}
