// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package compat

import (
	"context"
	"log/slog"
	"strings"
	"testing"

	sourceregistry "github.com/choysum-dev/choysum/internal/module/origin/registry"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type stubScope struct{}

func (stubScope) Run(fn func(scope.Scope) error) error {
	if fn == nil {
		return nil
	}
	return fn(stubScope{})
}
func (stubScope) Session() *scope.Session                 { return nil }
func (stubScope) Transactor() scope.Transactor            { return nil }
func (stubScope) WithContext(context.Context) scope.Scope { return stubScope{} }
func (stubScope) Context() context.Context                { return context.Background() }
func (stubScope) Logger() *slog.Logger                    { return slog.Default() }

func TestCLICompatVersionAndCatalogGuards(t *testing.T) {
	if _, err := CLIVersionForConstraint("not-a-version"); err == nil || !strings.Contains(err.Error(), "ERR_CLI_COMPAT_VERSION_INVALID") {
		t.Fatalf("constraint = %v", err)
	}
	if version, ok := NormalizeCatalogModuleVersion("  "); ok || version != "" {
		t.Fatalf("blank version = (%q, %v)", version, ok)
	}
	if !ContainsCatalogVersion([]string{" ", "v1.2.3"}, "1.2.3") {
		t.Fatal("padded catalog version was not found")
	}

	_, err := HasRegistryOriginBinding(stubScope{}, "  ", "demo")
	if err == nil || !strings.Contains(err.Error(), "defaultChoysumPath is required") {
		t.Fatalf("blank path = %v", err)
	}
	_, err = HasRegistryOriginBinding(stubScope{}, "/tmp/choysum", " ")
	if err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("blank module = %v", err)
	}

	item := &sourceregistry.CatalogModule{
		Name:          "demo",
		LatestVersion: "2.0.0",
		Versions:      []string{"1.0.0", "2.0.0"},
		VersionCLIRanges: map[string]string{
			"1.0.0": ">=1.0.0, <2.0.0",
			"2.0.0": ">=9.0.0",
		},
		Source: &sourceregistry.CatalogSource{Type: "registry", Version: "2.0.0"},
	}
	filtered, err := FilterCatalogModuleByCompatibility(item, "1.5.0")
	if err != nil {
		t.Fatal(err)
	}
	if filtered.LatestVersion != "1.0.0" || filtered.Source != nil {
		t.Fatalf("filtered latest=%q source=%#v", filtered.LatestVersion, filtered.Source)
	}
	if len(filtered.Versions) != 1 || filtered.Versions[0] != "1.0.0" {
		t.Fatalf("filtered versions = %#v", filtered.Versions)
	}

	none := &sourceregistry.CatalogModule{
		Name:          "demo",
		LatestVersion: "2.0.0",
		Versions:      []string{"2.0.0"},
		VersionCLIRanges: map[string]string{
			"2.0.0": ">=9.0.0",
		},
	}
	if _, err := FilterCatalogModuleByCompatibility(none, "1.5.0"); err == nil || !strings.Contains(err.Error(), "ERR_MODULE_NO_COMPATIBLE_VERSION") {
		t.Fatalf("incompatible = %v", err)
	}
}
