// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package tmpdir

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestCLITestContextPathHelpers(t *testing.T) {
	t.Parallel()
	if CLITestTmpRootFromContext(nil) != "" || CLITestRunHomeFromContext(nil) != "" {
		t.Fatal("nil context accessors")
	}
	if ContextWithCLITestTmpRoot(nil, "  ") == nil {
		t.Fatal("empty tmp root should still return context")
	}
	if ContextWithCLITestRunHome(nil, "") == nil {
		t.Fatal("empty run home should still return context")
	}

	ctx := ContextWithCLITestTmpRoot(nil, "/tmp/cli-root")
	if got := CLITestTmpRootFromContext(ctx); got != "/tmp/cli-root" {
		t.Fatalf("tmp root = %q", got)
	}
	ctx = ContextWithCLITestRunHome(ctx, "/tmp/run-home")
	if got := CLITestRunHomeFromContext(ctx); got != "/tmp/run-home" {
		t.Fatalf("run home = %q", got)
	}
	if got := EffectiveCLITestTmpRoot(ctx, "/ignored"); got != "/tmp/cli-root" {
		t.Fatalf("effective override = %q", got)
	}
	if got := EffectiveCLITestTmpRoot(context.Background(), "  /fallback  "); got != "/fallback" {
		t.Fatalf("effective fallback = %q", got)
	}
	if got := EffectiveCLITestRunHome(ctx); got != "/tmp/run-home" {
		t.Fatalf("effective run home = %q", got)
	}
}

func TestBindCLITestRuntimePaths_SuccessAndErrors(t *testing.T) {
	prevMkdir := osMkdirAll
	t.Cleanup(func() { osMkdirAll = prevMkdir })

	tmpRoot := t.TempDir()
	t.Setenv(EnvCLITestTMP, tmpRoot)

	ctx, gotTmp, runHome, err := BindCLITestRuntimePaths(nil, "")
	if err != nil || gotTmp == "" || runHome == "" || TestingRunIDFromContext(ctx) == "" {
		t.Fatalf("bind = tmp=%q home=%q err=%v", gotTmp, runHome, err)
	}

	osMkdirAll = func(string, os.FileMode) error { return errors.New("mkdir denied") }
	if _, _, _, err := BindCLITestRuntimePaths(context.Background(), t.TempDir()); err == nil {
		t.Fatal("expected mkdir failure via CLITestTmpRoot")
	}
}

func TestBindCLITestRuntimePaths_ResolveHomeError(t *testing.T) {
	tmpRoot := t.TempDir()
	t.Setenv(EnvCLITestTMP, tmpRoot)
	prevAbs := filepathAbs
	t.Cleanup(func() { filepathAbs = prevAbs })
	filepathAbs = func(string) (string, error) { return "", errors.New("abs fail") }
	// normalizeTmpRoot still accepts when Abs fails (keeps relative), but Link/home may fail later.
	// Force ResolveCLITestingRunHome failure via mkdir seam after tmp root created.
	prevMkdir := osMkdirAll
	t.Cleanup(func() { osMkdirAll = prevMkdir })
	calls := 0
	osMkdirAll = func(path string, mode os.FileMode) error {
		calls++
		if calls > 1 {
			return errors.New("home mkdir denied")
		}
		return prevMkdir(path, mode)
	}
	if _, _, _, err := BindCLITestRuntimePaths(context.Background(), filepath.Join(tmpRoot, "ws")); err == nil {
		t.Fatal("expected resolve home error")
	}
}
