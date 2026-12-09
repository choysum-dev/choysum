// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	pkgrunner "github.com/choysum-dev/choysum/internal/testing/runner"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestNewTestUnitCmd_SilencesGenericTestsFailedError(t *testing.T) {
	lockRunTestRunnerHook(t)
	modulesPath := t.TempDir()
	prev := runTestRunnerWithDefaults
	t.Cleanup(func() { runTestRunnerWithDefaults = prev })
	runTestRunnerWithDefaults = func(context.Context, pkgrunner.RunOptions) error {
		return errors.New("tests failed")
	}

	cmd := newTestUnitCmdFromScope(func() scope.Scope {
		return &commandTestScope{ctx: context.Background(), cfg: newCommandTestConfig(modulesPath)}
	})
	cmd.SetOut(nil)
	cmd.SetErr(nil)
	err := cmd.RunE(cmd, []string{"demo"})
	if err == nil || err.Error() != "tests failed" {
		t.Fatalf("err = %v", err)
	}
	if !cmd.SilenceErrors || !cmd.SilenceUsage {
		t.Fatalf("silence flags = errors:%v usage:%v", cmd.SilenceErrors, cmd.SilenceUsage)
	}
}

func TestNewTestUnitCmd_RunEReportsTimeout(t *testing.T) {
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
	if err := cmd.Flags().Set("timeout", "30s"); err != nil {
		t.Fatal(err)
	}
	err := cmd.RunE(cmd, []string{"demo"})
	if err == nil || !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("err = %v", err)
	}
	if !cmd.SilenceUsage {
		t.Fatal("expected SilenceUsage for timeout")
	}
}

func TestNewTestUnitCmd_RunEReportsCanceled(t *testing.T) {
	lockRunTestRunnerHook(t)
	modulesPath := t.TempDir()
	prev := runTestRunnerWithDefaults
	t.Cleanup(func() { runTestRunnerWithDefaults = prev })
	runTestRunnerWithDefaults = func(context.Context, pkgrunner.RunOptions) error {
		return context.Canceled
	}

	cmd := newTestUnitCmdFromScope(func() scope.Scope {
		return &commandTestScope{ctx: context.Background(), cfg: newCommandTestConfig(modulesPath)}
	})
	err := cmd.RunE(cmd, []string{"demo"})
	if err == nil || !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v", err)
	}
}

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

