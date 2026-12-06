// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package contract

import (
	"reflect"
	"strings"
	"testing"
)

func TestDecodePackageJSON_Residuals_I11(t *testing.T) {
	t.Parallel()
	if _, err := DecodePackageJSON(nil); err == nil || !strings.Contains(err.Error(), "empty package.json content") {
		t.Fatalf("nil raw: %v", err)
	}
	if _, err := DecodePackageJSON([]byte{}); err == nil || !strings.Contains(err.Error(), "empty package.json content") {
		t.Fatalf("empty raw: %v", err)
	}
	if _, err := DecodePackageJSON([]byte("{")); err == nil || !strings.Contains(err.Error(), "decode package.json") {
		t.Fatalf("invalid json: %v", err)
	}
}

func TestValidatePackageJSON_Residuals_I11(t *testing.T) {
	t.Parallel()
	if err := ValidatePackageJSON(nil); err == nil || !strings.Contains(err.Error(), "package contract is nil") {
		t.Fatalf("nil pkg: %v", err)
	}

	valid := &PackageJSON{
		Name:    "@acme/choysum-sale",
		Version: "0.1.0",
		Choysum: ChoysumMeta{ModuleName: "sale", Application: "sale"},
	}
	missingApp := *valid
	missingApp.Choysum.Application = "  "
	if err := ValidatePackageJSON(&missingApp); err == nil || !strings.Contains(err.Error(), "choysum.application is required") {
		t.Fatalf("missing application: %v", err)
	}

	emptyEntry := *valid
	emptyEntry.Choysum.EntryPoints = map[string]string{"web": "  "}
	if err := ValidatePackageJSON(&emptyEntry); err == nil || !strings.Contains(err.Error(), "cannot be empty") {
		t.Fatalf("empty entry: %v", err)
	}

	dotEntry := *valid
	dotEntry.Choysum.EntryPoints = map[string]string{"service": "."}
	if err := ValidatePackageJSON(&dotEntry); err == nil || !strings.Contains(err.Error(), "must point to a file path") {
		t.Fatalf("dot entry: %v", err)
	}

	emptyData := *valid
	emptyData.Choysum.Data = []string{""}
	if err := ValidatePackageJSON(&emptyData); err == nil || !strings.Contains(err.Error(), "cannot be empty") {
		t.Fatalf("empty data: %v", err)
	}
}

func TestCanonicalPeerAndExternalDeps_I11(t *testing.T) {
	t.Parallel()
	if got := CanonicalPeerDependencies(nil); !reflect.DeepEqual(got, map[string]string{}) {
		t.Fatalf("nil peers = %#v", got)
	}
	if got := CanonicalPeerDependencies(map[string]string{}); !reflect.DeepEqual(got, map[string]string{}) {
		t.Fatalf("empty peers = %#v", got)
	}
	got := CanonicalPeerDependencies(map[string]string{"vue": "^3", "pinia": "^2"})
	want := map[string]string{"pinia": "^2", "vue": "^3"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("ordered peers = %#v want %#v", got, want)
	}

	empty := BuildExternalDependencies(nil)
	if binary, ok := empty["binary"]; !ok || len(binary) != 0 {
		t.Fatalf("nil binary channel = %#v", empty)
	}
}
