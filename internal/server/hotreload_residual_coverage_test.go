// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"os"
	"path/filepath"
	"strings"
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

	wantExisting, err := filepath.EvalSymlinks(existing)
	if err != nil {
		t.Fatalf("eval existing: %v", err)
	}
	resolved, err := resolveWatchPath(existing)
	if err != nil {
		t.Fatalf("resolve existing: %v", err)
	}
	if resolved != wantExisting {
		t.Fatalf("resolve existing = %q, want %q", resolved, wantExisting)
	}
	if got := canonicalWatchPath(existing); got != wantExisting {
		t.Fatalf("canonical existing = %q, want %q", got, wantExisting)
	}

	missing := filepath.Join(existing, "missing", "file.go")
	wantMissing := filepath.Join(wantExisting, "missing", "file.go")
	resolvedMissing, err := resolveWatchPath(missing)
	if err != nil {
		t.Fatalf("resolve missing under existing parent: %v", err)
	}
	if resolvedMissing != wantMissing {
		t.Fatalf("resolve missing = %q, want %q", resolvedMissing, wantMissing)
	}
	if got := canonicalWatchPath(missing); got != wantMissing {
		t.Fatalf("canonical missing = %q, want %q", got, wantMissing)
	}

	// Empty input Abs-resolves to the process cwd (no panic).
	wantEmpty, err := filepath.Abs("")
	if err != nil {
		t.Fatalf("abs empty: %v", err)
	}
	if wantEmpty, err = filepath.EvalSymlinks(wantEmpty); err != nil {
		t.Fatalf("eval empty: %v", err)
	}
	if got := canonicalWatchPath(""); got != wantEmpty {
		t.Fatalf("canonical empty = %q, want %q", got, wantEmpty)
	}
}

func TestCanonicalWatchPathResolveErrorFallback(t *testing.T) {
	t.Parallel()

	// Component longer than NAME_MAX makes EvalSymlinks fail with a
	// non-IsNotExist error; canonicalWatchPath then returns the input path.
	input := "/" + strings.Repeat("a", 4096)
	if _, err := resolveWatchPath(input); err == nil {
		t.Skip("filesystem accepted overlong component; cannot exercise fallback")
	}
	if got := canonicalWatchPath(input); got != input {
		t.Fatalf("canonical fallback = %q, want %q", got, input)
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
