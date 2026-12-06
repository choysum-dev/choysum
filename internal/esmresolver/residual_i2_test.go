// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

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
	if err := WriteLockfile(filepath.Join(parent, "esm.lock"), &EsmLockfile{}); err == nil || !strings.Contains(err.Error(), "create esm.lock directory") {
		t.Fatalf("parent-as-file err = %v", err)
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
		if g == "should-skip" || g == "from-dts" || g == "ignored" {
			t.Fatalf("unexpected skipped-path import %q in %#v", g, got)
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
	joined := strings.Join(names, ",")
	if !strings.Contains(joined, "lodash-es/map@4.17.21") {
		t.Fatalf("targets = %#v", names)
	}
	if strings.Contains(joined, "dayjs/") || strings.Contains(joined, "@scope/pkg") || strings.Contains(joined, "vue/") {
		t.Fatalf("skipped workspace/star/dayjs subpaths leaked: %#v", names)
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
