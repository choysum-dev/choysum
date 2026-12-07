// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package pipeline

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	planner "github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestExecuteInstallModuleGenRuntimeProtoCommitFailureRollsBackProto(t *testing.T) {
	t.Parallel()
	const opID = "runtime-proto-commit-fail"
	rootDir := t.TempDir()
	modulesRoot := filepath.Join(rootDir, "modules")
	runtimeProto := filepath.Join(rootDir, "runtime", "api", "crm", "proto")

	for _, dir := range []string{
		filepath.Join(modulesRoot, "api", "proto", "crm"),
		filepath.Join(modulesRoot, "api", "web", "crm"),
		filepath.Join(modulesRoot, "api", "service", "crm"),
		runtimeProto,
	} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	backup := runtimeProto + ".old." + opID
	if err := os.MkdirAll(backup, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backup, "occupied.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), opID), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base"},
	}, root, Callbacks{
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return nil, errors.New("unexpected resolve")
		},
		Install: func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:        filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:          filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir:      filepath.Join(modulesRoot, "api", "service", appName),
				RuntimeProtoDir: runtimeProto,
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "index.proto", "syntax = \"proto3\";"); err != nil {
				return err
			}
			if err := writeStageFile(modulesStaging.WebDir, "index.ts", "export {};"); err != nil {
				return err
			}
			return writeStageFile(modulesStaging.ServiceDir, "index.ts", "export {};")
		},
	})
	if err == nil {
		t.Fatal("expected runtime proto commit failure")
	}
	assertPathNotExists(t, filepath.Join(modulesRoot, "api", "proto", "crm", "index.proto"))
}

func TestExecuteInstallModuleGenRuntimeProtoSuccess(t *testing.T) {
	t.Parallel()
	rootDir := t.TempDir()
	modulesRoot := filepath.Join(rootDir, "modules")
	runtimeProto := filepath.Join(rootDir, "runtime", "api", "crm", "proto")
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base"},
	}, root, Callbacks{
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return nil, errors.New("unexpected")
		},
		Install: func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:        filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:          filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir:      filepath.Join(modulesRoot, "api", "service", appName),
				RuntimeProtoDir: runtimeProto,
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "index.proto", "syntax = \"proto3\";"); err != nil {
				return err
			}
			if err := writeStageFile(modulesStaging.WebDir, "index.ts", "export {};"); err != nil {
				return err
			}
			return writeStageFile(modulesStaging.ServiceDir, "index.ts", "export {};")
		},
	})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	assertFileContent(t, filepath.Join(runtimeProto, "index.proto"), "syntax = \"proto3\";")
}
