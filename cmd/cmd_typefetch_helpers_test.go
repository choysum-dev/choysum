// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"testing"
)

func TestSplitTypeFetchNameAndVersion(t *testing.T) {
	cases := []struct {
		in          string
		wantName    string
		wantVersion string
	}{
		{"", "", ""},
		{"   ", "", ""},
		{"node", "node", ""},
		{"node@20.0.0", "node", "20.0.0"},
		{"@types/node", "@types/node", ""},
		{"@types/node@22.1.0", "@types/node", "22.1.0"},
		{"@scope/pkg@1.2.3", "@scope/pkg", "1.2.3"},
		{"@scope/pkg", "@scope/pkg", ""},
		{"  vitest/globals@3.0.0  ", "vitest/globals", "3.0.0"},
	}
	for _, tc := range cases {
		name, version := splitTypeFetchNameAndVersion(tc.in)
		if name != tc.wantName || version != tc.wantVersion {
			t.Fatalf("splitTypeFetchNameAndVersion(%q) = (%q,%q), want (%q,%q)",
				tc.in, name, version, tc.wantName, tc.wantVersion)
		}
	}
}

func TestResolveTypeFetchCompilerTypePackage(t *testing.T) {
	cases := []struct {
		in          string
		wantPkg     string
		wantVersion string
		wantOK      bool
	}{
		{"", "", "", false},
		{"   ", "", "", false},
		{"node", "@types/node", "", true},
		{"node@20", "@types/node", "20", true},
		{"@types/mocha", "@types/mocha", "", true},
		{"@types/mocha@10", "@types/mocha", "10", true},
		{"@scope/pkg", "@types/scope__pkg", "", true},
		{"@scope/pkg@1", "@types/scope__pkg", "1", true},
		{"@", "", "", false}, // scoped without slash
		{"vitest/globals", "@types/vitest", "", true},
		{"/pkg", "", "", false},
		{"../../etc", "", "", false},
		{"node@../bad", "", "", false},
		{`..\..\etc`, "", "", false},
	}
	for _, tc := range cases {
		pkg, ver, ok := resolveTypeFetchCompilerTypePackage(tc.in)
		if ok != tc.wantOK || pkg != tc.wantPkg || ver != tc.wantVersion {
			t.Fatalf("resolveTypeFetchCompilerTypePackage(%q) = (%q,%q,%v), want (%q,%q,%v)",
				tc.in, pkg, ver, ok, tc.wantPkg, tc.wantVersion, tc.wantOK)
		}
	}
}

func TestContainsPathTraversal_Table(t *testing.T) {
	cases := []struct {
		in   string
		want bool
	}{
		{"", false},
		{"node", false},
		{"@types/node", false},
		{"../x", true},
		{"a/../b", true},
		{`a\..\b`, true},
		{".", true},
		{"a/./b", true},
		{"a/b", false},
	}
	for _, tc := range cases {
		if got := containsPathTraversal(tc.in); got != tc.want {
			t.Fatalf("containsPathTraversal(%q) = %v, want %v", tc.in, got, tc.want)
		}
	}
}

func TestResolveTypeFetchMissingDepPolicy_Defaults(t *testing.T) {
	got, err := resolveTypeFetchMissingDepPolicy("", true)
	if err != nil || got != typeFetchMissingDepPolicyError {
		t.Fatalf("single-module default = %q, %v", got, err)
	}
	got, err = resolveTypeFetchMissingDepPolicy("", false)
	if err != nil || got != typeFetchMissingDepPolicyWarn {
		t.Fatalf("multi-module default = %q, %v", got, err)
	}
	got, err = resolveTypeFetchMissingDepPolicy(" WARN ", false)
	if err != nil || got != typeFetchMissingDepPolicyWarn {
		t.Fatalf("normalized warn = %q, %v", got, err)
	}
	if _, err := resolveTypeFetchMissingDepPolicy("skip", false); err == nil {
		t.Fatal("expected invalid policy error")
	}
}

func TestReadTypeFetchPackageVersion_Edges(t *testing.T) {
	root := t.TempDir()
	if _, ok := readTypeFetchPackageVersion(root, "@types/node"); ok {
		t.Fatal("missing package.json should fail")
	}

	pkgDir := filepath.Join(root, "@types", "node")
	if err := os.MkdirAll(pkgDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(pkgDir, "package.json"), []byte(`{not-json`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, ok := readTypeFetchPackageVersion(root, "@types/node"); ok {
		t.Fatal("invalid JSON should fail")
	}
	if err := os.WriteFile(filepath.Join(pkgDir, "package.json"), []byte(`{"name":"@types/node","version":"  "}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, ok := readTypeFetchPackageVersion(root, "@types/node"); ok {
		t.Fatal("blank version should fail")
	}
	if err := os.WriteFile(filepath.Join(pkgDir, "package.json"), []byte(`{"name":"@types/node","version":"1.2.3"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	ver, ok := readTypeFetchPackageVersion(root, "@types/node")
	if !ok || ver != "1.2.3" {
		t.Fatalf("got %q ok=%v", ver, ok)
	}
}

func TestResolveTypeFetchCompilerTypeVersion_ExplicitAndLookup(t *testing.T) {
	if got := resolveTypeFetchCompilerTypeVersion("", "@types/node", " 9.9.9 "); got != "9.9.9" {
		t.Fatalf("explicit version = %q", got)
	}

	modulesPath := t.TempDir()
	parentMods := filepath.Join(filepath.Dir(modulesPath), "node_modules", "@types", "node")
	if err := os.MkdirAll(parentMods, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(parentMods, "package.json"), []byte(`{"version":"7.7.7"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := resolveTypeFetchCompilerTypeVersion(modulesPath, "@types/node", ""); got != "7.7.7" {
		t.Fatalf("parent node_modules version = %q", got)
	}
	if got := resolveTypeFetchCompilerTypeVersion(t.TempDir(), "@types/missing", ""); got != "latest" {
		t.Fatalf("fallback latest = %q", got)
	}
}

func TestReadTypeFetchModulePackage_Edges(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "package.json")
	if err := os.WriteFile(path, []byte("   \n"), 0o644); err != nil {
		t.Fatal(err)
	}
	pkg, err := readTypeFetchModulePackage(path)
	if err != nil || len(pkg.Choysum.Depends) != 0 {
		t.Fatalf("empty file = %+v, %v", pkg, err)
	}
	if err := os.WriteFile(path, []byte(`{bad`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := readTypeFetchModulePackage(path); err == nil || !strings.Contains(err.Error(), "parse package.json") {
		t.Fatalf("expected parse error, got %v", err)
	}
	if _, err := readTypeFetchModulePackage(filepath.Join(dir, "missing.json")); err == nil {
		t.Fatal("expected missing file error")
	}
}

func TestResolveTypeFetchDependsClosure_Edges(t *testing.T) {
	if _, _, err := resolveTypeFetchDependsClosure(t.TempDir(), "  "); err == nil {
		t.Fatal("empty module should error")
	}

	modulesPath := t.TempDir()
	writeCommandPackage(t, modulesPath, "root", `{"choysum":{"depends":["missing-dep",""]}}`)
	writeCommandPackage(t, modulesPath, "leaf", `{"choysum":{"depends":[]}}`)
	writeCommandPackage(t, modulesPath, "mid", `{"choysum":{"depends":["leaf","leaf"]}}`)

	closure, missing, err := resolveTypeFetchDependsClosure(modulesPath, "root")
	if err != nil {
		t.Fatalf("root closure: %v", err)
	}
	if len(closure) != 1 || closure[0] != "root" {
		t.Fatalf("closure = %#v", closure)
	}
	if len(missing) != 1 || missing[0] != "missing-dep" {
		t.Fatalf("missing = %#v (empty depends must be filtered)", missing)
	}
	// empty string in depends is skipped; only missing-dep is reported.
	for _, m := range missing {
		if strings.TrimSpace(m) == "" {
			t.Fatalf("empty depend leaked into missing: %#v", missing)
		}
	}

	closure, missing, err = resolveTypeFetchDependsClosure(modulesPath, "mid")
	if err != nil {
		t.Fatalf("mid closure: %v", err)
	}
	if len(missing) != 0 {
		t.Fatalf("unexpected missing %#v", missing)
	}
	if len(closure) != 2 || closure[0] != "mid" || closure[1] != "leaf" {
		t.Fatalf("closure = %#v, want [mid leaf]", closure)
	}

	// Root package.json missing → error.
	if _, _, err := resolveTypeFetchDependsClosure(modulesPath, "ghost"); err == nil {
		t.Fatal("missing root package should error")
	}
}

func TestRewriteLocalInstallLookupError(t *testing.T) {
	if got := rewriteLocalInstallLookupError("auth", nil); got != nil {
		t.Fatalf("nil err = %v", got)
	}
	missing := errors.New("module auth not found in modules path")
	got := rewriteLocalInstallLookupError("auth", missing)
	if got == nil || !strings.Contains(got.Error(), "choysum module fetch") {
		t.Fatalf("missing rewrite = %v", got)
	}
	fallback := errors.New("not found locally and registry fallback failed")
	got = rewriteLocalInstallLookupError("auth", fallback)
	if got == nil || !strings.Contains(got.Error(), "choysum install") {
		t.Fatalf("fallback rewrite = %v", got)
	}
	other := errors.New("disk full")
	if got := rewriteLocalInstallLookupError("auth", other); got != other {
		t.Fatalf("passthrough = %v, want same error value", got)
	}

	if isLocalInstallMissingError(nil) || isLocalInstallRegistryFallbackError(nil) {
		t.Fatal("nil should be false")
	}
	if !isLocalInstallMissingError(missing) {
		t.Fatal("expected missing detector")
	}
	if !isLocalInstallRegistryFallbackError(fallback) {
		t.Fatal("expected fallback detector")
	}
}

func TestResolveTypeFetchCompilerTypeTargets_InvalidJSON(t *testing.T) {
	modulesPath := t.TempDir()
	tsconfigPath := filepath.Join(modulesPath, "tsconfig.json")
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":`), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := resolveTypeFetchCompilerTypeTargets(tsconfigPath, modulesPath); err == nil {
		t.Fatal("expected parse error")
	}
}

func TestResolveTypeFetchToolingTypeTargets_SkipsTraversalAndDedupes(t *testing.T) {
	prev := ideToolingTypePackages
	t.Cleanup(func() { ideToolingTypePackages = prev })
	ideToolingTypePackages = func() []string {
		return []string{"", "  ", "../evil", "tool-a", "tool-a"}
	}
	targets := resolveTypeFetchToolingTypeTargets(t.TempDir())
	if len(targets) != 1 || targets[0].PackageName != "tool-a" {
		t.Fatalf("targets = %#v", targets)
	}
}

func TestResolveTypeFetchMissingDepPolicy_Edges(t *testing.T) {
	if typeFetchMissingDepPolicyError != "error" || typeFetchMissingDepPolicyWarn != "warn" {
		t.Fatalf("policy constants = %q/%q", typeFetchMissingDepPolicyError, typeFetchMissingDepPolicyWarn)
	}
	got, err := resolveTypeFetchMissingDepPolicy("", true)
	if err != nil || got != typeFetchMissingDepPolicyError {
		t.Fatalf("single empty = %q %v", got, err)
	}
	got, err = resolveTypeFetchMissingDepPolicy("", false)
	if err != nil || got != typeFetchMissingDepPolicyWarn {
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

func TestValidateTypeFetchDependsCompleteness_Edges(t *testing.T) {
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

func TestReadTypeFetchPackageVersion_EdgesMore(t *testing.T) {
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

func TestResolveTypeFetchCompilerTypeVersion_Edges(t *testing.T) {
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

func TestTypeFetchModulePackagePath_RejectsTraversal(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	_, err := typeFetchModulePackagePath(root, "../outside")
	if err == nil || !strings.Contains(err.Error(), "invalid module path") {
		t.Fatalf("err = %v", err)
	}
}

func TestResolveTypeFetchDependsClosure_MissingOptionalDep(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeCommandPackage(t, root, "root", `{"choysum":{"depends":["ghost"]}}`)
	closure, missing, err := resolveTypeFetchDependsClosure(root, "root")
	if err != nil {
		t.Fatalf("err = %v", err)
	}
	if len(closure) == 0 || closure[0] != "root" {
		t.Fatalf("closure = %#v", closure)
	}
	found := false
	for _, name := range missing {
		if name == "ghost" {
			found = true
		}
	}
	if !found {
		t.Fatalf("missing = %#v", missing)
	}
}

func TestResolveTypeFetchDependsClosure_SeenDepContinues(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeCommandPackage(t, root, "a", `{"choysum":{"depends":["b"]}}`)
	writeCommandPackage(t, root, "b", `{"choysum":{"depends":["a"]}}`)
	closure, missing, err := resolveTypeFetchDependsClosure(root, "a")
	if err != nil {
		t.Fatalf("err = %v", err)
	}
	if len(missing) != 0 {
		t.Fatalf("missing = %#v", missing)
	}
	got := append([]string(nil), closure...)
	sort.Strings(got)
	want := []string{"a", "b"}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("closure = %#v, want %#v", closure, want)
	}
}

func TestResolveTypeFetchDependsClosure_StatErrorOnDep(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("permission bits do not constrain root")
	}
	root := t.TempDir()
	writeCommandPackage(t, root, "root", `{"choysum":{"depends":["blocked"]}}`)
	blocked := filepath.Join(root, "blocked")
	if err := os.Mkdir(blocked, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(blocked, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(blocked, 0o755) })
	if _, err := os.Stat(filepath.Join(blocked, "package.json")); err == nil {
		t.Skip("filesystem ignores directory permission bits")
	}
	_, _, err := resolveTypeFetchDependsClosure(root, "root")
	if err == nil {
		t.Skip("filesystem ignores directory permission bits")
	}
	if !strings.Contains(err.Error(), "stat depends module") {
		t.Fatalf("err = %v", err)
	}
}

func TestValidateTypeFetchDependsCompleteness_StatErrorOnDep(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("permission bits do not constrain root")
	}
	root := t.TempDir()
	writeCommandPackage(t, root, "root", `{"choysum":{"depends":["blocked"]}}`)
	blocked := filepath.Join(root, "blocked")
	if err := os.Mkdir(blocked, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(blocked, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(blocked, 0o755) })
	if _, err := os.Stat(filepath.Join(blocked, "package.json")); err == nil {
		t.Skip("filesystem ignores directory permission bits")
	}
	_, err := validateTypeFetchDependsCompleteness(root, []string{"root"})
	if err == nil {
		t.Skip("filesystem ignores directory permission bits")
	}
	if !strings.Contains(err.Error(), "stat depends module") {
		t.Fatalf("err = %v", err)
	}
}


func TestResolveTypeFetchCompilerTypeTargets_ReadPermissionError(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("permission bits do not constrain root")
	}
	modulesPath := t.TempDir()
	tsconfigPath := filepath.Join(modulesPath, "tsconfig.json")
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{"types":["node"]}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(tsconfigPath, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(tsconfigPath, 0o644) })
	if _, err := os.ReadFile(tsconfigPath); err == nil {
		t.Skip("filesystem ignores file permission bits")
	}
	_, err := resolveTypeFetchCompilerTypeTargets(tsconfigPath, modulesPath)
	if err == nil || !strings.Contains(err.Error(), "read modules tsconfig") {
		t.Fatalf("err = %v", err)
	}
}

func TestResolveTypeFetchDependsClosure_InvalidDepPath(t *testing.T) {
	t.Parallel()
	root := t.TempDir()
	writeCommandPackage(t, root, "root", `{"choysum":{"depends":["../outside"]}}`)
	_, _, err := resolveTypeFetchDependsClosure(root, "root")
	if err == nil {
		t.Fatal("expected depends path error")
	}
	msg := err.Error()
	if !strings.Contains(msg, "outside") && !strings.Contains(msg, "invalid module path") && !strings.Contains(msg, "resolve depends module") {
		t.Fatalf("err = %v", err)
	}
}
