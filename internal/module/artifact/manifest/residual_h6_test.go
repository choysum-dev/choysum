// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package manifest

import (
	"context"
	"strings"
	"testing"
)

func TestWriteDistManifest_Residuals(t *testing.T) {
	t.Parallel()
	if err := WriteDistManifest(context.Background(), nil, "", " "); err == nil || !strings.Contains(err.Error(), "dist manifest path is empty") {
		t.Fatalf("empty path: %v", err)
	}
	if err := WriteDistManifest(context.Background(), nil, "", "/tmp/dist.manifest.json"); err == nil || !strings.Contains(err.Error(), "module runtime scope is nil") {
		t.Fatalf("nil scope: %v", err)
	}
}

func TestStableTopoSortApps_Residuals(t *testing.T) {
	t.Parallel()
	// z depends on a → dependency-aware order must place a before z (not pure alpha).
	apps := []string{"z", "a"}
	deps := map[string]map[string]bool{
		"z": {"a": true},
		"a": {},
	}
	got, cyclic := stableTopoSortApps(apps, deps)
	if cyclic || len(got) != 2 || got[0] != "a" || got[1] != "z" {
		t.Fatalf("topo = %#v cyclic=%v, want [a z]", got, cyclic)
	}

	cycleApps := []string{"x", "y"}
	cycleDeps := map[string]map[string]bool{
		"x": {"y": true},
		"y": {"x": true},
	}
	got, cyclic = stableTopoSortApps(cycleApps, cycleDeps)
	if !cyclic || len(got) != 2 {
		t.Fatalf("cycle = %#v cyclic=%v, want fallback apps+cyclic", got, cyclic)
	}

	got, cyclic = stableTopoSortApps(nil, nil)
	if cyclic || len(got) != 0 {
		t.Fatalf("nil = %#v cyclic=%v", got, cyclic)
	}
}
