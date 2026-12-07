// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package pipeline

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	planner "github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestExecuteNilContextCompletesUpgrade(t *testing.T) {
	t.Parallel()
	root := &meta.Module{Name: "base"}
	called := false
	err := Execute(nil, planner.Plan{
		Op:          planner.OpUpgrade,
		ModuleOrder: []string{"base"},
	}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade: func(*meta.Module) error {
			called = true
			return nil
		},
	})
	if err != nil {
		t.Fatalf("Execute(nil ctx): %v", err)
	}
	if !called {
		t.Fatal("expected upgrade callback")
	}
}

func TestExecuteUninstallUsesModuleNameFallback(t *testing.T) {
	t.Parallel()
	var progressModule string
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpUninstall,
		ModuleOrder: []string{"partner"},
	}, &meta.Module{Name: "anchor"}, Callbacks{
		OnProgress: func(ev ProgressEvent) {
			if ev.Stage == ProgressStageModuleUninstallCompleted {
				progressModule = ev.Module
			}
		},
		ResolveInstalledModule: func(string) (*meta.Module, error) {
			return &meta.Module{Name: "   "}, nil
		},
		Uninstall: func(*meta.Module) error { return nil },
	})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	if progressModule != "partner" {
		t.Fatalf("progress module = %q, want partner", progressModule)
	}
}

func TestExecuteUpgradeUsesModuleNameFallbackInProgress(t *testing.T) {
	t.Parallel()
	var progressModule string
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpUpgrade,
		ModuleOrder: []string{"partner"},
	}, &meta.Module{Name: "anchor"}, Callbacks{
		OnProgress: func(ev ProgressEvent) {
			if ev.Stage == ProgressStageModuleUpgradeCompleted {
				progressModule = ev.Module
			}
		},
		ResolveInstalledModule: func(string) (*meta.Module, error) {
			return &meta.Module{Name: ""}, nil
		},
		Upgrade: func(*meta.Module) error { return nil },
	})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	if progressModule != "partner" {
		t.Fatalf("progress module = %q, want partner", progressModule)
	}
}

func TestExecuteInstallPendingModuleGenRollbackFailureLogsWarning(t *testing.T) {
	t.Parallel()
	const opID = "pending-rollback-fail"
	rootDir := t.TempDir()
	modulesRoot := filepath.Join(rootDir, "modules")
	stageDir := func(stage string) string {
		return filepath.Join(modulesRoot, "api", stage, "crm")
	}
	for _, stage := range []string{"proto", "web", "service"} {
		target := stageDir(stage)
		if err := os.MkdirAll(target, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", target, err)
		}
		if err := os.WriteFile(filepath.Join(target, "existing.txt"), []byte(stage+"-old"), 0o644); err != nil {
			t.Fatalf("seed %s: %v", stage, err)
		}
		failedNew := target + ".failed." + opID
		if err := os.WriteFile(failedNew, []byte("occupied"), 0o644); err != nil {
			t.Fatalf("write failed-new blocker: %v", err)
		}
	}

	var logBuf bytes.Buffer
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	wantErr := errors.New("install extra failed")
	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), opID), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base", "extra"},
	}, root, Callbacks{
		Logger: slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn})),
		ResolveInstallModuleFromOrigin: func(_ context.Context, name string) (*meta.Module, error) {
			if name == "extra" {
				return &meta.Module{Name: "extra"}, nil
			}
			return nil, errors.New("unexpected")
		},
		Install: func(m *meta.Module) error {
			if m.Name == "extra" {
				return wantErr
			}
			return nil
		},
		AppTargets: func(string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:   stageDir("proto"),
				WebDir:     stageDir("web"),
				ServiceDir: stageDir("service"),
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "generated.txt", "proto-new"); err != nil {
				return err
			}
			if err := writeStageFile(modulesStaging.WebDir, "generated.txt", "web-new"); err != nil {
				return err
			}
			return writeStageFile(modulesStaging.ServiceDir, "generated.txt", "service-new")
		},
	})
	if !errors.Is(err, wantErr) {
		t.Fatalf("Execute error = %v, want %v", err, wantErr)
	}
	logs := logBuf.String()
	if !strings.Contains(logs, "pipeline module-gen rolled back") {
		t.Fatalf("expected module-gen rollback warning log, got %q", logs)
	}
}

func TestMirrorDir_NestedTargetParentBlocker(t *testing.T) {
	t.Parallel()
	src := t.TempDir()
	dst := filepath.Join(t.TempDir(), "dst")
	if err := os.MkdirAll(filepath.Join(src, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "nested", "leaf.txt"), []byte("payload"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(dst, 0o755); err != nil {
		t.Fatal(err)
	}
	blocker := filepath.Join(dst, "nested")
	if err := os.WriteFile(blocker, []byte("not-a-dir"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := mirrorDir(src, dst); err == nil {
		t.Fatal("expected mkdir parent failure while mirroring nested file")
	}
}
