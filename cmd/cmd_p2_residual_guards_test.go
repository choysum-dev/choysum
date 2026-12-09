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
	"sort"
	"strings"
	"testing"

	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	"github.com/choysum-dev/choysum/internal/esmresolver"
	pkgrunner "github.com/choysum-dev/choysum/internal/testing/runner"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func testUnitRuntimeOptions(modulesPath string) cliruntime.Options {
	choysumPath := filepath.Join(modulesPath, ".choysum")
	return cliruntime.Options{
		DefaultChoysumPath: choysumPath,
		ModulesPath:        modulesPath,
		TmpPath:            filepath.Join(choysumPath, "tmp"),
	}
}

func TestNewTestUnitCmd_ArgsAcceptsSingleApp(t *testing.T) {
	t.Parallel()
	cmd := newTestUnitCmdFromScope(func() scope.Scope {
		return &commandTestScope{cfg: newCommandTestConfig(t.TempDir())}
	})
	if err := cmd.Args(cmd, []string{"auth"}); err != nil {
		t.Fatalf("Args(single app) = %v", err)
	}
}

func TestNewTestUnitCmd_CoverageEnvDefaultsApply(t *testing.T) {
	lockRunTestRunnerHook(t)
	modulesPath := t.TempDir()
	reportDir := filepath.Join(t.TempDir(), "cov-out")

	prev := runTestRunnerWithDefaults
	t.Cleanup(func() { runTestRunnerWithDefaults = prev })
	var got pkgrunner.RunOptions
	runTestRunnerWithDefaults = func(_ context.Context, opts pkgrunner.RunOptions) error {
		got = opts
		return nil
	}

	t.Setenv("CHOYSUM_TEST_COVERAGE_INCLUDE", "service/**")
	t.Setenv("CHOYSUM_TEST_COVERAGE_EXCLUDE", "**/vendor/**")
	t.Setenv("CHOYSUM_TEST_COVERAGE_REPORT_DIR", reportDir)
	t.Setenv("CHOYSUM_TEST_COVERAGE_REPORTERS", "text,lcov")
	t.Setenv("CHOYSUM_TEST_COVERAGE_LINES", "80")
	t.Setenv("CHOYSUM_TEST_COVERAGE_FUNCTIONS", "75")
	t.Setenv("CHOYSUM_TEST_COVERAGE_BRANCHES", "70")
	t.Setenv("CHOYSUM_TEST_COVERAGE_STATEMENTS", "85")

	cmd := newTestUnitCmdFromScope(func() scope.Scope {
		return &commandTestScope{ctx: context.Background(), cfg: newCommandTestConfig(modulesPath)}
	})
	if err := cmd.Flags().Set("tap-stdout", "false"); err != nil {
		t.Fatal(err)
	}
	if err := cmd.Flags().Set("coverage", "true"); err != nil {
		t.Fatal(err)
	}
	if err := cmd.RunE(cmd, []string{"demo"}); err != nil {
		t.Fatalf("RunE: %v", err)
	}
	if !got.Coverage {
		t.Fatal("expected Coverage=true")
	}
	if len(got.CoverageInclude) == 0 || got.CoverageInclude[0] != "service/**" {
		t.Fatalf("CoverageInclude = %#v", got.CoverageInclude)
	}
	if len(got.CoverageExclude) == 0 || got.CoverageExclude[0] != "**/vendor/**" {
		t.Fatalf("CoverageExclude = %#v", got.CoverageExclude)
	}
	if got.CoverageReportDir != reportDir {
		t.Fatalf("CoverageReportDir = %q", got.CoverageReportDir)
	}
	if got.CoverageLines != 80 || got.CoverageFunctions != 75 || got.CoverageBranches != 70 || got.CoverageStatements != 85 {
		t.Fatalf("thresholds = lines=%d funcs=%d branches=%d stmts=%d", got.CoverageLines, got.CoverageFunctions, got.CoverageBranches, got.CoverageStatements)
	}
	if len(got.CoverageReporters) != 2 || got.CoverageReporters[0] != "text" || got.CoverageReporters[1] != "lcov" {
		t.Fatalf("CoverageReporters = %#v, want [text lcov]", got.CoverageReporters)
	}
}

func TestNewTestUnitCmd_TimeoutWithoutFlagUsesGenericMessage(t *testing.T) {
	lockRunTestRunnerHook(t)
	modulesPath := t.TempDir()
	prev := runTestRunnerWithDefaults
	t.Cleanup(func() { runTestRunnerWithDefaults = prev })
	runTestRunnerWithDefaults = func(context.Context, pkgrunner.RunOptions) error {
		return context.DeadlineExceeded
	}

	cmd := newTestUnitCmdFromScope(func() scope.Scope {
		return &commandTestScope{ctx: context.Background(), cfg: newCommandTestConfig(modulesPath)}
	})
	if err := cmd.Flags().Set("tap-stdout", "false"); err != nil {
		t.Fatal(err)
	}
	err := cmd.RunE(cmd, []string{"demo"})
	if err == nil || !strings.Contains(err.Error(), "test run timed out:") || strings.Contains(err.Error(), "after") {
		t.Fatalf("err = %v", err)
	}
	if !cmd.SilenceUsage {
		t.Fatal("expected SilenceUsage")
	}
}

func TestNewTestUnitCmd_NilFactoryInputOnTapStdout(t *testing.T) {
	modulesPath := t.TempDir()
	cmd := newTestUnitCmd(
		func() scope.Scope { return &commandTestScope{ctx: context.Background(), cfg: nil} },
		func() cliruntime.Options { return testUnitRuntimeOptions(modulesPath) },
	)
	err := cmd.RunE(cmd, []string{"demo"})
	if err == nil || !strings.Contains(err.Error(), "config is not initialized") {
		t.Fatalf("err = %v", err)
	}
}

func TestNewTestUnitCmd_NilFactoryInputOnRuntimeLogLevel(t *testing.T) {
	modulesPath := t.TempDir()
	cmd := newTestUnitCmd(
		func() scope.Scope { return &commandTestScope{ctx: context.Background(), cfg: nil} },
		func() cliruntime.Options { return testUnitRuntimeOptions(modulesPath) },
	)
	if err := cmd.Flags().Set("tap-stdout", "false"); err != nil {
		t.Fatal(err)
	}
	err := cmd.RunE(cmd, []string{"demo"})
	if err == nil || !strings.Contains(err.Error(), "config is not initialized") {
		t.Fatalf("err = %v", err)
	}
}

func TestNewTestUnitCmd_RebuildScopeNilForRuntimeLogLevel(t *testing.T) {
	// Empty environment makes scope.NewScope return nil via RebuildScope.
	cfg := newCommandTestConfig(t.TempDir())
	cfg.Server = config.NewDefaultServerConfig()
	cfg.Server.Environment = ""
	cmd := newTestUnitCmdFromScope(func() scope.Scope {
		return &commandTestScope{ctx: context.Background(), cfg: cfg}
	})
	if err := cmd.Flags().Set("tap-stdout", "false"); err != nil {
		t.Fatal(err)
	}
	err := cmd.RunE(cmd, []string{"demo"})
	if err == nil || !strings.Contains(err.Error(), "failed to initialize scope for runtime log level") {
		t.Fatalf("err = %v", err)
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

func TestI18nSyncStatusNilScopeAndEmptyModulesPath(t *testing.T) {
	if err := execI18n(t, nil, "sync", "--lang", "zh_CN", "demo"); err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("sync nil scope = %v", err)
	}
	if err := execI18n(t, nil, "status", "--lang", "zh_CN", "demo"); err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("status nil scope = %v", err)
	}

	emptyCfg := newCommandTestConfig(t.TempDir())
	emptyCfg.ModulesPath = ""
	env := &commandTestScope{cfg: emptyCfg}
	if err := execI18n(t, env, "sync", "--lang", "zh_CN", "demo"); err == nil || !strings.Contains(err.Error(), "modules path is empty") {
		t.Fatalf("sync empty modules = %v", err)
	}
	if err := execI18n(t, env, "status", "--lang", "zh_CN", "demo"); err == nil || !strings.Contains(err.Error(), "modules path is empty") {
		t.Fatalf("status empty modules = %v", err)
	}
}

func TestI18nExtractModuleFailure(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("permission bits do not constrain root")
	}
	modulesPath := t.TempDir()
	mod := filepath.Join(modulesPath, "demo")
	if err := os.MkdirAll(filepath.Join(mod, "web"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mod, "package.json"), []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(modulesPath, "tsconfig.json"), []byte(`{"compilerOptions":{"paths":{}}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	// Unreadable source file forces ExtractModule to fail while scanning.
	src := filepath.Join(mod, "web", "Broken.ts")
	if err := os.WriteFile(src, []byte("export const x = _t('hi')\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(src, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(src, 0o644) })
	if _, err := os.ReadFile(src); err == nil {
		t.Skip("filesystem ignores file permission bits")
	}
	env := &commandTestScope{cfg: newCommandTestConfig(modulesPath)}
	err := execI18n(t, env, "extract", "demo")
	if err == nil || !strings.Contains(err.Error(), "i18n extract demo") {
		t.Fatalf("extract fail = %v", err)
	}
}

func TestNewE2ECmd_ArgsAcceptsModule(t *testing.T) {
	t.Parallel()
	cmd := newE2ECmd(func() scope.Scope { return nil }, func() cliruntime.Options { return testUnitRuntimeOptions(t.TempDir()) })
	if err := cmd.Args(cmd, []string{"auth"}); err != nil {
		t.Fatalf("Args = %v", err)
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
