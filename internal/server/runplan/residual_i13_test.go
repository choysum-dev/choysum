// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runplan

import (
	"encoding/json"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/distmanifest"
)

func TestLoadDistManifest_Residuals_I13(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	manifest, err := LoadDistManifest(root)
	if err != nil || manifest != nil {
		t.Fatalf("missing manifest = %#v err=%v", manifest, err)
	}

	// Child path under a regular file → ReadFile fails with a non-ErrNotExist error
	// on both Unix and Windows (unlike treating the file itself as distRoot).
	blocker := filepath.Join(t.TempDir(), "not-a-dir")
	if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
		t.Fatalf("blocker: %v", err)
	}
	blockedRoot := filepath.Join(blocker, "nested")
	if _, err := LoadDistManifest(blockedRoot); err == nil || !strings.Contains(err.Error(), "read dist manifest") {
		t.Fatalf("blocked nested root: %v", err)
	}

	badJSON := t.TempDir()
	if err := os.WriteFile(filepath.Join(badJSON, distmanifest.DistManifestFileName), []byte("{"), 0o644); err != nil {
		t.Fatalf("write bad json: %v", err)
	}
	if _, err := LoadDistManifest(badJSON); err == nil || !strings.Contains(err.Error(), "parse dist manifest") {
		t.Fatalf("bad json: %v", err)
	}

	badSchema := t.TempDir()
	payload, _ := json.Marshal(map[string]any{"schemaVersion": 999, "compileBundleMode": "dev"})
	if err := os.WriteFile(filepath.Join(badSchema, distmanifest.DistManifestFileName), payload, 0o644); err != nil {
		t.Fatalf("write schema: %v", err)
	}
	if _, err := LoadDistManifest(badSchema); err == nil || !strings.Contains(err.Error(), "unsupported dist manifest schemaVersion") {
		t.Fatalf("bad schema: %v", err)
	}

	emptyMode := t.TempDir()
	payload, _ = json.Marshal(map[string]any{"schemaVersion": distmanifest.SchemaVersion, "compileBundleMode": "  "})
	if err := os.WriteFile(filepath.Join(emptyMode, distmanifest.DistManifestFileName), payload, 0o644); err != nil {
		t.Fatalf("write empty mode: %v", err)
	}
	if _, err := LoadDistManifest(emptyMode); err == nil || !strings.Contains(err.Error(), "compileBundleMode is required") {
		t.Fatalf("empty mode: %v", err)
	}
}

func TestOrderServeTargetsAndMissingDeps_I13(t *testing.T) {
	t.Parallel()
	ordered, unknown := orderServeTargetsByTopo([]string{"core", "auth", "web"}, []string{" web ", "auth", "", "web"})
	wantOrdered := []string{"auth", "web"}
	if !reflect.DeepEqual(ordered, wantOrdered) {
		t.Fatalf("ordered=%v want %v", ordered, wantOrdered)
	}
	if len(unknown) != 0 {
		t.Fatalf("unknown=%v", unknown)
	}
	ordered, unknown = orderServeTargetsByTopo([]string{"core"}, []string{"zeta", "alpha"})
	wantOrdered = []string{"alpha", "zeta"}
	wantUnknown := []string{"alpha", "zeta"}
	if !reflect.DeepEqual(ordered, wantOrdered) || !reflect.DeepEqual(unknown, wantUnknown) {
		t.Fatalf("alpha/zeta ordered=%v unknown=%v", ordered, unknown)
	}

	if got := computeMissingAppDeps(nil, []string{"auth"}); got != nil {
		t.Fatalf("nil manifest = %#v", got)
	}
}

func TestBuildRunDecisionBootstrap_I13(t *testing.T) {
	t.Parallel()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	root := t.TempDir()

	// Non-empty topo targets + missing app assets → ValidateDist bootstrap fallback
	// (Reason: required app assets are not ready yet), not the empty-target branch.
	decision, err := buildRunDecision(root, "application", logger, &distmanifest.DistManifestV2{
		SchemaVersion:     distmanifest.SchemaVersion,
		CompileBundleMode: "application",
		BackendTopoOrder:  []string{"auth"},
		Apps:              map[string]distmanifest.DistManifestApp{},
	}, nil)
	if err != nil {
		t.Fatalf("bootstrap decision err: %v", err)
	}
	if decision.RunMode != RunModeBootstrap || decision.Reason != "required app assets are not ready yet" {
		t.Fatalf("decision = %#v", decision)
	}

	// Explicit whitespace-only args resolve to an empty serve list → hard error.
	_, err = buildRunDecision(root, "application", nil, &distmanifest.DistManifestV2{
		SchemaVersion:     distmanifest.SchemaVersion,
		CompileBundleMode: "application",
		Apps:              map[string]distmanifest.DistManifestApp{},
	}, []string{"  ", ""})
	if err == nil || !strings.Contains(err.Error(), "no runnable targets resolved from explicit run arguments") {
		t.Fatalf("explicit empty targets: %v", err)
	}

	if isBootstrapFallbackError(nil) {
		t.Fatal("nil should not be bootstrap fallback")
	}
	if !isBootstrapFallbackError(errString("web dist missing for app")) {
		t.Fatal("expected marker match")
	}
}

type errString string

func (e errString) Error() string { return string(e) }
