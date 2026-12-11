// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webprebuildplugin

import (
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/esbplugins"
	"github.com/choysum-dev/choysum/internal/esbplugins/webplugin"
	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/evanw/esbuild/pkg/api"
)

type stubEsbPlugin struct{}

func (stubEsbPlugin) DefinePlugins(scope.Scope, jsexecutor.ScriptExecutor, *meta.Module, ...esbplugins.EsbPluginOptions) []api.Plugin {
	return nil
}
func (stubEsbPlugin) GetParserResults() ([]*parser.ParserResult, error) { return nil, nil }
func (stubEsbPlugin) SetParserResults([]*parser.ParserResult) error     { return nil }

func TestNewWebPrebuildPluginRejectsUnexpectedWebPluginType(t *testing.T) {
	orig := newWebPluginForPrebuild
	t.Cleanup(func() { newWebPluginForPrebuild = orig })
	newWebPluginForPrebuild = func(scope.Scope, *meta.Module, string, ...func(*webplugin.WebPlugin)) esbplugins.EsbPlugin {
		return stubEsbPlugin{}
	}

	testRuntimeScope := newTestScope(t)
	testRuntimeOpts := runtimeOptionsFromScope(testRuntimeScope)
	entry := filepath.Join(testRuntimeOpts.modulesPath, "app", "web", "index.ts")
	if got := NewWebPrebuildPlugin(testRuntimeScope, &meta.Module{Name: "web"}, entry); got != nil {
		t.Fatalf("expected nil plugin, got %#v", got)
	}
}