// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package typecheck

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/buke/typescript-go-internal/v7/pkg/locale"
)

func TestProgram_ServiceOK(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_ok")
	opts, err := BuildCompilerOptions(modules, repo)
	if err != nil {
		t.Fatal(err)
	}
	files, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService)
	if err != nil {
		t.Fatal(err)
	}
	host := newHost(newTypecheckFS(nil))
	program, err := buildProgram(context.Background(), host, files, modules, opts)
	if err != nil {
		t.Fatal(err)
	}
	diags, err := collectDiagnostics(t.Context(), program)
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range diags {
		if d.Category().Name() == "error" {
			t.Fatalf("unexpected error: %s", d.Localize(locale.Default))
		}
	}
}

func TestProgram_ServiceTypeError(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_err")
	opts, err := BuildCompilerOptions(modules, repo)
	if err != nil {
		t.Fatal(err)
	}
	files, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService)
	if err != nil {
		t.Fatal(err)
	}
	host := newHost(newTypecheckFS(nil))
	program, err := buildProgram(context.Background(), host, files, modules, opts)
	if err != nil {
		t.Fatal(err)
	}
	diags, err := collectDiagnostics(t.Context(), program)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, d := range diags {
		if d.Category().Name() != "error" {
			continue
		}
		if f := d.File(); f != nil && strings.Contains(filepath.ToSlash(f.FileName().AsString()), "bad.ts") {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("expected error on bad.ts, got %d diagnostics", len(diags))
	}
}

func TestBuildProgram_NormalizesCurrentDir(t *testing.T) {
	repo, modules := fixtureRoots(t, "service_ok")
	opts, err := BuildCompilerOptions(modules, repo)
	if err != nil {
		t.Fatal(err)
	}
	files, err := CollectRootFiles(t.Context(), modules, "demo", ScopeService)
	if err != nil {
		t.Fatal(err)
	}
	host := newHost(newTypecheckFS(nil))
	for _, currentDir := range []string{"", ".", "modules"} {
		program, err := buildProgram(context.Background(), host, files, currentDir, opts)
		if err != nil {
			t.Fatalf("currentDir %q: %v", currentDir, err)
		}
		if program == nil {
			t.Fatalf("currentDir %q: nil program", currentDir)
		}
	}
}
