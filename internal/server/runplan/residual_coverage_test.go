// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runplan

import (
	"errors"
	"path/filepath"
	"testing"
)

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
