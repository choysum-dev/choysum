// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package contract

import (
	"strings"
	"testing"
)

func TestPackageJSONToModule_FullFieldsAndRejects(t *testing.T) {
	t.Parallel()
	if _, err := PackageJSONToModule(nil, "/m/demo", nil); err == nil || !strings.Contains(err.Error(), "package contract is nil") {
		t.Fatalf("nil pkg = %v", err)
	}

	pkg := &PackageJSON{
		Name:        "@choysum-dev/demo",
		Version:     "1.2.3",
		Description: " Demo module ",
		License:     " LGPL-3.0-or-later ",
		Author:      " Alice ",
		Choysum: ChoysumMeta{
			ModuleName:  "demo",
			Application: "demo",
			Category:    " tools ",
			Depends:     []string{"core"},
			EntryPoints: map[string]string{
				"web":     "web/index.ts",
				"service": "service/index.ts",
			},
			Data: []string{"data/bootstrap.json"},
			Demo: []string{"demo/demo.json"},
			CLI:  ">=0.1.0",
		},
		PeerDependencies: map[string]string{"vue": "^3.0.0"},
	}
	res, err := PackageJSONToModule(pkg, " /tmp/modules/demo ", map[string]string{"wkhtmltopdf": ">=0.12"})
	if err != nil {
		t.Fatalf("PackageJSONToModule: %v", err)
	}
	mod := res.Module
	if mod.Name != "demo" || mod.Version != "v1.2.3" || mod.ApplicationStr != "demo" || mod.Category != "tools" {
		t.Fatalf("identity fields = %#v", mod)
	}
	if mod.Path != "/tmp/modules/demo" {
		t.Fatalf("path = %q", mod.Path)
	}
	if mod.WebEntryPoint != "web/index.ts" || mod.ServiceEntryPoint != "service/index.ts" {
		t.Fatalf("entry points = web=%q service=%q", mod.WebEntryPoint, mod.ServiceEntryPoint)
	}
	if len(mod.DependsStr) == 0 || len(mod.EntryPoints) == 0 || len(mod.DataStr) == 0 || len(mod.DemoStr) == 0 || len(mod.ExternalDependencies) == 0 {
		t.Fatalf("expected marshaled fields, got depends=%d entry=%d data=%d demo=%d ext=%d",
			len(mod.DependsStr), len(mod.EntryPoints), len(mod.DataStr), len(mod.DemoStr), len(mod.ExternalDependencies))
	}
	if len(res.PeerDependencies) == 0 || res.PeerDependencies["vue"] == "" {
		t.Fatalf("peer deps = %#v", res.PeerDependencies)
	}

	badVersion := *pkg
	badVersion.Version = "not-semver"
	if _, err := PackageJSONToModule(&badVersion, "/m/demo", nil); err == nil {
		t.Fatal("expected invalid version rejection")
	}
}
