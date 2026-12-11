// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestDownloadTypeContent_ReadAndSizeGuards(t *testing.T) {
	t.Parallel()
	state := newTypeFetchState(1)

	t.Run("read error", func(t *testing.T) {
		client := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(errReader{}),
				Header:     make(http.Header),
			}, nil
		})}
		_, err := downloadTypeContent(context.Background(), client, "https://example.test/types.d.ts", state)
		if err == nil || !strings.Contains(err.Error(), "read types body") {
			t.Fatalf("read error = %v", err)
		}
	})

	t.Run("too large", func(t *testing.T) {
		limit := int(maxTypeFetchDownloadBytes)
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write(make([]byte, limit+2))
		}))
		t.Cleanup(srv.Close)
		_, err := downloadTypeContent(context.Background(), srv.Client(), srv.URL+"/big.d.ts", state)
		if err == nil || !strings.Contains(err.Error(), "exceeds") {
			t.Fatalf("size error = %v", err)
		}
	})

	t.Run("invalid url", func(t *testing.T) {
		_, err := downloadTypeContent(nil, http.DefaultClient, "://bad", state)
		if err == nil || !strings.Contains(err.Error(), "create download request") {
			t.Fatalf("invalid url error = %v", err)
		}
	})
}

func TestFetchTypeRecursive_DownloadsRelativeImport(t *testing.T) {
	t.Parallel()
	mainBody := "import type { Child } from './child.d.ts';\nexport type Main = Child;\n"
	childBody := "export type Child = string;\n"
	mainURL := ""
	var childFetched bool
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/main.d.ts":
			fmt.Fprint(w, mainBody)
		case "/child.d.ts":
			childFetched = true
			fmt.Fprint(w, childBody)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	mainURL = srv.URL + "/main.d.ts"

	typesDir := t.TempDir()
	results, transitive, err := fetchTypeRecursive(context.Background(), srv.Client(), typesDir, mainURL, "pkg", "1.0.0", newTypeFetchState(2), nil)
	if err != nil {
		t.Fatalf("fetchTypeRecursive: %v", err)
	}
	if results == nil || results.CachedPath == "" {
		t.Fatal("expected cached main result")
	}
	if len(transitive) == 0 {
		t.Fatal("expected transitive child fetch")
	}
	if !childFetched {
		t.Fatal("expected relative import to fetch child.d.ts from server")
	}
}
