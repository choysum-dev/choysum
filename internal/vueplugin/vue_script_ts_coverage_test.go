// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueplugin

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/evanw/esbuild/pkg/api"
)

// TestVueScriptHandlerTypeScriptLoader exercises the sfc-script branch that selects LoaderTS.
func TestVueScriptHandlerTypeScriptLoader(t *testing.T) {
	mockConfig := &MockEngineConfig{
		Script: &MockScriptConfig{
			Content: "export default { name: 'TestComponent' }",
			Lang:    "ts",
		},
		Template: &MockTemplateConfig{Code: "function render() { return h('div', 'test'); }"},
	}

	content := `<template><div>Test</div></template><script lang="ts">export default { name: 'Test' }</script>`
	tmpFile := createTempVueFile(t, content)
	entryFile := filepath.Join(filepath.Dir(tmpFile), "entry.js")
	entryContent := fmt.Sprintf(`import App from '%s';`, filepath.Base(tmpFile))
	if err := os.WriteFile(entryFile, []byte(entryContent), 0644); err != nil {
		t.Fatalf("write entry file: %v", err)
	}
	t.Cleanup(func() { _ = os.Remove(entryFile) })

	jsExec, err := newTestExecutor(mockConfig)
	if err != nil {
		t.Fatalf("newTestExecutor: %v", err)
	}
	if err := jsExec.Start(); err != nil {
		t.Fatalf("Start: %v", err)
	}
	defer jsExec.Stop()

	vuePlugin := NewPlugin(WithJsExecutor(jsExec))
	result := api.Build(api.BuildOptions{
		EntryPoints: []string{entryFile},
		Bundle:      true,
		Write:       false,
		LogLevel:    api.LogLevelError,
		Plugins:     []api.Plugin{vuePlugin},
	})

	if len(result.Errors) > 0 {
		t.Fatalf("build errors: %v", result.Errors)
	}
	if len(result.OutputFiles) == 0 {
		t.Fatal("expected bundled output")
	}
}
