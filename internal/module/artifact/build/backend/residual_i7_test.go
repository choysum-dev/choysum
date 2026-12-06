// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendbuilder

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestEntryPointImports_NilGuards_I7(t *testing.T) {
	t.Parallel()
	var nilBuilder *ModuleBuilder
	if got := nilBuilder.entryPointImports(); got == nil || len(got) != 0 {
		t.Fatalf("nil builder = %#v", got)
	}
	b := &ModuleBuilder{}
	if got := b.entryPointImports(); got == nil || len(got) != 0 {
		t.Fatalf("nil scope builder = %#v", got)
	}
	// Non-nil scope with nil Session must still hit the Session()==nil guard.
	nilSession := &ModuleBuilder{runtimeScope: &builderTestScope{session: nil}}
	if got := nilSession.entryPointImports(); got == nil || len(got) != 0 {
		t.Fatalf("nil session scope = %#v", got)
	}
}

func TestInsertImportIntoImportRegion_ExistingImports_I7(t *testing.T) {
	t.Parallel()
	content := "import A from './a'\nexport const x = 1"
	imports := map[string]*parser.Import{
		"./a":   {End: len("import A from './a'")},
		"./nil": nil,
	}
	got := insertImportIntoImportRegion(content, imports, "import B from './b'")
	if !strings.Contains(got, "import A from './a'\nimport B from './b'\nexport const x = 1") {
		t.Fatalf("insert after existing = %q", got)
	}

	// No trailing newline on import region: force sepBefore/sepAfter.
	content2 := "import A from './a'export const y = 2"
	imports2 := map[string]*parser.Import{
		"./a": {End: len("import A from './a'")},
	}
	got2 := insertImportIntoImportRegion(content2, imports2, "import C from './c'")
	if !strings.Contains(got2, "import A from './a'\nimport C from './c'\nexport const y = 2") {
		t.Fatalf("sep insert = %q", got2)
	}
}

func TestGetNewExtends_Empty_I7(t *testing.T) {
	t.Parallel()
	b := &ModuleBuilder{}
	got, err := b.getNewExtends(&meta.Model{Name: "X"})
	if err != nil || got != nil {
		t.Fatalf("empty extends = %#v err=%v", got, err)
	}
}

func TestCheckCircularDependency_Guards_I7(t *testing.T) {
	t.Parallel()
	b := &ModuleBuilder{}
	if err := b.checkCircularDependency(nil, nil, map[string]bool{}); err != nil {
		t.Fatalf("nil model: %v", err)
	}
	if err := b.checkCircularDependency(&meta.Model{Name: "A", Path: "/a"}, nil, map[string]bool{}); err != nil {
		t.Fatalf("empty extends: %v", err)
	}
	orphan := &meta.Model{Name: "A", Path: "/a", Extends: "/missing"}
	if err := b.checkCircularDependency(orphan, map[string]*meta.Model{}, map[string]bool{}); err != nil {
		t.Fatalf("missing parent should stop: %v", err)
	}
}
