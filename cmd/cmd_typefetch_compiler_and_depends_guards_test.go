// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestResolveTypeFetchCompilerTypePackage_Edges(t *testing.T) {
	t.Parallel()
	if pkg, ver, ok := resolveTypeFetchCompilerTypePackage("   "); ok || pkg != "" || ver != "" {
		t.Fatalf("blank = (%q,%q,%v)", pkg, ver, ok)
	}
	if pkg, ver, ok := resolveTypeFetchCompilerTypePackage("@types/node@20.0.0"); !ok || pkg != "@types/node" || ver != "20.0.0" {
		t.Fatalf("@types package = (%q,%q,%v)", pkg, ver, ok)
	}
	if pkg, ver, ok := resolveTypeFetchCompilerTypePackage("@vue/runtime-core@3.5.0"); !ok || pkg != "@types/vue__runtime-core" || ver != "3.5.0" {
		t.Fatalf("scoped package = (%q,%q,%v)", pkg, ver, ok)
	}
	if pkg, ver, ok := resolveTypeFetchCompilerTypePackage("lodash/fp"); !ok || pkg != "@types/lodash" || ver != "" {
		t.Fatalf("subpath package = (%q,%q,%v)", pkg, ver, ok)
	}
	if pkg, ver, ok := resolveTypeFetchCompilerTypePackage("../evil"); ok || pkg != "" || ver != "" {
		t.Fatalf("traversal = (%q,%q,%v)", pkg, ver, ok)
	}
}

func TestValidateTypeFetchDependsCompleteness_BlankDepsAndMissing(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writePkg := func(name, body string) {
		t.Helper()
		dir := filepath.Join(root, name)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "package.json"), []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	writePkg("root", `{"name":"root","choysum":{"depends":["","leaf","ghost"]}}`)
	writePkg("leaf", `{"name":"leaf","choysum":{"depends":[]}}`)
	// ghost is declared by root but intentionally omitted from the selected module set.
	writePkg("ghost", `{"name":"ghost","choysum":{"depends":[]}}`)

	missing, err := validateTypeFetchDependsCompleteness(root, []string{"", "root", "leaf"})
	if err != nil {
		t.Fatalf("validate: %v", err)
	}
	if len(missing) != 1 || missing[0] != "ghost" {
		t.Fatalf("missing = %#v want [ghost] (declared dep outside selected set)", missing)
	}
	for _, name := range missing {
		if name == "leaf" || name == "root" {
			t.Fatalf("selected modules must not be reported missing: %#v", missing)
		}
	}

	for _, bad := range []string{"../escape", "a/../../b", filepath.Join("..", "escape")} {
		if _, err := validateTypeFetchDependsCompleteness(root, []string{bad}); err == nil || !strings.Contains(err.Error(), "invalid module path") {
			t.Fatalf("bad module %q = %v", bad, err)
		}
	}
}
