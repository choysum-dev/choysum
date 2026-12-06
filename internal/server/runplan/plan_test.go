// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runplan

import (
	"errors"
	"github.com/choysum-dev/choysum/internal/distmanifest"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBuildRunDecision_DefaultNoTargetsFallsBackToBootstrap(t *testing.T) {
	distRoot := t.TempDir()

	decision, err := buildRunDecision(distRoot, "bundle", nil, nil, nil)
	if err != nil {
		t.Fatalf("buildRunDecision() error = %v", err)
	}
	if decision.RunMode != RunModeBootstrap {
		t.Fatalf("buildRunDecision() run mode = %q, want %q", decision.RunMode, RunModeBootstrap)
	}
	if decision.Reason != "no app is ready to serve yet" {
		t.Fatalf("buildRunDecision() reason = %q, want %q", decision.Reason, "no app is ready to serve yet")
	}
}

func TestBuildRunDecision_ExplicitMissingWebKeepsFailFast(t *testing.T) {
	distRoot := t.TempDir()

	_, err := buildRunDecision(distRoot, "bundle", nil, nil, []string{"web"})
	if err == nil {
		t.Fatal("expected explicit web run to fail when web dist is missing")
	}
	if !strings.Contains(strings.ToLower(err.Error()), "web dist missing") {
		t.Fatalf("buildRunDecision() error = %v, want web dist missing", err)
	}
}

func TestBuildRunDecision_DefaultBackendValidationFailureFallsBackToBootstrap(t *testing.T) {
	distRoot := t.TempDir()
	manifest := &distmanifest.DistManifestV2{
		SchemaVersion:     distmanifest.SchemaVersion,
		CompileBundleMode: "bundle",
		BackendTopoOrder:  []string{"auth"},
		Apps:              map[string]distmanifest.DistManifestApp{"auth": {}},
	}

	decision, err := buildRunDecision(distRoot, "bundle", nil, manifest, nil)
	if err != nil {
		t.Fatalf("buildRunDecision() error = %v", err)
	}
	if decision.RunMode != RunModeBootstrap {
		t.Fatalf("buildRunDecision() run mode = %q, want %q", decision.RunMode, RunModeBootstrap)
	}
	if decision.Reason != "required app assets are not ready yet" {
		t.Fatalf("buildRunDecision() reason = %q, want %q", decision.Reason, "required app assets are not ready yet")
	}
}

func TestBuildRunDecision_ExplicitBackendValidationFailureIsError(t *testing.T) {
	distRoot := t.TempDir()
	manifest := &distmanifest.DistManifestV2{
		SchemaVersion:     distmanifest.SchemaVersion,
		CompileBundleMode: "bundle",
		BackendTopoOrder:  []string{"auth"},
		Apps:              map[string]distmanifest.DistManifestApp{"auth": {}},
	}

	_, err := buildRunDecision(distRoot, "bundle", nil, manifest, []string{"auth"})
	if err == nil {
		t.Fatal("expected explicit backend run to fail when bundles are missing")
	}
	if !strings.Contains(strings.ToLower(err.Error()), "bundles dir missing") {
		t.Fatalf("buildRunDecision() error = %v, want bundles dir missing", err)
	}
}

func TestBuildRunDecision_DefaultWebOnlyWithoutBackendFallsBackToBootstrap(t *testing.T) {
	distRoot := t.TempDir()
	if err := os.MkdirAll(filepath.Join(distRoot, "web"), 0o755); err != nil {
		t.Fatalf("MkdirAll(web) error = %v", err)
	}

	decision, err := buildRunDecision(distRoot, "bundle", nil, nil, nil)
	if err != nil {
		t.Fatalf("buildRunDecision() error = %v", err)
	}
	// web now requires bundles + api/web/proto for TranslationTerm; SPA-only
	// dist/web is not enough to enter application mode.
	if decision.RunMode != RunModeBootstrap {
		t.Fatalf("buildRunDecision() run mode = %q, want %q", decision.RunMode, RunModeBootstrap)
	}
}

func TestBuildRunDecision_ApplicationTopoMissingAssetsFallsBackToBootstrap(t *testing.T) {
	t.Parallel()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	distRoot := t.TempDir()

	// Non-empty topo targets + missing app assets → ValidateDist bootstrap fallback.
	decision, err := buildRunDecision(distRoot, "application", logger, &distmanifest.DistManifestV2{
		SchemaVersion:     distmanifest.SchemaVersion,
		CompileBundleMode: "application",
		BackendTopoOrder:  []string{"auth"},
		Apps:              map[string]distmanifest.DistManifestApp{},
	}, nil)
	if err != nil {
		t.Fatalf("buildRunDecision() error = %v", err)
	}
	if decision.RunMode != RunModeBootstrap || decision.Reason != "required app assets are not ready yet" {
		t.Fatalf("decision = %#v", decision)
	}
}

func TestBuildRunDecision_ExplicitWhitespaceOnlyArgsError(t *testing.T) {
	t.Parallel()
	distRoot := t.TempDir()

	// Explicit whitespace-only args resolve to an empty serve list → hard error.
	_, err := buildRunDecision(distRoot, "application", nil, &distmanifest.DistManifestV2{
		SchemaVersion:     distmanifest.SchemaVersion,
		CompileBundleMode: "application",
		Apps:              map[string]distmanifest.DistManifestApp{},
	}, []string{"  ", ""})
	if err == nil || !strings.Contains(err.Error(), "no runnable targets resolved from explicit run arguments") {
		t.Fatalf("explicit empty targets: %v", err)
	}
}

func TestIsBootstrapFallbackError(t *testing.T) {
	t.Parallel()

	if isBootstrapFallbackError(nil) {
		t.Fatal("nil")
	}
	if !isBootstrapFallbackError(errors.New("web dist missing for app")) {
		t.Fatal("web dist missing")
	}
	if !isBootstrapFallbackError(errors.New("api proto assets missing")) {
		t.Fatal("api proto assets missing")
	}
	if isBootstrapFallbackError(errors.New("unrelated boom")) {
		t.Fatal("unrelated")
	}
	if isBootstrapFallbackError(errors.New("web dist present")) {
		t.Fatal("substring-only match should not trigger fallback")
	}
}

func TestPlanMissingDistFallsBackToBootstrap(t *testing.T) {
	t.Parallel()

	missing := filepath.Join(t.TempDir(), "no-such-dist")
	manifest, decision, err := Plan(missing, "application", nil, nil)
	if err != nil {
		t.Fatalf("Plan: %v", err)
	}
	if manifest != nil {
		t.Fatalf("expected nil manifest, got %#v", manifest)
	}
	if decision.RunMode != RunModeBootstrap {
		t.Fatalf("decision = %#v, want bootstrap", decision)
	}
}
