// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runplan

import (
	"bytes"
	"fmt"
	"log/slog"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/distmanifest"
)

func TestBuildRunDecision_BootstrapFallbackAfterResolveServeTargets(t *testing.T) {
	// Not parallel: mutates resolveServeTargetsForDecision while other tests may run.

	original := resolveServeTargetsForDecision
	t.Cleanup(func() { resolveServeTargetsForDecision = original })
	resolveServeTargetsForDecision = func(_ string, _ string, _ *slog.Logger, _ *distmanifest.DistManifestV2, _ []string) (string, []string, error) {
		return "bundle", nil, fmt.Errorf("web dist missing for app auth")
	}

	var buf bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelInfo}))
	decision, err := buildRunDecision(t.TempDir(), "bundle", logger, nil, nil)
	if err != nil {
		t.Fatalf("buildRunDecision: %v", err)
	}
	if decision.RunMode != RunModeBootstrap || decision.Reason != "required app assets are not ready yet" {
		t.Fatalf("decision = %#v", decision)
	}
	if !strings.Contains(buf.String(), "bootstrap fallback after serve target resolve") {
		t.Fatalf("logs = %q", buf.String())
	}
}
