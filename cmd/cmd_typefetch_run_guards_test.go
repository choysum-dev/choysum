// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/esmresolver"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestTypeFetchCmd_UsesDefaultChoysumPathWhenBlank(t *testing.T) {
	t.Parallel()
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	cfg.DefaultChoysumPath = "   "
	writeCommandPackage(t, modulesPath, "plain", `{}`)

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"plain", "--offline"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute: %v", err)
	}
	if !strings.Contains(out.String(), filepath.Join(".choysum", "pkg", "types")) {
		t.Fatalf("types dir message = %q", out.String())
	}
}

func TestTypeFetchCmd_MultiAppMissingDependsWarnPolicy(t *testing.T) {
	t.Parallel()
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "root", `{"choysum":{"depends":["ghost"]}}`)
	writeCommandPackage(t, modulesPath, "other", `{}`)

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"--all", "--offline", "--missing-dep-policy", "warn"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute: %v", err)
	}
	if !strings.Contains(out.String(), "Warning: missing depends modules") {
		t.Fatalf("output = %q", out.String())
	}
}

func TestTypeFetchCmd_ScanModuleDirectoriesWithPackageJSON(t *testing.T) {
	t.Parallel()
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "alpha", `{}`)
	writeCommandPackage(t, modulesPath, "beta", `{}`)
	if err := os.Mkdir(filepath.Join(modulesPath, "emptydir"), 0o755); err != nil {
		t.Fatal(err)
	}

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"--all", "--offline"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute: %v", err)
	}
	if !strings.Contains(out.String(), "[alpha]") || !strings.Contains(out.String(), "[beta]") {
		t.Fatalf("output = %q", out.String())
	}
}

func TestTypeFetchCmd_CustomUpstreamAndOfflineSummary(t *testing.T) {
	t.Parallel()
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "solo", `{}`)

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"solo", "--offline", "--upstream", "https://esm.example.test"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute: %v", err)
	}
	if !strings.Contains(out.String(), "(offline mode — only cached types were used)") {
		t.Fatalf("output = %q", out.String())
	}
}

func TestTypeFetchCmd_ToolingTypeFetchFailureContinues(t *testing.T) {
	// Not parallel: mutates package-level fetch/tooling hooks.
	prevFetch := fetchTypeDefinitionContext
	prevPkgs := ideToolingTypePackages
	t.Cleanup(func() {
		fetchTypeDefinitionContext = prevFetch
		ideToolingTypePackages = prevPkgs
	})
	ideToolingTypePackages = func() []string { return []string{"choysumtest"} }
	fetchTypeDefinitionContext = func(_ context.Context, _ *http.Client, _, _, pkg, _ string) (*esmresolver.TypeFetchResult, []esmresolver.TypeFetchResult, error) {
		if pkg == "choysumtest" {
			return nil, nil, errors.New("tooling miss")
		}
		return nil, nil, errors.New("skip")
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--offline"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute: %v", err)
	}
	if !strings.Contains(out.String(), "[tooling] warning:") {
		t.Fatalf("output = %q", out.String())
	}
}

func TestTypeFetchCmd_OfflineRunRecordsCompilerAndToolingHits(t *testing.T) {
	// Not parallel: mutates package-level fetch/tooling hooks.
	prevFetch := fetchTypeDefinitionContext
	prevPkgs := ideToolingTypePackages
	t.Cleanup(func() {
		fetchTypeDefinitionContext = prevFetch
		ideToolingTypePackages = prevPkgs
	})
	ideToolingTypePackages = func() []string { return []string{"tool-pkg"} }
	fetchTypeDefinitionContext = func(_ context.Context, _ *http.Client, _, _, pkg, _ string) (*esmresolver.TypeFetchResult, []esmresolver.TypeFetchResult, error) {
		return &esmresolver.TypeFetchResult{
			Package:    pkg,
			Version:    "1.0.0",
			FromCache:  true,
			CachedPath: filepath.Join("cache", pkg+".d.ts"),
		}, []esmresolver.TypeFetchResult{{
			Package:    pkg + "-dep",
			Version:    "1.0.0",
			FromCache:  false,
			CachedPath: filepath.Join("cache", pkg+"-dep.d.ts"),
		}}, nil
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	tsconfigPath := filepath.Join(modulesPath, "tsconfig.json")
	if err := os.WriteFile(tsconfigPath, []byte(`{"compilerOptions":{"types":["node"]}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	nodePkgPath := filepath.Join(modulesPath, "node_modules", "@types", "node", "package.json")
	if err := os.MkdirAll(filepath.Dir(nodePkgPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(nodePkgPath, []byte(`{"name":"@types/node","version":"26.1.1"}`), 0o644); err != nil {
		t.Fatal(err)
	}
	writeCommandPackage(t, modulesPath, "app", `{}`)

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--offline"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute: %v", err)
	}
	output := out.String()
	for _, want := range []string{
		"Compiler types complete:",
		"IDE tooling types complete:",
		"Updated tsconfig paths.",
	} {
		if !strings.Contains(output, want) {
			t.Fatalf("missing %q in %q", want, output)
		}
	}
}

func TestTypeFetchCmd_AllModeContinuesWhenOneModuleFails(t *testing.T) {
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "good", `{}`)
	writeCommandPackage(t, modulesPath, "bad", `{"dependencies":`)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"--all", "--offline"})
	if err := cmd.Flags().Set("with-depends", "false"); err != nil {
		t.Fatal(err)
	}
	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute: %v", err)
	}
	if !strings.Contains(out.String(), "[bad] error:") || !strings.Contains(out.String(), "[good] completed:") {
		t.Fatalf("output = %q", out.String())
	}
}

func TestTypeFetchCmd_CompilerTypeFetchFailureContinues(t *testing.T) {
	// Not parallel: mutates package-level fetchTypeDefinitionContext.
	prev := fetchTypeDefinitionContext
	t.Cleanup(func() { fetchTypeDefinitionContext = prev })
	fetchTypeDefinitionContext = func(ctx context.Context, _ *http.Client, _, _, pkg, _ string) (*esmresolver.TypeFetchResult, []esmresolver.TypeFetchResult, error) {
		if strings.Contains(pkg, "typescript") || strings.Contains(pkg, "@types") {
			return nil, nil, errors.New("compiler type miss")
		}
		return nil, nil, ctx.Err()
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	tsconfig := filepath.Join(modulesPath, "tsconfig.json")
	if err := os.WriteFile(tsconfig, []byte(`{"compilerOptions":{"types":["node"]}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	writeCommandPackage(t, modulesPath, "app", `{}`)

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--offline"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute: %v", err)
	}
	if !strings.Contains(out.String(), "[tsconfig] warning:") {
		t.Fatalf("output = %q", out.String())
	}
}

func TestTypeFetchCmd_EnsuresModulesPathIsCreated(t *testing.T) {
	t.Parallel()
	parent := t.TempDir()
	modulesPath := filepath.Join(parent, "nested", "modules")
	cfg := newCommandTestConfig(modulesPath)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	cmd.SetArgs([]string{"--all", "--offline"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute: %v", err)
	}
	if _, err := os.Stat(modulesPath); err != nil {
		t.Fatalf("stat modules path: %v", err)
	}
}

func TestTypeFetchCmd_MkdirAllFailure(t *testing.T) {
	work := t.TempDir()
	blocker := filepath.Join(work, "file-not-dir")
	if err := os.WriteFile(blocker, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	modulesPath := filepath.Join(blocker, "modules")
	cfg := newCommandTestConfig(modulesPath)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--offline"})
	err := cmd.Execute()
	if err == nil || !strings.Contains(err.Error(), "ensure modules path") {
		t.Fatalf("err = %v out=%q", err, out.String())
	}
}


func TestTypeFetchCmd_CanceledContextDuringCompilerFetch(t *testing.T) {
	prevFetch := fetchTypeDefinitionContext
	t.Cleanup(func() { fetchTypeDefinitionContext = prevFetch })

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	fetchReached := false
	fetchTypeDefinitionContext = func(ctx context.Context, _ *http.Client, _, _, _, _ string) (*esmresolver.TypeFetchResult, []esmresolver.TypeFetchResult, error) {
		fetchReached = true
		cancel()
		<-ctx.Done()
		return nil, nil, ctx.Err()
	}

	cmd.SetContext(ctx)
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--offline"})
	err := cmd.Execute()
	if !fetchReached {
		t.Fatal("expected fetchTypeDefinitionContext to be called")
	}
	if err == nil || !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v out=%q", err, out.String())
	}
}

func TestTypeFetchCmd_EnsureTsconfigFailure(t *testing.T) {
	prev := updateTsconfigPaths
	t.Cleanup(func() { updateTsconfigPaths = prev })
	updateTsconfigPaths = func(string, []esmresolver.TypeFetchResult) error {
		return errors.New("tsconfig blocked")
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--offline"})
	err := cmd.Execute()
	if err == nil || !strings.Contains(err.Error(), "ensure modules tsconfig") {
		t.Fatalf("err = %v out=%q", err, out.String())
	}
}

func TestTypeFetchCmd_FinalTsconfigUpdateWarnings(t *testing.T) {
	prevUpdate := updateTsconfigPaths
	prevEnsure := ensureTsconfigCompilerTypeRoots
	prevFetch := fetchTypeDefinitionContext
	prevPkgs := ideToolingTypePackages
	t.Cleanup(func() {
		updateTsconfigPaths = prevUpdate
		ensureTsconfigCompilerTypeRoots = prevEnsure
		fetchTypeDefinitionContext = prevFetch
		ideToolingTypePackages = prevPkgs
	})

	call := 0
	updateTsconfigPaths = func(path string, results []esmresolver.TypeFetchResult) error {
		call++
		if call == 1 {
			return prevUpdate(path, results)
		}
		return errors.New("final paths failed")
	}
	ensureTsconfigCompilerTypeRoots = func(string, string, []esmresolver.CompilerTypeRootLink) error {
		return errors.New("typeRoots failed")
	}
	ideToolingTypePackages = func() []string { return []string{"tool-pkg"} }
	fetchTypeDefinitionContext = func(_ context.Context, _ *http.Client, _, _, pkg, _ string) (*esmresolver.TypeFetchResult, []esmresolver.TypeFetchResult, error) {
		return &esmresolver.TypeFetchResult{
			Package:    pkg,
			Version:    "1.0.0",
			FromCache:  false,
			CachedPath: filepath.Join("cache", pkg+".d.ts"),
		}, []esmresolver.TypeFetchResult{{
			Package:    pkg + "-dep",
			Version:    "1.0.0",
			FromCache:  true,
			CachedPath: filepath.Join("cache", pkg+"-dep.d.ts"),
		}}, nil
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	if err := os.WriteFile(filepath.Join(modulesPath, "tsconfig.json"), []byte(`{"compilerOptions":{"types":["node"]}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	writeCommandPackage(t, modulesPath, "app", `{}`)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--offline"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute: %v", err)
	}
	text := out.String()
	if !strings.Contains(text, "Warning: failed to update tsconfig paths") {
		t.Fatalf("missing paths warning in %q", text)
	}
	if !strings.Contains(text, "Warning: failed to update tsconfig typeRoots bridges") {
		t.Fatalf("missing typeRoots warning in %q", text)
	}
}

func TestTypeFetchCmd_SingleAppFetchFailureIsFatal(t *testing.T) {
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "bad", `{"dependencies":`)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"bad", "--offline"})
	if err := cmd.Flags().Set("with-depends", "false"); err != nil {
		t.Fatal(err)
	}
	err := cmd.Execute()
	if err == nil {
		t.Fatalf("expected fatal error, out=%q", out.String())
	}
}

func TestTypeFetchCmd_ValidateDependsCompletenessError(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("permission bits do not constrain root")
	}
	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "root", `{"choysum":{"depends":["blocked"]}}`)
	writeCommandPackage(t, modulesPath, "other", `{}`)
	blocked := filepath.Join(modulesPath, "blocked")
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

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"--all", "--offline"})
	err := cmd.Execute()
	if err == nil {
		t.Skip("filesystem ignores directory permission bits")
	}
	if !strings.Contains(err.Error(), "validate module depends completeness") {
		t.Fatalf("err = %v", err)
	}
}

func TestTypeFetchCmd_CancelDuringToolingLoop(t *testing.T) {
	prevFetch := fetchTypeDefinitionContext
	prevPkgs := ideToolingTypePackages
	t.Cleanup(func() {
		fetchTypeDefinitionContext = prevFetch
		ideToolingTypePackages = prevPkgs
	})
	ideToolingTypePackages = func() []string { return []string{"tool-a", "tool-b"} }

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	n := 0
	fetchTypeDefinitionContext = func(ctx context.Context, _ *http.Client, _, _, pkg, _ string) (*esmresolver.TypeFetchResult, []esmresolver.TypeFetchResult, error) {
		if strings.HasPrefix(pkg, "tool-") {
			n++
			if n == 1 {
				cancel()
				<-ctx.Done()
				return nil, nil, ctx.Err()
			}
		}
		return &esmresolver.TypeFetchResult{Package: pkg, Version: "1.0.0", FromCache: true, CachedPath: "c"}, nil, nil
	}

	cmd.SetContext(ctx)
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--offline", "--with-depends=false"})
	err := cmd.Execute()
	if err == nil || !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v out=%q", err, out.String())
	}
}

func TestTypeFetchCmd_NilContextUsesBackground(t *testing.T) {
	prevFetch := fetchTypeDefinitionContext
	prevPkgs := ideToolingTypePackages
	t.Cleanup(func() {
		fetchTypeDefinitionContext = prevFetch
		ideToolingTypePackages = prevPkgs
	})
	ideToolingTypePackages = func() []string { return nil }
	fetchTypeDefinitionContext = func(ctx context.Context, _ *http.Client, _, _, pkg, _ string) (*esmresolver.TypeFetchResult, []esmresolver.TypeFetchResult, error) {
		if ctx == nil {
			t.Fatal("expected non-nil context")
		}
		return &esmresolver.TypeFetchResult{Package: pkg, Version: "1.0.0", FromCache: true, CachedPath: "c"}, nil, nil
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	// Leave context unset so cmd.Context() is nil.
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--offline", "--with-depends=false"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute: %v", err)
	}
}

func TestTypeFetchCmd_CompilerTargetsReadErrorSurfaced(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("permission bits do not constrain root")
	}
	prev := updateTsconfigPaths
	t.Cleanup(func() { updateTsconfigPaths = prev })
	updateTsconfigPaths = func(path string, results []esmresolver.TypeFetchResult) error {
		if err := prev(path, results); err != nil {
			return err
		}
		if err := os.Chmod(path, 0); err != nil {
			return err
		}
		return nil
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--offline", "--with-depends=false"})
	err := cmd.Execute()
	tsconfig := filepath.Join(modulesPath, "tsconfig.json")
	t.Cleanup(func() { _ = os.Chmod(tsconfig, 0o644) })
	if err == nil || !strings.Contains(err.Error(), "read modules tsconfig") {
		t.Fatalf("err = %v out=%q", err, out.String())
	}
}

func TestTypeFetchCmd_RunENilContextUsesBackground(t *testing.T) {
	prevFetch := fetchTypeDefinitionContext
	prevPkgs := ideToolingTypePackages
	t.Cleanup(func() {
		fetchTypeDefinitionContext = prevFetch
		ideToolingTypePackages = prevPkgs
	})
	ideToolingTypePackages = func() []string { return nil }
	fetchTypeDefinitionContext = func(ctx context.Context, _ *http.Client, _, _, pkg, _ string) (*esmresolver.TypeFetchResult, []esmresolver.TypeFetchResult, error) {
		if ctx == nil {
			t.Fatal("nil context")
		}
		return &esmresolver.TypeFetchResult{Package: pkg, Version: "1.0.0", FromCache: true, CachedPath: "c"}, nil, nil
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	if err := cmd.Flags().Set("offline", "true"); err != nil {
		t.Fatal(err)
	}
	if err := cmd.Flags().Set("with-depends", "false"); err != nil {
		t.Fatal(err)
	}
	cmd.SetOut(io.Discard)
	cmd.SetErr(io.Discard)
	if err := cmd.RunE(cmd, []string{"app"}); err != nil {
		t.Fatalf("RunE: %v", err)
	}
}

func TestTypeFetchCmd_ReadModulesDirFailure(t *testing.T) {
	prev := typeFetchReadDir
	t.Cleanup(func() { typeFetchReadDir = prev })
	typeFetchReadDir = func(string) ([]os.DirEntry, error) {
		return nil, errors.New("readdir blocked")
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"--all", "--offline"})
	err := cmd.Execute()
	if err == nil || !strings.Contains(err.Error(), "read modules dir") {
		t.Fatalf("err = %v out=%q", err, out.String())
	}
}
