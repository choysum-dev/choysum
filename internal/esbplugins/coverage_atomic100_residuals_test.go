// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esbplugins

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestNormalizePath_BreaksWhenAncestorSymlinkResolutionStallsAtRoot(t *testing.T) {
	old := evalSymlinksFn
	t.Cleanup(func() { evalSymlinksFn = old })
	evalSymlinksFn = func(path string) (string, error) {
		return "", errors.New("eval blocked")
	}

	path := filepath.Join(string(os.PathSeparator), "blocked", "leaf.ts")
	got := NormalizePath(path)
	abs, err := filepath.Abs(path)
	if err != nil {
		t.Fatal(err)
	}
	if got != filepath.Clean(abs) {
		t.Fatalf("NormalizePath(blocked) = %q, want %q", got, filepath.Clean(abs))
	}
}

func TestNormalizeModuleSpecPath_Blank(t *testing.T) {
	t.Parallel()

	if got := NormalizeModuleSpecPath("   "); got != "" {
		t.Fatalf("NormalizeModuleSpecPath(blank) = %q", got)
	}
}

func TestPathWithinRoot_FilepathRelError(t *testing.T) {
	old := filepathRelFn
	t.Cleanup(func() { filepathRelFn = old })
	filepathRelFn = func(string, string) (string, error) { return "", errors.New("rel blocked") }

	root := filepath.Join(t.TempDir(), "module")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	inside := filepath.Join(root, "x.ts")
	if PathWithinRoot(inside, root) {
		t.Fatal("expected false when filepath.Rel fails")
	}
}

func TestRebuildNormalizedTsExports_SkipsKeysThatNormalizeToEmpty(t *testing.T) {
	t.Parallel()

	plugin := &BasePlugin{
		TsExports: map[string]map[string]*parser.Export{
			"   ":   {"X": {}},
			"ok.ts": {"Y": {}},
		},
	}
	plugin.rebuildNormalizedTsExports()
	norm := plugin.normalizedTsExports()
	if _, ok := norm["ok"]; !ok || norm["ok"]["Y"] == nil {
		t.Fatalf("normalized map = %#v", norm)
	}
	if len(norm) != 1 {
		t.Fatalf("expected only ok.ts entry, got %#v", norm)
	}
}

func TestResolveTsExports_NormalizedSpecEmpty(t *testing.T) {
	old := normalizeModuleSpecPathFn
	t.Cleanup(func() { normalizeModuleSpecPathFn = old })
	normalizeModuleSpecPathFn = func(string) string { return "" }

	plugin := &BasePlugin{TsExports: map[string]map[string]*parser.Export{}}
	if got := plugin.resolveTsExports("ui/box"); got != nil {
		t.Fatalf("resolveTsExports = %#v, want nil", got)
	}
}

func TestFindModuleSpecAndReferenceIdent_WildcardTargetsMiss(t *testing.T) {
	t.Parallel()

	plugin := &BasePlugin{
		TsExports: map[string]map[string]*parser.Export{
			"ui/index": {
				"*": {Wildcard: []*parser.Export{{ModuleSpecPath: "ui/empty"}}},
			},
			"ui/empty": {},
		},
	}
	mod, ident := plugin.FindModuleSpecAndReferenceIdent("ui/index", "Missing")
	if mod != "" || ident != "" {
		t.Fatalf("got %q %q, want empty", mod, ident)
	}
}
