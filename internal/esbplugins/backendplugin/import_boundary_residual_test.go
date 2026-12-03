// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later
//

package backendplugin

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/esbplugins"
	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestMergeModuleApplicationsFromDisk_SkipsHiddenAndSpecialDirs(t *testing.T) {
	modulesPath := filepath.Join(t.TempDir(), "modules")
	for _, name := range []string{".git", "tmp", "node_modules", ".choysum", "realmod"} {
		dir := filepath.Join(modulesPath, name)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	writeBoundaryPackageJSON(t, modulesPath, "realmod", "realapp")

	appByModule := map[string]string{}
	if err := mergeModuleApplicationsFromDisk(modulesPath, appByModule); err != nil {
		t.Fatalf("merge: %v", err)
	}
	if len(appByModule) != 1 || appByModule["realmod"] != "realapp" {
		t.Fatalf("appByModule=%#v", appByModule)
	}
}

func TestMergeModuleApplicationsFromDisk_MissingModulesDir(t *testing.T) {
	appByModule := map[string]string{}
	if err := mergeModuleApplicationsFromDisk(filepath.Join(t.TempDir(), "nope"), appByModule); err != nil {
		t.Fatalf("missing dir should noop: %v", err)
	}
}

func TestEnforceServiceImportBoundary_NilBasePlugin(t *testing.T) {
	plugin := &BackendPlugin{BasePlugin: nil}
	if err := plugin.enforceServiceImportBoundary(nil); err != nil {
		t.Fatalf("nil base: %v", err)
	}
}

func TestBackendPluginPathWithinRootDelegatesToBase(t *testing.T) {
	moduleRoot := t.TempDir()
	inside := filepath.Join(moduleRoot, "service", "index.ts")
	if !backendPluginPathWithinRoot(inside, moduleRoot) {
		t.Fatal("inside path")
	}
	outside := filepath.Join(filepath.Dir(moduleRoot), "escape.ts")
	if backendPluginPathWithinRoot(outside, moduleRoot) {
		t.Fatal("outside path")
	}
}

func TestResolveSourceApplication_NilModule(t *testing.T) {
	if got := resolveSourceApplication(nil, "", nil); got != "" {
		t.Fatalf("got %q", got)
	}
}

func TestEnforceServiceImportBoundary_CleanImport(t *testing.T) {
	modulesPath := filepath.Join(t.TempDir(), "modules")
	moduleRoot := filepath.Join(modulesPath, "auth")
	if err := os.MkdirAll(moduleRoot, 0o755); err != nil {
		t.Fatal(err)
	}
	writeBoundaryPackageJSON(t, modulesPath, "auth", "auth")
	plugin := &BackendPlugin{
		BasePlugin: &esbplugins.BasePlugin{
			Module: &meta.Module{Name: "auth", Path: moduleRoot, ApplicationStr: "auth"},
		},
	}
	if err := plugin.enforceServiceImportBoundary(nil); err != nil {
		t.Fatalf("same-app should pass: %v", err)
	}

	writeBoundaryPackageJSON(t, modulesPath, "partner", "partner")
	plugin.runtimeOptions = runtimeOptions{modulesPath: modulesPath}
	partnerSpec := filepath.Join(modulesPath, "partner", "service", "main")
	err := plugin.enforceServiceImportBoundary([]*parser.ParserResult{{
		Path: filepath.Join(moduleRoot, "service", "x.ts"),
		Imports: map[string]*parser.Import{
			"Partner": {
				ModuleSpecPath: partnerSpec,
				ModuleSpecText: "@/partner/service/main",
				Line:           1,
				Column:         1,
			},
		},
	}})
	if err == nil || !strings.Contains(err.Error(), "cross-app service import boundary violation") {
		t.Fatalf("cross-app import error = %v, want boundary violation", err)
	}
}