// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"bytes"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/evanw/esbuild/pkg/api"
)

func wireResolverPluginCallbacks(t *testing.T, r *Resolver) (
	onResolve func(api.OnResolveArgs) (api.OnResolveResult, error),
	onLoad func(api.OnLoadArgs) (api.OnLoadResult, error),
	onEnd func(*api.BuildResult) (api.OnEndResult, error),
) {
	t.Helper()
	r.Plugin().Setup(api.PluginBuild{
		InitialOptions: &api.BuildOptions{},
		OnStart:        func(func() (api.OnStartResult, error)) {},
		OnEnd: func(cb func(*api.BuildResult) (api.OnEndResult, error)) {
			onEnd = cb
		},
		OnResolve: func(_ api.OnResolveOptions, cb func(api.OnResolveArgs) (api.OnResolveResult, error)) {
			onResolve = cb
		},
		OnLoad: func(_ api.OnLoadOptions, cb func(api.OnLoadArgs) (api.OnLoadResult, error)) {
			onLoad = cb
		},
		OnDispose: func(func()) {},
		Resolve:   func(string, api.ResolveOptions) api.ResolveResult { return api.ResolveResult{} },
	})
	if onResolve == nil || onLoad == nil || onEnd == nil {
		t.Fatal("expected resolver plugin callbacks to be wired")
	}
	return onResolve, onLoad, onEnd
}

func TestPlugin_UpstreamInternalSingleSlashIsIgnored(t *testing.T) {
	t.Parallel()
	r := New()
	onResolve, _, _ := wireResolverPluginCallbacks(t, r)
	res, err := onResolve(api.OnResolveArgs{Path: "/"})
	if err != nil {
		t.Fatalf("onResolve: %v", err)
	}
	if res.Path != "" || res.Namespace != "" {
		t.Fatalf("single slash path = %+v, want empty", res)
	}
}

func TestPlugin_IsBareImportGuardsReturnEmpty(t *testing.T) {
	t.Parallel()
	r := New()
	onResolve, _, _ := wireResolverPluginCallbacks(t, r)

	for _, path := range []string{"@/components/x", "data:text/javascript,1", "#frag-only"} {
		res, err := onResolve(api.OnResolveArgs{Path: path})
		if err != nil {
			t.Fatalf("onResolve(%q): %v", path, err)
		}
		if res.Path != "" || res.Namespace != "" {
			t.Fatalf("onResolve(%q) = %+v, want empty", path, res)
		}
	}
}

func TestPlugin_OnLoadCacheHitIncrementsMetrics(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	r := New(WithCacheDir(dir), WithTarget("es2020"))
	_, onLoad, _ := wireResolverPluginCallbacks(t, r)

	url := "https://esm.sh/cached-hit@1.0.0?target=es2020"
	cacheKey := sha256Hex(url)
	cacheFile := filepath.Join(r.codeCacheDir(), cacheKey[:2], cacheKey[2:])
	if _, err := writeCacheFile(r.codeCacheDir(), cacheKey, "export const hit = 1;"); err != nil {
		t.Fatal(err)
	}
	before := r.metrics.CacheHit.Load()

	res, err := onLoad(api.OnLoadArgs{Path: url})
	if err != nil {
		t.Fatalf("onLoad cache hit: %v", err)
	}
	if res.Contents == nil || *res.Contents == "" {
		t.Fatal("expected cached contents")
	}
	if r.metrics.CacheHit.Load() != before+1 {
		t.Fatalf("cache_hit = %d, want %d", r.metrics.CacheHit.Load(), before+1)
	}
	if _, err := os.Stat(cacheFile); err != nil {
		t.Fatalf("cache file missing: %v", err)
	}
}

func TestPlugin_OnLoadOfflineMissIncrementsErrors(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	r := New(WithCacheDir(dir), WithOffline(true), WithTarget("es2020"))
	_, onLoad, _ := wireResolverPluginCallbacks(t, r)

	url := "https://esm.sh/offline-plugin@1.0.0?target=es2020"
	before := r.metrics.Errors.Load()
	_, err := onLoad(api.OnLoadArgs{Path: url})
	if err == nil {
		t.Fatal("expected offline cache miss error")
	}
	if r.metrics.Errors.Load() != before+1 {
		t.Fatalf("errors = %d, want %d", r.metrics.Errors.Load(), before+1)
	}
}

func TestPlugin_OnLoadWarnsWhenWriteCacheFails(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses permission checks")
	}

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "export const x = 1;")
	}))
	t.Cleanup(srv.Close)

	dir := t.TempDir()
	var logBuf bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	r := New(
		WithUpstream(srv.URL),
		WithCacheDir(dir),
		WithTarget("es2020"),
		WithHTTPClient(srv.Client()),
		WithLogger(logger),
		zeroRetryBackoff(),
	)
	_, onLoad, _ := wireResolverPluginCallbacks(t, r)

	cacheKey := sha256Hex(srv.URL + "/warn-write@1.0.0?target=es2020")
	cacheFile := filepath.Join(r.codeCacheDir(), cacheKey[:2], cacheKey[2:])
	if err := os.MkdirAll(cacheFile, 0o755); err != nil {
		t.Fatal(err)
	}

	url := srv.URL + "/warn-write@1.0.0?target=es2020"
	res, err := onLoad(api.OnLoadArgs{Path: url})
	if err != nil {
		t.Fatalf("onLoad: %v", err)
	}
	if res.Contents == nil || !strings.Contains(*res.Contents, "export const x") {
		t.Fatalf("expected downloaded contents despite cache write failure, got %+v", res)
	}
	out := logBuf.String()
	if !strings.Contains(out, "failed to write cache") {
		t.Fatalf("expected write-cache warning in logs, got %q", out)
	}
}

func TestPlugin_OnEndLogsDownloadedPackageDebugList(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "export const x = 1;")
	}))
	t.Cleanup(srv.Close)

	dir := t.TempDir()
	var logBuf bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	r := New(
		WithUpstream(srv.URL),
		WithCacheDir(dir),
		WithTarget("es2020"),
		WithHTTPClient(srv.Client()),
		WithLogger(logger),
		zeroRetryBackoff(),
	)
	_, onLoad, onEnd := wireResolverPluginCallbacks(t, r)

	for i := 0; i < 25; i++ {
		url := fmt.Sprintf("%s/pkg-%02d@1.0.0?target=es2020", srv.URL, i)
		if _, err := onLoad(api.OnLoadArgs{Path: url}); err != nil {
			t.Fatalf("onLoad %s: %v", url, err)
		}
	}

	if _, err := onEnd(&api.BuildResult{}); err != nil {
		t.Fatalf("onEnd: %v", err)
	}
	out := logBuf.String()
	if !strings.Contains(out, "esm resolver metrics") {
		t.Fatalf("expected metrics info log, got %q", out)
	}
	if !strings.Contains(out, "downloaded packages") || !strings.Contains(out, "packages_limit") {
		t.Fatalf("expected truncated downloaded package debug log, got %q", out)
	}
}

func TestPlugin_OnEndDebugMetricsWhenNoDownloads(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	var logBuf bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	r := New(WithCacheDir(dir), WithTarget("es2020"), WithLogger(logger))
	_, onLoad, onEnd := wireResolverPluginCallbacks(t, r)

	url := "https://esm.sh/debug-metrics@1.0.0?target=es2020"
	cacheKey := sha256Hex(url)
	if _, err := writeCacheFile(r.codeCacheDir(), cacheKey, "export const ok = 1;"); err != nil {
		t.Fatal(err)
	}
	if _, err := onLoad(api.OnLoadArgs{Path: url}); err != nil {
		t.Fatalf("onLoad cache hit: %v", err)
	}
	if _, err := onEnd(&api.BuildResult{}); err != nil {
		t.Fatalf("onEnd: %v", err)
	}
	out := logBuf.String()
	if !strings.Contains(out, "level=DEBUG") || !strings.Contains(out, "esm resolver metrics") {
		t.Fatalf("expected debug metrics log without downloads, got %q", out)
	}
}

func TestPlugin_IsUpstreamInternalPath_LocalFileStatGuards(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	local := filepath.Join(dir, "node", "fs.mjs")
	if err := os.MkdirAll(filepath.Dir(local), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(local, []byte("export default {};"), 0o644); err != nil {
		t.Fatal(err)
	}

	r := New()
	onResolve, _, _ := wireResolverPluginCallbacks(t, r)
	path := filepath.ToSlash(local)
	if !strings.HasPrefix(path, "/") {
		path = "/" + path
	}
	res, err := onResolve(api.OnResolveArgs{Path: path})
	if err != nil {
		t.Fatalf("onResolve local upstream-like path: %v", err)
	}
	if res.Path != "" || res.Namespace != "" {
		t.Fatalf("existing local /node path must not be rewritten, got %+v", res)
	}
}
