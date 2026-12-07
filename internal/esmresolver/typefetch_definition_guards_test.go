// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestFetchTypeDefinitionWithState_DiscoversAndCachesTypes(t *testing.T) {
	t.Parallel()
	typesBody := "export declare const typed: true;\n"
	typesURL := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodHead:
			w.Header().Set("x-typescript-types", typesURL)
			w.WriteHeader(http.StatusOK)
		default:
			fmt.Fprint(w, typesBody)
		}
	}))
	typesURL = srv.URL + "/pkg@1.0.0/index.d.ts"
	t.Cleanup(srv.Close)

	typesDir := t.TempDir()
	main, transitive, err := fetchTypeDefinitionWithState(context.Background(), srv.Client(), srv.URL, typesDir, "pkg", "1.0.0", nil)
	if err != nil {
		t.Fatalf("fetchTypeDefinitionWithState: %v", err)
	}
	if main == nil || main.CachedPath == "" || main.FromCache {
		t.Fatalf("main result = %#v", main)
	}
	data, err := os.ReadFile(main.CachedPath)
	if err != nil || string(data) != typesBody {
		t.Fatalf("cached body = %q err=%v", data, err)
	}
	if transitive != nil && len(transitive) > 0 {
		t.Fatalf("expected no transitive for leaf d.ts, got %#v", transitive)
	}

	cached, cachedTransitive, err := fetchTypeDefinitionWithState(context.Background(), srv.Client(), srv.URL, typesDir, "pkg", "1.0.0", nil)
	if err != nil {
		t.Fatalf("cached fetch: %v", err)
	}
	if cached == nil || !cached.FromCache || len(cachedTransitive) != 0 {
		t.Fatalf("cached result = %#v transitive=%#v", cached, cachedTransitive)
	}
}

func TestFetchTypeDefinitionWithState_NilContextAndClientDefaults(t *testing.T) {
	t.Parallel()
	tinyURL := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead {
			w.Header().Set("x-typescript-types", tinyURL)
			w.WriteHeader(http.StatusOK)
			return
		}
		fmt.Fprint(w, "export {};\n")
	}))
	tinyURL = srv.URL + "/tiny@0.0.1/index.d.ts"
	t.Cleanup(srv.Close)

	typesDir := t.TempDir()
	if _, _, err := fetchTypeDefinitionWithState(nil, nil, srv.URL, typesDir, "tiny", "0.0.1", nil); err != nil {
		t.Fatalf("nil ctx/client fetch: %v", err)
	}
}

func TestFetchTypesForModuleWithStateAndStats_FetchesDependency(t *testing.T) {
	t.Parallel()
	typesBody := "export declare const dep: number;\n"
	discover := ""
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodHead:
			w.Header().Set("x-typescript-types", discover)
			w.WriteHeader(http.StatusOK)
		default:
			fmt.Fprint(w, typesBody)
		}
	}))
	t.Cleanup(srv.Close)
	discover = srv.URL + "/dep@1.2.3/index.d.ts"

	dir := t.TempDir()
	moduleDir := filepath.Join(dir, "svc")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatal(err)
	}
	pkg := &PackageJSON{Dependencies: map[string]string{"dep": "1.2.3"}}
	raw, err := json.Marshal(pkg)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(moduleDir, "package.json"), raw, 0o644); err != nil {
		t.Fatal(err)
	}

	results, stats, err := fetchTypesForModuleWithStateAndStats(context.Background(), srv.Client(), srv.URL, filepath.Join(dir, "types"), moduleDir, nil)
	if err != nil {
		t.Fatalf("module fetch: %v", err)
	}
	if stats.DirectTargets != 1 || stats.DirectFetched != 1 || len(results) == 0 {
		t.Fatalf("stats=%+v results=%#v", stats, results)
	}
}

func TestFetchTypeDefinitionWithState_HeadFailure(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "missing", http.StatusNotFound)
	}))
	t.Cleanup(srv.Close)

	_, _, err := fetchTypeDefinitionWithState(context.Background(), srv.Client(), srv.URL, t.TempDir(), "pkg", "1.0.0", nil)
	if err == nil || !strings.Contains(err.Error(), "http 404") {
		t.Fatalf("head failure err = %v", err)
	}
}

func TestNormalizeBridgeCachedTypeFile_EscapesTypesDir(t *testing.T) {
	t.Parallel()
	typesDir := t.TempDir()
	outside := filepath.Join(t.TempDir(), "other", "escape.d.ts")
	if err := normalizeBridgeCachedTypeFile(typesDir, outside, map[string]bool{}); err != nil {
		t.Fatalf("outside path should be ignored: %v", err)
	}
}

func TestNormalizeBridgeCachedTypeFile_ReadErrorPropagates(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses permission checks")
	}
	typesDir := t.TempDir()
	cacheFile := filepath.Join(typesDir, "locked.d.ts")
	if err := os.WriteFile(cacheFile, []byte("declare module 'vue' {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(cacheFile, 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(cacheFile, 0o644) })

	err := normalizeBridgeCachedTypeFile(typesDir, cacheFile, map[string]bool{})
	if err == nil {
		t.Fatal("expected read permission error")
	}
}

func TestTsconfigPathMappingEquals_AcceptsInterfaceSlice(t *testing.T) {
	t.Parallel()
	existing := []interface{}{"./types/vue.d.ts", "extra"}
	want := []string{"./types/vue.d.ts"}
	if tsconfigPathMappingEquals(existing, want) {
		t.Fatal("length mismatch must not match")
	}
	if !tsconfigPathMappingEquals([]interface{}{"./a.d.ts"}, []string{"./a.d.ts"}) {
		t.Fatal("interface slice mapping should match string slice")
	}
}

func TestUpdateTsconfigPaths_FilepathRelFailureSkipsMapping(t *testing.T) {
	// Not parallel: overrides package-level filepathRel.
	dir := t.TempDir()
	tsconfigPath := filepath.Join(dir, "tsconfig.json")
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{"paths":{}}}`), 0o644); err != nil {
		t.Fatal(err)
	}

	oldRel := filepathRel
	t.Cleanup(func() { filepathRel = oldRel })
	filepathRel = func(string, string) (string, error) { return "", errors.New("rel boom") }

	results := []TypeFetchResult{{Package: "vue", Version: "3.5.0", CachedPath: filepath.Join(dir, "types", "vue.d.ts")}}
	if err := UpdateTsconfigPaths(tsconfigPath, results); err != nil {
		t.Fatalf("UpdateTsconfigPaths rel failure: %v", err)
	}
	raw, err := os.ReadFile(tsconfigPath)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), `"vue"`) {
		t.Fatalf("expected rel-failed mapping to be skipped, got %q", raw)
	}
}
