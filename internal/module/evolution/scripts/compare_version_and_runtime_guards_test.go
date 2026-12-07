// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scripts

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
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
	if got, want := compareVersion("v1.0.0", "not-a-semver"), strings.Compare("v1.0.0", "not-a-semver"); got != want {
		t.Fatalf("mixed validity = %d want lexicographic %d", got, want)
	}
}

func TestRuntimeOptionsFromScopeNil(t *testing.T) {
	t.Parallel()
	wantMode := config.NewDefaultCompileConfig().BundleMode
	got := runtimeOptionsFromScope(nil)
	if got.modulesPath != "" || got.distPath != "" || got.authInternalKey != "" {
		t.Fatalf("nil scope options = %#v", got)
	}
	if got.compileBundleMode != wantMode {
		t.Fatalf("compileBundleMode = %q want %q", got.compileBundleMode, wantMode)
	}
}

func TestNewRuntimeOptionsPartialFlags(t *testing.T) {
	t.Parallel()
	wantMode := config.NewDefaultCompileConfig().BundleMode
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
	if got.compileBundleMode != wantMode {
		t.Fatalf("blank bundle mode = %q want default %q", got.compileBundleMode, wantMode)
	}

	ignored := newRuntimeOptions(
		scope.PathsRuntimeOptions{ModulesPath: "/ignored", DistPath: "/ignored"},
		false,
		scope.CompileRuntimeOptions{BundleMode: "production"},
		false,
		scope.AuthRuntimeOptions{InternalKey: "ignored"},
		false,
	)
	if ignored.modulesPath != "" || ignored.distPath != "" || ignored.authInternalKey != "" {
		t.Fatalf("false flags must ignore values: %#v", ignored)
	}
	if ignored.compileBundleMode != wantMode {
		t.Fatalf("false compile flag bundle mode = %q want %q", ignored.compileBundleMode, wantMode)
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
	for _, mutated := range []RegistryEntry{
		{Version: "1.0.1", Phase: "post", Order: 2, Name: "seed"},
		{Version: "1.0.0", Phase: "pre", Order: 2, Name: "seed"},
		{Version: "1.0.0", Phase: "post", Order: 3, Name: "seed"},
		{Version: "1.0.0", Phase: "post", Order: 2, Name: "other"},
	} {
		if got := checksumForEntry(mutated); got == a {
			t.Fatalf("mutation %#v must alter checksum", mutated)
		}
	}
}
