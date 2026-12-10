// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendbuilder

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
)

func TestDeterministicModelAlias(t *testing.T) {
	t.Parallel()
	a := deterministicModelAlias(" /models/a.ts ", " /models/b.ts ")
	b := deterministicModelAlias("/models/a.ts", "/models/b.ts")
	if a != b {
		t.Fatalf("alias must be stable after trim: %q vs %q", a, b)
	}
	if !strings.HasPrefix(a, "model_") {
		t.Fatalf("unexpected alias %q", a)
	}
	// Seed is ordered modelPath|parentModelPath; swapped args must differ.
	if deterministicModelAlias("x", "y") == deterministicModelAlias("y", "x") {
		t.Fatal("different seed pairs must not collide casually")
	}
}

func TestNormalizeModuleSpecPath(t *testing.T) {
	t.Parallel()
	if got := normalizeModuleSpecPath("  /virtual/mod.ts  "); got != "/virtual/mod" {
		t.Fatalf("normalize = %q", got)
	}
	if got := normalizeModuleSpecPath(""); got != "" {
		t.Fatalf("blank = %q", got)
	}
}

func TestFindDefaultImportIdentifierByModulePath_MoreGuards(t *testing.T) {
	t.Parallel()
	imports := map[string]*parser.Import{
		"   ":    {ModuleSpecPath: "/virtual/parent", ReferenceIdent: "default"},
		"Named":  {ModuleSpecPath: "/virtual/parent.ts", ReferenceIdent: "Named"},
		"Parent": {ModuleSpecPath: "/virtual/parent", ReferenceIdent: "default"},
		"nil":    nil,
	}
	ident, found, hasDefault := findDefaultImportIdentifierByModulePath(imports, "/virtual/parent.ts")
	if ident != "Parent" || !found || !hasDefault {
		t.Fatalf("got %q found=%v hasDefault=%v", ident, found, hasDefault)
	}
	if ident, found, hasDefault := findDefaultImportIdentifierByModulePath(imports, "/virtual/missing.ts"); ident != "" || found || hasDefault {
		t.Fatalf("miss = %q found=%v hasDefault=%v", ident, found, hasDefault)
	}
	namedOnly := map[string]*parser.Import{
		"Named": {ModuleSpecPath: "/virtual/named", ReferenceIdent: "Named"},
	}
	if ident, found, hasDefault := findDefaultImportIdentifierByModulePath(namedOnly, "/virtual/named.ts"); ident != "" || !found || hasDefault {
		t.Fatalf("named-only = %q found=%v hasDefault=%v", ident, found, hasDefault)
	}
}
