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
	apps := []string{"b", "a", "c"}
	deps := map[string]map[string]bool{
		"a": {},
		"b": {"a": true},
		"c": {"b": true},
	}
	got, cyclic := stableTopoSortApps(apps, deps)
	if cyclic || len(got) != 3 || got[0] != "a" || got[1] != "b" || got[2] != "c" {
		t.Fatalf("topo = %#v cyclic=%v", got, cyclic)
	}
	got, cyclic = stableTopoSortApps(nil, nil)
	if cyclic || len(got) != 0 {
		t.Fatalf("nil = %#v cyclic=%v", got, cyclic)
	}
}
