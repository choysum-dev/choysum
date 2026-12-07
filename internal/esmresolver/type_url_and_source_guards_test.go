// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestIsTypeURLBuildVersionToken(t *testing.T) {
	t.Parallel()
	cases := []struct {
		token string
		want  bool
	}{
		{"", false},
		{"v", false},
		{"v1", true},
		{"v135", true},
		{"V12", false},
		{"v12a", false},
		{"x12", false},
	}
	for _, tc := range cases {
		if got := isTypeURLBuildVersionToken(tc.token); got != tc.want {
			t.Fatalf("isTypeURLBuildVersionToken(%q)=%v want %v", tc.token, got, tc.want)
		}
	}
}

func TestShouldSkipAndIsTypeFetchSourceFile(t *testing.T) {
	t.Parallel()
	for _, name := range []string{"node_modules", "dist", "build", "coverage", "tmp", ".git", ".choysum", ".turbo", ".vite", ".cache"} {
		if !shouldSkipTypeFetchSourceDir(name) {
			t.Fatalf("%q must be skipped", name)
		}
	}
	if shouldSkipTypeFetchSourceDir("src") {
		t.Fatal("src must not be skipped")
	}
	if !isTypeFetchSourceFile("widget.ts") || !isTypeFetchSourceFile("Widget.TSX") || !isTypeFetchSourceFile("mod.mts") || !isTypeFetchSourceFile("legacy.cts") {
		t.Fatal("source extensions must match")
	}
	if isTypeFetchSourceFile("index.d.ts") || isTypeFetchSourceFile("shim.d.mts") || isTypeFetchSourceFile("legacy.d.cts") || isTypeFetchSourceFile("readme.md") {
		t.Fatal("declaration/non-source files must be rejected")
	}
}

func TestWithRequestSlotContext_NilAndCanceled(t *testing.T) {
	t.Parallel()
	called := false
	if err := (*typeFetchState)(nil).withRequestSlotContext(nil, func() error {
		called = true
		return nil
	}); err != nil || !called {
		t.Fatalf("nil state = called=%v err=%v", called, err)
	}

	state := newTypeFetchState(1)
	state.requestSem <- struct{}{}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := state.withRequestSlotContext(ctx, func() error {
		t.Fatal("blocked canceled acquire must not run")
		return nil
	}); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled = %v", err)
	}
	<-state.requestSem

	if err := state.withRequestSlotContext(context.Background(), func() error { return errors.New("boom") }); err == nil || err.Error() != "boom" {
		t.Fatalf("run error = %v", err)
	}
	select {
	case state.requestSem <- struct{}{}:
		<-state.requestSem
	default:
		t.Fatal("request slot was not released after callback error")
	}
}

func TestFetchTypeRecursive_CanceledAndAncestor(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, _, err := fetchTypeRecursive(ctx, http.DefaultClient, t.TempDir(), "https://example.com/pkg.d.ts", "pkg", "1.0.0", nil, nil); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled fetch = %v", err)
	}

	url := "https://example.com/types/pkg@1.0.0/index.d.ts"
	res, transitive, err := fetchTypeRecursive(context.Background(), http.DefaultClient, t.TempDir(), url, "pkg", "1.0.0", nil, map[string]bool{url: true})
	if err != nil || res != nil || transitive != nil {
		t.Fatalf("ancestor cycle = (%v,%v,%v)", res, transitive, err)
	}
}

func TestFetchTypeRecursive_NilContextUsesBackground(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		_, _ = w.Write([]byte("export declare const x: number;\n"))
	}))
	t.Cleanup(srv.Close)

	typesDir := t.TempDir()
	res, _, err := fetchTypeRecursive(nil, srv.Client(), typesDir, srv.URL+"/pkg.d.ts", "pkg", "1.0.0", nil, nil)
	if err != nil {
		t.Fatalf("fetchTypeRecursive(nil ctx): %v", err)
	}
	if res == nil || res.CachedPath == "" {
		t.Fatalf("expected cached result, got %#v", res)
	}
	if _, err := os.Stat(res.CachedPath); err != nil {
		t.Fatalf("cache file missing: %v", err)
	}
}

func TestCollectModuleSourceImportSpecifiers_SkipsDirs(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	src := filepath.Join(root, "src")
	if err := os.MkdirAll(filepath.Join(root, "node_modules", "vue"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "node_modules", "vue", "index.ts"), []byte(`import "lodash"`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(src, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "app.ts"), []byte("import 'vue'\nexport {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "shim.d.ts"), []byte("import 'ignored'"), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := collectModuleSourceImportSpecifiers(root)
	if err != nil {
		t.Fatalf("collect: %v", err)
	}
	if len(got) != 1 || got[0] != "vue" {
		t.Fatalf("got %#v", got)
	}
}

func TestFetchTypeRecursive_EmptyTypesDir(t *testing.T) {
	t.Parallel()
	if _, _, err := fetchTypeRecursive(context.Background(), http.DefaultClient, "", "https://example.com/pkg.d.ts", "pkg", "1.0.0", nil, nil); err == nil || err.Error() != "types dir is empty" {
		t.Fatalf("empty typesDir = %v", err)
	}
}

func TestFetchTypeRecursiveWithRetry_CanceledAndSuccess(t *testing.T) {
	t.Parallel()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := fetchTypeRecursiveWithRetry(ctx, http.DefaultClient, t.TempDir(), "https://example.com/pkg.d.ts", "pkg", nil, nil, 0); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled retry = %v", err)
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		_, _ = w.Write([]byte("export declare const ok: true;\n"))
	}))
	t.Cleanup(srv.Close)

	typesDir := t.TempDir()
	results, err := fetchTypeRecursiveWithRetry(context.Background(), srv.Client(), typesDir, srv.URL+"/ok.d.ts", "ok", nil, nil, 2)
	if err != nil {
		t.Fatalf("retry success: %v", err)
	}
	if len(results) != 1 {
		t.Fatalf("expected one cached result, got %#v", results)
	}
	if results[0].Package != "ok" || results[0].CachedPath == "" {
		t.Fatalf("unexpected result %#v", results[0])
	}
	if _, err := os.Stat(results[0].CachedPath); err != nil {
		t.Fatalf("cache file missing: %v", err)
	}
}

func TestEsmTypeURLBarePackage_BuildVersionPrefix(t *testing.T) {
	t.Parallel()
	if got := esmTypeURLBarePackage("https://esm.sh/v135/lodash@4.17.21/index.d.ts"); got != "lodash" {
		t.Fatalf("build-prefixed url = %q", got)
	}
	if got := esmTypeURLBarePackage("https://esm.sh/v135/@vue/runtime-core@3.5.0/index.d.ts"); got != "@vue/runtime-core" {
		t.Fatalf("scoped build-prefixed url = %q", got)
	}
	if got := bridgedBareSpecifierForTypeURL("https://esm.sh/v135/vue@3.5.0/index.d.ts"); got != "vue" {
		t.Fatalf("bridged build-prefixed vue = %q", got)
	}
}
