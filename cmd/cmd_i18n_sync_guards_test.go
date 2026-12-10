// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestI18nSyncCmd_SyncsModulePo(t *testing.T) {
	modulesPath := t.TempDir()
	mod := filepath.Join(modulesPath, "demo")
	i18nDir := filepath.Join(mod, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mod, "package.json"), []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	pot := `msgid ""
msgstr ""

msgctxt "app@greeting"
msgid "Hello"
msgstr ""
`
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}

	cfg := newCommandTestConfig(modulesPath)
	env := &commandTestScope{cfg: cfg}
	cmd := newI18nSyncCmd(func() scope.Scope { return env })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SilenceErrors = true
	cmd.SilenceUsage = true
	cmd.SetArgs([]string{"--lang", "zh_CN", "demo"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("sync: %v", err)
	}
	if !strings.Contains(out.String(), "synced") || !strings.Contains(out.String(), "demo") {
		t.Fatalf("output = %q", out.String())
	}
}

func TestI18nStatusCmd_EmitsJSONWhenClean(t *testing.T) {
	modulesPath := t.TempDir()
	mod := filepath.Join(modulesPath, "demo")
	i18nDir := filepath.Join(mod, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mod, "package.json"), []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(modulesPath, "tsconfig.json"), []byte(`{"compilerOptions":{"paths":{}}}`), 0o644); err != nil {
		t.Fatal(err)
	}
	pot := `msgid ""
msgstr ""
`
	if err := os.WriteFile(filepath.Join(i18nDir, "demo.pot"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(i18nDir, "zh_CN.po"), []byte(pot), 0o644); err != nil {
		t.Fatal(err)
	}

	cfg := newCommandTestConfig(modulesPath)
	env := &commandTestScope{cfg: cfg}
	cmd := newI18nStatusCmd(func() scope.Scope { return env })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SilenceErrors = true
	cmd.SilenceUsage = true
	cmd.SetArgs([]string{"--lang", "zh_CN", "--json", "--skip-pot-check", "demo"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("status json: %v", err)
	}
	var payload map[string]any
	if err := json.Unmarshal(out.Bytes(), &payload); err != nil {
		t.Fatalf("json: %v body=%q", err, out.String())
	}
}

func TestResolveI18nModules_RejectsTraversalModuleRoot(t *testing.T) {
	root := t.TempDir()
	if _, err := resolveI18nModules(root, false, []string{"../outside"}); err == nil || !strings.Contains(err.Error(), "invalid module name") {
		t.Fatalf("traversal = %v", err)
	}
}

func TestNewI18nExtractCmd_RequiresScopeInRunE(t *testing.T) {
	cmd := newI18nExtractCmd(func() scope.Scope { return nil })
	cmd.SilenceErrors = true
	cmd.SilenceUsage = true
	cmd.SetArgs([]string{"demo"})
	if err := cmd.Execute(); err == nil || !strings.Contains(err.Error(), "scope is not initialized") {
		t.Fatalf("nil scope = %v", err)
	}
}

func TestI18nSyncCmd_MissingPotFails(t *testing.T) {
	modulesPath := t.TempDir()
	mod := filepath.Join(modulesPath, "demo")
	if err := os.MkdirAll(filepath.Join(mod, "i18n"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mod, "package.json"), []byte(`{}`), 0o644); err != nil {
		t.Fatal(err)
	}
	cfg := newCommandTestConfig(modulesPath)
	cmd := newI18nSyncCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	cmd.SilenceErrors = true
	cmd.SilenceUsage = true
	cmd.SetArgs([]string{"--lang", "zh_CN", "demo"})
	err := cmd.Execute()
	if err == nil || !strings.Contains(err.Error(), "i18n sync demo") {
		t.Fatalf("err = %v", err)
	}
}
