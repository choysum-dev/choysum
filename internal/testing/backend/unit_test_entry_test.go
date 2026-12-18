// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backend

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestInstallUnitAppModulesSetsUnitTestServiceEntryFromPackageJSON(t *testing.T) {
	modulesPath := t.TempDir()
	app := "auth"
	entryRel := "service/tests/unit_test_service_entry.ts"
	if err := os.MkdirAll(filepath.Join(modulesPath, app, "service", "tests"), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	pkg := `{
  "name": "@choysum-dev/auth",
  "version": "0.0.0",
  "choysum": {
    "moduleName": "auth",
    "application": "auth",
    "entryPoints": {"service": "./service/index.ts"},
    "unitTest": {"serviceEntry": "./service/tests/unit_test_service_entry.ts"}
  }
}`
	if err := os.WriteFile(filepath.Join(modulesPath, app, "package.json"), []byte(pkg), 0o644); err != nil {
		t.Fatalf("write package.json: %v", err)
	}
	if err := os.WriteFile(filepath.Join(modulesPath, app, entryRel), []byte("export {}"), 0o644); err != nil {
		t.Fatalf("write unit test entry: %v", err)
	}
	inst := &recordingInstaller{}
	if err := installUnitAppModules(context.Background(), inst, app, modulesPath); err != nil {
		t.Fatalf("installUnitAppModules: %v", err)
	}
	if len(inst.calls) != 1 {
		t.Fatalf("calls=%+v", inst.calls)
	}
	if inst.calls[0].UnitTestServiceEntryRel != entryRel {
		t.Fatalf("UnitTestServiceEntryRel=%q", inst.calls[0].UnitTestServiceEntryRel)
	}
}

func TestInstallUnitAppModulesInstallsHostModules(t *testing.T) {
	modulesPath := t.TempDir()
	app := "auth"
	if err := os.MkdirAll(filepath.Join(modulesPath, app), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	pkg := `{
  "name": "@choysum-dev/auth",
  "version": "0.0.0",
  "choysum": {
    "moduleName": "auth",
    "application": "auth",
    "entryPoints": {"service": "./service/index.ts"},
    "unitTest": {"hostModules": [" audit ", "audit", "auth", ""]}
  }
}`
	if err := os.WriteFile(filepath.Join(modulesPath, app, "package.json"), []byte(pkg), 0o644); err != nil {
		t.Fatalf("write package.json: %v", err)
	}
	inst := &recordingInstaller{}
	if err := installUnitAppModules(context.Background(), inst, app, modulesPath); err != nil {
		t.Fatalf("installUnitAppModules: %v", err)
	}
	if len(inst.calls) != 2 {
		t.Fatalf("calls=%+v", inst.calls)
	}
	if inst.calls[0].Name != "auth" || !inst.calls[0].SkipWebShell {
		t.Fatalf("first=%+v", inst.calls[0])
	}
	if inst.calls[1].Name != "audit" || !inst.calls[1].SkipWebShell {
		t.Fatalf("second=%+v", inst.calls[1])
	}
}

func TestInstallUnitAppModulesPropagatesHostInstallError(t *testing.T) {
	modulesPath := t.TempDir()
	app := "auth"
	if err := os.MkdirAll(filepath.Join(modulesPath, app), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	pkg := `{
  "name": "@choysum-dev/auth",
  "version": "0.0.0",
  "choysum": {
    "moduleName": "auth",
    "application": "auth",
    "entryPoints": {"service": "./service/index.ts"},
    "unitTest": {"hostModules": ["audit"]}
  }
}`
	if err := os.WriteFile(filepath.Join(modulesPath, app, "package.json"), []byte(pkg), 0o644); err != nil {
		t.Fatalf("write package.json: %v", err)
	}
	inst := &recordingInstaller{err: errors.New("host install boom"), failOnName: "audit"}
	if err := installUnitAppModules(context.Background(), inst, app, modulesPath); err == nil || err.Error() != "host install boom" {
		t.Fatalf("err=%v", err)
	}
	if len(inst.calls) != 2 {
		t.Fatalf("calls=%+v", inst.calls)
	}
}

func TestDecodeUnitTestPackageJSONInvalidJSON(t *testing.T) {
	modulesPath := t.TempDir()
	app := "auth"
	if err := os.MkdirAll(filepath.Join(modulesPath, app), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(filepath.Join(modulesPath, app, "package.json"), []byte("{"), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}
	if pkg := decodeUnitTestPackageJSON(modulesPath, app); pkg != nil {
		t.Fatalf("expected nil for invalid JSON, got %#v", pkg)
	}
	if got := unitTestHostModules(modulesPath, app); got != nil {
		t.Fatalf("hostModules=%v", got)
	}
}

func TestInstallUnitAppModulesOmitsOverrideWithoutUnitTestDeclaration(t *testing.T) {
	modulesPath := t.TempDir()
	app := "base"
	if err := os.MkdirAll(filepath.Join(modulesPath, app), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	pkg := `{
  "name": "@choysum-dev/base",
  "version": "0.0.0",
  "choysum": {
    "moduleName": "base",
    "application": "base",
    "entryPoints": {"service": "./service/index.ts"}
  }
}`
	if err := os.WriteFile(filepath.Join(modulesPath, app, "package.json"), []byte(pkg), 0o644); err != nil {
		t.Fatalf("write package.json: %v", err)
	}
	inst := &recordingInstaller{}
	if err := installUnitAppModules(context.Background(), inst, app, modulesPath); err != nil {
		t.Fatalf("installUnitAppModules: %v", err)
	}
	if inst.calls[0].UnitTestServiceEntryRel != "" {
		t.Fatalf("UnitTestServiceEntryRel=%q", inst.calls[0].UnitTestServiceEntryRel)
	}
}

func TestInstallUnitAppModulesFromTestScope(t *testing.T) {
	modulesPath := t.TempDir()
	app := "auth"
	entryRel := "service/tests/unit_test_service_entry.ts"
	if err := os.MkdirAll(filepath.Join(modulesPath, app, "service", "tests"), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	pkg := `{
  "name": "@choysum-dev/auth",
  "version": "0.0.0",
  "choysum": {
    "moduleName": "auth",
    "application": "auth",
    "unitTest": {"serviceEntry": "./service/tests/unit_test_service_entry.ts"}
  }
}`
	if err := os.WriteFile(filepath.Join(modulesPath, app, "package.json"), []byte(pkg), 0o644); err != nil {
		t.Fatalf("write package.json: %v", err)
	}
	if err := os.WriteFile(filepath.Join(modulesPath, app, entryRel), []byte("export {}"), 0o644); err != nil {
		t.Fatalf("write entry: %v", err)
	}
	inst := &recordingInstaller{}
	prev := newUnitAppInstallerHook
	newUnitAppInstallerHook = func(scope.Scope, jsexecutor.JsExecutor) unitAppInstaller {
		return inst
	}
	t.Cleanup(func() { newUnitAppInstallerHook = prev })
	testScope := &testStubScope{ctx: context.Background(), cfg: &config.Config{ModulesPath: modulesPath}}
	if err := installUnitAppModulesFromTestScope(context.Background(), testScope, nil, app); err != nil {
		t.Fatalf("installUnitAppModulesFromTestScope: %v", err)
	}
	if len(inst.calls) != 1 || inst.calls[0].UnitTestServiceEntryRel != entryRel {
		t.Fatalf("calls=%+v", inst.calls)
	}
}

func TestUnitTestServiceEntryRelEmptyWhenServiceEntryBlank(t *testing.T) {
	modulesPath := t.TempDir()
	app := "auth"
	if err := os.MkdirAll(filepath.Join(modulesPath, app), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	pkg := `{
  "name": "@choysum-dev/auth",
  "version": "0.0.0",
  "choysum": {
    "moduleName": "auth",
    "application": "auth",
    "unitTest": {"serviceEntry": "  ./  "}
  }
}`
	if err := os.WriteFile(filepath.Join(modulesPath, app, "package.json"), []byte(pkg), 0o644); err != nil {
		t.Fatalf("write package.json: %v", err)
	}
	if got := unitTestServiceEntryRel(modulesPath, app); got != "" {
		t.Fatalf("got %q, want empty when serviceEntry trims empty", got)
	}
}

func TestUnitTestServiceEntryRelIgnoresMissingEntryFile(t *testing.T) {
	modulesPath := t.TempDir()
	app := "auth"
	if err := os.MkdirAll(filepath.Join(modulesPath, app), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	pkg := `{
  "name": "@choysum-dev/auth",
  "version": "0.0.0",
  "choysum": {
    "moduleName": "auth",
    "application": "auth",
    "unitTest": {"serviceEntry": "./service/unit_test/index.ts"}
  }
}`
	if err := os.WriteFile(filepath.Join(modulesPath, app, "package.json"), []byte(pkg), 0o644); err != nil {
		t.Fatalf("write package.json: %v", err)
	}
	if got := unitTestServiceEntryRel(modulesPath, app); got != "" {
		t.Fatalf("got %q, want empty when entry file missing", got)
	}
}
