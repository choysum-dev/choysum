// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/esmresolver"
	logutil "github.com/choysum-dev/choysum/internal/logger"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestTypeFetchModulePackagePath_AbsRelFailures(t *testing.T) {
	prevAbs := typeFetchFilepathAbs
	prevRel := typeFetchFilepathRel
	t.Cleanup(func() {
		typeFetchFilepathAbs = prevAbs
		typeFetchFilepathRel = prevRel
	})

	typeFetchFilepathAbs = func(string) (string, error) {
		return "", errors.New("abs blocked")
	}
	if _, err := typeFetchModulePackagePath(t.TempDir(), "app"); err == nil || !strings.Contains(err.Error(), "resolve modules path") {
		t.Fatalf("abs err = %v", err)
	}

	typeFetchFilepathAbs = prevAbs
	typeFetchFilepathRel = func(string, string) (string, error) {
		return "", errors.New("rel blocked")
	}
	if _, err := typeFetchModulePackagePath(t.TempDir(), "app"); err == nil || !strings.Contains(err.Error(), "resolve module path") {
		t.Fatalf("rel err = %v", err)
	}
}

func TestResolveTypeFetchDependsClosure_WhitespaceOnlyDepSkipped(t *testing.T) {
	modulesPath := t.TempDir()
	writeCommandPackage(t, modulesPath, "root", `{"choysum":{"depends":["   "]}}`)
	closure, missing, err := resolveTypeFetchDependsClosure(modulesPath, "root")
	if err != nil {
		t.Fatalf("closure: %v", err)
	}
	if len(closure) != 1 || closure[0] != "root" {
		t.Fatalf("closure = %#v", closure)
	}
	if len(missing) != 0 {
		t.Fatalf("missing = %#v", missing)
	}
}

func TestResolveTypeFetchDependsClosure_PackagePathError(t *testing.T) {
	prevAbs := typeFetchFilepathAbs
	t.Cleanup(func() { typeFetchFilepathAbs = prevAbs })
	typeFetchFilepathAbs = func(string) (string, error) {
		return "", errors.New("abs blocked")
	}
	modulesPath := t.TempDir()
	writeCommandPackage(t, modulesPath, "root", `{"choysum":{"depends":["child"]}}`)
	if _, _, err := resolveTypeFetchDependsClosure(modulesPath, "root"); err == nil || !strings.Contains(err.Error(), "resolve modules path") {
		t.Fatalf("err = %v", err)
	}
}

func TestTypeFetchCmd_ProgressSpinnerForcedTTY(t *testing.T) {
	prevFetch := fetchTypeDefinitionContext
	prevPkgs := ideToolingTypePackages
	prevTTY := typeFetchProgressIsTTY
	t.Cleanup(func() {
		fetchTypeDefinitionContext = prevFetch
		ideToolingTypePackages = prevPkgs
		typeFetchProgressIsTTY = prevTTY
	})
	ideToolingTypePackages = func() []string { return nil }
	typeFetchProgressIsTTY = func(p *logutil.ProgressLine) bool { return p != nil }
	fetchTypeDefinitionContext = func(_ context.Context, _ *http.Client, _, _, pkg, _ string) (*esmresolver.TypeFetchResult, []esmresolver.TypeFetchResult, error) {
		return &esmresolver.TypeFetchResult{Package: pkg, Version: "1.0.0", FromCache: true, CachedPath: "c"}, nil, nil
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)
	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--offline", "--with-depends=false"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute: %v", err)
	}
}

func TestTypeFetchCmd_CanceledBeforeCompilerLoop(t *testing.T) {
	prevPkgs := ideToolingTypePackages
	t.Cleanup(func() { ideToolingTypePackages = prevPkgs })
	ideToolingTypePackages = func() []string { return nil }

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)
	tsconfig := filepath.Join(modulesPath, "tsconfig.json")
	if err := os.WriteFile(tsconfig, []byte(`{"compilerOptions":{"types":["node"]}}`), 0o644); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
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

func TestTypeFetchCmd_CanceledBeforeToolingLoop(t *testing.T) {
	prevPkgs := ideToolingTypePackages
	t.Cleanup(func() { ideToolingTypePackages = prevPkgs })
	ideToolingTypePackages = func() []string { return []string{"tool-a"} }

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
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

func TestTypeFetchCmd_CanceledBeforeAppLoop(t *testing.T) {
	prevPkgs := ideToolingTypePackages
	t.Cleanup(func() { ideToolingTypePackages = prevPkgs })
	ideToolingTypePackages = func() []string { return nil }

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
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

func TestTypeFetchCmd_ModuleFetchCanceledError(t *testing.T) {
	prevFetch := typeFetchModuleWithStats
	prevPkgs := ideToolingTypePackages
	t.Cleanup(func() {
		typeFetchModuleWithStats = prevFetch
		ideToolingTypePackages = prevPkgs
	})
	ideToolingTypePackages = func() []string { return nil }

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	writeCommandPackage(t, modulesPath, "app", `{}`)

	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	typeFetchModuleWithStats = func(_ *esmresolver.TypeFetchSession, ctx context.Context, _ *http.Client, _, _, _ string) ([]esmresolver.TypeFetchResult, esmresolver.TypeFetchModuleStats, error) {
		cancel()
		return nil, esmresolver.TypeFetchModuleStats{}, errors.New("fetch boom")
	}

	cmd := newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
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
