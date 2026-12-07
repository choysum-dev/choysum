// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendplugin

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/esbplugins"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestIsBackendPluginModelTableMissingError(t *testing.T) {
	t.Parallel()
	if isBackendPluginModelTableMissingError(nil) {
		t.Fatal("nil error must be false")
	}
	if isBackendPluginModelTableMissingError(errors.New("other failure")) {
		t.Fatal("unrelated error must be false")
	}
	if !isBackendPluginModelTableMissingError(errors.New("no such table: meta_model")) {
		t.Fatal("sqlite missing meta_model must match")
	}
	if !isBackendPluginModelTableMissingError(errors.New(`pq: relation "meta_model" does not exist`)) {
		t.Fatal("postgres missing meta_model must match")
	}
}

func TestBackendPluginSameModuleSpecPath_Empty(t *testing.T) {
	t.Parallel()
	if backendPluginSameModuleSpecPath("", "/x") || backendPluginSameModuleSpecPath("/x", "  ") {
		t.Fatal("empty specs must not match")
	}
}

func TestBindRuntimeState_NilGuards(t *testing.T) {
	t.Parallel()
	(*BackendPlugin)(nil).bindRuntimeState(nil, nil)

	plugin := &BackendPlugin{}
	plugin.bindRuntimeState(nil, nil)
	if plugin.BasePlugin != nil {
		t.Fatal("nil BasePlugin bind must stay nil")
	}

	runtimeScope := newPluginTestScope()
	plugin = &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{}}
	mod := &meta.Module{Name: "auth", Path: "/virtual/modules/auth"}
	plugin.bindRuntimeState(runtimeScope, mod)
	if plugin.Env != runtimeScope || plugin.Module != mod || plugin.Parser == nil {
		t.Fatalf("bindRuntimeState did not wire scope/module/parser: %#v", plugin)
	}

	existing := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{Parser: plugin.Parser}}
	existing.bindRuntimeState(runtimeScope, nil)
	if existing.Env != runtimeScope {
		t.Fatal("existing parser path must still refresh Env")
	}
}

func TestIsEntryPointPath_ModuleJoinAndEmpty(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	entryRel := "service/index.ts"
	entryAbs := filepath.Join(dir, filepath.FromSlash(entryRel))
	if err := os.MkdirAll(filepath.Dir(entryAbs), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(entryAbs, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	plugin := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{
		EntryPoint: entryRel,
		Module:     &meta.Module{Path: dir},
	}}
	if !plugin.isEntryPointPath(entryAbs) {
		t.Fatal("module-joined entry path must match")
	}
	if plugin.isEntryPointPath("   ") {
		t.Fatal("blank path must not match")
	}

	emptyEntry := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{EntryPoint: "   ", Module: &meta.Module{Path: dir}}}
	if emptyEntry.isEntryPointPath(entryAbs) {
		t.Fatal("blank EntryPoint must not match")
	}

	noModule := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{EntryPoint: "./service/index.ts"}}
	if noModule.isEntryPointPath("/elsewhere/service/index.ts") {
		t.Fatal("without Module.Path, distant path must not match")
	}
}

func TestAppendEntryPointImports_SkipsBlankAndExisting(t *testing.T) {
	t.Parallel()
	plugin := &BackendPlugin{EntryPointImports: []string{"", "  ", "./models", "./models", "./already"}}
	content := "import \"./already\";\nexport {}\n"
	got := plugin.appendEntryPointImports(content)
	if !strings.HasPrefix(got, "import './models';\n") {
		t.Fatalf("expected missing import prefix, got:\n%s", got)
	}
	if strings.Count(got, "import './models';") != 1 {
		t.Fatalf("duplicate imports must collapse, got:\n%s", got)
	}
	if strings.Contains(got, "import './already';") {
		t.Fatalf("already-present import must not be re-injected:\n%s", got)
	}

	unchanged := (&BackendPlugin{}).appendEntryPointImports(content)
	if unchanged != content {
		t.Fatalf("empty EntryPointImports must leave content alone")
	}
	alreadyOnly := &BackendPlugin{EntryPointImports: []string{"./already"}}
	if got := alreadyOnly.appendEntryPointImports(content); got != content {
		t.Fatalf("all-present imports must leave content alone, got:\n%s", got)
	}
	// Same quote style as injected imports (single quotes) must also dedup.
	singleQuoted := "import './already';\nexport {}\n"
	if got := alreadyOnly.appendEntryPointImports(singleQuoted); got != singleQuoted {
		t.Fatalf("single-quoted existing import must leave content alone, got:\n%s", got)
	}
}

func TestNormalizeBackendPluginImportPath(t *testing.T) {
	t.Parallel()
	if got := normalizeBackendPluginImportPath("  "); got != "" {
		t.Fatalf("blank = %q", got)
	}
	if got := normalizeBackendPluginImportPath("./service/index.ts"); got != "service/index" {
		t.Fatalf("normalize = %q", got)
	}
}
