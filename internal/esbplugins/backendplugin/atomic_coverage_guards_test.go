// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendplugin

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/esbplugins"
	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestIsEntryPointPath_NormalizedEntryEquals(t *testing.T) {
	t.Parallel()
	plugin := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{EntryPoint: "./service/index.ts"}}
	if !plugin.isEntryPointPath("service/index") {
		t.Fatal("normalized import path must match entry")
	}
}

func TestIsEntryPointPath_ModuleJoinedSameFile(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	entryRel := "service/index.ts"
	entryAbs := filepath.Join(dir, filepath.FromSlash(entryRel))
	plugin := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{
		EntryPoint: entryRel,
		Module:     &meta.Module{Path: dir},
	}}
	// Resolved absolute path should match via SameFilePath on joined path even when normalization differs.
	if !plugin.isEntryPointPath(filepath.Join(dir, "service", "index.ts")) {
		t.Fatal("module-joined absolute entry path must match")
	}
	if !plugin.isEntryPointPath(entryAbs) {
		t.Fatal("absolute entry path must match")
	}
}

func TestReplaceModuleSpecReferenceIdent_BadModelDecoratorJSON(t *testing.T) {
	t.Parallel()
	runtimeScope := newPluginTestScope()
	modelDecoratorModuleSpec, modelDecoratorReferenceIdent := meta.ModelDecoratorModuleSpec(runtimeScope)
	plugin := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{
		Env:    runtimeScope,
		Module: &meta.Module{Path: "/virtual/modules/auth", ApplicationStr: "auth"},
	}}
	result := &parser.ParserResult{
		Path: "/virtual/modules/auth/service/models/bad.ts",
		Model: &meta.Model{
			Decorators: []*meta.Decorator{{
				Name:           "Model",
				ModuleSpecPath: modelDecoratorModuleSpec,
				ReferenceIdent: modelDecoratorReferenceIdent,
				Arguments: []*meta.Argument{
					{Value: `'Bad'`, Type: "Literal"},
					{Value: `{not-json`, Type: "ObjectLiteral"},
				},
			}},
		},
	}
	err := plugin.replaceModuleSpecReferenceIdent([]*parser.ParserResult{result})
	if err == nil || !strings.Contains(err.Error(), "error unmarshal model decorator options") {
		t.Fatalf("expected unmarshal error, got %v", err)
	}
}

func TestReplaceModuleSpecReferenceIdent_UpdatesDecoratorAliases(t *testing.T) {
	t.Parallel()
	runtimeScope := newPluginTestScope()
	modelDecoratorModuleSpec, modelDecoratorReferenceIdent := meta.ModelDecoratorModuleSpec(runtimeScope)
	alias := "@/model-alias"
	plugin := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{
		Env:    runtimeScope,
		Module: &meta.Module{Path: "/virtual/modules/auth", ApplicationStr: "auth"},
		TsExports: map[string]map[string]*parser.Export{
			alias: {"Model": {ModuleSpecPath: modelDecoratorModuleSpec, ReferenceIdent: modelDecoratorReferenceIdent}},
		},
	}}
	decorator := &meta.Decorator{Name: "Model", ModuleSpecPath: alias, ReferenceIdent: "Model", Arguments: []*meta.Argument{{Value: `'X'`, Type: "Literal"}}}
	result := &parser.ParserResult{
		Path:  "/virtual/modules/auth/service/models/x.ts",
		Model: &meta.Model{Decorators: []*meta.Decorator{decorator}},
	}
	if err := plugin.replaceModuleSpecReferenceIdent([]*parser.ParserResult{result}); err != nil {
		t.Fatal(err)
	}
	if decorator.ModuleSpecPath != modelDecoratorModuleSpec || decorator.ReferenceIdent != modelDecoratorReferenceIdent {
		t.Fatalf("decorator alias not resolved: %#v", decorator)
	}
}

func TestInjectModelApplication_SkipsInvalidRawOffsets(t *testing.T) {
	t.Parallel()
	runtimeScope := newPluginTestScope()
	plugin := newBackendPluginForInjectTest(t, runtimeScope)
	modelDecoratorModuleSpec, _ := meta.ModelDecoratorModuleSpec(runtimeScope)
	raw := "@Model('User')\nexport default class User {}\n"
	result := &parser.ParserResult{
		Path:       "/virtual/modules/auth/service/user.ts",
		RawContent: raw,
		ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
			ModuleSpecPath: modelDecoratorModuleSpec,
			ReferenceIdent: "Model",
			Arguments:      []*parser.Argument{{Type: "Literal", End: 0}},
		}}},
	}
	if err := plugin.injectModelApplication([]*parser.ParserResult{result}); err != nil {
		t.Fatalf("invalid offsets should be skipped, got %v", err)
	}
	if result.Content != raw {
		t.Fatalf("expected unchanged content, got:\n%s", result.Content)
	}
}

func TestBackendPluginGetParserResults_PropagateReplaceError(t *testing.T) {
	runtimeScope := newPluginTestScope()
	modelDecoratorModuleSpec, _ := meta.ModelDecoratorModuleSpec(runtimeScope)
	plugin := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{
		Env:              runtimeScope,
		Module:           &meta.Module{Path: "/virtual/modules/auth", ApplicationStr: "auth"},
		ParserResultChan: make(chan *parser.ParserResult, 1),
		TsExports:        map[string]map[string]*parser.Export{},
		ParserResults:    make([]*parser.ParserResult, 0),
	}}
	plugin.ParserResultChan <- &parser.ParserResult{
		Path: "/virtual/modules/auth/service/models/bad.ts",
		Model: &meta.Model{
			Decorators: []*meta.Decorator{{
				Name:           "Model",
				ModuleSpecPath: modelDecoratorModuleSpec,
				ReferenceIdent: "Model",
				Arguments: []*meta.Argument{
					{Value: `'Bad'`, Type: "Literal"},
					{Value: `{`, Type: "ObjectLiteral"},
				},
			}},
		},
		ModelExtendsProperty: &parser.PropertyNode{ModuleSpecPath: "@/missing", ReferenceIdent: "NamedExport"},
	}
	_, err := plugin.GetParserResults()
	if err == nil || !strings.Contains(err.Error(), "model should extend default") {
		t.Fatalf("expected replace error, got %v", err)
	}
}

func TestBackendPluginGetParserResults_PropagateInjectError(t *testing.T) {
	runtimeScope, db := newPluginSessionTestScope(t)
	migrateBackendPluginMetadata(t, db)
	plugin := newBackendPluginForInjectTest(t, runtimeScope)
	modelDecoratorModuleSpec, _ := meta.ModelDecoratorModuleSpec(runtimeScope)
	raw := "@Model('User')\nexport default class User {}\n"
	argEnd := mustIndex(t, raw, "'User'") + len("'User'")
	parserResult := &parser.ParserResult{
		Path:       filepath.Join(runtimeScope.cfg.ModulesPath, "auth", "service", "user.ts"),
		RawContent: raw,
		Model:      &meta.Model{Name: "User", Path: filepath.Join(runtimeScope.cfg.ModulesPath, "auth", "service", "user.ts")},
		ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
			ModuleSpecPath: modelDecoratorModuleSpec,
			ReferenceIdent: "Model",
			Arguments:      []*parser.Argument{{Type: "Literal", End: argEnd}},
		}}},
	}
	plugin.ParserResultChan = make(chan *parser.ParserResult, 1)
	plugin.ParserResults = make([]*parser.ParserResult, 0)
	plugin.ParserResultChan <- parserResult

	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	_, err = plugin.GetParserResults()
	if err == nil || !strings.Contains(err.Error(), "failed to batch load external models") {
		t.Fatalf("expected inject error, got %v", err)
	}
}

func TestSetFieldMeta_RoundAndNumericEdgeBranches(t *testing.T) {
	t.Parallel()
	runtimeScope := newPluginTestScope()
	fieldDecoratorModuleSpec, fieldDecoratorReferenceIdent := meta.FieldDecoratorModuleSpec(runtimeScope)
	modelDecoratorModuleSpec, modelDecoratorReferenceIdent := meta.ModelDecoratorModuleSpec(runtimeScope)
	plugin := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{
		Env:    runtimeScope,
		Module: &meta.Module{Path: "/virtual/modules/auth", ApplicationStr: "auth"},
	}}

	result := &parser.ParserResult{
		Path: "/virtual/modules/auth/service/models/edge.ts",
		Model: &meta.Model{
			Name: "Edge",
			Decorators: []*meta.Decorator{{
				Name:           "Model",
				ModuleSpecPath: modelDecoratorModuleSpec,
				ReferenceIdent: modelDecoratorReferenceIdent,
				Arguments:      []*meta.Argument{{Value: `{"parentField":"parentId"}`, Type: "ObjectLiteral"}},
			}},
			Fields: []*meta.Field{
				{
					Name: "RoundEdges",
					Decorators: []*meta.Decorator{{
						Name:           "Field",
						ModuleSpecPath: fieldDecoratorModuleSpec,
						ReferenceIdent: fieldDecoratorReferenceIdent,
						Arguments: []*meta.Argument{{Value: `{
							"type":"decimal",
							"column":{"size":"not-int","notNull":"yes","round":99,"index":true},
							"round":"",
							"select":{"round":"NOT_A_ROUND"}
						}`, Type: "ObjectLiteral"}},
					}},
				},
			},
		},
	}
	nilModel := &parser.ParserResult{Path: "/virtual/modules/auth/service/models/nil.go", Model: nil}
	if err := plugin.setFieldMeta([]*parser.ParserResult{nilModel, result}); err != nil {
		t.Fatalf("setFieldMeta: %v", err)
	}
	field := result.Model.Fields[0]
	if field.NotNull || field.Size != 0 {
		t.Fatalf("unexpected column edge handling: %#v", field)
	}
	if !field.Indexed {
		t.Fatal("bool index:true should mark field indexed")
	}
	if field.Round != nil {
		t.Fatalf("invalid round strings should stay nil, got %#v", field.Round)
	}
}

func TestSetFieldMeta_FindModelNameDBMiss(t *testing.T) {
	t.Parallel()
	runtimeScope, db := newPluginSessionTestScope(t)
	migrateBackendPluginMetadata(t, db)
	fieldDecoratorModuleSpec, fieldDecoratorReferenceIdent := meta.FieldDecoratorModuleSpec(runtimeScope)
	plugin := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{
		Env:    runtimeScope,
		Module: &meta.Module{Path: "/virtual/modules/auth", ApplicationStr: "auth"},
	}}
	result := &parser.ParserResult{
		Path: "/virtual/modules/auth/service/models/relation.ts",
		Model: &meta.Model{
			Name: "Relation",
			Fields: []*meta.Field{{
				Name:           "Parent",
				ModuleSpecPath: "/virtual/modules/missing/parent",
				Decorators: []*meta.Decorator{{
					Name:           "Field",
					ModuleSpecPath: fieldDecoratorModuleSpec,
					ReferenceIdent: fieldDecoratorReferenceIdent,
					Arguments:      []*meta.Argument{{Value: `{"type":"ManyToOne"}`, Type: "ObjectLiteral"}},
				}},
			}},
		},
	}
	if err := plugin.setFieldMeta([]*parser.ParserResult{result}); err != nil {
		t.Fatal(err)
	}
	if got := result.Model.Fields[0].RelationModel; got != "" {
		t.Fatalf("missing model path should leave relation empty, got %q", got)
	}
}