// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scripts

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestCompareVersionSemverAndFallback(t *testing.T) {
	t.Parallel()
	if got := compareVersion("v1.2.0", "v1.10.0"); got >= 0 {
		t.Fatalf("semver compare = %d", got)
	}
	if got := compareVersion("v2.0.0", "v1.9.9"); got <= 0 {
		t.Fatalf("semver greater = %d", got)
	}
	if got := compareVersion("alpha", "beta"); got >= 0 {
		t.Fatalf("lexicographic fallback = %d", got)
	}
	if got := compareVersion("v1.0.0", "not-a-semver"); got == 0 {
		t.Fatalf("mixed validity should not compare equal via semver path: %d", got)
	}
}

func TestRuntimeOptionsFromScopeNil(t *testing.T) {
	t.Parallel()
	got := runtimeOptionsFromScope(nil)
	if got.modulesPath != "" || got.distPath != "" || got.authInternalKey != "" {
		t.Fatalf("nil scope options = %#v", got)
	}
	if got.compileBundleMode == "" {
		t.Fatal("expected default compile bundle mode")
	}
}

func TestNewRuntimeOptionsPartialFlags(t *testing.T) {
	t.Parallel()
	got := newRuntimeOptions(
		scope.PathsRuntimeOptions{ModulesPath: "/m", DistPath: "/d"},
		true,
		scope.CompileRuntimeOptions{BundleMode: "  "},
		true,
		scope.AuthRuntimeOptions{InternalKey: "k"},
		true,
	)
	if got.modulesPath != "/m" || got.distPath != "/d" || got.authInternalKey != "k" {
		t.Fatalf("partial options = %#v", got)
	}
	if got.compileBundleMode == "  " {
		t.Fatal("blank bundle mode must keep default")
	}
}

func TestChecksumForEntryStable(t *testing.T) {
	t.Parallel()
	entry := RegistryEntry{Version: "1.0.0", Phase: "post", Order: 2, Name: "seed"}
	a := checksumForEntry(entry)
	b := checksumForEntry(entry)
	if a == "" || a != b {
		t.Fatalf("checksum unstable: %q vs %q", a, b)
	}
	other := checksumForEntry(RegistryEntry{Version: "1.0.1", Phase: "post", Order: 2, Name: "seed"})
	if other == a {
		t.Fatal("version change must alter checksum")
	}
}
