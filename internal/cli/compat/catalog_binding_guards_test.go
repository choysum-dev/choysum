// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package compat

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	msemver "github.com/Masterminds/semver/v3"
	sourceregistry "github.com/choysum-dev/choysum/internal/module/origin/registry"
)

func TestCLIVersionForConstraintRejectsOverlongSemVer(t *testing.T) {
	t.Parallel()

	prefix := "1.0.0-"
	within := prefix + strings.Repeat("a", msemver.MaxVersionLen-len(prefix))
	over := prefix + strings.Repeat("a", msemver.MaxVersionLen-len(prefix)+1)
	if len(within) != msemver.MaxVersionLen || len(over) != msemver.MaxVersionLen+1 {
		t.Fatalf("lengths within=%d over=%d limit=%d", len(within), len(over), msemver.MaxVersionLen)
	}

	parsed, err := CLIVersionForConstraint(within)
	if err != nil || parsed == nil || parsed.String() != within {
		t.Fatalf("CLIVersionForConstraint(limit) = (%v, %v), want %s", parsed, err, within)
	}

	normalized, ok := NormalizeCLICompatVersion(over)
	trimmed := strings.TrimPrefix(normalized, "v")
	if !ok || trimmed != over {
		t.Fatalf("NormalizeCLICompatVersion(over) = (%q, %v)", normalized, ok)
	}
	if _, err := msemver.NewVersion(trimmed); !errors.Is(err, msemver.ErrVersionTooLong) {
		t.Fatalf("NewVersion(over) = %v, want ErrVersionTooLong", err)
	}
	version, err := CLIVersionForConstraint(over)
	want := fmt.Sprintf("ERR_CLI_COMPAT_VERSION_INVALID: Invalid CLI compatibility version %q. Expected SemVer like '1.7.0' or 'v1.7.0'.", over)
	if version != nil || err == nil || err.Error() != want {
		t.Fatalf("CLIVersionForConstraint(over) = (%v, %v), want %s", version, err, want)
	}
}

func TestCatalogCandidateAndLatestGuards(t *testing.T) {
	t.Parallel()

	if versions := CatalogCandidateVersions(&sourceregistry.CatalogModule{}); versions != nil {
		t.Fatalf("empty module versions = %#v, want nil", versions)
	}

	if _, err := SelectLatestCompatibleCatalogVersion(nil, "v1.0.0"); err == nil || !strings.Contains(err.Error(), "remote module is nil") {
		t.Fatalf("SelectLatest(nil) = %v", err)
	}

	latest := latestCatalogVersion([]string{"", "  ", "snapshot", "v1.2.0"})
	if latest != "v1.2.0" {
		t.Fatalf("latestCatalogVersion() = %q, want v1.2.0", latest)
	}
}

func TestFilterCatalogModuleKeepsSourceWhenLatestStays(t *testing.T) {
	t.Parallel()

	item := &sourceregistry.CatalogModule{
		Name:          "demo",
		LatestVersion: "1.2.0",
		Versions:      []string{"1.0.0", "1.2.0"},
		VersionCLIRanges: map[string]string{
			"1.0.0": ">=1.0.0 <2.0.0",
			"1.2.0": ">=1.0.0 <2.0.0",
		},
		Source: &sourceregistry.CatalogSource{Type: "registry", Version: "old"},
	}
	filtered, err := FilterCatalogModuleByCompatibility(item, "1.5.0")
	if err != nil {
		t.Fatalf("Filter() = %v", err)
	}
	if filtered.LatestVersion != "1.2.0" {
		t.Fatalf("latest = %q, want 1.2.0", filtered.LatestVersion)
	}
	if filtered.Source == nil || filtered.Source.Type != "registry" || filtered.Source.Version != "1.2.0" {
		t.Fatalf("source = %#v", filtered.Source)
	}
	if item.Source.Version != "old" {
		t.Fatalf("original source version = %q, want old", item.Source.Version)
	}
	if filtered.VersionCLIRanges["1.2.0"] != ">=1.0.0 <2.0.0" {
		t.Fatalf("ranges = %#v", filtered.VersionCLIRanges)
	}
}

func TestResolveCompatibleRegistryLatestVersionGuards(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	_, err := ResolveCompatibleRegistryLatestVersion(ctx, stubScope{}, "http://127.0.0.1:1", " ", "v1.0.0")
	if err == nil || !strings.Contains(err.Error(), "query remote module info failed") || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("blank module = %v", err)
	}

	index := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/missing.json":
			http.NotFound(w, r)
		case "/incompatible.json":
			_, _ = w.Write([]byte(`{"modules":{"demo":{"name":"demo","latestVersion":"2.0.0","versions":{"2.0.0":{"choysum":{"cli":">=9.0.0"}}}}}}`))
		default:
			_, _ = w.Write([]byte(`{"modules":{"demo":{"name":"demo","latestVersion":"1.2.0","source":{"type":"registry","version":"1.2.0"},"versions":{"1.0.0":{"choysum":{"cli":">=1.0.0 <2.0.0"}},"1.2.0":{"choysum":{"cli":">=1.0.0 <2.0.0"}}}}}}`))
		}
	}))
	t.Cleanup(index.Close)

	_, err = ResolveCompatibleRegistryLatestVersion(ctx, stubScope{}, index.URL+"/missing.json", "demo", "v1.5.0")
	if err == nil || !strings.Contains(err.Error(), "query remote module info failed") {
		t.Fatalf("missing index = %v", err)
	}

	_, err = ResolveCompatibleRegistryLatestVersion(ctx, stubScope{}, index.URL+"/incompatible.json", "demo", "1.5.0")
	if err == nil || !strings.Contains(err.Error(), "ERR_MODULE_NO_COMPATIBLE_VERSION") {
		t.Fatalf("incompatible = %v", err)
	}

	version, err := ResolveCompatibleRegistryLatestVersion(ctx, stubScope{}, index.URL+"/index.json", "demo", "1.5.0")
	if err != nil {
		t.Fatalf("compatible = %v", err)
	}
	if version != "1.2.0" {
		t.Fatalf("version = %q, want 1.2.0", version)
	}
}

func TestHasRegistryOriginBindingLockGuards(t *testing.T) {
	t.Parallel()

	_, err := HasRegistryOriginBinding(stubScope{}, "/", "demo")
	if err == nil || !strings.Contains(err.Error(), "lookup module origin binding failed") {
		t.Fatalf("root path = %v", err)
	}

	missingDir := t.TempDir()
	found, err := HasRegistryOriginBinding(stubScope{}, missingDir, "demo")
	if err != nil || found {
		t.Fatalf("missing lock = (%v, %v), want false, nil", found, err)
	}

	invalidDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(invalidDir, "modules.lock.json"), []byte("{"), 0o644); err != nil {
		t.Fatal(err)
	}
	_, err = HasRegistryOriginBinding(stubScope{}, invalidDir, "demo")
	if err == nil || !strings.Contains(err.Error(), "lookup module origin binding failed") {
		t.Fatalf("invalid lock = %v", err)
	}

	localDir := t.TempDir()
	writeGuardModulesLock(t, localDir, "local")
	found, err = HasRegistryOriginBinding(stubScope{}, localDir, "demo")
	if err != nil || found {
		t.Fatalf("local origin = (%v, %v), want false, nil", found, err)
	}

	registryDir := t.TempDir()
	writeGuardModulesLock(t, registryDir, " registry ")
	found, err = HasRegistryOriginBinding(stubScope{}, registryDir, "demo")
	if err != nil || !found {
		t.Fatalf("registry origin = (%v, %v), want true, nil", found, err)
	}
}

func writeGuardModulesLock(t *testing.T, dir, originType string) {
	t.Helper()
	payload := `{
		"version": 1,
		"modules": {
			"demo": {
				"moduleName": "demo",
				"originType": "` + originType + `",
				"originRef": "registry:demo@1.0.0"
			}
		}
	}`
	if err := os.WriteFile(filepath.Join(dir, "modules.lock.json"), []byte(payload), 0o644); err != nil {
		t.Fatal(err)
	}
}
