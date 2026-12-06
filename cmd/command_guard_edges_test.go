// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"

	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/spf13/cobra"
)

func execI18n(t *testing.T, env scope.Scope, args ...string) error {
	t.Helper()
	root := newI18nCmd(func() scope.Scope { return env })
	root.SilenceErrors = true
	root.SilenceUsage = true
	root.SetOut(io.Discard)
	root.SetErr(io.Discard)
	root.SetArgs(args)
	return root.Execute()
}

func TestResolveRunConfigPathFlagAndStatGuards(t *testing.T) {
	cmd := &cobra.Command{Use: "run"}
	_, err := resolveRunConfigPath(cmd)
	if err == nil || err.exitCode != 2 || err.errMsg != "invalid config flag" || err.reason != "failed to read --config" || err.next != "fix --config and retry" {
		t.Fatalf("missing flag = %#v", err)
	}

	root := t.TempDir()
	blocker := filepath.Join(root, "blocker")
	if writeErr := os.WriteFile(blocker, []byte("x"), 0o600); writeErr != nil {
		t.Fatal(writeErr)
	}
	nested := filepath.Join(blocker, "config.yaml")
	flagged := &cobra.Command{Use: "run"}
	flagged.Flags().String("config", nested, "")
	if setErr := flagged.Flags().Set("config", nested); setErr != nil {
		t.Fatal(setErr)
	}
	_, err = resolveRunConfigPath(flagged)
	if err == nil || err.exitCode != 3 || err.reason != "file not found or permission denied" || !strings.Contains(err.errMsg, nested) || err.next != runConfigGenerateNext {
		t.Fatalf("unreadable path = %#v", err)
	}

	t.Run("default config stat denied", func(t *testing.T) {
		if os.Geteuid() == 0 {
			t.Skip("permission bits do not constrain root")
		}
		work := t.TempDir()
		t.Chdir(work)
		if chmodErr := os.Chmod(work, 0); chmodErr != nil {
			t.Fatal(chmodErr)
		}
		t.Cleanup(func() { _ = os.Chmod(work, 0o700) })
		if _, statErr := os.Stat("config.yaml"); statErr == nil {
			t.Skip("mode 000 does not block stat")
		}
		empty := &cobra.Command{Use: "run"}
		empty.Flags().String("config", "", "")
		_, err := resolveRunConfigPath(empty)
		if err == nil || err.exitCode != 3 || err.errMsg != "cannot resolve default config file" || !strings.Contains(err.reason, "stat config file failed") || err.next != "fix the default config path permissions and retry" {
			t.Fatalf("default config stat = %#v", err)
		}
	})
}

func TestResolveRunConfigPathUsesExistingDefaultFile(t *testing.T) {
	work := t.TempDir()
	cfgPath := filepath.Join(work, "config.yaml")
	if err := os.WriteFile(cfgPath, []byte("db:\n  dialect: sqlite\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Chdir(work)

	cmd := &cobra.Command{Use: "run"}
	cmd.Flags().String("config", "", "")
	got, runErr := resolveRunConfigPath(cmd)
	if runErr != nil {
		t.Fatalf("resolve default file: %#v", runErr)
	}
	gotPath, err := filepath.EvalSymlinks(got)
	if err != nil {
		t.Fatal(err)
	}
	wantPath, err := filepath.EvalSymlinks(cfgPath)
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Clean(gotPath) != filepath.Clean(wantPath) {
		t.Fatalf("config path = %q, want %q", gotPath, wantPath)
	}
}

func TestI18nRunEMissingOptionsAndBadInputs(t *testing.T) {
	env := &commandTestScope{}
	for _, args := range [][]string{
		{"extract", "demo"},
		{"sync", "--lang", "zh_CN", "demo"},
		{"status", "--lang", "zh_CN", "demo"},
	} {
		err := execI18n(t, env, args...)
		if err == nil || !strings.Contains(err.Error(), "missing runtime options") {
			t.Fatalf("%v = %v", args, err)
		}
	}

	modules := t.TempDir()
	scoped := &commandTestScope{cfg: newCommandTestConfig(modules)}
	if err := execI18n(t, scoped, "extract", "../evil"); err == nil || !strings.Contains(err.Error(), "invalid module name") {
		t.Fatalf("invalid module = %v", err)
	}
	if err := execI18n(t, scoped, "sync", "--lang", "zh_CN", "missing"); err == nil || !strings.Contains(err.Error(), "not found") {
		t.Fatalf("sync missing = %v", err)
	}
	if err := execI18n(t, scoped, "status", "--lang", "zh_CN", "missing"); err == nil || !strings.Contains(err.Error(), "not found") {
		t.Fatalf("status missing = %v", err)
	}

	demo := filepath.Join(modules, "demo")
	if err := os.Mkdir(demo, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(modules, "tsconfig.json"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := execI18n(t, scoped, "extract", "demo"); err == nil || !strings.Contains(err.Error(), "load path alias") {
		t.Fatalf("extract alias = %v", err)
	}
	if err := execI18n(t, scoped, "status", "--lang", "zh_CN", "--skip-pot-check", "demo"); err == nil || !strings.Contains(err.Error(), "load path alias") {
		t.Fatalf("status alias = %v", err)
	}
}

func TestResolveI18nModulesSkipsNoiseAndUnreadablePath(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, ".hidden"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, ".hidden", "package.json"), []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "notes.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(root, "auth"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "auth", "package.json"), []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := resolveI18nModules(root, true, nil)
	if err != nil || len(got) != 1 || got[0] != "auth" {
		t.Fatalf("all = %v %v", got, err)
	}
	got, err = resolveI18nModules(root, false, []string{" ", "auth"})
	if err != nil || len(got) != 1 || got[0] != "auth" {
		t.Fatalf("blank name = %v %v", got, err)
	}

	file := filepath.Join(t.TempDir(), "not-a-dir")
	if err := os.WriteFile(file, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := resolveI18nModules(file, true, nil); err == nil || !strings.Contains(err.Error(), "read modules path") {
		t.Fatalf("readdir = %v", err)
	}
}

func TestRunModuleSearchLocalSkipsFiles(t *testing.T) {
	modules := t.TempDir()
	if err := os.WriteFile(filepath.Join(modules, "notes.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(modules, "auth"), 0o755); err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	cmd := &cobra.Command{}
	cmd.SetOut(&out)
	env := &commandTestScope{cfg: newCommandTestConfig(modules)}
	err := runModuleSearchLocal(cmd, env, cliruntime.Options{
		ModulesPath:        modules,
		DefaultChoysumPath: filepath.Join(modules, ".choysum"),
	}, "auth")
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(out.String()) != "auth" {
		t.Fatalf("search output = %q", out.String())
	}
	out.Reset()
	if err := runModuleSearchLocal(cmd, env, cliruntime.Options{
		ModulesPath:        modules,
		DefaultChoysumPath: filepath.Join(modules, ".choysum"),
	}, "notes"); err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(out.String()) != `No modules matched query "notes"` {
		t.Fatalf("file search output = %q", out.String())
	}
}
