// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esbplugins

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestSameFilePath_EmptyAndMissing(t *testing.T) {
	t.Parallel()
	plugin := &BasePlugin{}
	if plugin.SameFilePath("", "/tmp/x") || plugin.SameFilePath("/tmp/x", "  ") {
		t.Fatal("empty paths must not match")
	}
	dir := t.TempDir()
	existing := filepath.Join(dir, "a.txt")
	if err := os.WriteFile(existing, []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}
	if plugin.SameFilePath(existing, filepath.Join(dir, "missing.txt")) {
		t.Fatal("missing peer must not match")
	}
}

func TestReadNormalizedTextFile_Missing(t *testing.T) {
	t.Parallel()
	plugin := &BasePlugin{}
	if _, err := plugin.ReadNormalizedTextFile(filepath.Join(t.TempDir(), "nope.txt")); err == nil {
		t.Fatal("expected read error for missing file")
	}
}

func TestResolveTsExports_NilAndEmpty(t *testing.T) {
	t.Parallel()
	var nilPlugin *BasePlugin
	if got := nilPlugin.resolveTsExports("any"); got != nil {
		t.Fatalf("nil receiver = %#v", got)
	}
	plugin := &BasePlugin{TsExports: map[string]map[string]*parser.Export{}}
	if got := plugin.resolveTsExports("   "); got != nil {
		t.Fatalf("blank moduleSpec = %#v", got)
	}
	if got := plugin.resolveTsExports("/missing/module"); got != nil {
		t.Fatalf("unknown moduleSpec = %#v", got)
	}
}

func TestNormalizedTsExports_NilReceiver(t *testing.T) {
	t.Parallel()
	var plugin *BasePlugin
	if got := plugin.normalizedTsExports(); got != nil {
		t.Fatalf("nil receiver = %#v", got)
	}
}

func TestFindModuleSpecAndReferenceIdent_MissingExports(t *testing.T) {
	t.Parallel()
	plugin := &BasePlugin{TsExports: map[string]map[string]*parser.Export{}}
	mod, ident := plugin.FindModuleSpecAndReferenceIdent("missing", "X")
	if mod != "" || ident != "" {
		t.Fatalf("got %q %q", mod, ident)
	}

	plugin.TsExports["ui/box"] = map[string]*parser.Export{
		"default": {ReferenceIdent: "Box", ModuleSpecPath: "ui/box"},
	}
	mod, ident = plugin.FindModuleSpecAndReferenceIdent("ui/box", "default")
	if mod != "ui/box" || ident != "default" {
		t.Fatalf("default export = %q %q", mod, ident)
	}
}

func TestNormalizePath_Blank(t *testing.T) {
	t.Parallel()
	if got := NormalizePath("   "); got != "" {
		t.Fatalf("NormalizePath(blank) = %q", got)
	}
}

func TestNormalizeRealPath_UnresolvedLeaf(t *testing.T) {
	t.Parallel()
	plugin := &BasePlugin{}
	// Build with raw separators so "subdir/.." survives into NormalizeRealPath
	// (filepath.Join would Clean it away before the call).
	sep := string(os.PathSeparator)
	missing := t.TempDir() + sep + "subdir" + sep + ".." + sep + "no-such-file.ts"
	got := plugin.NormalizeRealPath(missing)
	if got != filepath.Clean(missing) {
		t.Fatalf("NormalizeRealPath(missing) = %q, want cleaned path", got)
	}
}
