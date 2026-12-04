// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestInferTypeDiscoveryFallbackURL(t *testing.T) {
	t.Parallel()

	reqURL, err := url.Parse("https://esm.sh/pkg@1.0.0/index.d.ts")
	if err != nil {
		t.Fatal(err)
	}
	withTS := &http.Response{Request: &http.Request{URL: reqURL}}
	if got := inferTypeDiscoveryFallbackURL(withTS, "", "", ""); got != reqURL.String() {
		t.Fatalf("request .d.ts URL = %q, want %q", got, reqURL.String())
	}

	jsURL, err := url.Parse("https://esm.sh/pkg@1.0.0/index.js")
	if err != nil {
		t.Fatal(err)
	}
	absLoc := &http.Response{
		Request: &http.Request{URL: jsURL},
		Header:  http.Header{"Location": []string{"https://cdn.example/types/index.d.mts"}},
	}
	if got := inferTypeDiscoveryFallbackURL(absLoc, "https://esm.sh/pkg", "", ""); !strings.HasSuffix(got, "index.d.mts") {
		t.Fatalf("absolute location = %q", got)
	}

	relLoc := &http.Response{
		Request: &http.Request{URL: jsURL},
		Header:  http.Header{"Location": []string{"../types/index.d.cts"}},
	}
	gotRel := inferTypeDiscoveryFallbackURL(relLoc, "https://esm.sh/pkg@1.0.0/entry", "", "")
	if !strings.Contains(gotRel, "index.d.cts") {
		t.Fatalf("relative location = %q", gotRel)
	}

	if got := inferTypeDiscoveryFallbackURL(nil, "", "https://esm.sh/", "lodash"); got != "https://esm.sh/lodash/index.d.ts" {
		t.Fatalf("upstream fallback = %q", got)
	}
	if got := inferTypeDiscoveryFallbackURL(nil, "", "", "lodash"); got != "" {
		t.Fatalf("empty upstream = %q, want empty", got)
	}
}

func TestWriteTypeFetchProgressLine(t *testing.T) {
	t.Parallel()
	writeTypeFetchProgressLine("   ")
	writeTypeFetchProgressLine("g2 residual progress")
}

func TestWriteAtomicFile_HappyAndDestDir(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "nested", "file.d.ts")
	if err := writeAtomicFile(path, []byte("export {}\n"), 0o644); err != nil {
		t.Fatalf("writeAtomicFile: %v", err)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != "export {}\n" {
		t.Fatalf("content = %q", data)
	}

	bad := filepath.Join(dir, "as-dir")
	if err := os.Mkdir(bad, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := writeAtomicFile(bad, []byte("x"), 0o644); err == nil {
		t.Fatal("expected error when destination is a directory")
	}
}

func TestMoveExistingFileToBackup_Edges(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()

	missing := filepath.Join(dir, "missing")
	backup, has, err := moveExistingFileToBackup(missing)
	if err != nil || has || backup != "" {
		t.Fatalf("missing: backup=%q has=%v err=%v", backup, has, err)
	}

	asDir := filepath.Join(dir, "dir-dest")
	if err := os.Mkdir(asDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, _, err := moveExistingFileToBackup(asDir); err == nil || !strings.Contains(err.Error(), "directory") {
		t.Fatalf("dir dest err = %v", err)
	}

	filePath := filepath.Join(dir, "file")
	if err := os.WriteFile(filePath, []byte("payload"), 0o644); err != nil {
		t.Fatal(err)
	}
	backup, has, err = moveExistingFileToBackup(filePath)
	if err != nil || !has || backup == "" {
		t.Fatalf("file backup: backup=%q has=%v err=%v", backup, has, err)
	}
	if _, err := os.Stat(filePath); !os.IsNotExist(err) {
		t.Fatalf("original should be moved, stat=%v", err)
	}
	if data, err := os.ReadFile(backup); err != nil || string(data) != "payload" {
		t.Fatalf("backup content = %q err=%v", data, err)
	}
}

func TestRenameFileWithBackup_OverwriteExistingFile(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	tmp := filepath.Join(dir, "tmp")
	if err := os.WriteFile(dest, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(tmp, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := renameFileWithBackup(tmp, dest); err != nil {
		t.Fatalf("renameFileWithBackup: %v", err)
	}
	data, err := os.ReadFile(dest)
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != "new" {
		t.Fatalf("dest = %q, want new", data)
	}
}

func TestFindMatchingBrace_TemplateAndEscape(t *testing.T) {
	t.Parallel()
	src := "{ a: `}` + '\\'', b: \"\\\"}\", c: 1 }"
	end := findMatchingBrace(src, 0)
	if end != len(src)-1 {
		t.Fatalf("end=%d want %d", end, len(src)-1)
	}
	if findMatchingBrace("{ /* unterminated", 0) != -1 {
		t.Fatal("unterminated block comment should not match")
	}
}

func TestNormalizeBridgeCachedTypeFile_MissingAndRewrite(t *testing.T) {
	t.Parallel()
	typesDir := t.TempDir()
	missing := filepath.Join(typesDir, "missing.d.ts")
	if err := normalizeBridgeCachedTypeFile(typesDir, missing, map[string]bool{}); err != nil {
		t.Fatalf("missing file should be ignored: %v", err)
	}

	cacheFile := filepath.Join(typesDir, "pkg", "index.d.ts")
	if err := os.MkdirAll(filepath.Dir(cacheFile), 0o755); err != nil {
		t.Fatal(err)
	}
	content := "import type X from './child.d.ts';\nexport type { X };\n"
	if err := os.WriteFile(cacheFile, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	if err := normalizeBridgeCachedTypeFile(typesDir, cacheFile, seen); err != nil {
		t.Fatalf("normalizeBridgeCachedTypeFile: %v", err)
	}
	if !seen[filepath.Clean(cacheFile)] {
		t.Fatal("expected cache file marked seen")
	}
	// Second call should short-circuit on seen.
	if err := normalizeBridgeCachedTypeFile(typesDir, cacheFile, seen); err != nil {
		t.Fatalf("second normalize: %v", err)
	}
}

func TestShouldNormalizeBridgeChildCacheFile(t *testing.T) {
	t.Parallel()
	if shouldNormalizeBridgeChildCacheFile("") {
		t.Fatal("empty should be false")
	}
	if shouldNormalizeBridgeChildCacheFile("./relative.d.ts") {
		t.Fatal("relative local path should not normalize as bridge child package")
	}
}
