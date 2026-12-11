// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package registry

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
)

type catalogFakeProvider struct {
	peekFn  func(ctx context.Context, registryURL, moduleName, packageName, version string) (*meta.Module, error)
	fetchFn func(ctx context.Context, registryURL, moduleName, packageName, version string) (*meta.Module, error)
}

type catalogRoundTripper func(req *http.Request) (*http.Response, error)

func (rt catalogRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	return rt(req)
}

type catalogErrorReadCloser struct {
	err error
}

func (r catalogErrorReadCloser) Read(_ []byte) (int, error) {
	if r.err == nil {
		return 0, io.EOF
	}
	return 0, r.err
}

func (catalogErrorReadCloser) Close() error {
	return nil
}

func (p *catalogFakeProvider) PeekManifest(ctx context.Context, registryURL, moduleName, packageName, version string) (*meta.Module, error) {
	if p.peekFn != nil {
		return p.peekFn(ctx, registryURL, moduleName, packageName, version)
	}
	if p.fetchFn != nil {
		return p.fetchFn(ctx, registryURL, moduleName, packageName, version)
	}
	return nil, nil
}

func (p *catalogFakeProvider) Fetch(ctx context.Context, registryURL, moduleName, packageName, version string) (*meta.Module, error) {
	if p.fetchFn != nil {
		return p.fetchFn(ctx, registryURL, moduleName, packageName, version)
	}
	return nil, nil
}

func startStaticIndexServer(t *testing.T, payload map[string]any) *httptest.Server {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/index.json", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(payload)
	})
	return httptest.NewServer(mux)
}

func TestCatalogInfoFromStaticIndex_ResolvesNPMPackageSource(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			"sale": map[string]any{
				"moduleId":      "sale",
				"latestVersion": "v0.1.0",
				"package":       "@acme/choysum-sale",
				"versions": map[string]any{
					"v0.1.0": map[string]any{
						"source": map[string]any{
							"type":      "npm",
							"registry":  "https://registry.npmjs.org",
							"package":   "@acme/choysum-sale",
							"integrity": "sha512-sale",
						},
					},
				},
			},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	item, err := catalog.Info(context.Background(), server.URL+"/v1/index.json", "sale")
	if err != nil {
		t.Fatalf("Catalog.Info() error = %v", err)
	}
	if item == nil {
		t.Fatal("Catalog.Info() returned nil")
	}
	if got := item.ResolvedNPMPackage(); got != "@acme/choysum-sale" {
		t.Fatalf("ResolvedNPMPackage() = %q, want %q", got, "@acme/choysum-sale")
	}
	if got := item.ResolvedNPMRegistry(""); got != "https://registry.npmjs.org" {
		t.Fatalf("ResolvedNPMRegistry() = %q, want %q", got, "https://registry.npmjs.org")
	}
	if item.Source == nil || item.Source.Integrity != "sha512-sale" {
		t.Fatalf("expected source integrity from index, got %#v", item.Source)
	}
}

func TestCatalogInfoFromStaticIndex_PrefersVersionSourcePackage(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			"auth": map[string]any{
				"moduleId":      "auth",
				"latestVersion": "v1.0.0",
				"package":       "@choysum-dev/auth",
				"versions": map[string]any{
					"v1.0.0": map[string]any{
						"source": map[string]any{
							"package": "@acme/choysum-auth",
						},
					},
				},
			},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	item, err := catalog.Info(context.Background(), server.URL+"/v1/index.json", "auth")
	if err != nil {
		t.Fatalf("Catalog.Info() error = %v", err)
	}
	if item == nil {
		t.Fatal("Catalog.Info() returned nil")
	}
	if got := item.ResolvedNPMPackage(); got != "@acme/choysum-auth" {
		t.Fatalf("ResolvedNPMPackage() = %q, want %q", got, "@acme/choysum-auth")
	}
}

func TestCatalogInfoFromStaticIndex_FallbackByModuleID(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			"auth-key": map[string]any{
				"moduleId":      "auth",
				"latestVersion": "v1.0.0",
				"package":       "@acme/choysum-auth",
				"versions": map[string]any{
					"v1.0.0": map[string]any{},
				},
			},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	item, err := catalog.Info(context.Background(), server.URL+"/v1/index.json", "auth")
	if err != nil {
		t.Fatalf("Catalog.Info() error = %v", err)
	}
	if item == nil || item.Name != "auth" {
		t.Fatalf("unexpected fallback match result: %#v", item)
	}
}

func TestCatalogInfoFromStaticIndex_FallbackByModuleIDCaseInsensitive(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			"auth-key": map[string]any{
				"moduleId":      "auth",
				"latestVersion": "v1.0.0",
				"package":       "@acme/choysum-auth",
				"versions": map[string]any{
					"v1.0.0": map[string]any{},
				},
			},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	item, err := catalog.Info(context.Background(), server.URL+"/v1/index.json", "AUTH")
	if err != nil {
		t.Fatalf("Catalog.Info() error = %v", err)
	}
	if item == nil || item.Name != "auth" {
		t.Fatalf("unexpected case-insensitive fallback result: %#v", item)
	}
}

func TestCatalogInfoFromStaticIndex_FallbackByTrimmedMapKey(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			" auth ": map[string]any{
				"latestVersion": "v1.0.0",
				"package":       "@acme/choysum-auth",
				"versions": map[string]any{
					"v1.0.0": map[string]any{},
				},
			},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	item, err := catalog.Info(context.Background(), server.URL+"/v1/index.json", "auth")
	if err != nil {
		t.Fatalf("Catalog.Info() error = %v", err)
	}
	if item == nil || item.Name != "auth" {
		t.Fatalf("unexpected trimmed-key fallback result: %#v", item)
	}
	if got := item.ResolvedNPMPackage(); got != "@acme/choysum-auth" {
		t.Fatalf("ResolvedNPMPackage() = %q, want %q", got, "@acme/choysum-auth")
	}
}

func TestCatalogInfoFromStaticIndex_MergesVersionSourceIntoModuleSource(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			"auth": map[string]any{
				"moduleId":      "auth",
				"latestVersion": "v1.0.0",
				"package":       "@choysum-dev/auth",
				"source": map[string]any{
					"type":     "npm",
					"registry": "https://registry.acme.dev",
					"package":  "@choysum-dev/auth",
				},
				"versions": map[string]any{
					"v1.0.0": map[string]any{
						"source": map[string]any{
							"package":   "@acme/choysum-auth",
							"integrity": "sha512-auth",
						},
					},
				},
			},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	item, err := catalog.Info(context.Background(), server.URL+"/v1/index.json", "auth")
	if err != nil {
		t.Fatalf("Catalog.Info() error = %v", err)
	}
	if item == nil {
		t.Fatal("Catalog.Info() returned nil")
	}
	if got := item.ResolvedNPMPackage(); got != "@acme/choysum-auth" {
		t.Fatalf("ResolvedNPMPackage() = %q, want %q", got, "@acme/choysum-auth")
	}
	if got := item.ResolvedNPMRegistry(""); got != "https://registry.acme.dev" {
		t.Fatalf("ResolvedNPMRegistry() = %q, want %q", got, "https://registry.acme.dev")
	}
	if item.Source == nil {
		t.Fatal("expected merged source, got nil")
	}
	if item.Source.Type != "npm" || item.Source.Registry != "https://registry.acme.dev" || item.Source.Package != "@acme/choysum-auth" || item.Source.Integrity != "sha512-auth" {
		t.Fatalf("unexpected merged source: %#v", item.Source)
	}
}

func TestCatalogInfoRejectsEmptyModuleName(t *testing.T) {
	t.Parallel()

	catalog := NewCatalog(nil)
	if _, err := catalog.Info(context.Background(), config.DefaultModuleCatalogIndexURL, "   "); err == nil || !strings.Contains(err.Error(), "module name is empty") {
		t.Fatalf("expected empty module name error, got %v", err)
	}
}

func TestCatalogLoadIndexDefaultAndNilModules(t *testing.T) {
	t.Parallel()

	requests := 0
	client := &http.Client{
		Transport: catalogRoundTripper(func(req *http.Request) (*http.Response, error) {
			requests++
			if requests == 1 {
				if req.URL.String() != config.DefaultModuleCatalogIndexURL {
					t.Fatalf("default index URL = %q, want %q", req.URL.String(), config.DefaultModuleCatalogIndexURL)
				}
				return &http.Response{
					StatusCode: http.StatusOK,
					Header:     http.Header{"Content-Type": []string{"application/json"}},
					Body:       io.NopCloser(strings.NewReader(`{"modules":{}}`)),
				}, nil
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(strings.NewReader(`{}`)),
			}, nil
		}),
	}

	catalog := NewCatalog(nil, WithCatalogHTTPClient(client))
	items, err := catalog.List(context.Background(), "", "")
	if err != nil {
		t.Fatalf("Catalog.List(default index) error = %v", err)
	}
	if len(items) != 0 {
		t.Fatalf("Catalog.List(default index) len = %d, want 0", len(items))
	}

	items, err = catalog.List(context.Background(), "https://index.acme.dev/v1/index.json", "")
	if err != nil {
		t.Fatalf("Catalog.List(nil modules) error = %v", err)
	}
	if len(items) != 0 {
		t.Fatalf("Catalog.List(nil modules) len = %d, want 0", len(items))
	}
}

func TestCatalogListAndInfoPropagateLoadIndexErrors(t *testing.T) {
	t.Parallel()

	expected := errors.New("dial failed")
	catalog := NewCatalog(nil, WithCatalogHTTPClient(&http.Client{
		Transport: catalogRoundTripper(func(req *http.Request) (*http.Response, error) {
			return nil, expected
		}),
	}))

	if _, err := catalog.List(context.Background(), "https://index.acme.dev/v1/index.json", ""); err == nil || !strings.Contains(err.Error(), "dial failed") {
		t.Fatalf("expected list loadIndex error, got %v", err)
	}
	if _, err := catalog.Info(context.Background(), "https://index.acme.dev/v1/index.json", "auth"); err == nil || !strings.Contains(err.Error(), "dial failed") {
		t.Fatalf("expected info loadIndex error, got %v", err)
	}
}

func TestCatalogLoadIndexDecodeError(t *testing.T) {
	t.Parallel()

	catalog := NewCatalog(nil, WithCatalogHTTPClient(&http.Client{
		Transport: catalogRoundTripper(func(req *http.Request) (*http.Response, error) {
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       io.NopCloser(strings.NewReader("{not-json")),
			}, nil
		}),
	}))

	if _, err := catalog.List(context.Background(), "https://index.acme.dev/v1/index.json", ""); err == nil || !strings.Contains(err.Error(), "decode module catalog index failed") {
		t.Fatalf("expected decode module catalog index error, got %v", err)
	}
}

func TestCatalogListFromStaticIndex_SortsMultiple(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			"zeta":  map[string]any{"moduleId": "zeta", "latestVersion": "v1.0.0", "versions": map[string]any{"v1.0.0": map[string]any{}}},
			"alpha": map[string]any{"moduleId": "alpha", "latestVersion": "v1.0.0", "versions": map[string]any{"v1.0.0": map[string]any{}}},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	items, err := catalog.List(context.Background(), server.URL+"/v1/index.json", "")
	if err != nil {
		t.Fatalf("Catalog.List() error = %v", err)
	}
	if len(items) != 2 {
		t.Fatalf("Catalog.List() len = %d, want 2", len(items))
	}
	if items[0].Name != "alpha" || items[1].Name != "zeta" {
		t.Fatalf("Catalog.List() sort order = [%s %s], want [alpha zeta]", items[0].Name, items[1].Name)
	}
}

func TestCatalogInfoFromStaticIndex_ResolvesVersionEntryWithWhitespaceKey(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			"auth": map[string]any{
				"moduleId":      "auth",
				"latestVersion": "v1.2.3",
				"package":       "@acme/choysum-auth",
				"versions": map[string]any{
					" v1.2.3 ": map[string]any{
						"source": map[string]any{
							"type":      "npm",
							"registry":  "https://registry.acme.dev",
							"package":   "@acme/choysum-auth",
							"tarball":   "https://registry.acme.dev/@acme/choysum-auth/-/choysum-auth-1.2.3.tgz",
							"integrity": "sha512-auth-v123",
						},
					},
				},
			},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	item, err := catalog.Info(context.Background(), server.URL+"/v1/index.json", "auth")
	if err != nil {
		t.Fatalf("Catalog.Info() error = %v", err)
	}
	if item == nil {
		t.Fatal("Catalog.Info() returned nil")
	}
	if item.Source == nil {
		t.Fatal("expected source metadata from matched version entry")
	}
	if item.Source.Version != "v1.2.3" {
		t.Fatalf("source version = %q, want %q", item.Source.Version, "v1.2.3")
	}
	if item.Source.Tarball != "https://registry.acme.dev/@acme/choysum-auth/-/choysum-auth-1.2.3.tgz" {
		t.Fatalf("source tarball = %q, want expected tarball", item.Source.Tarball)
	}
	if item.Source.Integrity != "sha512-auth-v123" {
		t.Fatalf("source integrity = %q, want %q", item.Source.Integrity, "sha512-auth-v123")
	}
}

func TestCatalogInfoFromStaticIndex_ResolvesVersionEntryWithSemverEquivalentKey(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			"auth": map[string]any{
				"moduleId":      "auth",
				"latestVersion": "v1.2.3",
				"package":       "@acme/choysum-auth",
				"versions": map[string]any{
					"1.2.3": map[string]any{
						"source": map[string]any{
							"type":      "npm",
							"registry":  "https://registry.acme.dev",
							"package":   "@acme/choysum-auth",
							"tarball":   "https://registry.acme.dev/@acme/choysum-auth/-/choysum-auth-1.2.3.tgz",
							"integrity": "sha512-auth-v123-semver",
						},
					},
				},
			},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	item, err := catalog.Info(context.Background(), server.URL+"/v1/index.json", "auth")
	if err != nil {
		t.Fatalf("Catalog.Info() error = %v", err)
	}
	if item == nil {
		t.Fatal("Catalog.Info() returned nil")
	}
	if item.Source == nil {
		t.Fatal("expected source metadata from semver-equivalent version key")
	}
	if item.Source.Version != "v1.2.3" {
		t.Fatalf("source version = %q, want %q", item.Source.Version, "v1.2.3")
	}
	if item.Source.Tarball != "https://registry.acme.dev/@acme/choysum-auth/-/choysum-auth-1.2.3.tgz" {
		t.Fatalf("source tarball = %q, want expected tarball", item.Source.Tarball)
	}
	if item.Source.Integrity != "sha512-auth-v123-semver" {
		t.Fatalf("source integrity = %q, want %q", item.Source.Integrity, "sha512-auth-v123-semver")
	}
}

func TestCatalogInfoFromStaticIndex_ResolvesVersionEntryDeterministicallyForSemverEquivalentKeys(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			"auth": map[string]any{
				"moduleId":      "auth",
				"latestVersion": "v1.2.3",
				"package":       "@acme/choysum-auth",
				"versions": map[string]any{
					"1.2.3": map[string]any{
						"source": map[string]any{
							"type":      "npm",
							"registry":  "https://registry.acme.dev",
							"package":   "@acme/choysum-auth",
							"tarball":   "https://registry.acme.dev/@acme/choysum-auth/-/choysum-auth-1.2.3-plain.tgz",
							"integrity": "sha512-auth-v123-plain",
						},
					},
					" 1.2.3 ": map[string]any{
						"source": map[string]any{
							"type":      "npm",
							"registry":  "https://registry.acme.dev",
							"package":   "@acme/choysum-auth",
							"tarball":   "https://registry.acme.dev/@acme/choysum-auth/-/choysum-auth-1.2.3-spaced.tgz",
							"integrity": "sha512-auth-v123-spaced",
						},
					},
				},
			},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	item, err := catalog.Info(context.Background(), server.URL+"/v1/index.json", "auth")
	if err != nil {
		t.Fatalf("Catalog.Info() error = %v", err)
	}
	if item == nil {
		t.Fatal("Catalog.Info() returned nil")
	}
	if item.Source == nil {
		t.Fatal("expected source metadata from deterministic semver-equivalent match")
	}
	if item.Source.Tarball != "https://registry.acme.dev/@acme/choysum-auth/-/choysum-auth-1.2.3-spaced.tgz" {
		t.Fatalf("source tarball = %q, want deterministic spaced-key tarball", item.Source.Tarball)
	}
	if item.Source.Integrity != "sha512-auth-v123-spaced" {
		t.Fatalf("source integrity = %q, want %q", item.Source.Integrity, "sha512-auth-v123-spaced")
	}
}

func TestCatalogInfoFromStaticIndex_ExposesVersionCLIRanges(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			"auth": map[string]any{
				"moduleId":      "auth",
				"latestVersion": "v1.2.3",
				"package":       "@acme/choysum-auth",
				"versions": map[string]any{
					"v1.0.0": map[string]any{
						"choysum": map[string]any{"cli": ">=0.0.0-0 <0.0.0"},
					},
					"1.2.3": map[string]any{
						"choysum": map[string]any{"cli": ">=0.0.0-0 <0.0.0"},
					},
				},
			},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	item, err := catalog.Info(context.Background(), server.URL+"/v1/index.json", "auth")
	if err != nil {
		t.Fatalf("Catalog.Info() error = %v", err)
	}
	if item == nil {
		t.Fatal("Catalog.Info() returned nil")
	}
	if len(item.VersionCLIRanges) != 2 {
		t.Fatalf("versionCLIRanges len = %d, want 2", len(item.VersionCLIRanges))
	}
	if got, ok := item.CLIRangeForVersion("v1.0.0"); !ok || got != ">=0.0.0-0 <0.0.0" {
		t.Fatalf("CLIRangeForVersion(v1.0.0) = (%q,%v), want (>=0.0.0-0 <0.0.0,true)", got, ok)
	}
	if got, ok := item.CLIRangeForVersion("v1.2.3"); !ok || got != ">=0.0.0-0 <0.0.0" {
		t.Fatalf("CLIRangeForVersion(v1.2.3) = (%q,%v), want (>=0.0.0-0 <0.0.0,true)", got, ok)
	}
	if got, ok := item.LatestCLIRange(); !ok || got != ">=0.0.0-0 <0.0.0" {
		t.Fatalf("LatestCLIRange() = (%q,%v), want (>=0.0.0-0 <0.0.0,true)", got, ok)
	}
}

func TestCatalogModuleCLIRangeForVersion_DeterministicFallbackOrder(t *testing.T) {
	t.Parallel()

	module := CatalogModule{
		VersionCLIRanges: map[string]string{
			"1.2.3":   ">=0.0.0-0 <0.0.0",
			"v1.2.3 ": ">=1.0.0 <2.0.0",
		},
	}

	for i := 0; i < 200; i++ {
		got, ok := module.CLIRangeForVersion("v1.2.3")
		if !ok {
			t.Fatalf("CLIRangeForVersion(v1.2.3) = (%q,%v), want non-empty deterministic match", got, ok)
		}
		if got != ">=0.0.0-0 <0.0.0" {
			t.Fatalf("CLIRangeForVersion(v1.2.3) = %q, want deterministic sorted-key result >=0.0.0-0 <0.0.0", got)
		}
	}
}

func TestCatalogModuleCLIRangeForVersion_EdgeCases(t *testing.T) {
	t.Parallel()

	emptyModule := CatalogModule{}
	if got, ok := emptyModule.CLIRangeForVersion(""); ok || got != "" {
		t.Fatalf("CLIRangeForVersion(empty version) = (%q,%v), want (\"\",false)", got, ok)
	}
	if got, ok := emptyModule.CLIRangeForVersion("v1.0.0"); ok || got != "" {
		t.Fatalf("CLIRangeForVersion(no ranges) = (%q,%v), want (\"\",false)", got, ok)
	}

	moduleWithEmptyDirectRange := CatalogModule{
		VersionCLIRanges: map[string]string{
			"v1.0.0": "   ",
		},
	}
	if got, ok := moduleWithEmptyDirectRange.CLIRangeForVersion("v1.0.0"); ok || got != "" {
		t.Fatalf("CLIRangeForVersion(empty direct range) = (%q,%v), want (\"\",false)", got, ok)
	}

	nonSemVerTargetModule := CatalogModule{
		VersionCLIRanges: map[string]string{
			"v1.0.0": ">=1.0.0 <2.0.0",
		},
	}
	if got, ok := nonSemVerTargetModule.CLIRangeForVersion("snapshot"); ok || got != "" {
		t.Fatalf("CLIRangeForVersion(non-semver mismatch) = (%q,%v), want (\"\",false)", got, ok)
	}

	if got, ok := (CatalogModule{LatestVersion: "v1.0.0"}).LatestCLIRange(); ok || got != "" {
		t.Fatalf("LatestCLIRange(no ranges) = (%q,%v), want (\"\",false)", got, ok)
	}
}

func TestCatalogInfoFromStaticIndex_SortsVersionsSemantically(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			"auth": map[string]any{
				"moduleId": "auth",
				"package":  "@acme/choysum-auth",
				"versions": map[string]any{
					"v10.0.0": map[string]any{},
					"v2.0.0":  map[string]any{},
				},
			},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	item, err := catalog.Info(context.Background(), server.URL+"/v1/index.json", "auth")
	if err != nil {
		t.Fatalf("Catalog.Info() error = %v", err)
	}
	if item == nil {
		t.Fatal("Catalog.Info() returned nil")
	}
	if len(item.Versions) != 2 || item.Versions[0] != "v2.0.0" || item.Versions[1] != "v10.0.0" {
		t.Fatalf("semantic versions order = %#v, want [v2.0.0 v10.0.0]", item.Versions)
	}
	if item.LatestVersion != "v10.0.0" {
		t.Fatalf("latestVersion = %q, want %q", item.LatestVersion, "v10.0.0")
	}
}

func TestCatalogBuildAndHelperBranchCoverage(t *testing.T) {
	t.Parallel()

	item := buildCatalogModule("", catalogIndexModule{
		Name:          " auth ",
		LatestVersion: "",
		Package:       "",
		Versions: map[string]catalogIndexEntry{
			"v1.1.0": {
				Source: &CatalogSource{Package: "@acme/choysum-auth"},
			},
		},
	})
	if item.Name != "auth" {
		t.Fatalf("buildCatalogModule() name = %q, want %q", item.Name, "auth")
	}
	if item.LatestVersion != "v1.1.0" {
		t.Fatalf("buildCatalogModule() latestVersion = %q, want %q", item.LatestVersion, "v1.1.0")
	}
	if item.NPMPackage != "@acme/choysum-auth" {
		t.Fatalf("buildCatalogModule() npmPackage = %q, want %q", item.NPMPackage, "@acme/choysum-auth")
	}

	merged := &CatalogSource{}
	mergeCatalogSource(merged, &CatalogSource{
		Type:      " npm ",
		Registry:  " https://registry.acme.dev ",
		Package:   " @acme/choysum-auth ",
		Version:   " v1.1.0 ",
		Tarball:   " https://registry.acme.dev/auth.tgz ",
		Integrity: " sha512-auth ",
	})
	if merged.Type != "npm" || merged.Registry != "https://registry.acme.dev" || merged.Package != "@acme/choysum-auth" || merged.Version != "v1.1.0" || merged.Tarball != "https://registry.acme.dev/auth.tgz" || merged.Integrity != "sha512-auth" {
		t.Fatalf("mergeCatalogSource() unexpected merged source: %#v", merged)
	}

	if got := pickLatestVersion(nil); got != "" {
		t.Fatalf("pickLatestVersion(nil) = %q, want empty", got)
	}
	if _, ok := normalizeSemVer(""); ok {
		t.Fatal("normalizeSemVer(empty) should fail")
	}

	normalizeCatalogModule(nil)
}

func TestCatalogFetchJSONBranchCoverage(t *testing.T) {
	t.Parallel()

	catalog := NewCatalog(nil)
	nilCtxServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"modules":{}}`))
	}))
	defer nilCtxServer.Close()
	if payload, err := catalog.fetchJSON(nil, nilCtxServer.URL); err != nil || len(payload) == 0 {
		t.Fatalf("fetchJSON(nil context) = (%q, %v), want non-empty payload", string(payload), err)
	}
	if payload, err := catalog.fetchJSON(context.TODO(), nilCtxServer.URL); err != nil || len(payload) == 0 {
		t.Fatalf("fetchJSON(context.TODO()) = (%q, %v), want non-empty payload", string(payload), err)
	}

	if _, err := catalog.fetchJSON(context.Background(), "://bad-url"); err == nil || !strings.Contains(err.Error(), "build request failed") {
		t.Fatalf("expected build request failed error, got %v", err)
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"modules":{}}`))
	}))
	defer server.Close()

	nilClientCatalog := &Catalog{client: nil}
	if payload, err := nilClientCatalog.fetchJSON(context.TODO(), server.URL); err != nil || len(payload) == 0 {
		t.Fatalf("fetchJSON(nil client) = (%q, %v), want non-empty payload", string(payload), err)
	}

	failingCatalog := NewCatalog(nil, WithCatalogHTTPClient(&http.Client{
		Transport: catalogRoundTripper(func(req *http.Request) (*http.Response, error) {
			return nil, errors.New("transport boom")
		}),
	}))
	if _, err := failingCatalog.fetchJSON(context.Background(), "https://index.acme.dev/v1/index.json"); err == nil || !strings.Contains(err.Error(), "request failed") {
		t.Fatalf("expected request failed error, got %v", err)
	}

	brokenBodyCatalog := NewCatalog(nil, WithCatalogHTTPClient(&http.Client{
		Transport: catalogRoundTripper(func(req *http.Request) (*http.Response, error) {
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body:       catalogErrorReadCloser{err: errors.New("read boom")},
			}, nil
		}),
	}))
	if _, err := brokenBodyCatalog.fetchJSON(context.Background(), "https://index.acme.dev/v1/index.json"); err == nil || !strings.Contains(err.Error(), "read response failed") {
		t.Fatalf("expected read response failed error, got %v", err)
	}
}

func TestCatalogListFromStaticIndex_FiltersAndSorts(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{
		"modules": map[string]any{
			"partner": map[string]any{
				"moduleId":      " partner ",
				"latestVersion": " v0.9.0 ",
				"description":   " partner module ",
				"package":       "@acme/choysum-partner",
				"versions": map[string]any{
					" v0.9.0 ": map[string]any{},
				},
			},
			"auth": map[string]any{
				"moduleId":      " auth ",
				"latestVersion": " v1.2.3 ",
				"description":   " auth module ",
				"package":       "@acme/choysum-auth",
				"versions": map[string]any{
					" v1.0.0 ": map[string]any{},
					" v1.2.3 ": map[string]any{},
				},
			},
		},
	})
	defer server.Close()

	catalog := NewCatalog(nil)
	items, err := catalog.List(context.Background(), server.URL+"/v1/index.json", "au")
	if err != nil {
		t.Fatalf("Catalog.List() error = %v", err)
	}
	if len(items) != 1 {
		t.Fatalf("Catalog.List() len = %d, want 1", len(items))
	}
	if items[0].Name != "auth" || items[0].LatestVersion != "v1.2.3" {
		t.Fatalf("unexpected normalized item: %#v", items[0])
	}
	if len(items[0].Versions) != 2 || items[0].Versions[0] != "v1.0.0" || items[0].Versions[1] != "v1.2.3" {
		t.Fatalf("unexpected versions: %#v", items[0].Versions)
	}
}

func TestCatalogInfoFromStaticIndex_NotFound(t *testing.T) {
	t.Parallel()

	server := startStaticIndexServer(t, map[string]any{"modules": map[string]any{"auth": map[string]any{"moduleId": "auth"}}})
	defer server.Close()

	catalog := NewCatalog(nil)
	_, err := catalog.Info(context.Background(), server.URL+"/v1/index.json", "missing")
	if err == nil || !strings.Contains(err.Error(), "not found") {
		t.Fatalf("expected not found error, got %v", err)
	}
}

func TestCatalogHelpersAndOptions(t *testing.T) {
	t.Parallel()

	customClient := &http.Client{}
	customProvider := &catalogFakeProvider{}
	catalog := NewCatalog(nil, WithCatalogHTTPClient(customClient), WithCatalogProvider(customProvider))
	if catalog.client != customClient {
		t.Fatal("expected custom HTTP client option to be applied")
	}
	if catalog.provider != customProvider {
		t.Fatal("expected custom provider option to be applied")
	}

	if got := pickLatestVersion([]string{"v1.0.0", "v2.0.0", "v1.5.0"}); got != "v2.0.0" {
		t.Fatalf("pickLatestVersion(semver) = %q, want %q", got, "v2.0.0")
	}
	if got := pickLatestVersion([]string{"alpha", "beta"}); got != "beta" {
		t.Fatalf("pickLatestVersion(non-semver fallback) = %q, want %q", got, "beta")
	}

	if normalized, ok := normalizeSemVer("1.2.3"); !ok || normalized != "v1.2.3" {
		t.Fatalf("normalizeSemVer(%q) = (%q,%v), want (v1.2.3,true)", "1.2.3", normalized, ok)
	}
	if _, ok := normalizeSemVer("invalid"); ok {
		t.Fatal("normalizeSemVer(invalid) should fail")
	}
	if _, ok := resolveCatalogVersionEntry(map[string]catalogIndexEntry{"v1.0.0": {}}, "   "); ok {
		t.Fatal("resolveCatalogVersionEntry(empty target) should not match")
	}
	if _, ok := resolveCatalogVersionEntry(map[string]catalogIndexEntry{"beta": {}}, "alpha"); ok {
		t.Fatal("resolveCatalogVersionEntry(non-semver target miss) should not match")
	}
	if _, ok := resolveCatalogVersionEntry(map[string]catalogIndexEntry{"v1.2.4": {}}, "v1.2.3"); ok {
		t.Fatal("resolveCatalogVersionEntry(semver target miss) should not match")
	}

	semverEquivalent := []string{"v1.2.3", "1.2.3"}
	sortCatalogVersions(semverEquivalent)
	if len(semverEquivalent) != 2 || semverEquivalent[0] != "1.2.3" || semverEquivalent[1] != "v1.2.3" {
		t.Fatalf("sortCatalogVersions(semver equivalent) = %#v, want [1.2.3 v1.2.3]", semverEquivalent)
	}

	mixed := []string{"v1.0.0", "alpha"}
	sortCatalogVersions(mixed)
	if len(mixed) != 2 || mixed[0] != "alpha" || mixed[1] != "v1.0.0" {
		t.Fatalf("sortCatalogVersions(mixed) = %#v, want [alpha v1.0.0]", mixed)
	}

	nonSemVer := []string{"beta", "alpha"}
	sortCatalogVersions(nonSemVer)
	if len(nonSemVer) != 2 || nonSemVer[0] != "alpha" || nonSemVer[1] != "beta" {
		t.Fatalf("sortCatalogVersions(non-semver) = %#v, want [alpha beta]", nonSemVer)
	}

	mod := &CatalogModule{
		Name:             " auth ",
		LatestVersion:    "",
		Description:      "  auth module  ",
		Versions:         []string{" v1.2.0 ", "", "v1.0.0"},
		VersionCLIRanges: map[string]string{" v1.2.0 ": "  >=0.0.0-0 <0.0.0  ", "": "ignored", "v1.0.0": ""},
		NPMPackage:       " @acme/choysum-auth ",
		Source:           &CatalogSource{},
	}
	normalizeCatalogModule(mod)
	if mod.Name != "auth" || mod.Description != "auth module" || mod.NPMPackage != "@acme/choysum-auth" {
		t.Fatalf("normalizeCatalogModule() unexpected basic normalization: %#v", mod)
	}
	if mod.LatestVersion != "v1.2.0" {
		t.Fatalf("normalizeCatalogModule() latest version = %q, want %q", mod.LatestVersion, "v1.2.0")
	}
	if len(mod.VersionCLIRanges) != 1 || mod.VersionCLIRanges["v1.2.0"] != ">=0.0.0-0 <0.0.0" {
		t.Fatalf("normalizeCatalogModule() versionCLIRanges = %#v, want one normalized entry", mod.VersionCLIRanges)
	}
	if len(mod.Versions) != 2 || mod.Versions[0] != "v1.0.0" || mod.Versions[1] != "v1.2.0" {
		t.Fatalf("normalizeCatalogModule() versions = %#v, want [v1.0.0 v1.2.0]", mod.Versions)
	}
	if mod.Source != nil {
		t.Fatalf("expected empty source to be removed, got %#v", mod.Source)
	}
	if got := (&CatalogModule{NPMPackage: "  @acme/choysum-auth  "}).ResolvedNPMPackage(); got != "@acme/choysum-auth" {
		t.Fatalf("ResolvedNPMPackage(default fallback) = %q, want %q", got, "@acme/choysum-auth")
	}

	if got := (&CatalogModule{NPMPackage: "@acme/choysum-auth"}).ResolvedNPMRegistry("  https://registry.npmjs.org  "); got != "https://registry.npmjs.org" {
		t.Fatalf("ResolvedNPMRegistry(default fallback) = %q, want %q", got, "https://registry.npmjs.org")
	}
	if got := (&CatalogModule{Source: &CatalogSource{Registry: "  https://registry.acme.dev  "}}).ResolvedNPMRegistry("https://registry.npmjs.org"); got != "https://registry.acme.dev" {
		t.Fatalf("ResolvedNPMRegistry(source override) = %q, want %q", got, "https://registry.acme.dev")
	}

	if cloneCatalogSource(nil) != nil {
		t.Fatal("cloneCatalogSource(nil) should return nil")
	}

	base := &CatalogSource{Type: "npm", Registry: "https://registry.acme.dev", Package: "@acme/base"}
	mergeCatalogSource(base, &CatalogSource{Package: "@acme/override", Integrity: "sha512-override"})
	if base.Type != "npm" || base.Registry != "https://registry.acme.dev" || base.Package != "@acme/override" || base.Integrity != "sha512-override" {
		t.Fatalf("mergeCatalogSource() unexpected merged source: %#v", base)
	}
	mergeCatalogSource(base, nil)
	mergeCatalogSource(nil, &CatalogSource{Package: "ignored"})

	normalizedItems := []CatalogModule{{Name: " auth ", LatestVersion: " v1.0.0 ", Versions: []string{" v1.0.0 "}}}
	normalizeCatalogModules(normalizedItems)
	if normalizedItems[0].Name != "auth" || normalizedItems[0].LatestVersion != "v1.0.0" || len(normalizedItems[0].Versions) != 1 || normalizedItems[0].Versions[0] != "v1.0.0" {
		t.Fatalf("normalizeCatalogModules() unexpected result: %#v", normalizedItems[0])
	}

	notFoundServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.NotFound(w, r)
	}))
	defer notFoundServer.Close()
	catalog = NewCatalog(nil)
	if _, err := catalog.fetchJSON(context.Background(), notFoundServer.URL); err == nil || !os.IsNotExist(err) {
		t.Fatalf("expected fetchJSON not found error, got %v", err)
	}

	badStatusServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "bad gateway", http.StatusBadGateway)
	}))
	defer badStatusServer.Close()
	if _, err := catalog.fetchJSON(context.Background(), badStatusServer.URL); err == nil || !strings.Contains(err.Error(), "unexpected HTTP status") {
		t.Fatalf("expected fetchJSON bad status error, got %v", err)
	}
}
