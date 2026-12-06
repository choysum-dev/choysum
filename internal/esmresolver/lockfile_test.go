// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestReadLockfile_NotExist(t *testing.T) {
	t.Parallel()
	lock, err := ReadLockfile("/nonexistent/path/esm.lock")
	if err != nil {
		t.Fatalf("ReadLockfile returned error for nonexistent file: %v", err)
	}
	if lock != nil {
		t.Fatal("expected nil lockfile for nonexistent file")
	}
}

func TestReadLockfile_Valid(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "esm.lock")

	lock := &EsmLockfile{
		Version: 1,
		Packages: map[string]LockEntry{
			"kysely":         {Version: "0.27.6", Resolved: "https://esm.sh/kysely@0.27.6"},
			"@scope/pkg/sub": {Version: "1.2.3", Resolved: "https://esm.sh/@scope/pkg@1.2.3"},
		},
	}
	if err := WriteLockfile(path, lock); err != nil {
		t.Fatalf("WriteLockfile failed: %v", err)
	}

	loaded, err := ReadLockfile(path)
	if err != nil {
		t.Fatalf("ReadLockfile failed: %v", err)
	}
	if loaded == nil {
		t.Fatal("expected non-nil lockfile")
	}
	if loaded.Version != 1 {
		t.Fatalf("version = %d, want 1", loaded.Version)
	}
	if len(loaded.Packages) != 2 {
		t.Fatalf("packages len = %d, want 2", len(loaded.Packages))
	}
}

func TestReadLockfile_BadVersion(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "esm.lock")
	if err := os.WriteFile(path, []byte(`{"version":99,"packages":{}}`), 0644); err != nil {
		t.Fatal(err)
	}
	_, err := ReadLockfile(path)
	if err == nil {
		t.Fatal("expected error for unsupported version")
	}
}

func TestReadLockfile_InvalidJSON(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "esm.lock")
	if err := os.WriteFile(path, []byte(`not json`), 0644); err != nil {
		t.Fatal(err)
	}
	_, err := ReadLockfile(path)
	if err == nil {
		t.Fatal("expected error for invalid JSON")
	}
}

func TestWriteLockfile_Atomically(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "esm.lock")

	lock := &EsmLockfile{Packages: map[string]LockEntry{"a": {Version: "1.0"}}}
	if err := WriteLockfile(path, lock); err != nil {
		t.Fatalf("WriteLockfile failed: %v", err)
	}

	// Verify unique tmp files were cleaned up.
	tmpPattern := filepath.Join(filepath.Dir(path), filepath.Base(path)+".tmp-*")
	tmpMatches, err := filepath.Glob(tmpPattern)
	if err != nil {
		t.Fatalf("glob tmp files: %v", err)
	}
	if len(tmpMatches) != 0 {
		t.Fatalf("expected no leftover tmp files, found: %v", tmpMatches)
	}

	// Verify content is valid JSON.
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var parsed EsmLockfile
	if err := json.Unmarshal(data, &parsed); err != nil {
		t.Fatalf("written file is not valid JSON: %v", err)
	}
	if parsed.Version != 1 {
		t.Fatalf("version = %d, want 1", parsed.Version)
	}
}

func TestWriteLockfile_NilLock(t *testing.T) {
	t.Parallel()
	if err := WriteLockfile("/tmp/should-not-create.lock", nil); err != nil {
		t.Fatalf("WriteLockfile(nil) should be a no-op, got: %v", err)
	}
}

func TestLookupLockedSpec(t *testing.T) {
	t.Parallel()
	lock := &EsmLockfile{
		Version: 1,
		Packages: map[string]LockEntry{
			"kysely":             {Version: "0.27.6"},
			"@bufbuild/protobuf": {Version: "2.12.0"},
		},
	}

	tests := []struct {
		name string
		spec string
		want string
	}{
		{"found simple", "kysely", "kysely@0.27.6"},
		{"found scoped", "@bufbuild/protobuf", "@bufbuild/protobuf@2.12.0"},
		{"not found", "unknown-pkg", "unknown-pkg"},
		{"empty lock", "kysely", "kysely"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var l *EsmLockfile
			if tt.name != "empty lock" {
				l = lock
			}
			got := LookupLockedSpec(l, tt.spec)
			if got != tt.want {
				t.Fatalf("LookupLockedSpec(%q) = %q, want %q", tt.spec, got, tt.want)
			}
		})
	}
}

func TestLockSpecifier(t *testing.T) {
	t.Parallel()
	tests := []struct {
		spec    string
		version string
		want    string
	}{
		{"kysely", "0.27.6", "kysely@0.27.6"},
		{"@scope/pkg", "1.2.3", "@scope/pkg@1.2.3"},
		{"kysely@1.0.0", "2.0.0", "kysely@2.0.0"},         // strips existing version
		{"@scope/pkg@1.0.0", "2.0.0", "@scope/pkg@2.0.0"}, // strips existing
		{"", "1.0.0", ""},
		{"pkg", "", ""},
		{"  pkg  ", "  1.0  ", "pkg@1.0"},
	}

	for _, tt := range tests {
		got := lockSpecifier(tt.spec, tt.version)
		if got != tt.want {
			t.Fatalf("lockSpecifier(%q, %q) = %q, want %q", tt.spec, tt.version, got, tt.want)
		}
	}
}

func TestResolver_LockedSpecifier_Integration(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	lockfilePath := filepath.Join(dir, "esm.lock")

	lock := &EsmLockfile{
		Version: 1,
		Packages: map[string]LockEntry{
			"kysely": {Version: "0.27.6"},
		},
	}
	if err := WriteLockfile(lockfilePath, lock); err != nil {
		t.Fatal(err)
	}

	r := New(WithLockfile(lockfilePath))
	got, err := r.lockedSpecifier("kysely")
	if err != nil {
		t.Fatalf("lockedSpecifier returned error: %v", err)
	}
	if want := "kysely@0.27.6"; got != want {
		t.Fatalf("lockedSpecifier = %q, want %q", got, want)
	}

	// Unknown package passes through unchanged.
	got, err = r.lockedSpecifier("unknown")
	if err != nil {
		t.Fatalf("lockedSpecifier returned error: %v", err)
	}
	if want := "unknown"; got != want {
		t.Fatalf("lockedSpecifier = %q, want %q", got, want)
	}
}

// ---- WriteLockfile edge case tests ----

func TestWriteLockfile_InvalidPath(t *testing.T) {
	t.Parallel()
	err := WriteLockfile("/dev/null/should-fail/esm.lock", &EsmLockfile{
		Version:  1,
		Packages: map[string]LockEntry{"a": {Version: "1.0"}},
	})
	if err == nil {
		t.Fatal("expected error for invalid path")
	}
}

// ---- ReadLockfile edge case tests ----

func TestReadLockfile_ZeroVersion(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "esm.lock")
	if err := os.WriteFile(path, []byte(`{"version":0,"packages":{}}`), 0644); err != nil {
		t.Fatal(err)
	}
	_, err := ReadLockfile(path)
	if err == nil {
		t.Fatal("expected error for unsupported version 0")
	}
}

func TestReadLockfile_NilPackages(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "esm.lock")
	if err := os.WriteFile(path, []byte(`{"version":1}`), 0644); err != nil {
		t.Fatal(err)
	}
	lock, err := ReadLockfile(path)
	if err != nil {
		t.Fatalf("ReadLockfile should handle nil packages: %v", err)
	}
	if lock.Packages == nil {
		t.Fatal("packages should be non-nil after read")
	}
	if len(lock.Packages) != 0 {
		t.Fatalf("packages len = %d, want 0", len(lock.Packages))
	}
}

// ---- LookupLockedSpec edge case tests ----

func TestLookupLockedSpec_EmptySpec(t *testing.T) {
	t.Parallel()
	lock := &EsmLockfile{Version: 1, Packages: map[string]LockEntry{"pkg": {Version: "1.0"}}}
	got := LookupLockedSpec(lock, "")
	if got != "" {
		t.Fatalf("LookupLockedSpec with empty spec = %q, want empty", got)
	}
}

func TestLookupLockedSpec_WhitespaceOnlyVersion(t *testing.T) {
	t.Parallel()
	lock := &EsmLockfile{
		Version:  1,
		Packages: map[string]LockEntry{"pkg": {Version: "  "}},
	}
	if got := LookupLockedSpec(lock, "pkg"); got != "pkg" {
		t.Fatalf("LookupLockedSpec whitespace version = %q, want original specifier", got)
	}
}

func TestLookupLockedSpec_EmptyVersionFallsBack(t *testing.T) {
	t.Parallel()
	lock := &EsmLockfile{
		Version:  1,
		Packages: map[string]LockEntry{"pkg": {Version: ""}},
	}
	if got := LookupLockedSpec(lock, "pkg"); got != "pkg" {
		t.Fatalf("LookupLockedSpec empty version = %q, want original specifier", got)
	}
}

func TestReadLockfile_PermissionDenied(t *testing.T) {
	t.Parallel()
	if os.Geteuid() == 0 {
		t.Skip("permission bits are bypassed when running as root")
	}
	dir := t.TempDir()
	path := filepath.Join(dir, "esm.lock")
	if err := os.WriteFile(path, []byte(`{"version":1,"packages":{}}`), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(path, 0000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(path, 0644) })

	lock, err := ReadLockfile(path)
	if err == nil {
		t.Fatal("expected permission error")
	}
	if lock != nil {
		t.Fatalf("expected nil lock on read error, got %#v", lock)
	}
}

func TestWriteLockfile_NilPackagesMap(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "esm.lock")
	if err := WriteLockfile(path, &EsmLockfile{}); err != nil {
		t.Fatalf("WriteLockfile nil packages: %v", err)
	}
	loaded, err := ReadLockfile(path)
	if err != nil {
		t.Fatalf("ReadLockfile: %v", err)
	}
	if loaded == nil || loaded.Packages == nil {
		t.Fatalf("expected non-nil packages map, got %#v", loaded)
	}
}

func TestWriteLockfile_CreatesNestedDir(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "a", "b", "esm.lock")
	if err := WriteLockfile(path, &EsmLockfile{Packages: map[string]LockEntry{"x": {Version: "1"}}}); err != nil {
		t.Fatalf("WriteLockfile nested: %v", err)
	}
	if _, err := os.Stat(path); err != nil {
		t.Fatalf("nested lock missing: %v", err)
	}
}

func TestWriteLockfile_DestinationIsDirectory(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	path := filepath.Join(dir, "esm.lock")
	if err := os.Mkdir(path, 0755); err != nil {
		t.Fatal(err)
	}
	err := WriteLockfile(path, &EsmLockfile{Packages: map[string]LockEntry{"a": {Version: "1.0"}}})
	if err == nil {
		t.Fatal("expected error when destination is a directory")
	}
	if !isDestDirectoryRenameError(err) {
		t.Fatalf("WriteLockfile dest-dir error = %v, want directory rename failure", err)
	}
}

func TestRenameFileWithBackup_DestinationIsDirectory(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	dest := filepath.Join(dir, "dest")
	if err := os.Mkdir(dest, 0755); err != nil {
		t.Fatal(err)
	}
	tmp := filepath.Join(dir, "tmp")
	if err := os.WriteFile(tmp, []byte("payload"), 0644); err != nil {
		t.Fatal(err)
	}
	err := renameFileWithBackup(tmp, dest)
	if err == nil {
		t.Fatal("expected rename failure when dest is directory")
	}
	if !isDestDirectoryRenameError(err) {
		t.Fatalf("renameFileWithBackup dest-dir error = %v, want directory rename failure", err)
	}
}

// isDestDirectoryRenameError matches the portable backup failure marker and/or
// the OS rename ErrExist/EISDIR identity when dest is a directory.
func isDestDirectoryRenameError(err error) bool {
	if err == nil {
		return false
	}
	if strings.Contains(err.Error(), "destination path is a directory") {
		return true
	}
	return errors.Is(err, fs.ErrExist)
}

func TestWriteLockfile_Residuals(t *testing.T) {
	t.Parallel()
	if err := WriteLockfile(filepath.Join(t.TempDir(), "esm.lock"), nil); err != nil {
		t.Fatalf("nil lock: %v", err)
	}

	dir := t.TempDir()
	path := filepath.Join(dir, "nested", "esm.lock")
	lock := &EsmLockfile{}
	if err := WriteLockfile(path, lock); err != nil {
		t.Fatalf("nil packages map: %v", err)
	}
	if lock.Packages == nil {
		t.Fatal("WriteLockfile should initialize Packages")
	}
	if lock.Version != lockfileVersion {
		t.Fatalf("version = %d, want %d", lock.Version, lockfileVersion)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(data), `"packages"`) {
		t.Fatalf("lock content = %s", data)
	}

	parent := filepath.Join(dir, "as-file")
	if err := os.WriteFile(parent, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	badPath := filepath.Join(parent, "esm.lock")
	if err := WriteLockfile(badPath, &EsmLockfile{}); err == nil {
		t.Fatal("expected error when parent path is a file")
	}
	if data, err := os.ReadFile(badPath); err == nil {
		t.Fatalf("lockfile must not be written when parent path is a file, got %q", data)
	}
}

func TestCollectModuleSourceImportSpecifiers_Residuals(t *testing.T) {
	t.Parallel()

	specs, err := collectModuleSourceImportSpecifiers("  ")
	if err != nil || specs != nil {
		t.Fatalf("empty dir = %#v err=%v", specs, err)
	}

	root := t.TempDir()
	skipDir := filepath.Join(root, "node_modules", "left-pad")
	if err := os.MkdirAll(skipDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(skipDir, "index.ts"), []byte(`import "should-skip"`), 0o644); err != nil {
		t.Fatal(err)
	}
	srcDir := filepath.Join(root, "service")
	if err := os.MkdirAll(srcDir, 0o755); err != nil {
		t.Fatal(err)
	}
	src := `
import vue from "vue";
import shared from "@vue/shared";
import core from "@scope/pkg/core";
import dayjsLocale from "dayjs/locale/zh-cn";
import dayjsPlugin from "dayjs/plugin/utc";
import rel from "./rel";
import asset from "./x.css";
import nodefs from "node:fs";
import abs from "/abs";
import hash from "#internal";
import empty from "";
export * from "lodash-es";
const dyn = await import("pinia");
import type { X } from "kysely";
`
	if err := os.WriteFile(filepath.Join(srcDir, "main.ts"), []byte(src), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(srcDir, "note.md"), []byte(`import "ignored"`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(srcDir, "types.d.ts"), []byte(`import "from-dts"`), 0o644); err != nil {
		t.Fatal(err)
	}

	got, err := collectModuleSourceImportSpecifiers(root)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"@scope/pkg/core", "@vue/shared", "dayjs/locale/zh-cn", "dayjs/plugin/utc", "kysely", "lodash-es", "pinia", "vue"}
	for _, w := range want {
		found := false
		for _, g := range got {
			if g == w {
				found = true
				break
			}
		}
		if !found {
			t.Fatalf("missing %q in %#v", w, got)
		}
	}
	for _, g := range got {
		switch g {
		case "should-skip", "from-dts", "ignored", "./rel", "./x.css", "node:fs", "/abs", "#internal", "":
			t.Fatalf("unexpected skipped import %q in %#v", g, got)
		}
	}
}

func TestSourceImportHelpers_Residuals(t *testing.T) {
	t.Parallel()

	if collectSourceBareImportSpecifiers("   ", "/virtual/x.ts") != nil {
		t.Fatal("blank content")
	}
	if got := collectSourceBareImportSpecifiers(`import "vue"`, ""); len(got) != 1 || got[0] != "vue" {
		t.Fatalf("relative filename fallback = %#v", got)
	}

	if isBarePackageImportSpecifier("") || isBarePackageImportSpecifier("../x") || isBarePackageImportSpecifier("foo/../bar") {
		t.Fatal("expected rejects")
	}
	if !isBarePackageImportSpecifier("vue") || !isBarePackageImportSpecifier("@scope/pkg/sub") {
		t.Fatal("expected bare accepts")
	}

	root, sub, ok := splitBarePackageSpecifier("@")
	if ok || root != "" || sub != "" {
		t.Fatalf("invalid scoped = %q %q %v", root, sub, ok)
	}
	root, sub, ok = splitBarePackageSpecifier("@scope/pkg/a/b")
	if !ok || root != "@scope/pkg" || sub != "a/b" {
		t.Fatalf("scoped split = %q %q %v", root, sub, ok)
	}
	root, sub, ok = splitBarePackageSpecifier("/leading")
	if ok {
		t.Fatalf("absolute should fail, got %q %q", root, sub)
	}

	deps := map[string]string{
		"dayjs":      "^1.11.0",
		"@scope/pkg": "workspace:*",
		"vue":        "*",
		"lodash-es":  "^4.17.21",
	}
	imports := []string{
		"dayjs/locale/zh-cn",
		"dayjs/plugin/utc",
		"@scope/pkg/core",
		"vue/dist/vue",
		"lodash-es/map",
		"lodash-es/map",
		"missing/sub",
	}
	targets := subpathTypeFetchTargets(deps, imports)
	names := make([]string, 0, len(targets))
	for _, tget := range targets {
		names = append(names, tget.name+"@"+tget.version)
	}
	if len(names) != 1 || names[0] != "lodash-es/map@4.17.21" {
		t.Fatalf("targets = %#v, want exactly [lodash-es/map@4.17.21]", names)
	}

	merged := mergeTypeFetchTargets(
		[]typeFetchDependencyTarget{{name: "vue", version: "3.5.0"}},
		[]typeFetchDependencyTarget{{name: "vue", version: "3.5.0"}, {name: "pinia", version: "2.1.0"}},
	)
	if len(merged) != 2 {
		t.Fatalf("merge dedupe = %#v", merged)
	}
	if got := mergeTypeFetchTargets(merged, nil); len(got) != 2 {
		t.Fatalf("merge nil extra = %#v", got)
	}

	if typeFetchDiscoverSpec("  ", "1") != "" {
		t.Fatal("empty specifier")
	}
	if got := typeFetchDiscoverSpec("not bare/../x", "1.0.0"); got != "not bare/../x@1.0.0" {
		t.Fatalf("invalid bare discover = %q", got)
	}
	if got := typeFetchDiscoverSpec("vue", ""); got != "vue" {
		t.Fatalf("root no ver = %q", got)
	}
	if got := typeFetchDiscoverSpec("vue/dist", "3.5.0"); got != "vue@3.5.0/dist" {
		t.Fatalf("subpath discover = %q", got)
	}
	if got := typeFetchDiscoverSpec("@scope/pkg/core", "1.2.3"); got != "@scope/pkg@1.2.3/core" {
		t.Fatalf("scoped discover = %q", got)
	}
}
