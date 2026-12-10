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

	"github.com/choysum-dev/choysum/internal/distmanifest"
	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	planner "github.com/choysum-dev/choysum/internal/module/plan"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func hookStagingPrepareDirFailAfter(t *testing.T, failAfter int, err error) {
	t.Helper()
	restorePipelineHooks(t)
	orig := stagingPrepareDirFn
	calls := 0
	stagingPrepareDirFn = func(ctx context.Context, target string) (*staging.DirStaging, error) {
		calls++
		if calls > failAfter {
			return nil, err
		}
		return orig(ctx, target)
	}
}

func installModuleGenCallbacks(t *testing.T, modulesRoot string) Callbacks {
	t.Helper()
	return Callbacks{
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return nil, errors.New("unexpected resolve")
		},
		Install: func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:        filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:          filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir:      filepath.Join(modulesRoot, "api", "service", appName),
				RuntimeProtoDir: filepath.Join(modulesRoot, "api", "runtime", appName, "proto"),
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			return writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";")
		},
	}
}

func TestGenerateModulesPrepareFailuresAbortEarlierStages(t *testing.T) {
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	prepareErr := errors.New("staged prepare failed")

	tests := []struct {
		name      string
		failAfter int
	}{
		{name: "web", failAfter: 1},
		{name: "service", failAfter: 2},
		{name: "runtime_proto", failAfter: 3},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			modulesRoot := filepath.Join(t.TempDir(), "modules")
			hookStagingPrepareDirFailAfter(t, tc.failAfter, prepareErr)
			err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
				Op:          planner.OpInstall,
				ModuleOrder: []string{"base"},
			}, root, installModuleGenCallbacks(t, modulesRoot))
			if !errors.Is(err, prepareErr) {
				t.Fatalf("Execute error = %v, want %v", err, prepareErr)
			}
		})
	}
}

func TestGenerateModulesGenerateFailureAbortsRuntimeProtoStage(t *testing.T) {
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	modulesRoot := filepath.Join(t.TempDir(), "modules")
	genErr := errors.New("generate failed")
	cb := installModuleGenCallbacks(t, modulesRoot)
	cb.GenerateApp = func(context.Context, string, ModulesAppTargets, string) error { return genErr }
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base"},
	}, root, cb)
	if !errors.Is(err, genErr) {
		t.Fatalf("Execute error = %v, want %v", err, genErr)
	}
}

func TestGenerateModulesProtoCommitFailureAbortsLaterStages(t *testing.T) {
	const opID = "module-gen-proto-commit-fail"
	modulesRoot := filepath.Join(t.TempDir(), "modules")
	protoTarget := filepath.Join(modulesRoot, "api", "proto", "crm")
	if err := os.MkdirAll(protoTarget, 0o755); err != nil {
		t.Fatal(err)
	}
	backup := protoTarget + ".old." + opID
	if err := os.MkdirAll(backup, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backup, "occupied.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	cb := installModuleGenCallbacks(t, modulesRoot)
	cb.GenerateApp = func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
		if err := writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";"); err != nil {
			return err
		}
		if err := writeStageFile(modulesStaging.WebDir, "ok.ts", "export {};"); err != nil {
			return err
		}
		return writeStageFile(modulesStaging.ServiceDir, "ok.ts", "export {};")
	}
	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), opID), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base"},
	}, root, cb)
	if err == nil {
		t.Fatal("expected proto commit failure in module-gen")
	}
}

func TestInstallModuleGenInnerRollbackLogsSuccess(t *testing.T) {
	const opID = "module-gen-inner-rollback-log"
	modulesRoot := filepath.Join(t.TempDir(), "modules")
	webTarget := filepath.Join(modulesRoot, "api", "web", "crm")
	if err := os.MkdirAll(webTarget, 0o755); err != nil {
		t.Fatal(err)
	}
	backup := webTarget + ".old." + opID
	if err := os.MkdirAll(backup, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backup, "occupied.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	var logBuf bytes.Buffer
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	cb := installModuleGenCallbacks(t, modulesRoot)
	cb.Logger = slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn}))
	cb.GenerateApp = func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
		if err := writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";"); err != nil {
			return err
		}
		if err := writeStageFile(modulesStaging.WebDir, "ok.ts", "export {};"); err != nil {
			return err
		}
		return writeStageFile(modulesStaging.ServiceDir, "ok.ts", "export {};")
	}
	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), opID), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base"},
	}, root, cb)
	if err == nil {
		t.Fatal("expected web commit failure")
	}
	logs := logBuf.String()
	protoTarget := filepath.Join(modulesRoot, "api", "proto", "crm")
	if !strings.Contains(logs, "pipeline rolled back") || !strings.Contains(logs, protoTarget) {
		t.Fatalf("expected inner rollback success log, got %q", logs)
	}
}

func TestInstallCanceledAtRunAppStageStart(t *testing.T) {
	ctx, cancel := context.WithCancel(staging.WithTmpRoot(context.Background(), t.TempDir()))
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(ctx, planner.Plan{
		Op:           planner.OpInstall,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return nil, errors.New("unexpected")
		},
		Install: func(*meta.Module) error {
			cancel()
			return nil
		},
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:   filepath.Join(t.TempDir(), "proto", appName),
				WebDir:     filepath.Join(t.TempDir(), "web", appName),
				ServiceDir: filepath.Join(t.TempDir(), "service", appName),
			}, nil
		},
		GenerateApp: func(context.Context, string, ModulesAppTargets, string) error { return nil },
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected canceled at app stage, got %v", err)
	}
}

func TestInstallOnInstallProgressCompletedAndModuleNameFallback(t *testing.T) {
	var progress []ModuleInstallProgress
	root := &meta.Module{Name: "anchor", ApplicationStr: "crm"}
	dep := &meta.Module{Name: "", ApplicationStr: "crm"}
	modulesRoot := filepath.Join(t.TempDir(), "modules")
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"anchor", "dep"},
	}, root, Callbacks{
		OnInstallProgress: func(ev ModuleInstallProgress) { progress = append(progress, ev) },
		ResolveInstallModuleFromOrigin: func(_ context.Context, name string) (*meta.Module, error) {
			if name == "dep" {
				return dep, nil
			}
			return root, nil
		},
		Install: func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:   filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:     filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir: filepath.Join(modulesRoot, "api", "service", appName),
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			return writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";")
		},
	})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	var completed int
	for _, ev := range progress {
		if ev.Stage == ModuleInstallProgressStageCompleted {
			completed++
			if ev.Module != "anchor" && ev.Module != "dep" {
				t.Fatalf("unexpected module name %q in progress", ev.Module)
			}
		}
	}
	if completed != 2 {
		t.Fatalf("completed progress events = %d, want 2", completed)
	}
}

func TestInstallOnInstallProgressFailedOnInstallError(t *testing.T) {
	var failed *ModuleInstallProgress
	installErr := errors.New("install failed")
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base"},
	}, &meta.Module{Name: "base"}, Callbacks{
		OnInstallProgress: func(ev ModuleInstallProgress) {
			if ev.Stage == ModuleInstallProgressStageFailed {
				copy := ev
				failed = &copy
			}
		},
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return nil, errors.New("unexpected")
		},
		Install: func(*meta.Module) error { return installErr },
	})
	if !errors.Is(err, installErr) {
		t.Fatalf("Execute error = %v, want %v", err, installErr)
	}
	if failed == nil || !errors.Is(failed.Err, installErr) {
		t.Fatalf("failed progress = %#v", failed)
	}
}

func TestUpgradeRuntimeProtoCommitPhase2Failure(t *testing.T) {
	const opID = "upgrade-runtime-proto-phase2"
	rootDir := t.TempDir()
	distRoot := filepath.Join(rootDir, "dist")
	modulesRoot := filepath.Join(rootDir, "modules")
	runtimeProto := filepath.Join(rootDir, "runtime", "api", "crm", "proto")
	if err := os.MkdirAll(runtimeProto, 0o755); err != nil {
		t.Fatal(err)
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
				RuntimeProtoDir: runtimeProto,
			}, nil
		},
		BuildBackendApp: func(_ context.Context, _ string, distAppStagingDir string) error {
			return writeStageFile(distAppStagingDir, "index.js", "backend")
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";"); err != nil {
				return err
			}
			if err := writeStageFile(modulesStaging.WebDir, "ok.ts", "export {};"); err != nil {
				return err
			}
			return writeStageFile(modulesStaging.ServiceDir, "ok.ts", "export {};")
		},
	})
	if err == nil {
		t.Fatal("expected runtime proto commit failure in app stage phase 2")
	}
}

func TestUpgradeBundlesCommitFailureWithLogger(t *testing.T) {
	const opID = "bundles-commit-fail-log"
	rootDir := t.TempDir()
	distRoot := filepath.Join(rootDir, "dist")
	modulesRoot := filepath.Join(rootDir, "modules")
	bundlesTarget := filepath.Join(distRoot, "bundles")
	if err := os.MkdirAll(bundlesTarget, 0o755); err != nil {
		t.Fatal(err)
	}
	backup := bundlesTarget + ".old." + opID
	if err := os.MkdirAll(backup, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backup, "occupied.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	var logBuf bytes.Buffer
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), opID), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		Logger:                 slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelError})),
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return filepath.Join(distRoot, "apps", appName), ModulesAppTargets{
				ProtoDir:   filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:     filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir: filepath.Join(modulesRoot, "api", "service", appName),
			}, nil
		},
		BuildBackendApp: func(_ context.Context, _ string, distAppStagingDir string) error {
			return writeStageFile(distAppStagingDir, "index.js", "backend")
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";"); err != nil {
				return err
			}
			if err := writeStageFile(modulesStaging.WebDir, "ok.ts", "export {};"); err != nil {
				return err
			}
			return writeStageFile(modulesStaging.ServiceDir, "ok.ts", "export {};")
		},
		BundlesTarget: func() (string, error) { return bundlesTarget, nil },
		BuildBackendBundles: func(_ context.Context, distBundlesStagingDir string, _ map[string]string) error {
			return writeStageFile(distBundlesStagingDir, "bundles.js", "bundles")
		},
	})
	if err == nil {
		t.Fatal("expected bundles commit failure")
	}
	if !strings.Contains(logBuf.String(), "pipeline bundles commit failed") {
		t.Fatalf("expected bundles commit failure log, got %q", logBuf.String())
	}
}

func TestUpgradeManifestCommitFailureWithLogger(t *testing.T) {
	const opID = "manifest-commit-fail-log"
	rootDir := t.TempDir()
	distRoot := filepath.Join(rootDir, "dist")
	modulesRoot := filepath.Join(rootDir, "modules")
	manifestPath := filepath.Join(distRoot, distmanifest.DistManifestFileName)
	if err := os.MkdirAll(filepath.Dir(manifestPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(manifestPath, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	backup := manifestPath + ".old." + opID
	if err := os.MkdirAll(backup, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backup, "occupied.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	var logBuf bytes.Buffer
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), opID), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		Logger:                 slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelError})),
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:   filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:     filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir: filepath.Join(modulesRoot, "api", "service", appName),
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";"); err != nil {
				return err
			}
			if err := writeStageFile(modulesStaging.WebDir, "ok.ts", "export {};"); err != nil {
				return err
			}
			return writeStageFile(modulesStaging.ServiceDir, "ok.ts", "export {};")
		},
		DistManifestTarget: func() (string, error) { return manifestPath, nil },
		WriteDistManifest: func(_ context.Context, stagingPath string) error {
			return os.WriteFile(stagingPath, []byte(`{"ok":true}`), 0o644)
		},
	})
	if err == nil {
		t.Fatal("expected manifest commit failure")
	}
	if !strings.Contains(logBuf.String(), "pipeline dist manifest commit failed") {
		t.Fatalf("expected manifest commit failure log, got %q", logBuf.String())
	}
}

func TestUpgradeAppStageRollbackCommittedManifestAndDirLogs(t *testing.T) {
	const opID = "rollback-committed-logs"
	rootDir := t.TempDir()
	distRoot := filepath.Join(rootDir, "dist")
	modulesRoot := filepath.Join(rootDir, "modules")
	manifestPath := filepath.Join(distRoot, distmanifest.DistManifestFileName)
	protoTarget := filepath.Join(modulesRoot, "api", "proto", "crm")
	webTarget := filepath.Join(modulesRoot, "api", "web", "crm")
	for _, dir := range []string{protoTarget, webTarget, filepath.Dir(manifestPath)} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(manifestPath, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	webBackup := webTarget + ".old." + opID
	if err := os.MkdirAll(webBackup, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(webBackup, "occupied.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	var logBuf bytes.Buffer
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), opID), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		Logger:                 slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn})),
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:   protoTarget,
				WebDir:     webTarget,
				ServiceDir: filepath.Join(modulesRoot, "api", "service", appName),
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";"); err != nil {
				return err
			}
			if err := writeStageFile(modulesStaging.WebDir, "ok.ts", "export {};"); err != nil {
				return err
			}
			return writeStageFile(modulesStaging.ServiceDir, "ok.ts", "export {};")
		},
		DistManifestTarget: func() (string, error) { return manifestPath, nil },
		WriteDistManifest: func(_ context.Context, stagingPath string) error {
			return os.WriteFile(stagingPath, []byte(`{}`), 0o644)
		},
	})
	if err == nil {
		t.Fatal("expected web commit failure during phase 2")
	}
	logs := logBuf.String()
	if !strings.Contains(logs, "pipeline rolled back") {
		t.Fatalf("expected dir rollback logs, got %q", logs)
	}
}

func TestMirrorDirFileParentMkdirHookFailure(t *testing.T) {
	restorePipelineHooks(t)
	src := t.TempDir()
	dst := filepath.Join(t.TempDir(), "dst")
	if err := os.WriteFile(filepath.Join(src, "leaf.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	mkdirCalls := 0
	osMkdirAllFn = func(path string, perm os.FileMode) error {
		mkdirCalls++
		if mkdirCalls >= 2 {
			return errors.New("mkdir parent blocked")
		}
		return os.MkdirAll(path, perm)
	}
	if err := mirrorDir(src, dst); err == nil || !strings.Contains(err.Error(), "mkdir parent blocked") {
		t.Fatalf("mirrorDir err = %v", err)
	}
}

func TestUpgradeGlobalWebPrepareFailureAfterCommits(t *testing.T) {
	restorePipelineHooks(t)
	const opID = "global-web-prepare-after-commits"
	rootDir := t.TempDir()
	distRoot := filepath.Join(rootDir, "dist")
	modulesRoot := filepath.Join(rootDir, "modules")
	globalWebTarget := filepath.Join(distRoot, "web")
	orig := stagingPrepareDirFn
	stagingPrepareDirFn = func(ctx context.Context, target string) (*staging.DirStaging, error) {
		if filepath.Clean(target) == filepath.Clean(globalWebTarget) {
			return nil, errors.New("global web prepare failed")
		}
		return orig(ctx, target)
	}

	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), opID), planner.Plan{
		Op:                  planner.OpUpgrade,
		ModuleOrder:         []string{"base"},
		AffectedApps:        []string{"crm"},
		NeedsGlobalWebBuild: true,
	}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return filepath.Join(distRoot, "apps", appName), ModulesAppTargets{
				ProtoDir:   filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:     filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir: filepath.Join(modulesRoot, "api", "service", appName),
			}, nil
		},
		BuildBackendApp: func(_ context.Context, _ string, distAppStagingDir string) error {
			return writeStageFile(distAppStagingDir, "index.js", "backend")
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";"); err != nil {
				return err
			}
			if err := writeStageFile(modulesStaging.WebDir, "ok.ts", "export {};"); err != nil {
				return err
			}
			return writeStageFile(modulesStaging.ServiceDir, "ok.ts", "export {};")
		},
		BundlesTarget: func() (string, error) { return filepath.Join(distRoot, "bundles"), nil },
		BuildBackendBundles: func(_ context.Context, stagingDir string, _ map[string]string) error {
			return writeStageFile(stagingDir, "bundles.js", "bundles")
		},
		WebTarget:      func() (string, error) { return filepath.Join(distRoot, "web"), nil },
		GlobalWebBuild: func(context.Context, string) error { return errors.New("unexpected web build") },
	})
	if err == nil || !strings.Contains(err.Error(), "global web prepare failed") {
		t.Fatalf("expected global web prepare failure, got %v", err)
	}
}

func TestUpgradeAppStagePrepareRuntimeProtoFailure(t *testing.T) {
	restorePipelineHooks(t)
	const opID = "app-stage-runtime-prepare"
	rootDir := t.TempDir()
	distRoot := filepath.Join(rootDir, "dist")
	modulesRoot := filepath.Join(rootDir, "modules")
	runtimeProto := filepath.Join(rootDir, "runtime", "api", "crm", "proto")
	orig := stagingPrepareDirFn
	stagingPrepareDirFn = func(ctx context.Context, target string) (*staging.DirStaging, error) {
		if filepath.Clean(target) == filepath.Clean(runtimeProto) {
			return nil, errors.New("runtime proto prepare failed")
		}
		return orig(ctx, target)
	}

	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), opID), planner.Plan{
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
				RuntimeProtoDir: runtimeProto,
			}, nil
		},
		BuildBackendApp: func(_ context.Context, _ string, distAppStagingDir string) error {
			return writeStageFile(distAppStagingDir, "index.js", "backend")
		},
		GenerateApp: func(context.Context, string, ModulesAppTargets, string) error {
			return errors.New("generate should not run")
		},
	})
	if err == nil || !strings.Contains(err.Error(), "runtime proto prepare failed") {
		t.Fatalf("expected runtime proto prepare failure, got %v", err)
	}
}

func TestCoverageBlankGenerateModulesForAppProbe(t *testing.T) {
	restorePipelineHooks(t)
	coverageBlankGenerateModulesForAppProbe = true
	t.Cleanup(func() { coverageBlankGenerateModulesForAppProbe = false })
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base"},
	}, &meta.Module{Name: "base"}, Callbacks{
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return &meta.Module{Name: "base"}, nil
		},
		Install: func(*meta.Module) error { return nil },
	})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
}

func TestUpgradeAppStagePrepareModuleFailuresAbortEarlierStages(t *testing.T) {
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	distApp := filepath.Join(t.TempDir(), "dist", "apps", "crm")
	modulesRoot := filepath.Join(t.TempDir(), "modules")
	targets := map[string]string{
		"proto":   filepath.Join(modulesRoot, "api", "proto", "crm"),
		"web":     filepath.Join(modulesRoot, "api", "web", "crm"),
		"service": filepath.Join(modulesRoot, "api", "service", "crm"),
	}
	prepareErr := errors.New("app-stage prepare failed")
	for stage, target := range targets {
		t.Run(stage, func(t *testing.T) {
			hookStagingPrepareDirFailOn(t, target, prepareErr)
			err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
				Op:           planner.OpUpgrade,
				ModuleOrder:  []string{"base"},
				AffectedApps: []string{"crm"},
			}, root, Callbacks{
				ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
				Upgrade:                func(*meta.Module) error { return nil },
				AppTargets: func(app string) (string, ModulesAppTargets, error) {
					return distApp, ModulesAppTargets{
						ProtoDir:   targets["proto"],
						WebDir:     targets["web"],
						ServiceDir: targets["service"],
					}, nil
				},
				BuildBackendApp: func(_ context.Context, _ string, stagingDir string) error {
					return writeStageFile(stagingDir, "index.js", "backend")
				},
				GenerateApp: func(context.Context, string, ModulesAppTargets, string) error {
					return errors.New("generate should not run")
				},
			})
			if !errors.Is(err, prepareErr) {
				t.Fatalf("Execute error = %v, want %v", err, prepareErr)
			}
		})
	}
}

func TestUpgradeAppStagePrepareDistFailureAborts(t *testing.T) {
	restorePipelineHooks(t)
	distApp := filepath.Join(t.TempDir(), "dist", "apps", "crm")
	hookStagingPrepareDirFailOn(t, distApp, errors.New("dist prepare failed"))
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, upgradeAppStageCallbacks(t, distApp))
	if err == nil || !strings.Contains(err.Error(), "dist prepare failed") {
		t.Fatalf("expected dist prepare failure, got %v", err)
	}
}

func TestUpgradeAppStageAppTargetsError(t *testing.T) {
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		GenerateApp:            func(context.Context, string, ModulesAppTargets, string) error { return nil },
		AppTargets: func(string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{}, errors.New("app targets failed")
		},
	})
	if err == nil || !strings.Contains(err.Error(), "app targets failed") {
		t.Fatalf("unexpected err: %v", err)
	}
}

func TestUpgradeAppStageEmptyModuleTargetsAbortDist(t *testing.T) {
	distApp := filepath.Join(t.TempDir(), "dist", "apps", "crm")
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		GenerateApp:            func(context.Context, string, ModulesAppTargets, string) error { return nil },
		AppTargets: func(string) (string, ModulesAppTargets, error) {
			return distApp, ModulesAppTargets{ProtoDir: " ", WebDir: "x", ServiceDir: "y"}, nil
		},
		BuildBackendApp: func(context.Context, string, string) error { return errors.New("unexpected build") },
	})
	if err == nil || !strings.Contains(err.Error(), "empty proto/web/service dir") {
		t.Fatalf("unexpected err: %v", err)
	}
}

func TestUpgradeManifestPrepareFileFailure(t *testing.T) {
	restorePipelineHooks(t)
	manifestPath := filepath.Join(t.TempDir(), "dist", distmanifest.DistManifestFileName)
	stagingPrepareFileFn = func(context.Context, string) (*staging.FileStaging, error) {
		return nil, errors.New("manifest prepare failed")
	}
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets: func(app string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:   filepath.Join(t.TempDir(), "proto", app),
				WebDir:     filepath.Join(t.TempDir(), "web", app),
				ServiceDir: filepath.Join(t.TempDir(), "service", app),
			}, nil
		},
		GenerateApp:        func(context.Context, string, ModulesAppTargets, string) error { return nil },
		DistManifestTarget: func() (string, error) { return manifestPath, nil },
		WriteDistManifest:  func(context.Context, string) error { return nil },
	})
	if err == nil || !strings.Contains(err.Error(), "manifest prepare failed") {
		t.Fatalf("expected manifest prepare failure, got %v", err)
	}
}

func TestUpgradeBundlesPrepareFailureAfterCommits(t *testing.T) {
	restorePipelineHooks(t)
	bundlesTarget := filepath.Join(t.TempDir(), "dist", "bundles")
	hookStagingPrepareDirFailOn(t, bundlesTarget, errors.New("bundles prepare failed"))
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	distApp := filepath.Join(t.TempDir(), "dist", "apps", "crm")
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets: func(app string) (string, ModulesAppTargets, error) {
			return distApp, ModulesAppTargets{
				ProtoDir:   filepath.Join(t.TempDir(), "proto", app),
				WebDir:     filepath.Join(t.TempDir(), "web", app),
				ServiceDir: filepath.Join(t.TempDir(), "service", app),
			}, nil
		},
		BuildBackendApp: func(_ context.Context, _ string, stagingDir string) error {
			return writeStageFile(stagingDir, "index.js", "backend")
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			return writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";")
		},
		BundlesTarget:       func() (string, error) { return bundlesTarget, nil },
		BuildBackendBundles: func(context.Context, string, map[string]string) error { return errors.New("unexpected") },
	})
	if err == nil || !strings.Contains(err.Error(), "bundles prepare failed") {
		t.Fatalf("expected bundles prepare failure, got %v", err)
	}
}

func TestUpgradeAppStageCanceledDuringAppLoop(t *testing.T) {
	restorePipelineHooks(t)
	ctx, cancel := context.WithCancel(staging.WithTmpRoot(context.Background(), t.TempDir()))
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	checks := 0
	pipelineCheckContextFn = func(context.Context) error {
		checks++
		if checks == 3 {
			cancel()
			return context.Canceled
		}
		return nil
	}
	err := Execute(ctx, planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, upgradeAppStageCallbacks(t, filepath.Join(t.TempDir(), "dist", "apps", "crm")))
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected canceled, got %v", err)
	}
}

func TestUpgradeRollbackCommittedManifestFailureLog(t *testing.T) {
	const opID = "manifest-rollback-fail-log"
	rootDir := t.TempDir()
	distRoot := filepath.Join(rootDir, "dist")
	modulesRoot := filepath.Join(rootDir, "modules")
	manifestPath := filepath.Join(distRoot, distmanifest.DistManifestFileName)
	protoTarget := filepath.Join(modulesRoot, "api", "proto", "crm")
	webTarget := filepath.Join(modulesRoot, "api", "web", "crm")
	for _, dir := range []string{filepath.Dir(manifestPath), protoTarget, webTarget} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(manifestPath, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(webTarget, "existing.txt"), []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	webBackup := webTarget + ".old." + opID
	if err := os.MkdirAll(webBackup, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(webBackup, "x.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	var logBuf bytes.Buffer
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), opID), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		Logger:                 slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn})),
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:   protoTarget,
				WebDir:     webTarget,
				ServiceDir: filepath.Join(modulesRoot, "api", "service", appName),
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";"); err != nil {
				return err
			}
			if err := writeStageFile(modulesStaging.WebDir, "ok.ts", "export {};"); err != nil {
				return err
			}
			return writeStageFile(modulesStaging.ServiceDir, "ok.ts", "export {};")
		},
		DistManifestTarget: func() (string, error) { return manifestPath, nil },
		WriteDistManifest: func(_ context.Context, stagingPath string) error {
			return os.WriteFile(stagingPath, []byte(`{}`), 0o644)
		},
	})
	if err == nil {
		t.Fatal("expected web commit failure")
	}
	logs := logBuf.String()
	if !strings.Contains(logs, "pipeline rollback failed") && !strings.Contains(logs, "pipeline rolled back") {
		t.Fatalf("expected rollback logs, got %q", logs)
	}
}

func TestInstallResolvedModuleUsesPlanNameFallback(t *testing.T) {
	var seen string
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"partner"},
	}, nil, Callbacks{
		OnInstallProgress: func(ev ModuleInstallProgress) {
			if ev.Stage == ModuleInstallProgressStageStarted {
				seen = ev.Module
			}
		},
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return &meta.Module{Name: "   "}, nil
		},
		Install: func(*meta.Module) error { return nil },
	})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	if seen != "partner" {
		t.Fatalf("progress module = %q, want partner", seen)
	}
}

func hookStagingPrepareDirFailOn(t *testing.T, target string, err error) {
	t.Helper()
	restorePipelineHooks(t)
	orig := stagingPrepareDirFn
	want := filepath.Clean(target)
	stagingPrepareDirFn = func(ctx context.Context, path string) (*staging.DirStaging, error) {
		if filepath.Clean(path) == want {
			return nil, err
		}
		return orig(ctx, path)
	}
}

func TestRollbackHookFailureAndSuccessLogs(t *testing.T) {
	restorePipelineHooks(t)
	rollbackErr := errors.New("rollback failed")
	origDir := dirStagingRollbackFn
	origFile := fileStagingRollbackFn
	var logBuf bytes.Buffer
	dirCalls := 0
	dirStagingRollbackFn = func(s *staging.DirStaging) error {
		dirCalls++
		if dirCalls == 1 {
			return rollbackErr
		}
		return origDir(s)
	}
	fileStagingRollbackFn = func(s *staging.FileStaging) error { return origFile(s) }

	const opID = "rollback-hook-logs"
	modulesRoot := filepath.Join(t.TempDir(), "modules")
	webTarget := filepath.Join(modulesRoot, "api", "web", "crm")
	if err := os.MkdirAll(webTarget, 0o755); err != nil {
		t.Fatal(err)
	}
	webBackup := webTarget + ".old." + opID
	if err := os.MkdirAll(webBackup, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(webBackup, "occupied.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), opID), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base"},
	}, root, Callbacks{
		Logger: slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn})),
		ResolveInstallModuleFromOrigin: func(context.Context, string) (*meta.Module, error) {
			return nil, errors.New("unexpected")
		},
		Install: func(*meta.Module) error { return nil },
		AppTargets: func(app string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:   filepath.Join(modulesRoot, "api", "proto", app),
				WebDir:     webTarget,
				ServiceDir: filepath.Join(modulesRoot, "api", "service", app),
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";"); err != nil {
				return err
			}
			if err := writeStageFile(modulesStaging.WebDir, "ok.ts", "export {};"); err != nil {
				return err
			}
			return writeStageFile(modulesStaging.ServiceDir, "ok.ts", "export {};")
		},
	})
	if err == nil {
		t.Fatal("expected web commit failure")
	}
	logs := logBuf.String()
	if !strings.Contains(logs, "pipeline rollback failed") {
		t.Fatalf("expected rollback failure log, got %q", logs)
	}
}

func TestPendingModuleGenRollbackHookFailureLog(t *testing.T) {
	restorePipelineHooks(t)
	rollbackErr := errors.New("module-gen rollback failed")
	origDir := dirStagingRollbackFn
	dirStagingRollbackFn = func(s *staging.DirStaging) error { return rollbackErr }
	var logBuf bytes.Buffer
	modulesRoot := filepath.Join(t.TempDir(), "modules")
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	wantErr := errors.New("install extra failed")
	cb := installModuleGenCallbacks(t, modulesRoot)
	cb.Logger = slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn}))
	cb.ResolveInstallModuleFromOrigin = func(_ context.Context, name string) (*meta.Module, error) {
		if name == "extra" {
			return &meta.Module{Name: "extra"}, nil
		}
		return nil, errors.New("unexpected")
	}
	cb.Install = func(m *meta.Module) error {
		if m.Name == "extra" {
			return wantErr
		}
		return nil
	}
	cb.GenerateApp = func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
		return writeStageFile(modulesStaging.ProtoDir, "generated.txt", "proto-new")
	}
	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), "pending-hook"), planner.Plan{
		Op:          planner.OpInstall,
		ModuleOrder: []string{"base", "extra"},
	}, root, cb)
	if !errors.Is(err, wantErr) {
		t.Fatalf("Execute error = %v, want %v", err, wantErr)
	}
	_ = origDir
	if !strings.Contains(logBuf.String(), "pipeline module-gen rollback failed") {
		t.Fatalf("expected module-gen rollback failure log, got %q", logBuf.String())
	}
}

func TestAppStageRollbackCommittedManifestHookLogs(t *testing.T) {
	restorePipelineHooks(t)
	coverageRollbackCommittedAfterManifestProbe = true
	t.Cleanup(func() { coverageRollbackCommittedAfterManifestProbe = false })
	origFile := fileStagingRollbackFn
	origDir := dirStagingRollbackFn
	fileCalls := 0
	fileStagingRollbackFn = func(s *staging.FileStaging) error {
		fileCalls++
		if fileCalls == 1 {
			return errors.New("manifest rollback failed")
		}
		return origFile(s)
	}
	dirCalls := 0
	dirStagingRollbackFn = func(s *staging.DirStaging) error {
		dirCalls++
		if dirCalls == 1 {
			return errors.New("dir rollback failed")
		}
		return origDir(s)
	}
	rootDir := t.TempDir()
	modulesRoot := filepath.Join(rootDir, "modules")
	manifestPath := filepath.Join(rootDir, "dist", distmanifest.DistManifestFileName)
	var logBuf bytes.Buffer
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		Logger:                 slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn})),
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:   filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:     filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir: filepath.Join(modulesRoot, "api", "service", appName),
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			if err := writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";"); err != nil {
				return err
			}
			if err := writeStageFile(modulesStaging.WebDir, "ok.ts", "export {};"); err != nil {
				return err
			}
			return writeStageFile(modulesStaging.ServiceDir, "ok.ts", "export {};")
		},
		DistManifestTarget: func() (string, error) { return manifestPath, nil },
		WriteDistManifest: func(_ context.Context, stagingPath string) error {
			return os.WriteFile(stagingPath, []byte(`{}`), 0o644)
		},
	})
	if err == nil || !strings.Contains(err.Error(), "manifest rollback probe") {
		t.Fatalf("expected manifest rollback probe error, got %v", err)
	}
	logs := logBuf.String()
	if !strings.Contains(logs, "pipeline rollback failed") || !strings.Contains(logs, "pipeline rolled back") {
		t.Fatalf("expected manifest rollback logs, got %q", logs)
	}
}

func TestManifestRollbackSuccessLog(t *testing.T) {
	restorePipelineHooks(t)
	coverageRollbackCommittedAfterManifestProbe = true
	t.Cleanup(func() { coverageRollbackCommittedAfterManifestProbe = false })
	var logBuf bytes.Buffer
	rootDir := t.TempDir()
	modulesRoot := filepath.Join(rootDir, "modules")
	manifestPath := filepath.Join(rootDir, "dist", distmanifest.DistManifestFileName)
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		Logger:                 slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn})),
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:   filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:     filepath.Join(modulesRoot, "api", "web", appName),
				ServiceDir: filepath.Join(modulesRoot, "api", "service", appName),
			}, nil
		},
		GenerateApp: func(_ context.Context, _ string, modulesStaging ModulesAppTargets, _ string) error {
			return writeStageFile(modulesStaging.ProtoDir, "ok.proto", "syntax = \"proto3\";")
		},
		DistManifestTarget: func() (string, error) { return manifestPath, nil },
		WriteDistManifest: func(_ context.Context, stagingPath string) error {
			return os.WriteFile(stagingPath, []byte(`{}`), 0o644)
		},
	})
	if err == nil || !strings.Contains(err.Error(), "manifest rollback probe") {
		t.Fatalf("expected probe error, got %v", err)
	}
	if !strings.Contains(logBuf.String(), `"target":"`+manifestPath+`"`) && !strings.Contains(logBuf.String(), "pipeline rolled back") {
		t.Fatalf("expected manifest rollback success log, got %q", logBuf.String())
	}
}

func TestUpgradeAppStageSkipsBlankAffectedAppName(t *testing.T) {
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	modulesRoot := filepath.Join(t.TempDir(), "modules")
	generateApps := 0
	err := Execute(staging.WithTmpRoot(context.Background(), t.TempDir()), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"", "crm"},
	}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		GenerateApp:            func(context.Context, string, ModulesAppTargets, string) error { return nil },
		AppTargets: func(app string) (string, ModulesAppTargets, error) {
			generateApps++
			return "", ModulesAppTargets{
				ProtoDir:   filepath.Join(modulesRoot, "api", "proto", app),
				WebDir:     filepath.Join(modulesRoot, "api", "web", app),
				ServiceDir: filepath.Join(modulesRoot, "api", "service", app),
			}, nil
		},
	})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	if generateApps != 1 {
		t.Fatalf("AppTargets calls = %d, want 1", generateApps)
	}
}

func TestFileStagingRollbackHookDefault(t *testing.T) {
	ctx := staging.WithTmpRoot(context.Background(), t.TempDir())
	path := filepath.Join(t.TempDir(), "manifest.json")
	stage, err := stagingPrepareFileFn(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(stage.StagingPath, []byte("{}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := stage.CommitKeepBackup(); err != nil {
		t.Fatal(err)
	}
	if err := fileStagingRollbackFn(stage); err != nil {
		t.Fatalf("fileStagingRollbackFn: %v", err)
	}
}

func TestRunAppStageCanceledAtEntry(t *testing.T) {
	ctx, cancel := context.WithCancel(staging.WithTmpRoot(context.Background(), t.TempDir()))
	cancel()
	root := &meta.Module{Name: "base"}
	err := Execute(ctx, planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  nil,
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		GenerateApp:            func(context.Context, string, ModulesAppTargets, string) error { return nil },
		AppTargets: func(string) (string, ModulesAppTargets, error) {
			return "", ModulesAppTargets{
				ProtoDir:   filepath.Join(t.TempDir(), "proto"),
				WebDir:     filepath.Join(t.TempDir(), "web"),
				ServiceDir: filepath.Join(t.TempDir(), "service"),
			}, nil
		},
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected canceled at runAppStage entry, got %v", err)
	}
}

func upgradeAppStageCallbacks(t *testing.T, distApp string) Callbacks {
	t.Helper()
	modulesRoot := filepath.Join(t.TempDir(), "modules")
	return Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) {
			return &meta.Module{Name: "base", ApplicationStr: "crm"}, nil
		},
		Upgrade: func(*meta.Module) error { return nil },
		AppTargets: func(app string) (string, ModulesAppTargets, error) {
			return distApp, ModulesAppTargets{
				ProtoDir:   filepath.Join(modulesRoot, "api", "proto", app),
				WebDir:     filepath.Join(modulesRoot, "api", "web", app),
				ServiceDir: filepath.Join(modulesRoot, "api", "service", app),
			}, nil
		},
		BuildBackendApp: func(context.Context, string, string) error { return errors.New("build should not run") },
		GenerateApp: func(context.Context, string, ModulesAppTargets, string) error {
			return errors.New("generate should not run")
		},
	}
}
