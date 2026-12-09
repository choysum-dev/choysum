// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendbuilder

import (
	"strings"
	"testing"

	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestUpdatePrebuildResult_SkipsNilAndEmptyExtends(t *testing.T) {
	t.Parallel()
	builder := &ModuleBuilder{}
	buildResult := &module.BuildResult{}
	module.SetParserResults(buildResult, []*parser.ParserResult{
		{Path: "/virtual/a.ts", Model: nil},
		{Path: "/virtual/b.ts", Model: &meta.Model{Name: "B", Extends: ""}},
	})
	if err := builder.updatePrebuildResult(buildResult); err != nil {
		t.Fatalf("updatePrebuildResult: %v", err)
	}
}

func TestRefreshModelExtendsProperty_NilGuards(t *testing.T) {
	t.Parallel()
	builder := &ModuleBuilder{}
	if err := builder.refreshModelExtendsProperty(nil); err != nil {
		t.Fatalf("nil parseResult: %v", err)
	}
	if err := builder.refreshModelExtendsProperty(&parser.ParserResult{}); err != nil {
		t.Fatalf("empty parseResult: %v", err)
	}
	if err := builder.refreshModelExtendsProperty(&parser.ParserResult{
		Path:  "/virtual/m.ts",
		Model: &meta.Model{Name: "M"},
	}); err != nil {
		t.Fatalf("nil runtimeScope: %v", err)
	}
}

func TestUpdateModelExtends_SameRawExtendsAndNilProperty(t *testing.T) {
	t.Parallel()
	builder := &ModuleBuilder{}
	extended := &meta.Model{Name: "Base", Path: "/virtual/base.ts"}

	same := &parser.ParserResult{
		Path: "/virtual/child.ts",
		Model: &meta.Model{
			Name:       "Child",
			Extends:    "/virtual/base.ts",
			RawExtends: "/virtual/base.ts",
		},
	}
	if err := builder.updateModelExtends(same, extended); err != nil {
		t.Fatalf("same raw/extends: %v", err)
	}

	namedOnly := &parser.ParserResult{
		Path: "/virtual/child.ts",
		Model: &meta.Model{
			Name:       "Child",
			Extends:    "/virtual/base.ts",
			RawExtends: "./Base",
		},
		Imports: map[string]*parser.Import{
			"Base": {ModuleSpecPath: "/virtual/base.ts", ReferenceIdent: "Base"},
		},
	}
	err := builder.updateModelExtends(namedOnly, extended)
	if err == nil || !strings.Contains(err.Error(), "has no default identifier") {
		t.Fatalf("named-only import err = %v", err)
	}

	missingProp := &parser.ParserResult{
		Path: "/virtual/child.ts",
		Model: &meta.Model{
			Name:       "Child",
			Extends:    "/virtual/base.ts",
			RawExtends: "./Base",
		},
	}
	err = builder.updateModelExtends(missingProp, extended)
	if err == nil || !strings.Contains(err.Error(), "model extends property is nil") {
		t.Fatalf("nil property err = %v", err)
	}
}

func TestGetTsParserAndPathAlias_UsesDefaultFactory(t *testing.T) {
	t.Parallel()
	modulesDir := t.TempDir()
	scope := newBuilderTestScope()
	scope.cfg.ModulesPath = modulesDir
	// Missing tsconfig triggers ParseTsconfigPathAlias error after factory creates parser.
	builder := &ModuleBuilder{
		runtimeScope: scope,
		module:       &meta.Module{ApplicationStr: "auth"},
	}
	_, _, err := builder.getTsParserAndPathAlias()
	if err == nil {
		t.Fatal("expected tsconfig path alias error")
	}
	if builder.tsParser == nil {
		t.Fatal("default factory should still assign tsParser before alias failure")
	}
}
