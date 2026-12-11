// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package compat

import (
	"strings"
	"testing"

	sourceregistry "github.com/choysum-dev/choysum/internal/module/origin/registry"
)

func TestSelectLatestCompatibleCatalogVersionEmptyLatestGuard(t *testing.T) {
	// Mutates latestCatalogVersionForCompat; keep sequential so parallel filter tests see the real hook.

	item := &sourceregistry.CatalogModule{
		Name:     "demo",
		Versions: []string{"v1.0.0"},
		VersionCLIRanges: map[string]string{
			"v1.0.0": ">=1.0.0 <2.0.0",
		},
	}

	prev := latestCatalogVersionForCompat
	latestCatalogVersionForCompat = func([]string) string { return "" }
	t.Cleanup(func() { latestCatalogVersionForCompat = prev })

	_, err := SelectLatestCompatibleCatalogVersion(item, "v1.5.0")
	if err == nil || !strings.Contains(err.Error(), "ERR_MODULE_NO_COMPATIBLE_VERSION") {
		t.Fatalf("SelectLatest() = %v, want no-compatible error", err)
	}
}

func TestFilterCatalogModuleClearsEmptyCLIRanges(t *testing.T) {
	// Mutates catalogCLIRangesForFilteredVersions; keep sequential so parallel filter tests see the real hook.

	item := &sourceregistry.CatalogModule{
		Name:     "demo",
		Versions: []string{"v1.0.0"},
		VersionCLIRanges: map[string]string{
			"v1.0.0": ">=1.0.0 <2.0.0",
		},
	}

	prev := catalogCLIRangesForFilteredVersions
	catalogCLIRangesForFilteredVersions = func(*sourceregistry.CatalogModule, []string) map[string]string {
		return map[string]string{}
	}
	t.Cleanup(func() { catalogCLIRangesForFilteredVersions = prev })

	filtered, err := FilterCatalogModuleByCompatibility(item, "v1.5.0")
	if err != nil {
		t.Fatalf("Filter() = %v", err)
	}
	if filtered.VersionCLIRanges != nil {
		t.Fatalf("VersionCLIRanges = %#v, want nil", filtered.VersionCLIRanges)
	}
}
