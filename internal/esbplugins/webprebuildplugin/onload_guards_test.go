// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webprebuildplugin

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/evanw/esbuild/pkg/api"
	"golang.org/x/net/html"
)

func TestPrebuildVuePluginOnLoadPropagatesTsconfigPathAliasError(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{})
	onLoad := captureOnLoad(t, plugin.prebuildVuePlugin(), &api.BuildOptions{TsconfigRaw: "{"})

	vuePath := filepath.Join(t.TempDir(), "BrokenAlias.vue")
	if err := os.WriteFile(vuePath, []byte("<script>const x = 1</script>"), 0o644); err != nil {
		t.Fatalf("write vue file: %v", err)
	}
	if _, err := onLoad(api.OnLoadArgs{Path: vuePath}); err == nil {
		t.Fatal("expected tsconfig path-alias parse error")
	}
}

func TestPrebuildVuePluginOnLoadUsesTSLoaderFromScriptSetup(t *testing.T) {
	plugin := newPluginForTest(t, fakeParser{parseFn: func(pathAlias map[string]string, path string, content string) (*parser.ParserResult, error) {
		return &parser.ParserResult{
			Path:               path,
			RawContent:         content,
			RawScriptSetupNode: textElement("script", []html.Attribute{{Key: "lang", Val: "ts"}}, "const setupValue = 3"),
		}, nil
	}})

	vuePath := filepath.Join(t.TempDir(), "SetupTS.vue")
	if err := os.WriteFile(vuePath, []byte("<script setup lang=\"ts\">const setupValue = 3</script>"), 0o644); err != nil {
		t.Fatalf("write vue file: %v", err)
	}

	onLoad := captureOnLoad(t, plugin.prebuildVuePlugin(), &api.BuildOptions{})
	result, err := onLoad(api.OnLoadArgs{Path: vuePath})
	if err != nil {
		t.Fatalf("onLoad: %v", err)
	}
	if result.Loader != api.LoaderTS {
		t.Fatalf("loader = %v, want LoaderTS", result.Loader)
	}
	if result.Contents == nil || !strings.Contains(*result.Contents, "const setupValue = 3") {
		t.Fatalf("contents = %#v", result.Contents)
	}
}
