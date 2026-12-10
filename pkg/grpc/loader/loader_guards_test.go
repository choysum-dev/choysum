// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package loader

import (
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/bufbuild/protocompile"
)

type stubResolver struct{}

func (stubResolver) FindFileByPath(string) (protocompile.SearchResult, error) {
	return protocompile.SearchResult{Source: strings.NewReader(`syntax = "proto3";`)}, nil
}

func TestMemoryResolverFindFileByPathBranches(t *testing.T) {
	loader := New()
	loader.memoryFs.Store("demo/local.proto", "syntax = \"proto3\";\n")

	resolver := &memoryResolver{loader: loader}
	result, err := resolver.FindFileByPath("demo/local.proto")
	if err != nil {
		t.Fatalf("memory hit error: %v", err)
	}
	if result.Source == nil {
		t.Fatal("expected reader for registered proto")
	}

	withFallback := &memoryResolver{
		loader:   loader,
		fallback: stubResolver{},
	}
	if _, err := withFallback.FindFileByPath("fallback/only.proto"); err != nil {
		t.Fatalf("fallback resolver error: %v", err)
	}

	withoutFallback := &memoryResolver{loader: loader}
	_, err = withoutFallback.FindFileByPath("demo/missing.proto")
	if err == nil || !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("missing path err = %v, want ErrNotExist", err)
	}
}

func TestCompileAppProtosRejectsInvalidSyntax(t *testing.T) {
	loader := New()
	loader.RegisterProto("broken/app.proto", `syntax = "proto3"; package broken.;`)

	err := loader.compileAppProtos("broken")
	if err == nil || !strings.Contains(err.Error(), "failed to compile proto files") {
		t.Fatalf("compileAppProtos() err = %v", err)
	}
}