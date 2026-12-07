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

func TestExecuteAppStageManifestRollbackLogsWarning(t *testing.T) {
	t.Parallel()
	rootDir := t.TempDir()
	distRoot := filepath.Join(rootDir, "dist")
	modulesRoot := filepath.Join(rootDir, "modules")
	const opID = "manifest-rollback-log"
	manifestPath := filepath.Join(distRoot, distmanifest.DistManifestFileName)

	// Block web CommitKeepBackup backup dir so phase-2 web commit fails after dist/proto commit.
	var logBuf bytes.Buffer
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	webTarget := filepath.Join(modulesRoot, "api", "web", "crm")
	if err := os.MkdirAll(webTarget, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(webTarget, "existing.txt"), []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	backup := webTarget + ".old." + opID
	if err := os.MkdirAll(backup, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(backup, "occupied.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	err := Execute(staging.WithOpID(staging.WithTmpRoot(context.Background(), t.TempDir()), opID), planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		Logger:                 slog.New(slog.NewJSONHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelWarn})),
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets: func(appName string) (string, ModulesAppTargets, error) {
			return filepath.Join(distRoot, "apps", appName), ModulesAppTargets{
				ProtoDir:   filepath.Join(modulesRoot, "api", "proto", appName),
				WebDir:     webTarget,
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
			if err := writeStageFile(modulesStaging.WebDir, "generated.txt", "web-new"); err != nil {
				return err
			}
			return writeStageFile(modulesStaging.ServiceDir, "generated.txt", "service-new")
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
	if !strings.Contains(logs, "pipeline web commit failed") {
		t.Fatalf("expected web commit failure log, got %q", logs)
	}
	protoTarget := filepath.Join(modulesRoot, "api", "proto", "crm")
	if !strings.Contains(logs, "pipeline rolled back") || !strings.Contains(logs, protoTarget) {
		t.Fatalf("expected proto rollback warning log, got %q", logs)
	}
	if strings.Contains(logs, distmanifest.DistManifestFileName) {
		t.Fatalf("dist manifest must not be committed before web commit; logs %q", logs)
	}
}

func TestExecuteCanceledDuringProtoCommitPhase(t *testing.T) {
	t.Parallel()
	rootDir := t.TempDir()
	distRoot := filepath.Join(rootDir, "dist")
	modulesRoot := filepath.Join(rootDir, "modules")
	ctx, cancel := context.WithCancel(staging.WithTmpRoot(context.Background(), t.TempDir()))
	root := &meta.Module{Name: "base", ApplicationStr: "crm"}
	appTargets := func(appName string) (string, ModulesAppTargets, error) {
		return filepath.Join(distRoot, "apps", appName), ModulesAppTargets{
			ProtoDir:   filepath.Join(modulesRoot, "api", "proto", appName),
			WebDir:     filepath.Join(modulesRoot, "api", "web", appName),
			ServiceDir: filepath.Join(modulesRoot, "api", "service", appName),
		}, nil
	}
	err := Execute(ctx, planner.Plan{
		Op:           planner.OpUpgrade,
		ModuleOrder:  []string{"base"},
		AffectedApps: []string{"crm"},
	}, root, Callbacks{
		ResolveInstalledModule: func(string) (*meta.Module, error) { return root, nil },
		Upgrade:                func(*meta.Module) error { return nil },
		AppTargets:             appTargets,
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
		BuildBackendBundles: func(ctx context.Context, _ string, _ map[string]string) error {
			cancel()
			return nil
		},
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected canceled, got %v", err)
	}
}
