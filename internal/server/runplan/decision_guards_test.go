// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runplan

import (
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/distmanifest"
	"github.com/choysum-dev/choysum/pkg/config"
)

func TestPlanReturnsReadAndDecisionErrors(t *testing.T) {
	t.Parallel()
	dist := t.TempDir()
	if err := os.Mkdir(filepath.Join(dist, distmanifest.DistManifestFileName), 0o755); err != nil {
		t.Fatal(err)
	}
	if _, _, err := Plan(dist, "bundle", nil, nil); err == nil || !strings.Contains(err.Error(), "read dist manifest") {
		t.Fatalf("unreadable manifest: %v", err)
	}

	if _, _, err := Plan(t.TempDir(), "bundle", nil, []string{"web"}); err == nil || !strings.Contains(strings.ToLower(err.Error()), "web dist missing") {
		t.Fatalf("explicit web: %v", err)
	}
}

func TestBuildRunDecisionPropagatesAPIRootReadError(t *testing.T) {
	t.Parallel()
	parent := t.TempDir()
	dist := filepath.Join(parent, "dist")
	if err := os.Mkdir(dist, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(parent, "api"), []byte("not-a-directory"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, _, err := resolveServeTargets(dist, "bundle", nil, nil, nil); err == nil || !strings.Contains(err.Error(), "read api root dir") {
		t.Fatalf("resolveServeTargets: %v", err)
	}
	if _, err := buildRunDecision(dist, "bundle", slog.New(slog.NewTextHandler(io.Discard, nil)), nil, nil); err == nil || !strings.Contains(err.Error(), "read api root dir") {
		t.Fatalf("buildRunDecision: %v", err)
	}
}

func TestBuildRunDecisionApplicationModeWhenBundleAssetsExist(t *testing.T) {
	t.Parallel()
	dist := writeRunnableBundleDist(t)
	targets, err := resolveDefaultTargetsFromDist(" ", dist)
	if err != nil {
		t.Fatal(err)
	}
	if len(targets) < 2 {
		t.Fatalf("targets = %#v", targets)
	}
	decision, err := buildRunDecision(dist, "bundle", slog.New(slog.NewTextHandler(io.Discard, nil)), nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	if decision.RunMode != RunModeApplication || decision.Reason != "dist validation passed" {
		t.Fatalf("decision = %#v", decision)
	}
	if len(decision.ServeTargets) == 0 {
		t.Fatal("expected serve targets")
	}
}

func TestValidateDistBlankTargetsAndUnreadableAssets(t *testing.T) {
	t.Parallel()
	if err := ValidateDistForTargets("bundle", t.TempDir(), []string{"", "  "}); err != nil {
		t.Fatalf("blank targets: %v", err)
	}
	dist := t.TempDir()
	app := filepath.Join(dist, "apps", "auth")
	blocked := filepath.Join(app, "assets", "secret")
	if err := os.MkdirAll(blocked, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(app, "index.js"), []byte("// auth"), 0o644); err != nil {
		t.Fatal(err)
	}
	if os.Geteuid() == 0 {
		t.Skip("mode 000 does not block root")
	}
	if err := os.Chmod(blocked, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(blocked, 0o755) })
	if _, err := os.ReadDir(blocked); err == nil {
		t.Skip("filesystem ignores mode 000; unreadable assets not exercised")
	}
	err := ValidateDistForTargets("application", dist, []string{"auth"})
	if err == nil || !strings.Contains(err.Error(), "app proto assets missing") {
		t.Fatalf("unreadable assets: %v", err)
	}
}

func TestComputeMissingAppDepsSkipsBlankNames(t *testing.T) {
	t.Parallel()
	got := computeMissingAppDeps(&distmanifest.DistManifestV2{
		Apps: map[string]distmanifest.DistManifestApp{},
	}, []string{"", "  ", "auth"})
	if len(got) != 0 {
		t.Fatalf("missing = %#v", got)
	}
}

func writeRunnableBundleDist(t *testing.T) string {
	t.Helper()
	parent := t.TempDir()
	dist := filepath.Join(parent, "dist")
	for _, dir := range []string{
		filepath.Join(dist, "bundles"),
		filepath.Join(dist, "web"),
		config.APIAppProtoDir(dist, "auth"),
		config.APIAppProtoDir(dist, "web"),
	} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(config.APIRootFromDist(dist), "README"), []byte("skip"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dist, "bundles", "index.js"), []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	return dist
}
