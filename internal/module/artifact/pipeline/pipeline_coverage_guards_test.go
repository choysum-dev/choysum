// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package pipeline

import (
	"bytes"
	"context"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	planner "github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func restorePipelineHooks(t *testing.T) {
	t.Helper()
	orig := struct {
		walk          func(string, fs.WalkDirFunc) error
		rel           func(string, string) (string, error)
		mkdir         func(string, os.FileMode) error
		read          func(string) ([]byte, error)
		write         func(string, []byte, os.FileMode) error
		mirror        func(string, string) error
		prepDir       func(context.Context, string) (*staging.DirStaging, error)
		prepFile      func(context.Context, string) (*staging.FileStaging, error)
		dirRollback   func(*staging.DirStaging) error
		fileRollback  func(*staging.FileStaging) error
		check         func(context.Context) error
		blankProbe    bool
		manifestProbe bool
	}{
		filepathWalkDirFn,
		filepathRelFn,
		osMkdirAllFn,
		osReadFileFn,
		osWriteFileFn,
		mirrorDirFn,
		stagingPrepareDirFn,
		stagingPrepareFileFn,
		dirStagingRollbackFn,
		fileStagingRollbackFn,
		pipelineCheckContextFn,
		coverageBlankGenerateModulesForAppProbe,
		coverageRollbackCommittedAfterManifestProbe,
	}
	t.Cleanup(func() {
		filepathWalkDirFn = orig.walk
		filepathRelFn = orig.rel
		osMkdirAllFn = orig.mkdir
		osReadFileFn = orig.read
		osWriteFileFn = orig.write
		mirrorDirFn = orig.mirror
		stagingPrepareDirFn = orig.prepDir
		stagingPrepareFileFn = orig.prepFile
		dirStagingRollbackFn = orig.dirRollback
		fileStagingRollbackFn = orig.fileRollback
		pipelineCheckContextFn = orig.check
		coverageBlankGenerateModulesForAppProbe = orig.blankProbe
		coverageRollbackCommittedAfterManifestProbe = orig.manifestProbe
	})
}

func TestMirrorDirHookResiduals(t *testing.T) {
	restorePipelineHooks(t)
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "a.txt"), []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}
	filepathRelFn = func(string, string) (string, error) { return "", errors.New("rel failed") }
	if err := mirrorDir(src, t.TempDir()); err == nil || !strings.Contains(err.Error(), "rel failed") {
		t.Fatalf("rel err = %v", err)
	}
	filepathRelFn = filepath.Rel

	dst := filepath.Join(t.TempDir(), "out")
	if err := os.MkdirAll(dst, 0o755); err != nil {
		t.Fatal(err)
	}
	block := filepath.Join(dst, "sub")
	if err := os.WriteFile(block, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(src, "sub"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "sub", "f.txt"), []byte("f"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := mirrorDir(src, dst); err == nil {
		t.Fatal("expected mkdir parent failure")
	}
}

func TestGenerateModulesRuntimeMirrorHookFailure(t *testing.T) {
	restorePipelineHooks(t)
	mirrorDirFn = func(string, string) error { return errors.New("mirror failed") }
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	modulesRoot := filepath.Join(t.TempDir(), "modules")
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base"},
	}, root, Callbacks{
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return nil, errors.New("skip fetch")
		},
		Install: func(*meta.Module) error { return nil },
		AppTargets: func(app string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:        filepath.Join(modulesRoot, "api", "proto", app),
				WebDir:          filepath.Join(modulesRoot, "api", "web", app),
				ServiceDir:      filepath.Join(modulesRoot, "api", "service", app),
				RuntimeProtoDir: filepath.Join(modulesRoot, "api", "runtime", app, "proto"),
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			return writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax='proto3';")
		},
	})
	if err == nil || !strings.Contains(err.Error(), "mirror failed") {
		t.Fatalf("mirror err = %v", err)
	}
}

func TestExecuteInstallProgressFailureBranches(t *testing.T) {
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	ctx := staging.WithTmpRoot(context.Background(), t.TempDir())
	var stages []string
	err := Execute(ctx, planner.Plan{Op: planner.OpInstall, ModuleOrder: []string{"base", "extra"}}, root, Callbacks{
		OnInstallProgress: func(ev ModuleInstallProgress) { stages = append(stages, string(ev.Stage)) },
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return &meta.Module{Name: "extra", ApplicationStr: "crm"}, nil
		},
		Install: func(m *meta.Module) error {
			if m.Name == "extra" {
				return errors.New("install failed")
			}
			return nil
		},
	})
	if err == nil {
		t.Fatal("expected install error")
	}
	if len(stages) == 0 {
		t.Fatal("expected install progress callbacks")
	}
}

func TestExecuteUpgradeEmptyModuleOrder(t *testing.T) {
	root := &meta.Module{Name: "base"}
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpUpgrade,
		ModuleOrder: nil,
	}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
	})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
}

func TestExecuteLoggerWithUpgradeModuleStage(t *testing.T) {
	var buf bytes.Buffer
	root := &meta.Module{Name: "base"}
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpUpgrade,
		ModuleOrder: []string{"base"},
	}, root, Callbacks{
		Logger:                 slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})),
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
	})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
}

func TestExecuteUninstallCanceledContext(t *testing.T) {
	ctx, cancel := context.WithCancel(staging.WithTmpRoot(context.Background(), t.TempDir()))
	cancel()
	root := &meta.Module{Name: "base"}
	err := Execute(ctx, planner.Plan{Op: planner.OpUninstall, ModuleOrder: []string{"base"}}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Uninstall:              func(*meta.Module) error { return nil },
	})
	if err == nil {
		t.Fatal("expected canceled uninstall")
	}
}
