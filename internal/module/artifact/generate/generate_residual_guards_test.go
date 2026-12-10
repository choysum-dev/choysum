// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package generator

import (
	"context"
	"database/sql"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	"github.com/choysum-dev/choysum/pkg/meta"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/pluginpb"
)

func restoreGenerateCoverageHooks(t *testing.T) {
	t.Helper()
	t.Cleanup(resetGenerateCoverageHookDefaults)
	resetGenerateCoverageHookDefaults()
}

func TestCoverageHookDefaults(t *testing.T) {
	resetGenerateCoverageHookDefaults()
	if _, err := jsonMarshalIndentTSConfigFn(struct{ Name string }{Name: "x"}); err != nil {
		t.Fatalf("jsonMarshalIndentTSConfigFn() error = %v", err)
	}
	if _, err := readProtoAssetFn("assets/google/protobuf/empty.proto"); err != nil {
		t.Fatalf("readProtoAssetFn() error = %v", err)
	}
	if err := protoFSWalkDirFn("assets", func(string, fs.DirEntry, error) error { return nil }); err != nil {
		t.Fatalf("protoFSWalkDirFn() error = %v", err)
	}
}

func TestEnsureWorkspaceGeneratedTSConfig_BuildFailure(t *testing.T) {
	restoreGenerateCoverageHooks(t)
	jsonMarshalIndentTSConfigFn = func(any) ([]byte, error) { return nil, errGenerateCoverage }
	runtimeScope := newGeneratorScope(t)
	if _, err := ensureWorkspaceGeneratedTSConfig(runtimeScope); err == nil {
		t.Fatal("expected build failure")
	}
}

func TestGetApplicationErrorsAndSkips(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	seedGeneratorMetaTables(t, runtimeScope)
	app := &meta.Application{BaseModel: meta.BaseModel{Id: sql.NullString{String: "app-err", Valid: true}}, Name: "crm"}
	mod := &meta.Module{BaseModel: meta.BaseModel{Id: sql.NullString{String: "mod-err", Valid: true}}, Name: "crm", ApplicationStr: "crm", ApplicationId: app.Id}
	if err := runtimeScope.db.Create(app).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Create(mod).Error; err != nil {
		t.Fatal(err)
	}

	g := &grpcGenerator{runtimeScope: runtimeScope, module: mod}
	g.module = &meta.Module{ApplicationId: sql.NullString{String: "missing-app", Valid: true}}
	if _, err := g.getApplication(); err == nil {
		t.Fatal("expected missing application error")
	}

	blankName := &meta.Model{
		BaseModel:   meta.BaseModel{Id: sql.NullString{String: "blank-name", Valid: true}},
		Name:        "",
		Application: "crm",
		Path:        "@/crm/models/blank.ts",
	}
	if err := runtimeScope.db.Create(blankName).Error; err != nil {
		t.Fatal(err)
	}
	g.module = mod
	loaded, err := g.getApplication()
	if err != nil {
		t.Fatalf("getApplication: %v", err)
	}
	for _, m := range loaded.Models {
		if m != nil && m.Name == "" {
			t.Fatalf("expected empty-name model to be skipped, got %#v", loaded.Models)
		}
	}

	sqlDB, err := runtimeScope.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := g.getApplication(); err == nil {
		t.Fatal("expected closed-db error")
	}
}

func TestSelectSameNameModelsResidualBranches(t *testing.T) {
	only := &meta.Model{Name: "Partner", Path: "/only.ts"}
	if got := selectSameNameModelsInPrimaryExtensionChain([]*meta.Model{only}); len(got) != 1 || got[0] != only {
		t.Fatalf("single model = %#v", got)
	}

	pathA := "/cycle/a.ts"
	pathB := "/cycle/b.ts"
	a := &meta.Model{BaseModel: meta.BaseModel{UpdatedAt: time.Unix(1, 0), Id: sql.NullString{String: "a", Valid: true}}, Name: "Partner", Path: pathA, Extends: pathB}
	b := &meta.Model{BaseModel: meta.BaseModel{UpdatedAt: time.Unix(2, 0), Id: sql.NullString{String: "b", Valid: true}}, Name: "Partner", Path: pathB, Extends: pathA}
	selected := selectSameNameModelsInPrimaryExtensionChain([]*meta.Model{a, b})
	if len(selected) != 2 {
		t.Fatalf("cycle should include both models, got %#v", selected)
	}

	anchor := &meta.Model{BaseModel: meta.BaseModel{UpdatedAt: time.Unix(3, 0), Id: sql.NullString{String: "anchor", Valid: true}}, Name: "Partner", Path: "/anchor.ts"}
	emptyOther := &meta.Model{BaseModel: meta.BaseModel{UpdatedAt: time.Unix(1, 0), Id: sql.NullString{String: "other", Valid: true}}, Name: "Partner", Path: ""}
	nilEntry := (*meta.Model)(nil)
	selected = selectSameNameModelsInPrimaryExtensionChain([]*meta.Model{nilEntry, emptyOther, anchor})
	if len(selected) != 1 || selected[0] != anchor {
		t.Fatalf("expected anchor plus skip nil/empty non-anchor, got %#v", selected)
	}
}

type errGRPCPlugin struct{}

func (errGRPCPlugin) Name() string { return "err-grpc" }

func (errGRPCPlugin) Generate(*pluginpb.CodeGeneratorRequest) (*pluginpb.CodeGeneratorResponse, error) {
	return nil, errGenerateCoverage
}

func TestGenerateCtxSubgeneratorFailures(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	_, mod := seedGeneratorAppFixture(t, runtimeScope)
	seedAbstractBaseModel(t, runtimeScope, nil)
	protoDir := t.TempDir()
	webDir := t.TempDir()
	serviceDir := t.TempDir()

	base := &grpcGenerator{
		runtimeScope: runtimeScope,
		module:       mod,
		protobufGenerator: &protobufGenerator{
			runtimeScope:    runtimeScope,
			module:          mod,
			modulesProtoDir: protoDir,
			distAppDir:      filepath.Join(t.TempDir(), "apps", "crm"),
		},
		webGrpcGenerator: &webGrpcGenerator{
			runtimeScope:    runtimeScope,
			module:          mod,
			plugins:         []GrpcPlugin{fakeGrpcPlugin{name: "fake-grpc"}},
			modulesProtoDir: protoDir,
			modulesWebDir:   webDir,
		},
		webServiceGenerator:    &webServiceGenerator{runtimeScope: runtimeScope, module: mod, modulesWebDir: webDir},
		webApiStoreGenerator:   &webApiStoreGenerator{runtimeScope: runtimeScope, module: mod, modulesWebDir: webDir},
		serviceClientGenerator: &serviceClientGenerator{runtimeScope: runtimeScope, module: mod, modulesProtoDir: protoDir, modulesServiceDir: serviceDir},
	}

	t.Run("tsconfig build failure", func(t *testing.T) {
		restoreGenerateCoverageHooks(t)
		jsonMarshalIndentTSConfigFn = func(any) ([]byte, error) { return nil, errGenerateCoverage }
		if _, err := base.GenerateCtx(context.Background()); err == nil {
			t.Fatal("expected tsconfig error")
		}
	})

	t.Run("web grpc plugin failure", func(t *testing.T) {
		g := *base
		g.webGrpcGenerator = &webGrpcGenerator{
			runtimeScope:    runtimeScope,
			module:          mod,
			plugins:         []GrpcPlugin{errGRPCPlugin{}},
			modulesProtoDir: protoDir,
			modulesWebDir:   webDir,
		}
		if err := os.WriteFile(filepath.Join(protoDir, "crm.proto"), []byte("syntax = \"proto3\"; package crm;"), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := g.GenerateCtx(context.Background()); err == nil {
			t.Fatal("expected web grpc error")
		}
	})

	t.Run("webservice template failure", func(t *testing.T) {
		templateGlobalsMu.Lock()
		t.Cleanup(templateGlobalsMu.Unlock)
		old := serviceTplStr
		serviceTplStr = "{{"
		t.Cleanup(func() { serviceTplStr = old })
		if _, err := base.GenerateCtx(context.Background()); err == nil {
			t.Fatal("expected webservice template error")
		}
	})

	t.Run("service client template failure", func(t *testing.T) {
		templateGlobalsMu.Lock()
		t.Cleanup(templateGlobalsMu.Unlock)
		old := serviceClientTplStr
		serviceClientTplStr = "{{"
		t.Cleanup(func() { serviceClientTplStr = old })
		if err := os.WriteFile(filepath.Join(protoDir, "partner.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := base.GenerateCtx(context.Background()); err == nil {
			t.Fatal("expected service client template error")
		}
	})

	t.Run("webapistore template failure", func(t *testing.T) {
		templateGlobalsMu.Lock()
		t.Cleanup(templateGlobalsMu.Unlock)
		old := webApiStoreTplStr
		webApiStoreTplStr = "{{"
		t.Cleanup(func() { webApiStoreTplStr = old })
		if _, err := base.GenerateCtx(context.Background()); err == nil {
			t.Fatal("expected webapistore template error")
		}
	})
}

func TestProtobufGenerateResidualPaths(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	gen := &protobufGenerator{
		runtimeScope:    runtimeScope,
		module:          &meta.Module{ApplicationStr: "crm"},
		modulesProtoDir: t.TempDir(),
		distAppDir:      filepath.Join(t.TempDir(), "apps", "crm"),
	}

	if results, err := gen.generate(nil, testApp()); err != nil || len(results) != 1 {
		t.Fatalf("nil ctx generate = %#v %v", results, err)
	}
	if results, err := gen.generate(context.Background(), &meta.Application{Name: "crm", Models: nil}); results != nil || err != nil {
		t.Fatalf("empty models = %#v %v", results, err)
	}

	t.Run("embedded copy rel failure", func(t *testing.T) {
		restoreGenerateCoverageHooks(t)
		filepathRelFn = func(string, string) (string, error) { return "", errGenerateCoverage }
		if _, err := gen.copyEmbeddedProtoFiles(t.TempDir(), false); err == nil {
			t.Fatal("expected rel failure")
		}
	})

	t.Run("write proto rel failure", func(t *testing.T) {
		restoreGenerateCoverageHooks(t)
		calls := 0
		filepathRelFn = func(base, target string) (string, error) {
			calls++
			if calls > 2 {
				return "", errGenerateCoverage
			}
			return filepath.Rel(base, target)
		}
		if _, err := gen.generate(context.Background(), testApp()); err == nil {
			t.Fatal("expected rel failure during generate")
		}
	})

	t.Run("staging mkdir failure", func(t *testing.T) {
		restoreGenerateCoverageHooks(t)
		osMkdirAllFn = func(string, os.FileMode) error { return errGenerateCoverage }
		ws := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}}
		ctx := staging.WithTmpRoot(context.Background(), t.TempDir())
		if _, err := ws.generate(ctx, testApp()); err == nil {
			t.Fatal("expected mkdir failure")
		}
	})

	t.Run("sync read failure", func(t *testing.T) {
		restoreGenerateCoverageHooks(t)
		src := t.TempDir()
		if err := os.WriteFile(filepath.Join(src, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
			t.Fatal(err)
		}
		osReadFileFn = func(path string) ([]byte, error) {
			if strings.HasSuffix(path, ".proto") {
				return nil, errGenerateCoverage
			}
			return os.ReadFile(path)
		}
		direct := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, distAppDir: t.TempDir()}
		if err := direct.syncProtoToDistDirect(context.Background(), src); err == nil {
			t.Fatal("expected read failure")
		}
	})

	t.Run("sync rel failure", func(t *testing.T) {
		restoreGenerateCoverageHooks(t)
		src := t.TempDir()
		if err := os.WriteFile(filepath.Join(src, "a.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
			t.Fatal(err)
		}
		calls := 0
		filepathRelFn = func(base, target string) (string, error) {
			calls++
			if calls >= 2 {
				return "", errGenerateCoverage
			}
			return filepath.Rel(base, target)
		}
		direct := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, distAppDir: t.TempDir()}
		if err := direct.syncProtoToDistDirect(context.Background(), src); err == nil {
			t.Fatal("expected rel failure during sync")
		}
	})
}

func TestWebGrpcGenerateResidualPaths(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	protoDir := t.TempDir()
	protoPath := filepath.Join(protoDir, "crm.proto")
	if err := os.WriteFile(protoPath, []byte("syntax = \"proto3\"; package crm;"), 0o644); err != nil {
		t.Fatal(err)
	}
	results := []*module.GeneratorResult{{Name: "protobuf", OutPaths: []string{protoPath}}}

	t.Run("nil context", func(t *testing.T) {
		gen := &webGrpcGenerator{
			runtimeScope:    runtimeScope,
			module:          &meta.Module{ApplicationStr: "crm"},
			plugins:         []GrpcPlugin{fakeGrpcPlugin{name: "fake"}},
			modulesProtoDir: protoDir,
			modulesWebDir:   t.TempDir(),
		}
		if _, err := gen.generate(nil, results); err != nil {
			t.Fatalf("nil ctx: %v", err)
		}
	})

	t.Run("plugin and write failures", func(t *testing.T) {
		gen := &webGrpcGenerator{
			runtimeScope:    runtimeScope,
			module:          &meta.Module{ApplicationStr: "crm"},
			plugins:         []GrpcPlugin{errGRPCPlugin{}},
			modulesProtoDir: protoDir,
			modulesWebDir:   t.TempDir(),
		}
		if _, err := gen.generate(context.Background(), results); err == nil {
			t.Fatal("expected plugin error")
		}

		restoreGenerateCoverageHooks(t)
		osWriteFileFn = func(string, []byte, os.FileMode) error { return errGenerateCoverage }
		gen.plugins = []GrpcPlugin{fakeGrpcPlugin{name: "fake"}}
		if _, err := gen.generate(context.Background(), results); err == nil {
			t.Fatal("expected write error")
		}
	})

	t.Run("staging canceled", func(t *testing.T) {
		gen := &webGrpcGenerator{
			runtimeScope: runtimeScope,
			module:       &meta.Module{ApplicationStr: "crm"},
			plugins:      []GrpcPlugin{fakeGrpcPlugin{name: "fake"}},
		}
		ctx, cancel := context.WithCancel(staging.WithTmpRoot(context.Background(), t.TempDir()))
		cancel()
		if _, err := gen.generate(ctx, results); err == nil {
			t.Fatal("expected canceled staging error")
		}
	})

	t.Run("build request workspace error", func(t *testing.T) {
		runtimeScope.cfg.DefaultChoysumPath = ""
		gen := &webGrpcGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}}
		if _, err := gen.buildCodeGeneratorRequest([]string{protoPath}); err == nil || !strings.Contains(err.Error(), "resolve workspace generated api targets") {
			t.Fatalf("build request err = %v", err)
		}
	})
}

func TestWebServiceGenerateResidualPaths(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	app := testApp()

	t.Run("workspace resolution error", func(t *testing.T) {
		runtimeScope.cfg.DefaultChoysumPath = ""
		gen := &webServiceGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}}
		if _, err := gen.generate(app); err == nil || !strings.Contains(err.Error(), "resolve workspace generated api targets") {
			t.Fatalf("err = %v", err)
		}
	})

	t.Run("template parse and write failures", func(t *testing.T) {
		templateGlobalsMu.Lock()
		t.Cleanup(templateGlobalsMu.Unlock)
		old := serviceTplStr
		serviceTplStr = "{{"
		t.Cleanup(func() { serviceTplStr = old })
		gen := &webServiceGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesWebDir: t.TempDir()}
		if _, err := gen.generate(app); err == nil {
			t.Fatal("expected parse error")
		}

		serviceTplStr = old
		restoreGenerateCoverageHooks(t)
		stagingWriteFileAtomicFn = func(string, []byte, os.FileMode) error { return errGenerateCoverage }
		gen = &webServiceGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesWebDir: t.TempDir()}
		if _, err := gen.generate(app); err == nil {
			t.Fatal("expected write error")
		}
	})
}

func TestServiceClientGenerateResidualPaths(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	app := testApp()
	protoDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(protoDir, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}

	gen := &serviceClientGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: protoDir, modulesServiceDir: t.TempDir()}
	if results, err := gen.generate(nil, app); err != nil || len(results) != 1 {
		t.Fatalf("nil ctx = %#v %v", results, err)
	}

	t.Run("template execute error", func(t *testing.T) {
		templateGlobalsMu.Lock()
		t.Cleanup(templateGlobalsMu.Unlock)
		old := serviceClientTplStr
		serviceClientTplStr = `{{ call .App }}`
		t.Cleanup(func() { serviceClientTplStr = old })
		if _, err := gen.generate(context.Background(), app); err == nil || !strings.Contains(err.Error(), "error executing service client template") {
			t.Fatalf("err = %v", err)
		}
	})

	t.Run("collect proto read error", func(t *testing.T) {
		restoreGenerateCoverageHooks(t)
		osReadFileFn = func(string) ([]byte, error) { return nil, errGenerateCoverage }
		if _, err := gen.collectProtoFiles("crm"); err == nil {
			t.Fatal("expected read error")
		}
	})

	t.Run("staging write failure", func(t *testing.T) {
		restoreGenerateCoverageHooks(t)
		osWriteFileFn = func(string, []byte, os.FileMode) error { return errGenerateCoverage }
		ws := &serviceClientGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}}
		ctx := staging.WithTmpRoot(context.Background(), t.TempDir())
		if _, err := ws.generate(ctx, app); err == nil {
			t.Fatal("expected write failure")
		}
	})
}

func TestWebApiStoreGenerateResidualPaths(t *testing.T) {
	app := testApp()

	t.Run("nil ctx and workspace error", func(t *testing.T) {
		rs := newGeneratorScope(t)
		seedAbstractBaseModel(t, rs, nil)
		gen := &webApiStoreGenerator{runtimeScope: rs, module: &meta.Module{ApplicationStr: "crm"}, modulesWebDir: t.TempDir()}
		if results, err := gen.generate(nil, app); err != nil || len(results) != 1 {
			t.Fatalf("nil ctx = %#v %v", results, err)
		}
		rs.cfg.DefaultChoysumPath = ""
		gen = &webApiStoreGenerator{runtimeScope: rs, module: &meta.Module{ApplicationStr: "crm"}}
		if _, err := gen.generate(context.Background(), app); err == nil || !strings.Contains(err.Error(), "resolve workspace generated api targets") {
			t.Fatalf("err = %v", err)
		}
	})

	t.Run("template and write failures", func(t *testing.T) {
		templateGlobalsMu.Lock()
		t.Cleanup(templateGlobalsMu.Unlock)
		old := webApiStoreTplStr
		webApiStoreTplStr = "{{"
		t.Cleanup(func() { webApiStoreTplStr = old })
		rs := newGeneratorScope(t)
		seedAbstractBaseModel(t, rs, nil)
		gen := &webApiStoreGenerator{runtimeScope: rs, module: &meta.Module{ApplicationStr: "crm"}, modulesWebDir: t.TempDir()}
		if _, err := gen.generate(context.Background(), app); err == nil {
			t.Fatal("expected store template error")
		}

		webApiStoreTplStr = old
		oldIdx := webApiStoreIndexTplStr
		webApiStoreIndexTplStr = "{{"
		t.Cleanup(func() { webApiStoreIndexTplStr = oldIdx })
		if _, err := gen.generate(context.Background(), app); err == nil {
			t.Fatal("expected index template error")
		}

		webApiStoreIndexTplStr = oldIdx
		restoreGenerateCoverageHooks(t)
		osWriteFileFn = func(string, []byte, os.FileMode) error { return errGenerateCoverage }
		if _, err := gen.generate(context.Background(), app); err == nil {
			t.Fatal("expected write failure")
		}
	})
}

func TestApplyResolvedFieldContractComputedKindBranches(t *testing.T) {
	var md FieldMetadata
	sqlOnly := &meta.Field{Name: "Sql"}
	if err := sqlOnly.SetResolvedSpec(&meta.FieldResolvedSpec{
		Behavior: meta.FieldBehaviorSpec{SqlCompute: &meta.FieldBehaviorSqlComputeSpec{Method: "SqlAmount"}},
	}); err != nil {
		t.Fatal(err)
	}
	applyResolvedFieldContract(&md, sqlOnly)
	if md.ComputedKind == nil || *md.ComputedKind != "sql" {
		t.Fatalf("sql compute = %#v", md.ComputedKind)
	}

	runtimeOnly := &meta.Field{Name: "Rt"}
	if err := runtimeOnly.SetResolvedSpec(&meta.FieldResolvedSpec{
		Behavior: meta.FieldBehaviorSpec{Compute: &meta.FieldBehaviorComputeSpec{Method: "X"}},
	}); err != nil {
		t.Fatal(err)
	}
	md = FieldMetadata{}
	applyResolvedFieldContract(&md, runtimeOnly)
	if md.ComputedKind == nil || *md.ComputedKind != "runtime" {
		t.Fatalf("runtime compute = %#v", md.ComputedKind)
	}

	relatedOnly := &meta.Field{Name: "Rel"}
	if err := relatedOnly.SetResolvedSpec(&meta.FieldResolvedSpec{
		Structural: meta.FieldStructuralSpec{Related: &meta.FieldRelatedSpec{Path: "A.B"}},
	}); err != nil {
		t.Fatal(err)
	}
	md = FieldMetadata{}
	applyResolvedFieldContract(&md, relatedOnly)
	if md.ComputedKind == nil || *md.ComputedKind != "related" {
		t.Fatalf("related compute = %#v", md.ComputedKind)
	}
}

func TestStripSelectionLabelTextJSON_MarshalFailureReturnsRaw(t *testing.T) {
	restoreGenerateCoverageHooks(t)
	jsonMarshalFn = func(any) ([]byte, error) { return nil, errGenerateCoverage }
	raw := `[{"value":"x","labelText":"legacy"}]`
	if got := stripSelectionLabelTextJSON(raw); got != raw {
		t.Fatalf("got %q want raw", got)
	}
}

func TestProtobufGenerate_WriteFailures(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	gen := &protobufGenerator{
		runtimeScope:    runtimeScope,
		module:          &meta.Module{ApplicationStr: "crm"},
		modulesProtoDir: t.TempDir(),
	}

	restoreGenerateCoverageHooks(t)
	filepathRelFn = func(string, string) (string, error) { return "", errGenerateCoverage }
	if _, err := gen.generate(context.Background(), testApp()); err == nil {
		t.Fatal("expected rel failure after embedded copy")
	}

	restoreGenerateCoverageHooks(t)
	osWriteFileFn = func(string, []byte, os.FileMode) error { return errGenerateCoverage }
	if _, err := gen.generate(context.Background(), testApp()); err == nil {
		t.Fatal("expected proto write failure")
	}
}

func TestProtobufSyncInnerWalkAndSelectiveWriteFailures(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	gen := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, distAppDir: t.TempDir()}
	ctx := staging.WithTmpRoot(context.Background(), t.TempDir())

	restoreGenerateCoverageHooks(t)
	filepathWalkDirFn = func(_ string, fn fs.WalkDirFunc) error { return fn("", nil, errGenerateCoverage) }
	if err := gen.syncProtoToDist(ctx, src); err == nil {
		t.Fatal("expected staging walk entry error")
	}

	restoreGenerateCoverageHooks(t)
	filepathWalkDirFn = func(root string, fn fs.WalkDirFunc) error {
		return fn(filepath.Join(src, "crm.proto"), nil, errGenerateCoverage)
	}
	if err := gen.syncProtoToDist(ctx, src); err == nil {
		t.Fatal("expected staging walk file error")
	}

	restoreGenerateCoverageHooks(t)
	calls := 0
	filepathRelFn = func(base, target string) (string, error) {
		calls++
		if calls >= 3 {
			return "", errGenerateCoverage
		}
		return filepath.Rel(base, target)
	}
	gen2 := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: t.TempDir()}
	if _, err := gen2.generate(context.Background(), testApp()); err == nil {
		t.Fatal("expected rel failure during OutPaths append")
	}

	realWrite := osWriteFileFn
	restoreGenerateCoverageHooks(t)
	osWriteFileFn = func(path string, data []byte, mode os.FileMode) error {
		if strings.HasSuffix(path, "crm.proto") && strings.Contains(path, "modulesProtoDir") == false {
			if strings.HasSuffix(path, "crm.proto") {
				return errGenerateCoverage
			}
		}
		if filepath.Base(path) == "crm.proto" {
			return errGenerateCoverage
		}
		return realWrite(path, data, mode)
	}
	gen3 := &protobufGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: t.TempDir()}
	if _, err := gen3.generate(context.Background(), testApp()); err == nil {
		t.Fatal("expected app proto write failure")
	}
}

func TestProtobufSyncWalkHooks(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "a.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	gen := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, distAppDir: t.TempDir()}

	restoreGenerateCoverageHooks(t)
	protoFSWalkDirFn = func(string, fs.WalkDirFunc) error { return errGenerateCoverage }
	if _, err := gen.copyEmbeddedProtoFiles(t.TempDir(), false); err == nil {
		t.Fatal("expected walk dir failure")
	}

	restoreGenerateCoverageHooks(t)
	filepathWalkDirFn = func(string, fs.WalkDirFunc) error { return errGenerateCoverage }
	if err := gen.syncProtoToDistDirect(context.Background(), src); err == nil {
		t.Fatal("expected direct sync walk failure")
	}

	restoreGenerateCoverageHooks(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	filepathWalkDirFn = func(_ string, fn fs.WalkDirFunc) error {
		return fn(filepath.Join(src, "a.proto"), nil, errGenerateCoverage)
	}
	if err := gen.syncProtoToDistDirect(ctx, src); err == nil {
		t.Fatal("expected walk entry error")
	}

	restoreGenerateCoverageHooks(t)
	stagingWithStagingDirFn = func(context.Context, string, func(string) error) error { return errGenerateCoverage }
	if err := gen.syncProtoToDist(context.Background(), src); err == nil {
		t.Fatal("expected staging sync failure")
	}
}

func TestServiceClientCollectProtoWalkHooks(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	protoDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(protoDir, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	gen := &serviceClientGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: protoDir}

	restoreGenerateCoverageHooks(t)
	filepathWalkDirFn = func(string, fs.WalkDirFunc) error { return errGenerateCoverage }
	if _, err := gen.collectProtoFiles("crm"); err == nil {
		t.Fatal("expected walk failure")
	}

	restoreGenerateCoverageHooks(t)
	filepathRelFn = func(string, string) (string, error) { return "", errGenerateCoverage }
	if _, err := gen.collectProtoFiles("crm"); err == nil {
		t.Fatal("expected rel failure")
	}

	restoreGenerateCoverageHooks(t)
	osReadFileFn = func(string) ([]byte, error) { return nil, errGenerateCoverage }
	if _, err := gen.collectProtoFiles("crm"); err == nil {
		t.Fatal("expected read failure")
	}

	restoreGenerateCoverageHooks(t)
	jsonMarshalFn = func(any) ([]byte, error) { return nil, errGenerateCoverage }
	if _, err := gen.collectProtoFiles("crm"); err == nil {
		t.Fatal("expected json marshal failure")
	}
}

func TestWebGrpcWorkspaceAndMkdirFailures(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	runtimeScope.cfg.DefaultChoysumPath = ""
	gen := &webGrpcGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, plugins: []GrpcPlugin{fakeGrpcPlugin{name: "fake"}}}
	protoPath := filepath.Join(t.TempDir(), "crm.proto")
	if err := os.WriteFile(protoPath, []byte("syntax = \"proto3\"; package crm;"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := gen.generate(context.Background(), []*module.GeneratorResult{{Name: "protobuf", OutPaths: []string{protoPath}}}); err == nil {
		t.Fatal("expected workspace resolution failure")
	}

	restoreGenerateCoverageHooks(t)
	osMkdirAllFn = func(string, os.FileMode) error { return errGenerateCoverage }
	gen = &webGrpcGenerator{
		runtimeScope:    newGeneratorScope(t),
		module:          &meta.Module{ApplicationStr: "crm"},
		plugins:         []GrpcPlugin{fakeGrpcPlugin{name: "fake"}},
		modulesProtoDir: filepath.Dir(protoPath),
		modulesWebDir:   t.TempDir(),
	}
	if _, err := gen.generate(context.Background(), []*module.GeneratorResult{{Name: "protobuf", OutPaths: []string{protoPath}}}); err == nil {
		t.Fatal("expected mkdir failure")
	}
}

func TestWebServiceIndexWriteFailure(t *testing.T) {
	restoreGenerateCoverageHooks(t)
	stagingWriteFileAtomicFn = func(path string, _ []byte, _ os.FileMode) error {
		if strings.HasSuffix(path, "index.ts") {
			return errGenerateCoverage
		}
		return staging.WriteFileAtomic(path, []byte("x"), 0o644)
	}
	ws := &webServiceGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesWebDir: t.TempDir()}
	if _, err := ws.generate(testApp()); err == nil {
		t.Fatal("expected index write failure")
	}
}

func TestSelectSameNameModels_AppendsEmptyPathAnchor(t *testing.T) {
	anchor := &meta.Model{BaseModel: meta.BaseModel{UpdatedAt: time.Unix(2, 0), Id: sql.NullString{String: "a", Valid: true}}, Name: "Partner", Path: ""}
	other := &meta.Model{BaseModel: meta.BaseModel{UpdatedAt: time.Unix(1, 0), Id: sql.NullString{String: "b", Valid: true}}, Name: "Partner", Path: ""}
	got := selectSameNameModelsInPrimaryExtensionChain([]*meta.Model{other, anchor})
	if len(got) != 1 || got[0] != anchor {
		t.Fatalf("got %#v", got)
	}
}

func TestApplyResolvedFieldContractAndStripSelection(t *testing.T) {
	applyResolvedFieldContract(nil, &meta.Field{Name: "X"})
	applyResolvedFieldContract(&FieldMetadata{}, nil)

	field := &meta.Field{Name: "Selection", FieldType: "Char", Selection: `[{"value":"a","labelText":"legacy"}]`}
	md := convertFieldToMetadata(field)
	if md.Selection != nil && strings.Contains(*md.Selection, "labelText") {
		t.Fatalf("expected labelText stripped, got %q", *md.Selection)
	}

	// Force json.Marshal failure path via invalid value in strip helper input is hard; cover marshal error via hook on json is overkill.
	// Invalid JSON returns raw unchanged (already tested); cover empty continue via nil item by using strip on valid JSON.
	if got := stripSelectionLabelTextJSON(`[{"value":"x","labelText":"y"}]`); strings.Contains(got, "labelText") {
		t.Fatalf("strip failed: %s", got)
	}
}

func TestGenerateCtx_GetApplicationAndProtobufFailures(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	_, mod := seedGeneratorAppFixture(t, runtimeScope)
	seedAbstractBaseModel(t, runtimeScope, nil)
	g := &grpcGenerator{
		runtimeScope:        runtimeScope,
		module:              mod,
		protobufGenerator:   &protobufGenerator{runtimeScope: runtimeScope, module: mod, modulesProtoDir: t.TempDir()},
		webGrpcGenerator:    &webGrpcGenerator{runtimeScope: runtimeScope, module: mod, modulesWebDir: t.TempDir(), plugins: []GrpcPlugin{fakeGrpcPlugin{name: "fake"}}},
		webServiceGenerator: &webServiceGenerator{runtimeScope: runtimeScope, module: mod, modulesWebDir: t.TempDir()},
	}
	sqlDB, err := runtimeScope.db.DB()
	if err != nil {
		t.Fatal(err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatal(err)
	}
	if _, err := g.GenerateCtx(context.Background()); err == nil {
		t.Fatal("expected getApplication failure")
	}

	runtimeScope = newGeneratorScope(t)
	_, mod = seedGeneratorAppFixture(t, runtimeScope)
	seedAbstractBaseModel(t, runtimeScope, nil)
	restoreGenerateCoverageHooks(t)
	osWriteFileFn = func(string, []byte, os.FileMode) error { return errGenerateCoverage }
	g = &grpcGenerator{
		runtimeScope: runtimeScope,
		module:       mod,
		protobufGenerator: &protobufGenerator{
			runtimeScope:    runtimeScope,
			module:          mod,
			modulesProtoDir: t.TempDir(),
		},
		webGrpcGenerator:    &webGrpcGenerator{runtimeScope: runtimeScope, module: mod, modulesWebDir: t.TempDir(), plugins: []GrpcPlugin{fakeGrpcPlugin{name: "fake"}}},
		webServiceGenerator: &webServiceGenerator{runtimeScope: runtimeScope, module: mod, modulesWebDir: t.TempDir()},
	}
	if _, err := g.GenerateCtx(context.Background()); err == nil {
		t.Fatal("expected protobuf failure")
	}
}

func TestGetApplication_ModelQueryFailure(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	seedGeneratorMetaTables(t, runtimeScope)
	app := &meta.Application{BaseModel: meta.BaseModel{Id: sql.NullString{String: "app-q", Valid: true}}, Name: "crm"}
	mod := &meta.Module{BaseModel: meta.BaseModel{Id: sql.NullString{String: "mod-q", Valid: true}}, Name: "crm", ApplicationStr: "crm", ApplicationId: app.Id}
	if err := runtimeScope.db.Create(app).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Create(mod).Error; err != nil {
		t.Fatal(err)
	}
	if err := runtimeScope.db.Exec("DROP TABLE meta_model").Error; err != nil {
		t.Fatal(err)
	}
	g := &grpcGenerator{runtimeScope: runtimeScope, module: mod}
	if _, err := g.getApplication(); err == nil {
		t.Fatal("expected model query failure")
	}
}

func TestProtobufStagingSyncResidualErrors(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	gen := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, distAppDir: t.TempDir()}

	t.Run("syncProtoToDist canceled", func(t *testing.T) {
		ctx, cancel := context.WithCancel(staging.WithTmpRoot(context.Background(), t.TempDir()))
		cancel()
		if err := gen.syncProtoToDist(ctx, src); err == nil {
			t.Fatal("expected canceled")
		}
	})

	t.Run("sync write and mkdir failures", func(t *testing.T) {
		restoreGenerateCoverageHooks(t)
		calls := 0
		osWriteFileFn = func(string, []byte, os.FileMode) error {
			calls++
			if calls >= 1 {
				return errGenerateCoverage
			}
			return os.WriteFile("/nonexistent", nil, 0) // unreachable
		}
		ctx := staging.WithTmpRoot(context.Background(), t.TempDir())
		if err := gen.syncProtoToDist(ctx, src); err == nil {
			t.Fatal("expected write failure in staging sync")
		}

		restoreGenerateCoverageHooks(t)
		osMkdirAllFn = func(string, os.FileMode) error { return errGenerateCoverage }
		if err := gen.syncProtoToDistDirect(context.Background(), src); err == nil {
			t.Fatal("expected mkdir failure")
		}
	})

	t.Run("copy embedded walk entry error", func(t *testing.T) {
		restoreGenerateCoverageHooks(t)
		readProtoAssetFn = func(string) ([]byte, error) { return nil, errGenerateCoverage }
		if _, err := gen.copyEmbeddedProtoFiles(t.TempDir(), false); err == nil {
			t.Fatal("expected embedded asset read failure")
		}
	})
}

func TestWebGrpcAndWebServiceResidualMkdirAndCompile(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	badProto := filepath.Join(t.TempDir(), "bad.proto")
	if err := os.WriteFile(badProto, []byte("not valid proto"), 0o644); err != nil {
		t.Fatal(err)
	}
	gen := &webGrpcGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: filepath.Dir(badProto)}
	if _, err := gen.buildCodeGeneratorRequest([]string{badProto}); err == nil {
		t.Fatal("expected compile failure")
	}

	restoreGenerateCoverageHooks(t)
	osMkdirAllFn = func(string, os.FileMode) error { return errGenerateCoverage }
	ws := &webServiceGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesWebDir: t.TempDir()}
	if _, err := ws.generate(testApp()); err == nil {
		t.Fatal("expected webservice mkdir failure")
	}

	templateGlobalsMu.Lock()
	t.Cleanup(templateGlobalsMu.Unlock)
	old := serviceTplStr
	serviceTplStr = `{{ call .Models }}`
	t.Cleanup(func() { serviceTplStr = old })
	ws = &webServiceGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesWebDir: t.TempDir()}
	if _, err := ws.generate(testApp()); err == nil || !strings.Contains(err.Error(), "error executing web template") {
		t.Fatalf("execute err = %v", err)
	}
}

func TestServiceClientResidualBranches(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	seedAbstractBaseModel(t, runtimeScope, nil)
	moduleSpecPath, referenceIdent := meta.BaseModelModuleSpec(runtimeScope)
	app := testApp()
	app.Models[1].Services[0].TypeParameters = []*meta.TypeParameter{
		{ReferenceIdent: referenceIdent, ModuleSpecPath: moduleSpecPath},
	}
	protoDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(protoDir, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	gen := &serviceClientGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: protoDir, modulesServiceDir: t.TempDir()}
	if _, err := gen.generate(context.Background(), app); err != nil {
		t.Fatalf("generate: %v", err)
	}

	runtimeScope.cfg.DefaultChoysumPath = ""
	gen = &serviceClientGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}}
	if _, err := gen.generate(context.Background(), app); err == nil || !strings.Contains(err.Error(), "resolve workspace generated api targets") {
		t.Fatalf("workspace err = %v", err)
	}

	restoreGenerateCoverageHooks(t)
	gen = &serviceClientGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: protoDir, modulesServiceDir: t.TempDir()}
	realWrite := osWriteFileFn
	osWriteFileFn = func(path string, data []byte, mode os.FileMode) error {
		if strings.HasSuffix(path, "index.ts") {
			return errGenerateCoverage
		}
		return realWrite(path, data, mode)
	}
	if _, err := gen.generate(context.Background(), app); err == nil {
		t.Fatal("expected index write failure")
	}
}

func TestWebApiStoreComputedKindsAndStaging(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	seedAbstractBaseModel(t, runtimeScope, nil)
	app := testApp()
	gen := &webApiStoreGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}}
	ctx := staging.WithTmpRoot(context.Background(), t.TempDir())
	if _, err := gen.generate(ctx, app); err != nil {
		t.Fatalf("staging generate: %v", err)
	}

	rs := newGeneratorScope(t)
	seedAbstractBaseModel(t, rs, nil)
	gen = &webApiStoreGenerator{runtimeScope: rs, module: &meta.Module{ApplicationStr: "crm"}, modulesWebDir: t.TempDir()}
	templateGlobalsMu.Lock()
	t.Cleanup(templateGlobalsMu.Unlock)
	oldStore, oldIdx := webApiStoreTplStr, webApiStoreIndexTplStr
	webApiStoreTplStr = `{{ call .Model }}`
	if _, err := gen.generate(context.Background(), app); err == nil {
		t.Fatal("expected store execute failure")
	}
	webApiStoreTplStr = oldStore
	webApiStoreIndexTplStr = `{{ call .Models }}`
	if _, err := gen.generate(context.Background(), app); err == nil {
		t.Fatal("expected index execute failure")
	}
	webApiStoreIndexTplStr = oldIdx

	restoreGenerateCoverageHooks(t)
	rs2 := newGeneratorScope(t)
	seedAbstractBaseModel(t, rs2, nil)
	stagingWithStagingDirFn = func(context.Context, string, func(string) error) error { return errGenerateCoverage }
	gen = &webApiStoreGenerator{runtimeScope: rs2, module: &meta.Module{ApplicationStr: "crm"}}
	if _, err := gen.generate(context.Background(), app); err == nil {
		t.Fatal("expected staging failure")
	}
}

func TestResidualHookCoverageBatch(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	seedAbstractBaseModel(t, runtimeScope, nil)
	moduleSpecPath, referenceIdent := meta.BaseModelModuleSpec(runtimeScope)
	app := testApp()
	app.Models[1].Services[0].TypeParameters = []*meta.TypeParameter{{ReferenceIdent: "Other", ModuleSpecPath: "/other"}}
	protoDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(protoDir, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}

	restoreGenerateCoverageHooks(t)
	realWrite := osWriteFileFn
	osWriteFileFn = func(path string, data []byte, mode os.FileMode) error {
		if filepath.Base(path) == "service.ts" {
			return errGenerateCoverage
		}
		return realWrite(path, data, mode)
	}
	sc := &serviceClientGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: protoDir, modulesServiceDir: t.TempDir()}
	if _, err := sc.generate(context.Background(), app); err == nil {
		t.Fatal("expected service.ts write failure")
	}
	osWriteFileFn = os.WriteFile
	if _, err := (&serviceClientGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: protoDir, modulesServiceDir: t.TempDir()}).generate(context.Background(), app); err != nil {
		t.Fatalf("type param any branch generate: %v", err)
	}

	runtimeScope.cfg.DefaultChoysumPath = ""
	sc = &serviceClientGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}}
	if _, err := sc.generate(context.Background(), app); err == nil || !strings.Contains(err.Error(), "resolve workspace generated api targets") {
		t.Fatalf("service client workspace err = %v", err)
	}

	_ = referenceIdent
	_ = moduleSpecPath
	app.Models[1].Services[0].TypeParameters = nil
	restoreGenerateCoverageHooks(t)
	filepathWalkDirFn = func(root string, fn fs.WalkDirFunc) error {
		return fn(filepath.Join(protoDir, "crm.proto"), nil, errGenerateCoverage)
	}
	sc = &serviceClientGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: protoDir}
	if _, err := sc.collectProtoFiles("crm"); err == nil {
		t.Fatal("expected walk entry error")
	}

	protoPath := filepath.Join(protoDir, "crm.proto")
	gen := &webGrpcGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, plugins: []GrpcPlugin{fakeNestedGRPCPlugin{}}, modulesProtoDir: protoDir, modulesWebDir: t.TempDir()}
	if _, err := gen.generate(context.Background(), []*module.GeneratorResult{{Name: "protobuf", OutPaths: []string{protoPath}}}); err != nil {
		t.Fatalf("nested grpc generate: %v", err)
	}

	rs := newGeneratorScope(t)
	seedAbstractBaseModel(t, rs, nil)
	restoreGenerateCoverageHooks(t)
	osMkdirAllFn = func(string, os.FileMode) error { return errGenerateCoverage }
	store := &webApiStoreGenerator{runtimeScope: rs, module: &meta.Module{ApplicationStr: "crm"}, modulesWebDir: t.TempDir()}
	if _, err := store.generate(context.Background(), app); err == nil {
		t.Fatal("expected store mkdir failure")
	}

	restoreGenerateCoverageHooks(t)
	realWrite = osWriteFileFn
	osWriteFileFn = func(path string, data []byte, mode os.FileMode) error {
		if filepath.Base(path) == "index.ts" {
			return errGenerateCoverage
		}
		return realWrite(path, data, mode)
	}
	store = &webApiStoreGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesWebDir: t.TempDir()}
	if _, err := store.generate(context.Background(), app); err == nil {
		t.Fatal("expected store index write failure")
	}

	restoreGenerateCoverageHooks(t)
	protoFSWalkDirFn = func(string, fs.WalkDirFunc) error { return errGenerateCoverage }
	pb := &protobufGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}}
	if _, err := pb.copyEmbeddedProtoFiles(t.TempDir(), false); err == nil {
		t.Fatal("expected embed walk failure")
	}

	src := t.TempDir()
	if err := os.MkdirAll(filepath.Join(src, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "nested", "x.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	restoreGenerateCoverageHooks(t)
	osMkdirAllFn = func(path string, _ os.FileMode) error {
		if strings.Contains(path, "nested") {
			return errGenerateCoverage
		}
		return os.MkdirAll(path, 0o755)
	}
	pb = &protobufGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, distAppDir: t.TempDir()}
	if err := pb.syncProtoToDistDirect(context.Background(), src); err == nil {
		t.Fatal("expected sync mkdir failure")
	}

	restoreGenerateCoverageHooks(t)
	protoFSWalkDirFn = func(_ string, fn fs.WalkDirFunc) error { return fn("assets", nil, errGenerateCoverage) }
	if _, err := pb.copyEmbeddedProtoFiles(t.TempDir(), false); err == nil {
		t.Fatal("expected embed walk callback error")
	}
}

type fakeNestedGRPCPlugin struct{}

func (fakeNestedGRPCPlugin) Name() string { return "nested" }

func (fakeNestedGRPCPlugin) Generate(*pluginpb.CodeGeneratorRequest) (*pluginpb.CodeGeneratorResponse, error) {
	return &pluginpb.CodeGeneratorResponse{File: []*pluginpb.CodeGeneratorResponse_File{{
		Name:    proto.String("nested/out_pb.ts"),
		Content: proto.String("export {};\n"),
	}}}, nil
}

func TestProtobufSyncProtoToDistDirect_WalkBranches(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	gen := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, distAppDir: t.TempDir()}

	restoreGenerateCoverageHooks(t)
	filepathWalkDirFn = func(_ string, fn fs.WalkDirFunc) error { return fn("", nil, errGenerateCoverage) }
	if err := gen.syncProtoToDistDirect(context.Background(), src); err == nil {
		t.Fatal("expected walk callback error")
	}

	restoreGenerateCoverageHooks(t)
	filepathRelFn = func(string, string) (string, error) { return "", errGenerateCoverage }
	if err := gen.syncProtoToDistDirect(context.Background(), src); err == nil {
		t.Fatal("expected rel error during direct sync")
	}

	restoreGenerateCoverageHooks(t)
	osReadFileFn = func(string) ([]byte, error) { return nil, errGenerateCoverage }
	if err := gen.syncProtoToDistDirect(context.Background(), src); err == nil {
		t.Fatal("expected read error during direct sync")
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := gen.syncProtoToDistDirect(ctx, src); err == nil {
		t.Fatal("expected cancel during direct sync")
	}

	restoreGenerateCoverageHooks(t)
	stagingWithStagingDirFn = func(ctx context.Context, _ string, fn func(string) error) error {
		return fn(t.TempDir())
	}
	filepathWalkDirFn = func(_ string, fn fs.WalkDirFunc) error { return fn("", nil, errGenerateCoverage) }
	if err := gen.syncProtoToDist(context.Background(), src); err == nil {
		t.Fatal("expected staging sync walk error")
	}
}

func TestProtobufGenerate_EmbeddedRelAndAppProtoWriteFailures(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	gen := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: t.TempDir()}
	restoreGenerateCoverageHooks(t)
	relCalls := 0
	filepathRelFn = func(base, target string) (string, error) {
		relCalls++
		if relCalls == 2 {
			return "", errGenerateCoverage
		}
		return filepath.Rel(base, target)
	}
	if _, err := gen.generate(context.Background(), testApp()); err == nil {
		t.Fatal("expected rel failure appending embedded OutPaths")
	}

	restoreGenerateCoverageHooks(t)
	realWrite := osWriteFileFn
	osWriteFileFn = func(path string, data []byte, mode os.FileMode) error {
		if filepath.Base(path) == "crm.proto" {
			return errGenerateCoverage
		}
		return realWrite(path, data, mode)
	}
	gen = &protobufGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: t.TempDir()}
	if _, err := gen.generate(context.Background(), testApp()); err == nil {
		t.Fatal("expected crm.proto write failure")
	}
}

func TestProtobufSyncProtoToDist_StagingWalkFailures(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	gen := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, distAppDir: t.TempDir()}
	ctx := staging.WithTmpRoot(context.Background(), t.TempDir())

	restoreGenerateCoverageHooks(t)
	filepathRelFn = func(string, string) (string, error) { return "", errGenerateCoverage }
	if err := gen.syncProtoToDist(ctx, src); err == nil {
		t.Fatal("expected rel failure in staging sync")
	}

	restoreGenerateCoverageHooks(t)
	osReadFileFn = func(string) ([]byte, error) { return nil, errGenerateCoverage }
	if err := gen.syncProtoToDist(ctx, src); err == nil {
		t.Fatal("expected read failure in staging sync")
	}

	restoreGenerateCoverageHooks(t)
	nested := filepath.Join(src, "nested")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(nested, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	nestedMkdirCounts := 0
	osMkdirAllFn = func(path string, perm os.FileMode) error {
		if err := os.MkdirAll(path, perm); err != nil {
			return err
		}
		if filepath.Base(path) == "nested" {
			nestedMkdirCounts++
			if nestedMkdirCounts >= 2 {
				return errGenerateCoverage
			}
		}
		return nil
	}
	if err := gen.syncProtoToDist(ctx, src); err == nil {
		t.Fatal("expected mkdir failure in staging sync")
	}
}

func TestWebGrpcGenerate_ResolveWorkspaceWithoutOverride(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	runtimeScope.cfg.DefaultChoysumPath = ""
	protoPath := filepath.Join(t.TempDir(), "crm.proto")
	if err := os.WriteFile(protoPath, []byte("syntax = \"proto3\"; package crm;"), 0o644); err != nil {
		t.Fatal(err)
	}
	gen := &webGrpcGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, plugins: []GrpcPlugin{fakeGrpcPlugin{name: "fake"}}}
	if _, err := gen.generate(context.Background(), []*module.GeneratorResult{{Name: "protobuf", OutPaths: []string{protoPath}}}); err == nil || !strings.Contains(err.Error(), "resolve workspace generated api targets") {
		t.Fatalf("err = %v", err)
	}
}

func TestGenerateCoverageFinalMisses(t *testing.T) {
	// webgrpc workspace resolve (no web dir override).
	runtimeScope := newGeneratorScope(t)
	runtimeScope.cfg.DefaultChoysumPath = ""
	protoPath := filepath.Join(t.TempDir(), "crm.proto")
	_ = os.WriteFile(protoPath, []byte("syntax = \"proto3\"; package crm;"), 0o644)
	wg := &webGrpcGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, plugins: []GrpcPlugin{fakeGrpcPlugin{name: "fake"}}, modulesProtoDir: filepath.Dir(protoPath)}
	if _, err := wg.generate(context.Background(), []*module.GeneratorResult{{Name: "protobuf", OutPaths: []string{protoPath}}}); err == nil {
		t.Fatal("expected workspace resolve failure")
	}

	// webgrpc nested parent mkdir failure.
	restoreGenerateCoverageHooks(t)
	osMkdirAllFn = func(path string, _ os.FileMode) error {
		if strings.Contains(path, "nested") {
			return errGenerateCoverage
		}
		return os.MkdirAll(path, 0o755)
	}
	wg = &webGrpcGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, plugins: []GrpcPlugin{fakeNestedGRPCPlugin{}}, modulesProtoDir: filepath.Dir(protoPath), modulesWebDir: t.TempDir()}
	if _, err := wg.generate(context.Background(), []*module.GeneratorResult{{Name: "protobuf", OutPaths: []string{protoPath}}}); err == nil {
		t.Fatal("expected nested mkdir failure")
	}

	// serviceclient workspace + walk branches.
	app := testApp()
	app.Models[1].Services[0].TypeParameters = []*meta.TypeParameter{{ReferenceIdent: "X", ModuleSpecPath: "y"}}
	protoDir := t.TempDir()
	_ = os.WriteFile(filepath.Join(protoDir, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644)
	rs := newGeneratorScope(t)
	rs.cfg.DefaultChoysumPath = ""
	sc := &serviceClientGenerator{runtimeScope: rs, module: &meta.Module{ApplicationStr: "crm"}}
	if _, err := sc.generate(context.Background(), app); err == nil {
		t.Fatal("expected service client workspace failure")
	}

	restoreGenerateCoverageHooks(t)
	sc = &serviceClientGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: protoDir, modulesServiceDir: t.TempDir()}
	if _, err := sc.generate(context.Background(), app); err != nil {
		t.Fatalf("type param any branch: %v", err)
	}

	restoreGenerateCoverageHooks(t)
	filepathWalkDirFn = func(_ string, fn fs.WalkDirFunc) error {
		return fn(filepath.Join(protoDir, "crm.proto"), nil, errGenerateCoverage)
	}
	sc = &serviceClientGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: protoDir}
	if _, err := sc.collectProtoFiles("crm"); err == nil {
		t.Fatal("expected collect walk error")
	}

	restoreGenerateCoverageHooks(t)
	filepathRelFn = func(string, string) (string, error) { return "", errGenerateCoverage }
	if _, err := sc.collectProtoFiles("crm"); err == nil {
		t.Fatal("expected collect rel error")
	}

	restoreGenerateCoverageHooks(t)
	jsonMarshalFn = func(any) ([]byte, error) { return nil, errGenerateCoverage }
	if _, err := sc.collectProtoFiles("crm"); err == nil {
		t.Fatal("expected collect json error")
	}

	// protobuf embedded rel + staging sync read/mkdir + direct cancel/mkdir.
	restoreGenerateCoverageHooks(t)
	filepathRelFn = func(base, target string) (string, error) {
		if strings.Contains(target, "google") {
			return "", errGenerateCoverage
		}
		return filepath.Rel(base, target)
	}
	pb := &protobufGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: t.TempDir()}
	if _, err := pb.generate(context.Background(), testApp()); err == nil {
		t.Fatal("expected embedded rel failure")
	}

	src := t.TempDir()
	_ = os.WriteFile(filepath.Join(src, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644)
	ctx := staging.WithTmpRoot(context.Background(), t.TempDir())
	pb = &protobufGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, distAppDir: t.TempDir()}

	restoreGenerateCoverageHooks(t)
	osReadFileFn = func(string) ([]byte, error) { return nil, errGenerateCoverage }
	if err := pb.syncProtoToDist(ctx, src); err == nil {
		t.Fatal("expected staging sync read failure")
	}

	restoreGenerateCoverageHooks(t)
	osWriteFileFn = func(string, []byte, os.FileMode) error { return errGenerateCoverage }
	if err := pb.syncProtoToDist(ctx, src); err == nil {
		t.Fatal("expected staging sync write failure")
	}

	restoreGenerateCoverageHooks(t)
	osMkdirAllFn = func(path string, _ os.FileMode) error {
		if strings.HasSuffix(path, "assets") {
			return nil
		}
		if strings.Contains(path, "crm.proto") {
			return errGenerateCoverage
		}
		return os.MkdirAll(path, 0o755)
	}
	if err := pb.syncProtoToDistDirect(context.Background(), src); err == nil {
		t.Fatal("expected direct sync parent mkdir failure")
	}

	// webapistore index write failure.
	rs = newGeneratorScope(t)
	seedAbstractBaseModel(t, rs, nil)
	restoreGenerateCoverageHooks(t)
	osWriteFileFn = func(path string, data []byte, mode os.FileMode) error {
		if filepath.Base(path) == "index.ts" {
			return errGenerateCoverage
		}
		return os.WriteFile(path, data, mode)
	}
	store := &webApiStoreGenerator{runtimeScope: rs, module: &meta.Module{ApplicationStr: "crm"}, modulesWebDir: t.TempDir()}
	if _, err := store.generate(context.Background(), testApp()); err == nil {
		t.Fatal("expected index write failure")
	}
}

func TestServiceClient_ResolveServiceDirAfterProtoOverride(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	runtimeScope.cfg.DefaultChoysumPath = ""
	protoDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(protoDir, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	sc := &serviceClientGenerator{
		runtimeScope:    runtimeScope,
		module:          &meta.Module{ApplicationStr: "crm"},
		modulesProtoDir: protoDir,
	}
	if _, err := sc.generate(context.Background(), testApp()); err == nil || !strings.Contains(err.Error(), "resolve workspace generated api targets") {
		t.Fatalf("err = %v", err)
	}
}

func TestProtobufGenerate_EmbeddedOutPathRelFailure(t *testing.T) {
	restoreGenerateCoverageHooks(t)
	relCalls := 0
	filepathRelFn = func(base, target string) (string, error) {
		relCalls++
		if relCalls >= 2 {
			return "", errGenerateCoverage
		}
		return filepath.Rel(base, target)
	}
	pb := &protobufGenerator{
		runtimeScope:    newGeneratorScope(t),
		module:          &meta.Module{ApplicationStr: "crm"},
		modulesProtoDir: t.TempDir(),
	}
	if _, err := pb.generate(context.Background(), testApp()); err == nil {
		t.Fatal("expected rel failure recording embedded OutPaths")
	}
}

func TestProtobufSyncProtoToDistDirect_CanceledDuringWalk(t *testing.T) {
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "a.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(src, "b.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	pb := &protobufGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, distAppDir: t.TempDir()}
	ctx, cancel := context.WithCancel(context.Background())
	restoreGenerateCoverageHooks(t)
	realWalk := filepathWalkDirFn
	filepathWalkDirFn = func(root string, fn fs.WalkDirFunc) error {
		return realWalk(root, func(path string, d fs.DirEntry, err error) error {
			if filepath.Base(path) == "b.proto" {
				cancel()
			}
			return fn(path, d, err)
		})
	}
	if err := pb.syncProtoToDistDirect(ctx, src); err == nil {
		t.Fatal("expected cancel during walk")
	}
}

func TestProtobufGenerate_NilCtxAndStagingDirFailure(t *testing.T) {
	restoreGenerateCoverageHooks(t)
	stagingWithStagingDirFn = func(context.Context, string, func(string) error) error { return errGenerateCoverage }
	runtimeScope := newGeneratorScope(t)
	gen := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}}
	if _, err := gen.generate(context.Background(), testApp()); err == nil {
		t.Fatal("expected staging failure")
	}
}

func TestProtobufGenerate_EmbeddedOutPathsRelInWriteAll(t *testing.T) {
	restoreGenerateCoverageHooks(t)
	filepathRelFn = func(base, target string) (string, error) {
		if base != "assets" {
			return "", errGenerateCoverage
		}
		return filepath.Rel(base, target)
	}
	pb := &protobufGenerator{
		runtimeScope:    newGeneratorScope(t),
		module:          &meta.Module{ApplicationStr: "crm"},
		modulesProtoDir: t.TempDir(),
	}
	if _, err := pb.generate(context.Background(), testApp()); err == nil {
		t.Fatal("expected rel failure recording embedded OutPaths")
	}
}

func TestProtobufSyncProtoToDist_ReadAndParentMkdirFailures(t *testing.T) {
	runtimeScope := newGeneratorScope(t)
	src := t.TempDir()
	nested := filepath.Join(src, "nested")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(nested, "crm.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	gen := &protobufGenerator{runtimeScope: runtimeScope, module: &meta.Module{ApplicationStr: "crm"}, distAppDir: t.TempDir()}
	ctx := staging.WithTmpRoot(context.Background(), t.TempDir())

	restoreGenerateCoverageHooks(t)
	osReadFileFn = func(string) ([]byte, error) { return nil, errGenerateCoverage }
	if err := gen.syncProtoToDist(ctx, src); err == nil {
		t.Fatal("expected read failure in staging sync walk")
	}

	restoreGenerateCoverageHooks(t)
	nestedMkdirCounts := 0
	osMkdirAllFn = func(path string, perm os.FileMode) error {
		if err := os.MkdirAll(path, perm); err != nil {
			return err
		}
		if filepath.Base(path) == "nested" {
			nestedMkdirCounts++
			if nestedMkdirCounts >= 2 {
				return errGenerateCoverage
			}
		}
		return nil
	}
	if err := gen.syncProtoToDist(ctx, src); err == nil {
		t.Fatal("expected parent mkdir failure in staging sync walk")
	}
}

func TestProtobufSyncProtoToDistDirect_ParentMkdirFailure(t *testing.T) {
	src := t.TempDir()
	nested := filepath.Join(src, "nested")
	if err := os.MkdirAll(nested, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(nested, "a.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	pb := &protobufGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, distAppDir: t.TempDir()}
	restoreGenerateCoverageHooks(t)
	nestedMkdirCounts := 0
	osMkdirAllFn = func(path string, perm os.FileMode) error {
		if err := os.MkdirAll(path, perm); err != nil {
			return err
		}
		if filepath.Base(path) == "nested" {
			nestedMkdirCounts++
			if nestedMkdirCounts >= 2 {
				return errGenerateCoverage
			}
		}
		return nil
	}
	if err := pb.syncProtoToDistDirect(context.Background(), src); err == nil {
		t.Fatal("expected parent mkdir failure in direct sync walk")
	}
}

func TestServiceClientCollectProto_SkipEmptyRegisterPath(t *testing.T) {
	restoreGenerateCoverageHooks(t)
	protoDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(protoDir, "skip.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	resolveProtoRegisterPathFn = func(string, string) string { return "" }
	gen := &serviceClientGenerator{runtimeScope: newGeneratorScope(t), module: &meta.Module{ApplicationStr: "crm"}, modulesProtoDir: protoDir}
	files, err := gen.collectProtoFiles("crm")
	if err != nil {
		t.Fatalf("collectProtoFiles() error = %v", err)
	}
	if len(files) != 0 {
		t.Fatalf("expected skipped proto, got %#v", files)
	}
}
