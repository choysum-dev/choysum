// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runplan

import (
	"bytes"
	"log/slog"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/distmanifest"
)

func TestBuildRunDecision_BootstrapFallbackLogsValidationPath(t *testing.T) {
	t.Parallel()

	var buf bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	distRoot := t.TempDir()
	manifest := &distmanifest.DistManifestV2{
		SchemaVersion:     distmanifest.SchemaVersion,
		CompileBundleMode: "bundle",
		BackendTopoOrder:  []string{"auth"},
		Apps:              map[string]distmanifest.DistManifestApp{"auth": {}},
	}

	decision, err := buildRunDecision(distRoot, "bundle", logger, manifest, nil)
	if err != nil {
		t.Fatalf("buildRunDecision: %v", err)
	}
	if decision.RunMode != RunModeBootstrap || decision.Reason != "required app assets are not ready yet" {
		t.Fatalf("decision = %#v", decision)
	}
	if !strings.Contains(buf.String(), "bootstrap fallback after dist validation") {
		t.Fatalf("expected validation bootstrap log, got %q", buf.String())
	}
}

func TestBuildRunDecision_InvalidBundleModePropagates(t *testing.T) {
	t.Parallel()
	_, err := buildRunDecision(t.TempDir(), "nope", nil, nil, nil)
	if err == nil || !strings.Contains(err.Error(), "invalid compile.bundleMode") {
		t.Fatalf("error = %v, want invalid compile.bundleMode", err)
	}
}
