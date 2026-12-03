// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later
//

package esbplugins

import (
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestPathWithinRoot_RejectsEscapeAndEmpty(t *testing.T) {
	root := filepath.Join(t.TempDir(), "module")
	if err := os.MkdirAll(root, 0o755); err != nil {
		t.Fatal(err)
	}
	sibling := filepath.Join(filepath.Dir(root), "other", "file.ts")
	if PathWithinRoot(sibling, root) {
		t.Fatal("sibling path must be outside module root")
	}
	if PathWithinRoot(root, root) != true {
		t.Fatal("root should be within itself")
	}
	if PathWithinRoot("   ", root) || PathWithinRoot(root, "  ") {
		t.Fatal("empty paths must be rejected")
	}
}

func TestNormalizeRealPathAndSameFilePath(t *testing.T) {
	plugin := &BasePlugin{}
	if got := plugin.NormalizeRealPath("   "); got != "" {
		t.Fatalf("empty path = %q", got)
	}
	dir := t.TempDir()
	fileA := filepath.Join(dir, "a.txt")
	fileB := filepath.Join(dir, "b.txt")
	if err := os.WriteFile(fileA, []byte("a"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(fileB, []byte("b"), 0o644); err != nil {
		t.Fatal(err)
	}
	if plugin.SameFilePath(fileA, fileB) {
		t.Fatal("distinct files must not match")
	}
	if !plugin.SameFilePath(fileA, fileA) {
		t.Fatal("same path must match")
	}
	link := filepath.Join(dir, "link.txt")
	if err := os.Symlink(fileA, link); err != nil {
		t.Skipf("symlink: %v", err)
	}
	if !plugin.SameFilePath(fileA, link) {
		t.Fatal("symlink should resolve to same file")
	}
}

func TestReadNormalizedTextFile_CRLF(t *testing.T) {
	plugin := &BasePlugin{}
	dir := t.TempDir()
	path := filepath.Join(dir, "win.txt")
	if err := os.WriteFile(path, []byte("line1\r\nline2\r\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := plugin.ReadNormalizedTextFile(path)
	if err != nil {
		t.Fatalf("ReadNormalizedTextFile: %v", err)
	}
	if got != "line1\nline2\n" {
		t.Fatalf("CRLF normalization: %q", got)
	}
}

func TestPublishParserResultAsyncDelivery(t *testing.T) {
	plugin := &BasePlugin{ParserResultChan: make(chan *parser.ParserResult, 1)}
	pr := &parser.ParserResult{Path: "/x.ts"}
	plugin.PublishParserResult(pr)
	plugin.Wg.Wait()
	select {
	case got := <-plugin.ParserResultChan:
		if got != pr {
			t.Fatalf("got %#v", got)
		}
	case <-time.After(time.Second):
		t.Fatal("expected async publish on channel")
	}
}

func TestResolveTsExportsViaNormalizedCache(t *testing.T) {
	plugin := &BasePlugin{
		TsExports: map[string]map[string]*parser.Export{
			"/abs/modules/auth/service/index.ts": {
				"Auth": {ReferenceIdent: "Auth", ModuleSpecPath: "/abs/modules/auth/service/index"},
			},
		},
	}
	// Indirect hit through normalizedTsExports + normalizeModuleSpecPath wrapper
	_ = plugin.normalizeModuleSpecPath("/abs/modules/auth/service/index")
	exports := plugin.resolveTsExports("/abs/modules/auth/service/index.ts")
	if exports == nil || exports["Auth"] == nil {
		t.Fatalf("resolveTsExports = %#v", exports)
	}
}

func TestFindParserResultByPathLinearFallback(t *testing.T) {
	plugin := &BasePlugin{
		ParserResults: []*parser.ParserResult{{Path: "legacy.ts"}},
	}
	// Force linear scan path (no index)
	plugin.parserResultsByPath = nil
	if got := plugin.FindParserResultByPath("legacy.ts"); got == nil {
		t.Fatal("linear fallback miss")
	}
}

func TestRebuildNormalizedTsExportsSkipsEmptyKeys(t *testing.T) {
	plugin := &BasePlugin{
		TsExports: map[string]map[string]*parser.Export{
			"": {"X": {}},
			"valid.ts": {"Y": {}},
		},
		Mu: sync.RWMutex{},
	}
	plugin.rebuildNormalizedTsExports()
	norm := plugin.normalizedTsExports()
	if norm == nil {
		t.Fatal("expected normalized map")
	}
	if _, ok := norm[""]; ok {
		t.Fatal("empty key must be skipped")
	}
	if exports, ok := norm["valid"]; !ok || exports["Y"] == nil {
		t.Fatalf("expected normalized valid/Y to survive rebuild, got %#v", norm)
	}
}