// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package registry

import (
	"encoding/json"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestResolveNPMVersionLatestDistTagVPrefixTrim(t *testing.T) {
	t.Parallel()
	raw := json.RawMessage(`{"dist":{"tarball":"https://x/a.tgz"}}`)
	meta := &npmPackageMetadata{
		DistTags: map[string]string{"latest": "v2.0.0"},
		Versions: map[string]json.RawMessage{"2.0.0": raw},
	}
	version, gotRaw, err := resolveNPMVersion(meta, "latest")
	if err != nil || version != "2.0.0" || string(gotRaw) != string(raw) {
		t.Fatalf("resolve = %q raw=%s err=%v", version, string(gotRaw), err)
	}
}

func TestRegistryHostForLogFallbacks(t *testing.T) {
	t.Parallel()
	runtimeScope := &providerTestScope{ctx: nil, cfg: &config.Config{ModulesPath: t.TempDir(), NPMRegistryURL: "https://registry.npmjs.org"}}
	p := NewProvider(runtimeScope)
	if got := p.registryHostForLog("://bad", "https://npm.pkg.github.com/x.tgz"); got == "" {
		t.Fatal("expected fallback host from download url")
	}
}

func TestIsUnsafeTarPathParentPrefix(t *testing.T) {
	t.Parallel()
	if !isUnsafeTarPath("../outside") {
		t.Fatal("expected ../outside to be unsafe")
	}
}

func TestResolveNPMVersionLatestSingleVersionFallback(t *testing.T) {
	raw := json.RawMessage(`{"dist":{"tarball":"https://x/a.tgz"}}`)
	meta := &npmPackageMetadata{Versions: map[string]json.RawMessage{"1.0.0": raw}}
	if v, _, err := resolveNPMVersion(meta, "latest"); err != nil || v != "1.0.0" {
		t.Fatalf("single version latest = %q err=%v", v, err)
	}
}
