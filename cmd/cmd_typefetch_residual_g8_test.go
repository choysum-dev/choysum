// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestResolveTypeFetchMissingDepPolicy_Residuals(t *testing.T) {
	if typeFetchMissingDepPolicyError != "error" || typeFetchMissingDepPolicyWarn != "warn" {
		t.Fatalf("policy constants = %q/%q", typeFetchMissingDepPolicyError, typeFetchMissingDepPolicyWarn)
	}
	got, err := resolveTypeFetchMissingDepPolicy("", true)
	if err != nil || got != typeFetchMissingDepPolicyError || got != "error" {
		t.Fatalf("single empty = %q %v", got, err)
	}
	got, err = resolveTypeFetchMissingDepPolicy("", false)
	if err != nil || got != typeFetchMissingDepPolicyWarn || got != "warn" {
		t.Fatalf("multi empty = %q %v", got, err)
	}
	got, err = resolveTypeFetchMissingDepPolicy("WARN", false)
	if err != nil || got != typeFetchMissingDepPolicyWarn {
		t.Fatalf("warn = %q %v", got, err)
	}
	got, err = resolveTypeFetchMissingDepPolicy("error", true)
	if err != nil || got != typeFetchMissingDepPolicyError {
		t.Fatalf("error = %q %v", got, err)
	}
	if _, err := resolveTypeFetchMissingDepPolicy("explode", false); err == nil || !strings.Contains(err.Error(), "missing-dep-policy") {
		t.Fatalf("invalid policy err = %v", err)
	}
}

func TestValidateTypeFetchDependsCompleteness_Residuals(t *testing.T) {
	modulesPath := t.TempDir()
	writePkg := func(name string, depends []string) {
		dir := filepath.Join(modulesPath, name)
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
		payload := map[string]any{
			"name": name,
			"choysum": map[string]any{
				"depends": depends,
			},
		}
		body, err := json.MarshalIndent(payload, "", "  ")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "package.json"), append(body, '\n'), 0o644); err != nil {
			t.Fatal(err)
		}
	}

	writePkg("leaf", nil)
	writePkg("root", []string{"leaf", "ghost", "", "leaf"})

	missing, err := validateTypeFetchDependsCompleteness(modulesPath, []string{"", "root", "leaf"})
	if err != nil {
		t.Fatalf("validate: %v", err)
	}
	if len(missing) != 1 || missing[0] != "ghost" {
		t.Fatalf("missing = %#v, want [ghost]", missing)
	}

	if _, err := validateTypeFetchDependsCompleteness(modulesPath, []string{"ghost"}); err == nil {
		t.Fatal("missing package.json should error")
	}
}

func TestReadTypeFetchPackageVersion_Residuals(t *testing.T) {
	root := t.TempDir()
	pkgDir := filepath.Join(root, "vue")
	if err := os.MkdirAll(pkgDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if _, ok := readTypeFetchPackageVersion(root, "vue"); ok {
		t.Fatal("missing package.json should fail")
	}
	if err := os.WriteFile(filepath.Join(pkgDir, "package.json"), []byte(`{"version":" 3.5.0 "}`), 0o644); err != nil {
		t.Fatal(err)
	}
	ver, ok := readTypeFetchPackageVersion(root, "vue")
	if !ok || ver != "3.5.0" {
		t.Fatalf("version = %q ok=%v", ver, ok)
	}
	if err := os.WriteFile(filepath.Join(pkgDir, "package.json"), []byte(`{"version":""}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, ok := readTypeFetchPackageVersion(root, "vue"); ok {
		t.Fatal("empty version should fail")
	}
	if err := os.WriteFile(filepath.Join(pkgDir, "package.json"), []byte(`{`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, ok := readTypeFetchPackageVersion(root, "vue"); ok {
		t.Fatal("invalid JSON should fail")
	}
}

func TestResolveTypeFetchCompilerTypeVersion_Residuals(t *testing.T) {
	if got := resolveTypeFetchCompilerTypeVersion("/tmp", "vue", " 1.2.3 "); got != "1.2.3" {
		t.Fatalf("explicit = %q", got)
	}
	modulesPath := t.TempDir()
	nm := filepath.Join(modulesPath, "node_modules", "vue")
	if err := os.MkdirAll(nm, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(nm, "package.json"), []byte(`{"version":"9.9.9"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := resolveTypeFetchCompilerTypeVersion(modulesPath, "vue", ""); got != "9.9.9" {
		t.Fatalf("from node_modules = %q", got)
	}
	if err := os.WriteFile(filepath.Join(nm, "package.json"), []byte(`{`), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := resolveTypeFetchCompilerTypeVersion(modulesPath, "vue", ""); got != "latest" {
		t.Fatalf("invalid package.json should fall back to latest, got %q", got)
	}
	if got := resolveTypeFetchCompilerTypeVersion(t.TempDir(), "missing-pkg", ""); got != "latest" {
		t.Fatalf("fallback latest = %q", got)
	}
}
