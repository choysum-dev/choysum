// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package contract

import (
	"encoding/json"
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
	if mod.Description != "Demo module" || mod.License != "LGPL-3.0-or-later" || mod.Author != "Alice" {
		t.Fatalf("trimmed metadata = desc=%q license=%q author=%q", mod.Description, mod.License, mod.Author)
	}
	if mod.Path != "/tmp/modules/demo" {
		t.Fatalf("path = %q", mod.Path)
	}
	if mod.WebEntryPoint != "web/index.ts" || mod.ServiceEntryPoint != "service/index.ts" {
		t.Fatalf("entry points = web=%q service=%q", mod.WebEntryPoint, mod.ServiceEntryPoint)
	}
	var depends []string
	if err := json.Unmarshal(mod.DependsStr, &depends); err != nil || len(depends) != 1 || depends[0] != "core" {
		t.Fatalf("DependsStr = %s err=%v", mod.DependsStr, err)
	}
	var entryPoints map[string]string
	if err := json.Unmarshal(mod.EntryPoints, &entryPoints); err != nil || entryPoints["web"] != "web/index.ts" || entryPoints["service"] != "service/index.ts" {
		t.Fatalf("EntryPoints = %s err=%v", mod.EntryPoints, err)
	}
	var data []string
	if err := json.Unmarshal(mod.DataStr, &data); err != nil || len(data) != 1 || data[0] != "data/bootstrap.json" {
		t.Fatalf("DataStr = %s err=%v", mod.DataStr, err)
	}
	var demo []string
	if err := json.Unmarshal(mod.DemoStr, &demo); err != nil || len(demo) != 1 || demo[0] != "demo/demo.json" {
		t.Fatalf("DemoStr = %s err=%v", mod.DemoStr, err)
	}
	var external struct {
		Binary map[string]string `json:"binary"`
	}
	if err := json.Unmarshal(mod.ExternalDependencies, &external); err != nil || external.Binary["wkhtmltopdf"] != ">=0.12" {
		t.Fatalf("ExternalDependencies = %s err=%v", mod.ExternalDependencies, err)
	}
	if res.PeerDependencies["vue"] != "^3.0.0" {
		t.Fatalf("peer deps = %#v", res.PeerDependencies)
	}

	badVersion := *pkg
	badVersion.Version = "not-semver"
	if _, err := PackageJSONToModule(&badVersion, "/m/demo", nil); err == nil || !strings.Contains(err.Error(), "invalid package version") {
		t.Fatalf("invalid version = %v", err)
	}
}
