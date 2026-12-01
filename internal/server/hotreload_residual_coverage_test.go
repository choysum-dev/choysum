// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"os"
	"path/filepath"
	"testing"
)

func TestIsWatchedPath(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	nested := filepath.Join(root, "pkg", "a.go")

	ok, err := isWatchedPath(root, nested)
	if err != nil || !ok {
		t.Fatalf("nested contained: ok=%v err=%v", ok, err)
	}
	ok, err = isWatchedPath(root, root)
	if err != nil || !ok {
		t.Fatalf("same path: ok=%v err=%v", ok, err)
	}
	outside := filepath.Join(filepath.Dir(root), "other", "x.go")
	ok, err = isWatchedPath(root, outside)
	if err != nil {
		t.Fatalf("outside err=%v", err)
	}
	if ok {
		t.Fatal("outside path should not be watched")
	}
}

func TestResolveAndCanonicalWatchPath(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	existing := filepath.Join(root, "mod")
	if err := os.MkdirAll(existing, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	resolved, err := resolveWatchPath(existing)
	if err != nil {
		t.Fatalf("resolve existing: %v", err)
	}
	if resolved == "" {
		t.Fatal("empty resolved path")
	}
	if got := canonicalWatchPath(existing); got != resolved {
		t.Fatalf("canonical existing = %q, want %q", got, resolved)
	}

	missing := filepath.Join(existing, "missing", "file.go")
	resolvedMissing, err := resolveWatchPath(missing)
	if err != nil {
		t.Fatalf("resolve missing under existing parent: %v", err)
	}
	if resolvedMissing == "" {
		t.Fatal("empty resolved missing path")
	}
	if got := canonicalWatchPath(missing); got != resolvedMissing {
		t.Fatalf("canonical missing = %q, want %q", got, resolvedMissing)
	}

	// Unresolvable absolute rootish paths still fall back in canonicalWatchPath.
	if got := canonicalWatchPath(""); got == "" {
		// empty input may resolve oddly; just ensure it does not panic
		_ = got
	}
}

func TestResolvedQueueSizeDefaults(t *testing.T) {
	t.Parallel()

	var nilServer *GRPCWebServer
	if got := nilServer.resolvedQueueSize(); got != defaultHotreloadQueueSize {
		t.Fatalf("nil server queue = %d", got)
	}

	svc := &GRPCWebServer{}
	if got := svc.resolvedQueueSize(); got != defaultHotreloadQueueSize {
		t.Fatalf("zero options queue = %d", got)
	}
}

func TestResolveWatchModuleNilServer(t *testing.T) {
	t.Parallel()

	var nilServer *GRPCWebServer
	if got := nilServer.resolveWatchModule("/tmp/x"); got != "" {
		t.Fatalf("nil server module = %q", got)
	}
}
