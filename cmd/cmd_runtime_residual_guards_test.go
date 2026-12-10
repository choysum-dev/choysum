// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	"github.com/choysum-dev/choysum/internal/config/snapshot"
	i18nstatus "github.com/choysum-dev/choysum/internal/i18n/status"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func writeMinimalCommandConfig(t *testing.T) string {
	t.Helper()
	tmp := t.TempDir()
	for _, name := range []string{"modules", "dist", "tmp", ".choysum"} {
		if err := os.MkdirAll(filepath.Join(tmp, name), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	cfgPath := filepath.Join(tmp, "config.yaml")
	body := "default_choysum_path: \"" + filepath.Join(tmp, ".choysum") + "\"\n" +
		"modules_path: \"" + filepath.Join(tmp, "modules") + "\"\n" +
		"dist_path: \"" + filepath.Join(tmp, "dist") + "\"\n" +
		"tmp_path: \"" + filepath.Join(tmp, "tmp") + "\"\n" +
		"db:\n  dialect: sqlite\n  dsn: \"" + filepath.Join(tmp, ".choysum", "choysum.sqlite") + "\"\n"
	if err := os.WriteFile(cfgPath, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	return cfgPath
}

func TestNewCommandRuntimeScope_NilConfigOptions(t *testing.T) {
	prev := commandNewScopeInputConfigOptions
	t.Cleanup(func() { commandNewScopeInputConfigOptions = prev })
	commandNewScopeInputConfigOptions = func(*snapshot.ConfigSnapshot) *cliruntime.ScopeInputConfigOptions {
		return nil
	}
	cfgPath := writeMinimalCommandConfig(t)
	_, _, err := newCommandRuntimeScope(context.Background(), cfgPath, true)
	if err == nil || !strings.Contains(err.Error(), "failed to parse config options") {
		t.Fatalf("err = %v", err)
	}
}

func TestNewCommandRuntimeScope_ValidateFailure(t *testing.T) {
	prev := commandNewScopeInputConfigOptions
	t.Cleanup(func() { commandNewScopeInputConfigOptions = prev })
	commandNewScopeInputConfigOptions = func(snap *snapshot.ConfigSnapshot) *cliruntime.ScopeInputConfigOptions {
		opts := cliruntime.NewScopeInputConfigOptions(snap)
		if opts == nil {
			return nil
		}
		opts.DefaultChoysumPath = ""
		opts.ModulesPath = ""
		opts.TmpPath = ""
		return opts
	}
	cfgPath := writeMinimalCommandConfig(t)
	_, _, err := newCommandRuntimeScope(context.Background(), cfgPath, true)
	if err == nil || !strings.Contains(err.Error(), "invalid cli runtime options") {
		t.Fatalf("err = %v", err)
	}
}

func TestNewCommandRuntimeScope_NilLightweightScope(t *testing.T) {
	prev := commandNewScopeWithoutDB
	t.Cleanup(func() { commandNewScopeWithoutDB = prev })
	commandNewScopeWithoutDB = func(context.Context, scope.FactoryInput, *slog.Logger) scope.Scope {
		return nil
	}
	cfgPath := writeMinimalCommandConfig(t)
	_, _, err := newCommandRuntimeScope(context.Background(), cfgPath, true)
	if err == nil || !strings.Contains(err.Error(), "failed to initialize scope") {
		t.Fatalf("err = %v", err)
	}
}

func TestNewCommandRuntimeScope_NilFullScope(t *testing.T) {
	prev := commandNewScope
	t.Cleanup(func() { commandNewScope = prev })
	commandNewScope = func(context.Context, scope.FactoryInput, *slog.Logger) scope.Scope {
		return nil
	}
	cfgPath := writeMinimalCommandConfig(t)
	_, _, err := newCommandRuntimeScope(context.Background(), cfgPath, false)
	if err == nil || !strings.Contains(err.Error(), "failed to initialize scope") {
		t.Fatalf("err = %v", err)
	}
}

func TestResolveI18nModules_RelFailure(t *testing.T) {
	prev := i18nFilepathRel
	t.Cleanup(func() { i18nFilepathRel = prev })
	i18nFilepathRel = func(string, string) (string, error) {
		return "", errors.New("rel blocked")
	}
	modulesPath := t.TempDir()
	if err := os.MkdirAll(filepath.Join(modulesPath, "app"), 0o755); err != nil {
		t.Fatal(err)
	}
	_, err := resolveI18nModules(modulesPath, false, []string{"app"})
	if err == nil || !strings.Contains(err.Error(), "invalid module name") {
		t.Fatalf("err = %v", err)
	}
}

func TestI18nStatusCmd_StatusReportError(t *testing.T) {
	prev := i18nStatusReport
	t.Cleanup(func() { i18nStatusReport = prev })
	i18nStatusReport = func(i18nstatus.Options) (*i18nstatus.Report, error) {
		return nil, errors.New("status boom")
	}

	modulesPath := t.TempDir()
	if err := os.MkdirAll(filepath.Join(modulesPath, "app"), 0o755); err != nil {
		t.Fatal(err)
	}
	cfg := newCommandTestConfig(modulesPath)
	cmd := newI18nStatusCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"app", "--lang", "zh_CN"})
	err := cmd.Execute()
	if err == nil || !strings.Contains(err.Error(), "status boom") {
		t.Fatalf("err = %v", err)
	}
}

type errWriter struct{}

func (errWriter) Write([]byte) (int, error) { return 0, errors.New("write boom") }

func TestI18nStatusCmd_JSONEncodeError(t *testing.T) {
	prev := i18nStatusReport
	t.Cleanup(func() { i18nStatusReport = prev })
	i18nStatusReport = func(i18nstatus.Options) (*i18nstatus.Report, error) {
		return &i18nstatus.Report{}, nil
	}

	modulesPath := t.TempDir()
	if err := os.MkdirAll(filepath.Join(modulesPath, "app"), 0o755); err != nil {
		t.Fatal(err)
	}
	cfg := newCommandTestConfig(modulesPath)
	cmd := newI18nStatusCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	cmd.SetOut(errWriter{})
	cmd.SetErr(&bytes.Buffer{})
	cmd.SetArgs([]string{"app", "--lang", "zh_CN", "--json"})
	err := cmd.Execute()
	if err == nil || !strings.Contains(err.Error(), "write boom") {
		t.Fatalf("err = %v", err)
	}
}
