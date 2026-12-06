// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package registry

import "testing"

func TestCLIRangeForVersionMatchesPaddedKey(t *testing.T) {
	mod := CatalogModule{VersionCLIRanges: map[string]string{" 1.2.3 ": " >=1.0.0 "}}
	got, ok := mod.CLIRangeForVersion("1.2.3")
	if !ok || got != ">=1.0.0" {
		t.Fatalf("range = (%q, %v)", got, ok)
	}
}

func TestNormalizeCatalogModuleDropsBlankCLIRanges(t *testing.T) {
	item := CatalogModule{VersionCLIRanges: map[string]string{" ": " ", "1.0.0": "  "}}
	normalizeCatalogModule(&item)
	if item.VersionCLIRanges != nil {
		t.Fatalf("ranges = %#v", item.VersionCLIRanges)
	}
}
