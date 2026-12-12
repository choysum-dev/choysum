// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCodeCacheDir_FallbackWhenDefaultPathsUnavailable(t *testing.T) {
	t.Setenv("HOME", "")
	r := New()
	got := r.codeCacheDir()
	want := filepath.Join("pkg", "esm")
	if got != want {
		t.Fatalf("codeCacheDir() = %q, want %q", got, want)
	}
}

func TestReadCache_AcceptsContentWithoutIntegrityMetadata(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	r := newTestResolver(dir)
	cacheKey := sha256Hex("https://esm.sh/no-integrity@1.0.0")
	cacheFile := filepath.Join(r.codeCacheDir(), cacheKey[:2], cacheKey[2:])
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}
	content := "export const noIntegrity = true;"
	if err := os.WriteFile(cacheFile, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}

	got, ok := r.readCache(cacheFile)
	if !ok || got != content {
		t.Fatalf("readCache without integrity = (%q, %v)", got, ok)
	}
}

func TestDownload_ResponseTooLarge(t *testing.T) {
	t.Parallel()
	limit := int(maxResolverDownloadBytes)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(make([]byte, limit+2))
	}))
	t.Cleanup(srv.Close)

	r := newTestResolver(t.TempDir())
	r.client = srv.Client()
	_, err := r.download(srv.URL + "/big.js")
	if err == nil || !strings.Contains(err.Error(), "response too large") {
		t.Fatalf("download too large err = %v", err)
	}
}

func TestDownload_ReadBodyError(t *testing.T) {
	t.Parallel()
	r := newTestResolver(t.TempDir())
	r.client = &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(errReader{}),
			Header:     make(http.Header),
		}, nil
	})}
	_, err := r.download("https://example.test/read-error.js")
	if err == nil || !strings.Contains(err.Error(), "read body") {
		t.Fatalf("read body err = %v", err)
	}
}

type errReader struct{}

func (errReader) Read([]byte) (int, error) { return 0, fmt.Errorf("simulated read failure") }

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestWriteCache_CreateTempFailsInReadOnlyCacheDir(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("root bypasses permission checks")
	}

	dir := t.TempDir()
	r := newTestResolver(dir)
	cacheKey := sha256Hex("https://esm.sh/readonly-cache-dir@1.0.0")
	cacheFile := filepath.Join(r.codeCacheDir(), cacheKey[:2], cacheKey[2:])
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(filepath.Dir(cacheFile), 0o555); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(filepath.Dir(cacheFile), 0o755) })

	err := r.writeCache(cacheFile, []byte("blocked"))
	if err == nil {
		t.Fatal("expected writeCache error in read-only cache dir")
	}
}

func TestWriteCache_MkdirAllFailsForInvalidBase(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	base := filepath.Join(dir, "not-a-dir")
	if err := os.WriteFile(base, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	r := newTestResolver(dir)
	cacheFile := filepath.Join(base, "cache", "leaf")
	err := r.writeCache(cacheFile, []byte("data"))
	if err == nil {
		t.Fatal("expected mkdir failure under invalid cache base path")
	}
}

func TestIsLocalFilesystemPath_VolumeAndParseGuards(t *testing.T) {
	t.Parallel()
	if vol := filepath.VolumeName("/tmp/x"); vol != "" {
		if !isLocalFilesystemPath(filepath.Join(vol, "Users", "x")) {
			t.Fatalf("volume path must be local: vol=%q", vol)
		}
	}
	if isLocalFilesystemPath("http://example.com/Users/x") {
		t.Fatal("URL must not be a local path")
	}
	if isFragmentOnly("http://x#only") {
		t.Fatal("url with host must not be fragment-only")
	}
	if !isFragmentOnly("#a#b") {
		t.Fatal("hash-containing fragment token should be accepted")
	}
}

func TestDownload_NonOKIncludesBodySnippet(t *testing.T) {
	t.Parallel()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusTeapot)
		_, _ = io.WriteString(w, "short-body")
	}))
	t.Cleanup(srv.Close)

	r := newTestResolver(t.TempDir())
	r.client = srv.Client()
	_, err := r.download(srv.URL)
	if err == nil || !strings.Contains(err.Error(), "418") || !strings.Contains(err.Error(), "short-body") {
		t.Fatalf("download status err = %v", err)
	}
}

func TestDownload_InvalidRequestURL(t *testing.T) {
	t.Parallel()
	r := newTestResolver(t.TempDir())
	_, err := r.download("://not-a-valid-url")
	if err == nil || !strings.Contains(err.Error(), "create request") {
		t.Fatalf("invalid url err = %v", err)
	}
}

func TestResolver_DownloadWithRetry_StopsOn4xx(t *testing.T) {
	t.Parallel()
	attempts := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		attempts++
		http.Error(w, "nope", http.StatusNotFound)
	}))
	t.Cleanup(srv.Close)

	r := newTestResolver(t.TempDir())
	r.client = srv.Client()
	_, err := r.downloadWithRetry(srv.URL)
	if err == nil {
		t.Fatal("expected 404 error")
	}
	if attempts != 1 {
		t.Fatalf("4xx should not be retried, attempts=%d", attempts)
	}
}
