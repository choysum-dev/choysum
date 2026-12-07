// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"context"
	"errors"
	"testing"

	pkgrunner "github.com/choysum-dev/choysum/internal/testing/runner"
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
