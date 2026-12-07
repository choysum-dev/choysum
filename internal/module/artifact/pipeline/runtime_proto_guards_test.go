// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package pipeline

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	planner "github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestExecuteInstallRuntimeProtoPrepareFailureAbortsEarlierStages(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	if err := os.WriteFile(filepath.Join(tmpRoot, "staging"), []byte("blocker"), 0o644); err != nil {
		t.Fatal(err)
	}
	rootDir := t.TempDir()
	modulesRoot := filepath.Join(rootDir, "modules")
	runtimeProtoRoot := filepath.Join(rootDir, "runtime", "api", "crm", "proto")

	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	generateCalls := 0
	err := Execute(staging.WithTmpRoot(context.Background(), tmpRoot), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base"},
	}, root, Callbacks{
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return nil, errors.New("fetch should not run for root")
		},
		Install: func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:        filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:          filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir:      filepath.Join(modulesRoot, "api", "service", appName),
				RuntimeProtoDir: runtimeProtoRoot,
			}, nil
		},
		GenerateApp: func(context.Context, string, ModulesAppTargets, string) error {
			generateCalls++
			t.Fatal("GenerateApp must not run when module-gen staging prepare fails")
			return nil
		},
	})
	if err == nil {
		t.Fatal("expected module-gen staging prepare failure")
	}
	if generateCalls != 0 {
		t.Fatalf("GenerateApp calls = %d, want 0", generateCalls)
	}
	if !strings.Contains(err.Error(), "create staging dir") {
		t.Fatalf("expected staging dir prepare error, got %v", err)
	}
	assertPathNotExists(t, filepath.Join(modulesRoot, "api", "proto", "crm", "generated.txt"))
}

func TestExecuteInstallRuntimeProtoMirrorFailure(t *testing.T) {
	t.Parallel()
	rootDir := t.TempDir()
	modulesRoot := filepath.Join(rootDir, "modules")
	runtimeProtoRoot := filepath.Join(rootDir, "runtime", "api")

	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base"},
	}, root, Callbacks{
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return nil, errors.New("fetch should not run for root")
		},
		Install: func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:        filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:          filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir:      filepath.Join(modulesRoot, "api", "service", appName),
				RuntimeProtoDir: filepath.Join(runtimeProtoRoot, appName, "proto"),
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";"); err != nil {
				return err
			}
			broken := filepath.Join(modulesStaging.ProtoDir, "broken.bin")
			return os.Symlink(filepath.Join(modulesStaging.ProtoDir, "missing-target"), broken)
		},
	})
	if err == nil {
		t.Fatal("expected runtime proto mirror failure")
	}
	msg := err.Error()
	if !strings.Contains(msg, "missing-target") && !strings.Contains(msg, "no such file") {
		t.Fatalf("expected runtime proto mirror failure from broken symlink, got %v", err)
	}
}

func TestExecuteUpgradeRuntimeProtoPrepareFailureAbortsDistStaging(t *testing.T) {
	t.Parallel()
	tmpRoot := t.TempDir()
	if err := os.WriteFile(filepath.Join(tmpRoot, "staging"), []byte("blocker"), 0o644); err != nil {
		t.Fatal(err)
	}
	rootDir := t.TempDir()
	distRoot := filepath.Join(rootDir, "dist")
	modulesRoot := filepath.Join(rootDir, "modules")
	runtimeProtoRoot := filepath.Join(rootDir, "runtime", "api", "crm", "proto")

	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	generateCalls := 0
	err := Execute(staging.WithTmpRoot(context.Background(), tmpRoot), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return filepath.Join(distRoot, "apps", appName), ModulesAppTargets{
				ProtoDir:        filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:          filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir:      filepath.Join(modulesRoot, "api", "service", appName),
				RuntimeProtoDir: runtimeProtoRoot,
			}, nil
		},
		BuildBackendApp: func(_ context.Context, _ string, distAppStagingDir string) error {
			return writeStageFile(distAppStagingDir, "generated.txt", "dist-new")
		},
		GenerateApp: func(context.Context, string, ModulesAppTargets, string) error {
			generateCalls++
			t.Fatal("GenerateApp must not run when app-stage staging prepare fails")
			return nil
		},
	})
	if err == nil {
		t.Fatal("expected app-stage staging prepare failure")
	}
	if generateCalls != 0 {
		t.Fatalf("GenerateApp calls = %d, want 0", generateCalls)
	}
	if !strings.Contains(err.Error(), "create staging dir") {
		t.Fatalf("expected staging dir prepare error, got %v", err)
	}
	assertPathNotExists(t, filepath.Join(distRoot, "apps", "crm", "generated.txt"))
}

func TestExecuteUpgradeRuntimeProtoMirrorFailure(t *testing.T) {
	t.Parallel()
	rootDir := t.TempDir()
	distRoot := filepath.Join(rootDir, "dist")
	modulesRoot := filepath.Join(rootDir, "modules")
	runtimeProtoRoot := filepath.Join(rootDir, "runtime", "api")

	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return filepath.Join(distRoot, "apps", appName), ModulesAppTargets{
				ProtoDir:        filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:          filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir:      filepath.Join(modulesRoot, "api", "service", appName),
				RuntimeProtoDir: filepath.Join(runtimeProtoRoot, appName, "proto"),
			}, nil
		},
		BuildBackendApp: func(_ context.Context, _ string, distAppStagingDir string) error {
			return writeStageFile(distAppStagingDir, "index.js", "backend")
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";"); err != nil {
				return err
			}
			broken := filepath.Join(modulesStaging.ProtoDir, "broken.bin")
			return os.Symlink(filepath.Join(modulesStaging.ProtoDir, "missing-target"), broken)
		},
	})
	if err == nil {
		t.Fatal("expected app-stage runtime proto mirror failure")
	}
	msg := err.Error()
	if !strings.Contains(msg, "missing-target") && !strings.Contains(msg, "no such file") {
		t.Fatalf("expected runtime proto mirror failure from broken symlink, got %v", err)
	}
}

func TestExecuteInstallSkipsPostInstallGenerationForBlankApplication(t *testing.T) {
	t.Parallel()
	generateCalls := 0
	root := &meta.Module{Name: "base", ApplicationStr: "   "}
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base"},
	}, root, Callbacks{
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return nil, errors.New("unexpected resolve")
		},
		Install: func(*meta.Module) error { return nil },
		GenerateApp: func(context.Context, string, ModulesAppTargets, string) error {
			generateCalls++
			return nil
		},
	})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	if generateCalls != 0 {
		t.Fatalf("generateCalls = %d, want 0", generateCalls)
	}
}
