// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cmd

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	cliruntime "github.com/choysum-dev/choysum/internal/cli/runtime"
	internalorigin "github.com/choysum-dev/choysum/internal/module/origin"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/spf13/cobra"
)

func TestTypeFetchCmd_ArgsAndGuardrails_I15(t *testing.T) {
	t.Parallel()

	cmd := newTypeFetchCmd(func() scope.Scope { return nil })
	if err := cmd.Args(cmd, []string{"a", "b"}); err == nil || !strings.Contains(err.Error(), "at most 1 app argument") {
		t.Fatalf("two apps: %v", err)
	}
	if err := cmd.Flags().Set("all", "true"); err != nil {
		t.Fatalf("set --all: %v", err)
	}
	if err := cmd.Args(cmd, nil); err != nil {
		t.Fatalf("--all with no args: %v", err)
	}
	if err := cmd.Args(cmd, []string{"auth"}); err == nil || !strings.Contains(err.Error(), "--all cannot be used with an app argument") {
		t.Fatalf("--all with app: %v", err)
	}
	if err := cmd.RunE(cmd, nil); err == nil || !strings.Contains(err.Error(), "invalid scope") {
		t.Fatalf("nil scope: %v", err)
	}

	// Scope without PathsRuntimeOptions → missing runtime options.
	cmd = newTypeFetchCmd(func() scope.Scope { return &commandTestScope{} })
	if err := cmd.RunE(cmd, nil); err == nil || !strings.Contains(err.Error(), "missing runtime options") {
		t.Fatalf("missing runtime options: %v", err)
	}

	modulesPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	cfg.ModulesPath = "   "
	cmd = newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	if err := cmd.RunE(cmd, nil); err == nil || !strings.Contains(err.Error(), "modules path is empty") {
		t.Fatalf("empty modules path: %v", err)
	}

	cfg = newCommandTestConfig(modulesPath)
	cmd = newTypeFetchCmd(func() scope.Scope { return &commandTestScope{cfg: cfg} })
	var out bytes.Buffer
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs([]string{"--offline", "--all"})
	if err := cmd.Execute(); err != nil {
		t.Fatalf("--all with empty modules dir: %v", err)
	}
	if !strings.Contains(out.String(), "No modules found with package.json.") {
		t.Fatalf("expected empty-modules message, got %q", out.String())
	}
}

func TestResolveTypeFetchCompilerTypePackage_EmptyBase_I15(t *testing.T) {
	t.Parallel()
	if pkg, ver, ok := resolveTypeFetchCompilerTypePackage("/pkg"); ok || pkg != "" || ver != "" {
		t.Fatalf("leading slash should reject, got (%q,%q,%v)", pkg, ver, ok)
	}
	if pkg, ver, ok := resolveTypeFetchCompilerTypePackage("@1.2.3"); ok || pkg != "" || ver != "" {
		t.Fatalf("version-only scoped token should reject, got (%q,%q,%v)", pkg, ver, ok)
	}
}

func TestIsLikelyRunScopeDBInitError_I15(t *testing.T) {
	t.Parallel()
	if !isLikelyRunScopeDBInitError(errors.New("open database failed"), "") {
		t.Fatal("database keyword should match")
	}
	if isLikelyRunScopeDBInitError(errors.New("permission denied"), "custom") {
		t.Fatal("non-db message with unknown dialect should be false")
	}
	if isLikelyRunScopeDBInitError(nil, "sqlite") {
		t.Fatal("nil error should be false")
	}
}

func TestRunModuleSearchLocal_I15(t *testing.T) {
	t.Parallel()
	modulesPath := t.TempDir()
	choysumPath := t.TempDir()
	cfg := newCommandTestConfig(modulesPath)
	cfg.DefaultChoysumPath = choysumPath
	runtimeScope := &commandTestScope{cfg: cfg}
	workspaceRoot := internalorigin.WorkspaceRoot(runtimeScope)

	store := internalorigin.NewLockStore(internalorigin.WithLockStoreDefaultChoysumPath(choysumPath))
	if err := store.UpsertBinding(workspaceRoot, internalorigin.Binding{
		ModuleName: "lockonly",
		OriginType: internalorigin.OriginTypeRegistry,
		OriginRef:  "lockonly@v1.0.0",
	}); err != nil {
		t.Fatalf("upsert lock binding: %v", err)
	}

	opts := cliruntime.Options{ModulesPath: modulesPath, DefaultChoysumPath: choysumPath}
	cmd := &cobra.Command{Use: "search"}
	var out bytes.Buffer
	cmd.SetOut(&out)

	if err := runModuleSearchLocal(cmd, runtimeScope, opts, "   "); err == nil || !strings.Contains(err.Error(), "query is required") {
		t.Fatalf("empty query: %v", err)
	}

	if err := os.MkdirAll(filepath.Join(modulesPath, "auth"), 0o755); err != nil {
		t.Fatal(err)
	}
	out.Reset()
	if err := runModuleSearchLocal(cmd, runtimeScope, opts, "zzz"); err != nil {
		t.Fatalf("no match: %v", err)
	}
	if !strings.Contains(out.String(), `No modules matched query "zzz"`) {
		t.Fatalf("no-match output = %q", out.String())
	}

	out.Reset()
	if err := runModuleSearchLocal(cmd, runtimeScope, opts, "au"); err != nil {
		t.Fatalf("filesystem match: %v", err)
	}
	if got := out.String(); !strings.Contains(got, "auth") || strings.Contains(got, "lockonly") {
		t.Fatalf("filesystem match output = %q", got)
	}

	out.Reset()
	if err := runModuleSearchLocal(cmd, runtimeScope, opts, "lockonly"); err != nil {
		t.Fatalf("lock-only match: %v", err)
	}
	if got := out.String(); strings.TrimSpace(got) != "lockonly" {
		t.Fatalf("lock-only output = %q", got)
	}
	if _, err := os.Stat(filepath.Join(modulesPath, "lockonly")); !os.IsNotExist(err) {
		t.Fatalf("lock-only module must not exist on disk, stat err=%v", err)
	}
}
