// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendplugin

import (
	"errors"
	"os"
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

func TestIsEntryPointPath_NormalizedJoinedWithoutFileExtension(t *testing.T) {
	t.Parallel()
	dir := t.TempDir()
	entryRel := "service/index.ts"
	entryAbs := filepath.Join(dir, filepath.FromSlash(entryRel))
	if err := os.MkdirAll(filepath.Dir(entryAbs), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(entryAbs, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	plugin := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{
		EntryPoint: entryRel,
		Module:     &meta.Module{Path: dir},
	}}
	pathWithoutExt := filepath.Join(dir, "service", "index")
	if !plugin.isEntryPointPath(pathWithoutExt) {
		t.Fatal("path without .ts extension must match via normalized joined entry")
	}
}

func TestInjectModelApplication_SkipsNilApplicationProperty(t *testing.T) {
	t.Parallel()
	runtimeScope := newPluginTestScope()
	plugin := newBackendPluginForInjectTest(t, runtimeScope)
	modelDecoratorModuleSpec, _ := meta.ModelDecoratorModuleSpec(runtimeScope)

	raw := "@Model('User', { readonly: true })\nexport default class User {}\n"
	objectEnd := mustIndex(t, raw, "}") + 1
	result := &parser.ParserResult{
		Path:       "/virtual/modules/auth/service/user.ts",
		RawContent: raw,
		ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
			ModuleSpecPath: modelDecoratorModuleSpec,
			ReferenceIdent: "Model",
			Arguments: []*parser.Argument{
				{Type: "Literal", End: mustIndex(t, raw, "'User'") + len("'User'")},
				{
					Type:             "ObjectLiteral",
					End:              objectEnd,
					ObjectProperties: []*parser.ObjectProperty{nil, {Name: "readonly"}},
				},
			},
		}}},
	}
	if err := plugin.injectModelApplication([]*parser.ParserResult{result}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(result.Content, "application: 'auth'") {
		t.Fatalf("expected application injection with nil property skipped, got:\n%s", result.Content)
	}
}

func TestInjectModelApplication_ExternalModelPathMapsWithoutTsSuffix(t *testing.T) {
	t.Parallel()
	runtimeScope, db := newPluginSessionTestScope(t)
	migrateBackendPluginMetadata(t, db)
	app := &meta.Application{Name: "crm-app"}
	if err := db.Create(app).Error; err != nil {
		t.Fatal(err)
	}
	mod := &meta.Module{Name: "crm", ApplicationStr: "crm-app", ApplicationId: app.Id}
	if err := db.Create(mod).Error; err != nil {
		t.Fatal(err)
	}
	modelPath := "/external/models/partner"
	if err := db.Create(&meta.Model{Name: "Partner", Path: modelPath, ModuleId: mod.Id}).Error; err != nil {
		t.Fatal(err)
	}

	plugin := newBackendPluginForInjectTest(t, runtimeScope)
	modelDecoratorModuleSpec, _ := meta.ModelDecoratorModuleSpec(runtimeScope)
	raw := "@Model('Partner')\nexport default class Partner {}\n"
	argEnd := mustIndex(t, raw, "'Partner'") + len("'Partner'")
	result := &parser.ParserResult{
		Path:       modelPath + ".ts",
		RawContent: raw,
		ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
			ModuleSpecPath: modelDecoratorModuleSpec,
			ReferenceIdent: "Model",
			Arguments:      []*parser.Argument{{Type: "Literal", End: argEnd}},
		}}},
	}
	if err := plugin.injectModelApplication([]*parser.ParserResult{result}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(result.Content, "application: 'crm-app'") {
		t.Fatalf("expected external model alias without .ts, got:\n%s", result.Content)
	}
}

func TestInjectModelApplication_ToleratesMissingMetaModelTable(t *testing.T) {
	t.Parallel()
	runtimeScope, db := newPluginSessionTestScope(t)
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Module{Name: "crm", ApplicationStr: "crm-app"}).Error; err != nil {
		t.Fatal(err)
	}

	plugin := newBackendPluginForInjectTest(t, runtimeScope)
	plugin.Module.Path = filepath.Join(runtimeScope.cfg.ModulesPath, "auth")
	modelDecoratorModuleSpec, _ := meta.ModelDecoratorModuleSpec(runtimeScope)
	raw := "@Model('Lead')\nexport default class Lead {}\n"
	argEnd := mustIndex(t, raw, "'Lead'") + len("'Lead'")
	externalPath := filepath.Join(runtimeScope.cfg.ModulesPath, "crm", "service", "lead.ts")
	result := &parser.ParserResult{
		Path:       externalPath,
		RawContent: raw,
		ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
			ModuleSpecPath: modelDecoratorModuleSpec,
			ReferenceIdent: "Model",
			Arguments:      []*parser.Argument{{Type: "Literal", End: argEnd}},
		}}},
	}
	if err := plugin.injectModelApplication([]*parser.ParserResult{result}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(result.Content, "application: 'crm-app'") {
		t.Fatalf("expected module-name fallback when meta_model is absent, got:\n%s", result.Content)
	}
}

func TestInjectModelApplication_ObjectLiteralWithCommaBeforeBrace(t *testing.T) {
	t.Parallel()
	runtimeScope := newPluginTestScope()
	plugin := newBackendPluginForInjectTest(t, runtimeScope)
	modelDecoratorModuleSpec, _ := meta.ModelDecoratorModuleSpec(runtimeScope)

	raw := "@Model('User', { readonly: true, })\nexport default class User {}\n"
	objectEnd := mustIndex(t, raw, "})") + 1
	result := &parser.ParserResult{
		Path:       "/virtual/modules/auth/service/user.ts",
		RawContent: raw,
		ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
			ModuleSpecPath: modelDecoratorModuleSpec,
			ReferenceIdent: "Model",
			Arguments: []*parser.Argument{
				{Type: "Literal", End: mustIndex(t, raw, "'User'") + len("'User'")},
				{Type: "ObjectLiteral", End: objectEnd, ObjectProperties: []*parser.ObjectProperty{}},
			},
		}}},
	}
	if err := plugin.injectModelApplication([]*parser.ParserResult{result}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(result.Content, "application: 'auth'") {
		t.Fatalf("expected injection when trailing comma already present, got:\n%s", result.Content)
	}
}

func TestInjectModelApplication_SyncsSharedContentState(t *testing.T) {
	t.Parallel()
	runtimeScope := newPluginTestScope()
	plugin := newBackendPluginForInjectTest(t, runtimeScope)
	modelDecoratorModuleSpec, _ := meta.ModelDecoratorModuleSpec(runtimeScope)

	raw := "@Model('Only')\nexport default class Only {}\n"
	argEnd := mustIndex(t, raw, "'Only'") + len("'Only'")
	sharedPath := "/virtual/modules/auth/service/shared.ts"
	first := &parser.ParserResult{
		Path:       sharedPath,
		RawContent: raw,
		ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
			ModuleSpecPath: modelDecoratorModuleSpec,
			ReferenceIdent: "Model",
			Arguments:      []*parser.Argument{{Type: "Literal", End: argEnd}},
		}}},
	}
	second := &parser.ParserResult{Path: sharedPath, RawContent: raw, ModelClassNode: first.ModelClassNode}
	if err := plugin.injectModelApplication([]*parser.ParserResult{first, second}); err != nil {
		t.Fatal(err)
	}
	if second.Content != first.Content || !strings.Contains(second.Content, "application: 'auth'") {
		t.Fatalf("expected shared content state sync, got:\nfirst=%q\nsecond=%q", first.Content, second.Content)
	}
}

func TestSetFieldMeta_FindModelNameMatchesTsSuffixPath(t *testing.T) {
	t.Parallel()
	runtimeScope := newPluginTestScope()
	fieldDecoratorModuleSpec, fieldDecoratorReferenceIdent := meta.FieldDecoratorModuleSpec(runtimeScope)
	plugin := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{
		Env:    runtimeScope,
		Module: &meta.Module{Path: "/virtual/modules/auth", ApplicationStr: "auth"},
	}}
	targetPath := "/virtual/modules/auth/service/models/parent"
	result := &parser.ParserResult{
		Path: "/virtual/modules/auth/service/models/child.ts",
		Model: &meta.Model{
			Name: "Child",
			Fields: []*meta.Field{{
				Name:           "Parent",
				ModuleSpecPath: targetPath,
				Decorators: []*meta.Decorator{{
					Name:           "Field",
					ModuleSpecPath: fieldDecoratorModuleSpec,
					ReferenceIdent: fieldDecoratorReferenceIdent,
					Arguments:      []*meta.Argument{{Value: `{"type":"ManyToOne"}`, Type: "ObjectLiteral"}},
				}},
			}},
		},
	}
	peer := &parser.ParserResult{
		Path: targetPath + ".ts",
		Model: &meta.Model{
			Name: "Parent",
			Path: targetPath + ".ts",
		},
	}
	if err := plugin.setFieldMeta([]*parser.ParserResult{{Path: "nil-peer.ts", Model: nil}, peer, result}); err != nil {
		t.Fatal(err)
	}
	if got := result.Model.Fields[0].RelationModel; got != "auth.Parent" {
		t.Fatalf("relation model = %q", got)
	}
}

func TestSetFieldMeta_ParentFieldDecoratorBranches(t *testing.T) {
	t.Parallel()
	runtimeScope := newPluginTestScope()
	fieldDecoratorModuleSpec, fieldDecoratorReferenceIdent := meta.FieldDecoratorModuleSpec(runtimeScope)
	modelDecoratorModuleSpec, modelDecoratorReferenceIdent := meta.ModelDecoratorModuleSpec(runtimeScope)
	plugin := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{
		Env:    runtimeScope,
		Module: &meta.Module{Path: "/virtual/modules/auth", ApplicationStr: "auth"},
	}}

	result := &parser.ParserResult{
		Path: "/virtual/modules/auth/service/models/kid.ts",
		Model: &meta.Model{
			Name: "Kid",
			Decorators: []*meta.Decorator{
				{Name: "Other", ModuleSpecPath: modelDecoratorModuleSpec, ReferenceIdent: modelDecoratorReferenceIdent},
				{
					Name:           "Model",
					ModuleSpecPath: modelDecoratorModuleSpec,
					ReferenceIdent: modelDecoratorReferenceIdent,
					Arguments: []*meta.Argument{
						{Value: `'Kid'`, Type: "Literal"},
						{Value: `{broken`, Type: "ObjectLiteral"},
						{Value: `{"parentField":"parentId"}`, Type: "ObjectLiteral"},
					},
				},
			},
			Fields: []*meta.Field{{
				Name: "Parent",
				Decorators: []*meta.Decorator{{
					Name:           "Field",
					ModuleSpecPath: fieldDecoratorModuleSpec,
					ReferenceIdent: fieldDecoratorReferenceIdent,
					Arguments:      []*meta.Argument{{Value: `{"type":"ManyToOne","targetModel":"auth.Parent"}`, Type: "ObjectLiteral"}},
				}},
			}},
		},
	}
	if err := plugin.setFieldMeta([]*parser.ParserResult{result}); err != nil {
		t.Fatal(err)
	}
	if got := result.Model.Fields[0].RelationModelParentField; got != "parentId" {
		t.Fatalf("parent field = %q", got)
	}
}

func TestSetFieldMeta_RoundStringNormalization(t *testing.T) {
	t.Parallel()
	runtimeScope := newPluginTestScope()
	fieldDecoratorModuleSpec, fieldDecoratorReferenceIdent := meta.FieldDecoratorModuleSpec(runtimeScope)
	plugin := &BackendPlugin{BasePlugin: &esbplugins.BasePlugin{
		Env:    runtimeScope,
		Module: &meta.Module{Path: "/virtual/modules/auth", ApplicationStr: "auth"},
	}}
	result := &parser.ParserResult{
		Path: "/virtual/modules/auth/service/models/round.ts",
		Model: &meta.Model{
			Name: "Round",
			Fields: []*meta.Field{
				{
					Name: "NumRound",
					Decorators: []*meta.Decorator{{
						Name:           "Field",
						ModuleSpecPath: fieldDecoratorModuleSpec,
						ReferenceIdent: fieldDecoratorReferenceIdent,
						Arguments:      []*meta.Argument{{Value: `{"type":"decimal","column":{"round":4}}`, Type: "ObjectLiteral"}},
					}},
				},
				{
					Name: "StrRound",
					Decorators: []*meta.Decorator{{
						Name:           "Field",
						ModuleSpecPath: fieldDecoratorModuleSpec,
						ReferenceIdent: fieldDecoratorReferenceIdent,
						Arguments:      []*meta.Argument{{Value: `{"type":"decimal","select":{"round":"half_up"}}`, Type: "ObjectLiteral"}},
					}},
				},
				{
					Name: "BadRound",
					Decorators: []*meta.Decorator{{
						Name:           "Field",
						ModuleSpecPath: fieldDecoratorModuleSpec,
						ReferenceIdent: fieldDecoratorReferenceIdent,
						Arguments:      []*meta.Argument{{Value: `{"type":"decimal","column":{"round":"NOT_VALID"}}`, Type: "ObjectLiteral"}},
					}},
				},
			},
		},
	}
	if err := plugin.setFieldMeta([]*parser.ParserResult{result}); err != nil {
		t.Fatal(err)
	}
	if got := result.Model.Fields[0].Round; got == nil || *got != "ROUND_HALF_UP" {
		t.Fatalf("numeric round = %#v", got)
	}
	if got := result.Model.Fields[1].Round; got == nil || *got != "ROUND_HALF_UP" {
		t.Fatalf("string round = %#v", got)
	}
	if result.Model.Fields[2].Round != nil {
		t.Fatalf("invalid round should stay nil, got %#v", result.Model.Fields[2].Round)
	}
}

func TestBackendPluginRecordQueryPath(t *testing.T) {
	t.Parallel()
	set := map[string]struct{}{}
	var paths []string
	backendPluginRecordQueryPath("  ", set, &paths)
	backendPluginRecordQueryPath("a.ts", set, &paths)
	backendPluginRecordQueryPath("a.ts", set, &paths)
	if len(paths) != 1 || paths[0] != "a.ts" {
		t.Fatalf("paths = %#v", paths)
	}
}

func TestBackendPluginModuleNameFromPathRelError(t *testing.T) {
	t.Parallel()
	orig := backendPluginFilepathRelFn
	t.Cleanup(func() { backendPluginFilepathRelFn = orig })
	backendPluginFilepathRelFn = func(string, string) (string, error) {
		return "", errors.New("rel failed")
	}
	if got := backendPluginModuleNameFromPath("/a/b.ts", "/modules"); got != "" {
		t.Fatalf("rel error = %q", got)
	}
}

func TestBackendPluginModuleNameFromPath(t *testing.T) {
	t.Parallel()
	modules := filepath.Join(t.TempDir(), "modules")
	if got := backendPluginModuleNameFromPath("", modules); got != "" {
		t.Fatalf("empty modules path guard = %q", got)
	}
	if got := backendPluginModuleNameFromPath(filepath.Join(modules, "crm", "x.ts"), ""); got != "" {
		t.Fatalf("empty modules root = %q", got)
	}
	if got := backendPluginModuleNameFromPath("   ", modules); got != "" {
		t.Fatalf("blank path = %q", got)
	}
	outside := filepath.Join(filepath.Dir(modules), "orphan.ts")
	if got := backendPluginModuleNameFromPath(outside, modules); got != "" {
		t.Fatalf("outside modules root = %q", got)
	}
	inside := filepath.Join(modules, "crm", "service", "lead.ts")
	if got := backendPluginModuleNameFromPath(inside, modules); got != "crm" {
		t.Fatalf("inside modules root = %q", got)
	}
}

func TestBackendPluginInjectContentEdits(t *testing.T) {
	t.Parallel()
	state := &backendPluginContentState{content: "abcdef"}
	if backendPluginApplyRawReplacement(state, -1, 2, "x") {
		t.Fatal("negative rawStart must fail")
	}
	if backendPluginApplyRawReplacement(state, 3, 3, "x") {
		t.Fatal("empty raw span must fail")
	}
	if !backendPluginApplyRawReplacement(state, 1, 3, "Z") {
		t.Fatal("expected replacement in range")
	}
	if state.content != "aZdef" {
		t.Fatalf("content = %q", state.content)
	}
	bad := &backendPluginContentState{content: "ab"}
	if backendPluginApplyRawReplacement(bad, 0, 50, "x") {
		t.Fatal("out-of-range replacement must fail")
	}
	if backendPluginApplyRawInsertion(state, 0, "x") {
		t.Fatal("insert at position 0 must fail")
	}
	if backendPluginApplyRawInsertion(state, 99, "x") {
		t.Fatal("insert past end must fail")
	}
}

func TestInjectModelApplication_ObjectLiteralIndentAndInvalidEnds(t *testing.T) {
	t.Parallel()
	runtimeScope := newPluginTestScope()
	plugin := newBackendPluginForInjectTest(t, runtimeScope)
	modelDecoratorModuleSpec, _ := meta.ModelDecoratorModuleSpec(runtimeScope)

	t.Run("rawEnd zero skipped", func(t *testing.T) {
		raw := "@Model('User', { readonly: true })\nexport default class User {}\n"
		result := &parser.ParserResult{
			Path:       "/virtual/modules/auth/service/user.ts",
			RawContent: raw,
			ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
				ModuleSpecPath: modelDecoratorModuleSpec,
				ReferenceIdent: "Model",
				Arguments: []*parser.Argument{
					{Type: "Literal", End: mustIndex(t, raw, "'User'") + len("'User'")},
					{Type: "ObjectLiteral", End: 0, ObjectProperties: []*parser.ObjectProperty{}},
				},
			}}},
		}
		if err := plugin.injectModelApplication([]*parser.ParserResult{result}); err != nil {
			t.Fatal(err)
		}
		if result.Content != raw {
			t.Fatalf("expected unchanged content, got:\n%s", result.Content)
		}
	})

	t.Run("needs comma before injected application", func(t *testing.T) {
		raw := "@Model('User', { readonly: true })\nexport default class User {}\n"
		objectEnd := mustIndex(t, raw, "}") + 1
		result := &parser.ParserResult{
			Path:       "/virtual/modules/auth/service/user_comma.ts",
			RawContent: raw,
			ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
				ModuleSpecPath: modelDecoratorModuleSpec,
				ReferenceIdent: "Model",
				Arguments: []*parser.Argument{
					{Type: "Literal", End: mustIndex(t, raw, "'User'") + len("'User'")},
					{Type: "ObjectLiteral", End: objectEnd, ObjectProperties: []*parser.ObjectProperty{}},
				},
			}}},
		}
		if err := plugin.injectModelApplication([]*parser.ParserResult{result}); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(result.Content, ",\napplication: 'auth'") && !strings.Contains(result.Content, ",application: 'auth'") {
			t.Fatalf("expected comma-prefixed injection, got:\n%s", result.Content)
		}
	})

	t.Run("oversized object end skipped", func(t *testing.T) {
		raw := "@Model('User', { readonly: true })\nexport default class User {}\n"
		result := &parser.ParserResult{
			Path:       "/virtual/modules/auth/service/user_huge_offset.ts",
			RawContent: raw,
			ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
				ModuleSpecPath: modelDecoratorModuleSpec,
				ReferenceIdent: "Model",
				Arguments: []*parser.Argument{
					{Type: "Literal", End: mustIndex(t, raw, "'User'") + len("'User'")},
					{Type: "ObjectLiteral", End: len(raw) + 50, ObjectProperties: []*parser.ObjectProperty{}},
				},
			}}},
		}
		if err := plugin.injectModelApplication([]*parser.ParserResult{result}); err != nil {
			t.Fatal(err)
		}
		if result.Content != raw {
			t.Fatalf("expected unchanged content, got:\n%s", result.Content)
		}
	})

	t.Run("invalid brace offset skipped", func(t *testing.T) {
		raw := "@Model('User', { readonly: true })\nexport default class User {}\n"
		result := &parser.ParserResult{
			Path:       "/virtual/modules/auth/service/user_bad_offset.ts",
			RawContent: raw,
			ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
				ModuleSpecPath: modelDecoratorModuleSpec,
				ReferenceIdent: "Model",
				Arguments: []*parser.Argument{
					{Type: "Literal", End: mustIndex(t, raw, "'User'") + len("'User'")},
					{Type: "ObjectLiteral", End: 1, ObjectProperties: []*parser.ObjectProperty{}},
				},
			}}},
		}
		if err := plugin.injectModelApplication([]*parser.ParserResult{result}); err != nil {
			t.Fatal(err)
		}
		if result.Content != raw {
			t.Fatalf("expected unchanged content, got:\n%s", result.Content)
		}
	})

	t.Run("mixed indent characters trimmed before injection", func(t *testing.T) {
		raw := "@Model('User', {\n  readonly: true\n\x01  })\nexport default class User {}\n"
		objectEnd := mustIndex(t, raw, "})") + 1
		result := &parser.ParserResult{
			Path:       "/virtual/modules/auth/service/user_indent.ts",
			RawContent: raw,
			ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
				ModuleSpecPath: modelDecoratorModuleSpec,
				ReferenceIdent: "Model",
				Arguments: []*parser.Argument{
					{Type: "Literal", End: mustIndex(t, raw, "'User'") + len("'User'")},
					{Type: "ObjectLiteral", End: objectEnd, ObjectProperties: []*parser.ObjectProperty{}},
				},
			}}},
		}
		if err := plugin.injectModelApplication([]*parser.ParserResult{result}); err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(result.Content, "application: 'auth'") {
			t.Fatalf("expected injection with trimmed indent, got:\n%s", result.Content)
		}
	})
}

func TestInjectModelApplication_AddQueryPathDedupesAndNonTsPaths(t *testing.T) {
	t.Parallel()
	runtimeScope, db := newPluginSessionTestScope(t)
	migrateBackendPluginMetadata(t, db)
	if err := db.Create(&meta.Module{Name: "crm", ApplicationStr: "crm-app"}).Error; err != nil {
		t.Fatal(err)
	}
	plugin := newBackendPluginForInjectTest(t, runtimeScope)
	plugin.Module.Path = filepath.Join(runtimeScope.cfg.ModulesPath, "auth")
	modelDecoratorModuleSpec, _ := meta.ModelDecoratorModuleSpec(runtimeScope)

	raw := "@Model('Lead')\nexport default class Lead {}\n"
	argEnd := mustIndex(t, raw, "'Lead'") + len("'Lead'")
	externalPath := filepath.Join(runtimeScope.cfg.ModulesPath, "crm", "service", "lead")
	decorator := &parser.Class{Decorators: []*parser.Decorator{{
		ModuleSpecPath: modelDecoratorModuleSpec,
		ReferenceIdent: "Model",
		Arguments:      []*parser.Argument{{Type: "Literal", End: argEnd}},
	}}}
	first := &parser.ParserResult{Path: externalPath, RawContent: raw, ModelClassNode: decorator}
	second := &parser.ParserResult{Path: externalPath, RawContent: raw, ModelClassNode: decorator}
	if err := plugin.injectModelApplication([]*parser.ParserResult{first, second}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(first.Content, "application: 'crm-app'") {
		t.Fatalf("expected non-.ts external path injection, got:\n%s", first.Content)
	}
}

func TestInjectModelApplication_SkipsBlankExternalPath(t *testing.T) {
	t.Parallel()
	runtimeScope := newPluginTestScope()
	plugin := newBackendPluginForInjectTest(t, runtimeScope)
	modelDecoratorModuleSpec, _ := meta.ModelDecoratorModuleSpec(runtimeScope)
	raw := "@Model('Ghost')\nexport default class Ghost {}\n"
	result := &parser.ParserResult{
		Path:       "   ",
		RawContent: raw,
		ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
			ModuleSpecPath: modelDecoratorModuleSpec,
			ReferenceIdent: "Model",
			Arguments:      []*parser.Argument{{Type: "Literal", End: mustIndex(t, raw, "'Ghost'") + len("'Ghost'")}},
		}}},
	}
	err := plugin.injectModelApplication([]*parser.ParserResult{result})
	if err == nil || !strings.Contains(err.Error(), "application not found for model path") {
		t.Fatalf("expected blank external path failure, got %v", err)
	}
}

func TestInjectModelApplication_ExternalPathOutsideModulesRoot(t *testing.T) {
	t.Parallel()
	runtimeScope, db := newPluginSessionTestScope(t)
	migrateBackendPluginMetadata(t, db)
	runtimeScope.cfg.ModulesPath = filepath.Join(t.TempDir(), "modules")
	plugin := newBackendPluginForInjectTest(t, runtimeScope)
	plugin.Module.Path = filepath.Join(runtimeScope.cfg.ModulesPath, "auth")
	modelDecoratorModuleSpec, _ := meta.ModelDecoratorModuleSpec(runtimeScope)

	raw := "@Model('Orphan')\nexport default class Orphan {}\n"
	argEnd := mustIndex(t, raw, "'Orphan'") + len("'Orphan'")
	outsidePath := filepath.Join(filepath.Dir(runtimeScope.cfg.ModulesPath), "outside", "orphan.ts")
	result := &parser.ParserResult{
		Path:       outsidePath,
		RawContent: raw,
		ModelClassNode: &parser.Class{Decorators: []*parser.Decorator{{
			ModuleSpecPath: modelDecoratorModuleSpec,
			ReferenceIdent: "Model",
			Arguments:      []*parser.Argument{{Type: "Literal", End: argEnd}},
		}}},
	}
	err := plugin.injectModelApplication([]*parser.ParserResult{result})
	if err == nil || !strings.Contains(err.Error(), "application not found for model path") {
		t.Fatalf("expected missing application outside modules root, got %v", err)
	}
}
