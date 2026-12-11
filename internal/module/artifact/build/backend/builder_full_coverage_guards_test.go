// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendbuilder

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	modulegenerator "github.com/choysum-dev/choysum/internal/module/artifact/generate"
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/evanw/esbuild/pkg/api"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestBuildOptions_SourceMapOffTreeShakeOnAndESMUpstream(t *testing.T) {
	t.Cleanup(resetBackendCoverageHookDefaults)
	scopeCfg := newBuilderTestScope()
	builder := &ModuleBuilder{
		runtimeScope:   scopeCfg,
		module:         &meta.Module{ApplicationStr: "auth"},
		entryPoint:     "/virtual/modules/auth/service/index.ts",
		prebuildPlugin: &stubEsbPlugin{name: "prebuild"},
		buildPlugin:    &stubEsbPlugin{name: "build"},
		runtimeOptions: newRuntimeOptions(
			scope.PathsRuntimeOptions{
				ModulesPath:        scopeCfg.cfg.ModulesPath,
				DistPath:           scopeCfg.cfg.DistPath,
				DefaultChoysumPath: scopeCfg.cfg.DefaultChoysumPath,
				ESMUpstreamURL:     " https://esm.example ",
			},
			true,
			scope.AuthRuntimeOptions{}, false,
			scope.TaskRuntimeOptions{}, false,
			scope.CompileRuntimeOptions{SourceMap: false, Minify: true, TreeShaking: true}, true,
			scope.RuntimeEnvironmentOptions{}, false,
		),
	}

	pre := builder.buildOptions(true)
	if pre.Sourcemap != api.SourceMapNone || pre.TreeShaking != api.TreeShakingTrue {
		t.Fatalf("prebuild sourcemap/tree: %#v %#v", pre.Sourcemap, pre.TreeShaking)
	}
	build := builder.buildOptions(false)
	if build.Sourcemap != api.SourceMapNone || build.TreeShaking != api.TreeShakingTrue {
		t.Fatalf("build sourcemap/tree: %#v %#v", build.Sourcemap, build.TreeShaking)
	}
}

func TestEntryPointImports_ResidualBranches(t *testing.T) {
	t.Cleanup(resetBackendCoverageHookDefaults)

	t.Run("lookup error", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open("file:entry-imports-err?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.AutoMigrate(&meta.Module{}); err != nil {
			t.Fatal(err)
		}
		s := newBuilderTestScope()
		s.session = &scope.Session{DB: db}
		b := &ModuleBuilder{runtimeScope: s, module: &meta.Module{Name: "auth"}}
		sqlDB, err := db.DB()
		if err != nil {
			t.Fatal(err)
		}
		_ = sqlDB.Close()
		if got := b.entryPointImports(); len(got) != 0 {
			t.Fatalf("want empty on lookup error, got %#v", got)
		}
	})

	t.Run("hook filters nil blank app and workspace gaps", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open("file:entry-imports-hook?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.AutoMigrate(&meta.Module{}); err != nil {
			t.Fatal(err)
		}
		s := newBuilderTestScope()
		s.cfg.ModulesPath = filepath.Join(t.TempDir(), "modules")
		s.cfg.DefaultChoysumPath = "."
		s.session = &scope.Session{DB: db}
		entryPointImportsFindInstalledFn = func(*gorm.DB) ([]*meta.Module, error) {
			return []*meta.Module{
				nil,
				{ApplicationStr: "  ", Status: meta.Installed, ServiceEntryPoint: "service/index.ts"},
				{Name: "bad-root", ApplicationStr: "bad", Status: meta.Installed, ServiceEntryPoint: "service/index.ts"},
				{Name: "no-file", ApplicationStr: "nofs", Status: meta.Installed, ServiceEntryPoint: "service/index.ts"},
			}, nil
		}
		b := &ModuleBuilder{runtimeScope: s, module: &meta.Module{Name: "auth"}}
		if got := b.entryPointImports(); len(got) != 0 {
			t.Fatalf("expected skips, got %#v", got)
		}
	})

	t.Run("skips workspace target resolution errors", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open("file:entry-imports-ws-err?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.AutoMigrate(&meta.Module{}); err != nil {
			t.Fatal(err)
		}
		s := newBuilderTestScope()
		s.session = &scope.Session{DB: db}
		entryPointImportsFindInstalledFn = func(*gorm.DB) ([]*meta.Module, error) {
			return []*meta.Module{
				{Name: "bad-root", ApplicationStr: "bad", Status: meta.Installed, ServiceEntryPoint: "service/index.ts"},
			}, nil
		}
		b := &ModuleBuilder{
			runtimeScope: s,
			module:       &meta.Module{Name: "auth"},
			runtimeOptions: newRuntimeOptions(
				scope.PathsRuntimeOptions{ModulesPath: "/modules", DistPath: "/dist", DefaultChoysumPath: ""},
				true,
				scope.AuthRuntimeOptions{}, false,
				scope.TaskRuntimeOptions{}, false,
				scope.CompileRuntimeOptions{}, false,
				scope.RuntimeEnvironmentOptions{}, false,
			),
		}
		if got := b.entryPointImports(); len(got) != 0 {
			t.Fatalf("expected workspace error skip, got %#v", got)
		}
	})

	t.Run("skips missing workspace service index", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open("file:entry-imports-nofile?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.AutoMigrate(&meta.Module{}); err != nil {
			t.Fatal(err)
		}
		s := newBuilderTestScope()
		s.cfg.ModulesPath = filepath.Join(t.TempDir(), "modules")
		s.cfg.DefaultChoysumPath = filepath.Join(t.TempDir(), ".choysum")
		s.session = &scope.Session{DB: db}
		entryPointImportsFindInstalledFn = func(*gorm.DB) ([]*meta.Module, error) {
			return []*meta.Module{
				{Name: "nofs", ApplicationStr: "nofs", Status: meta.Installed, ServiceEntryPoint: "service/index.ts"},
			}, nil
		}
		b := &ModuleBuilder{runtimeScope: s, module: &meta.Module{Name: "auth"}}
		if got := b.entryPointImports(); len(got) != 0 {
			t.Fatalf("expected skip missing index, got %#v", got)
		}
	})

	t.Run("deduplicates workspace service imports", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open("file:entry-imports-dedup?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.AutoMigrate(&meta.Module{}); err != nil {
			t.Fatal(err)
		}
		s := newBuilderTestScope()
		s.cfg.ModulesPath = filepath.Join(t.TempDir(), "modules")
		s.cfg.DefaultChoysumPath = filepath.Join(t.TempDir(), ".choysum")
		s.session = &scope.Session{DB: db}
		_, _, serviceDir, err := modulegenerator.WorkspaceGeneratedAPITargets(s.cfg.ModulesPath, "crm", s.cfg.DefaultChoysumPath)
		if err != nil {
			t.Fatal(err)
		}
		serviceIndex := filepath.Join(serviceDir, "index.ts")
		if err := os.MkdirAll(filepath.Dir(serviceIndex), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(serviceIndex, []byte("export {}\n"), 0o644); err != nil {
			t.Fatal(err)
		}
		want := normalizedAbsImportPath(serviceIndex)
		dupMod := &meta.Module{Name: "crm-a", ApplicationStr: "crm", Status: meta.Installed, ServiceEntryPoint: "service/index.ts"}
		entryPointImportsFindInstalledFn = func(*gorm.DB) ([]*meta.Module, error) {
			return []*meta.Module{dupMod, dupMod}, nil
		}
		b := &ModuleBuilder{runtimeScope: s, module: &meta.Module{Name: "auth"}}
		imports := b.entryPointImports()
		if len(imports) != 1 || imports[0] != want {
			t.Fatalf("imports=%#v want single %q", imports, want)
		}
	})
}

func TestGetNewExtends_SkipsNilDeclaration(t *testing.T) {
	t.Cleanup(resetBackendCoverageHookDefaults)
	db, err := gorm.Open(sqlite.Open("file:getnewextends-nil-decl?mode=memory&cache=shared"), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatal(err)
	}
	s := newBuilderTestScope()
	s.session = &scope.Session{DB: db}
	modmetaListDeclarationsFn = func(*gorm.DB, modmeta.DeclarationQuery) ([]*meta.Model, error) {
		return []*meta.Model{nil, {Path: "/models/base"}}, nil
	}
	b := &ModuleBuilder{runtimeScope: s, module: &meta.Module{ApplicationStr: "auth"}}
	got, err := b.getNewExtends(&meta.Model{Name: "Partner", Path: "/models/current", Extends: "/models/base"})
	if err != nil || got != nil {
		t.Fatalf("got=%#v err=%v", got, err)
	}
}

func TestUpdatePrebuildResult_ErrorBranches(t *testing.T) {
	t.Run("getNewExtends error", func(t *testing.T) {
		t.Cleanup(resetBackendCoverageHookDefaults)
		db, err := gorm.Open(sqlite.Open("file:update-prebuild-extends?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
			t.Fatal(err)
		}
		s := newBuilderTestScope()
		s.session = &scope.Session{DB: db}
		if err := db.Migrator().DropTable("meta_raw_model"); err != nil {
			t.Fatal(err)
		}
		b := &ModuleBuilder{runtimeScope: s, module: &meta.Module{ApplicationStr: "auth"}}
		br := withParserResults(&module.BuildResult{}, &parser.ParserResult{
			Path:  "/models/m.ts",
			Model: &meta.Model{Name: "M", Extends: "/models/base"},
		})
		if err := b.updatePrebuildResult(br); err == nil || !strings.Contains(err.Error(), "error getting new extends") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("updateModelExtends error", func(t *testing.T) {
		t.Cleanup(resetBackendCoverageHookDefaults)
		db, err := gorm.Open(sqlite.Open("file:update-prebuild-model-ext?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
			t.Fatal(err)
		}
		s := newBuilderTestScope()
		s.session = &scope.Session{DB: db}
		seedMod := sql.NullString{String: "seed", Valid: true}
		if _, err := modmeta.ReplaceModuleDeclarations(db, seedMod.String, []*meta.Model{
			{Name: "Child", Path: "/models/base", Application: "auth", BaseModel: meta.BaseModel{Id: sql.NullString{String: "b", Valid: true}}, ModuleId: seedMod},
			{Name: "Child", Path: "/models/tip", Application: "auth", BaseModel: meta.BaseModel{Id: sql.NullString{String: "t", Valid: true}}, ModuleId: seedMod},
		}); err != nil {
			t.Fatal(err)
		}
		b := &ModuleBuilder{
			runtimeScope: s,
			module:       &meta.Module{ApplicationStr: "auth"},
			tsPathAlias:  map[string]string{},
			tsParser: fixedParser{result: &parser.ParserResult{
				ModelExtendsProperty: &parser.PropertyNode{Text: "extends Base", Start: 0, End: 12},
				Imports:              map[string]*parser.Import{},
			}},
		}
		br := withParserResults(&module.BuildResult{}, &parser.ParserResult{
			Path:       "/models/current.ts",
			RawContent: "export default class Child extends Base {}",
			Model: &meta.Model{
				Name: "Child", Path: "/models/current", Application: "auth",
				Extends: "/models/base", RawExtends: "./Base",
			},
			Imports: map[string]*parser.Import{
				"Base": {ModuleSpecPath: "/models/base", ReferenceIdent: "Base"},
			},
		})
		if err := b.updatePrebuildResult(br); err == nil || !strings.Contains(err.Error(), "error updating model extends") {
			t.Fatalf("err=%v", err)
		}
	})
}

func TestRefreshModelExtendsProperty_ReparseError(t *testing.T) {
	b := &ModuleBuilder{
		runtimeScope: newBuilderTestScope(),
		module:       &meta.Module{ApplicationStr: "auth"},
		tsPathAlias:  map[string]string{},
		tsParser:     fixedParser{err: errors.New("reparse failed")},
	}
	err := b.refreshModelExtendsProperty(&parser.ParserResult{
		Path:    "/models/m.ts",
		Content: "export default class M extends B {}",
		Model:   &meta.Model{Name: "M"},
	})
	if err == nil || !strings.Contains(err.Error(), "reparse content") {
		t.Fatalf("err=%v", err)
	}
}

func TestBuild_WithEntryPointHooks(t *testing.T) {
	t.Cleanup(resetBackendCoverageHookDefaults)
	s := newBuilderTestScope()
	mod := &meta.Module{Name: "auth", ApplicationStr: "auth", Path: t.TempDir()}
	entry := filepath.Join(mod.Path, "index.ts")
	_ = os.WriteFile(entry, []byte("export {}\n"), 0o644)
	pre := &parser.ParserResult{Path: entry, RawContent: "export default class X{}"}
	plug := &stubEsbPlugin{name: "build", parserResults: []*parser.ParserResult{pre}}

	t.Run("get parser results error", func(t *testing.T) {
		p := &stubEsbPlugin{name: "build", parserResults: []*parser.ParserResult{pre}, getParserResultsErr: fmt.Errorf("build parser fail")}
		b := &ModuleBuilder{runtimeScope: s, module: mod, entryPoint: entry, buildPlugin: p, publishDist: false}
		apiBuildFn = func(api.BuildOptions) api.BuildResult { return api.BuildResult{} }
		if _, err := b.build(withParserResults(&module.BuildResult{Module: mod}, pre)); err == nil || !strings.Contains(err.Error(), "build parser fail") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("skip empty publish path and dist override mkdir", func(t *testing.T) {
		distDir := filepath.Join(t.TempDir(), "staged-auth")
		b := &ModuleBuilder{
			runtimeScope:       s,
			module:             mod,
			entryPoint:         entry,
			buildPlugin:        plug,
			publishDist:        true,
			distAppDirOverride: distDir,
			runtimeOptions: newRuntimeOptions(
				scope.PathsRuntimeOptions{ModulesPath: s.cfg.ModulesPath, DistPath: s.cfg.DistPath, DefaultChoysumPath: s.cfg.DefaultChoysumPath},
				true, scope.AuthRuntimeOptions{}, false, scope.TaskRuntimeOptions{}, false, scope.CompileRuntimeOptions{}, false, scope.RuntimeEnvironmentOptions{}, false,
			),
		}
		mkCalled := false
		osMkdirAllFn = func(path string, perm os.FileMode) error {
			if path == distDir {
				mkCalled = true
			}
			return os.MkdirAll(path, perm)
		}
		stagingWriteFileAtomicFn = func(string, []byte, os.FileMode) error { return nil }
		apiBuildFn = func(api.BuildOptions) api.BuildResult {
			return api.BuildResult{OutputFiles: []api.OutputFile{{Path: "", Contents: []byte("x")}}}
		}
		if _, err := b.build(withParserResults(&module.BuildResult{Module: mod}, pre)); err != nil {
			t.Fatal(err)
		}
		if !mkCalled {
			t.Fatal("expected mkdir on distAppDirOverride")
		}
	})
}

func TestValidate_WrapsInheritanceChainError(t *testing.T) {
	left := &meta.Model{Name: "Shared", Path: "mods/left.ts", Extends: "mods/left-parent.ts"}
	right := &meta.Model{Name: "Shared", Path: "mods/right.ts", Extends: "mods/right-parent.ts"}
	br := withParserResults(&module.BuildResult{}, &parser.ParserResult{Model: left}, &parser.ParserResult{Model: right})
	err := (&ModuleBuilder{}).validate(br)
	if err == nil || !strings.Contains(err.Error(), "invalid inheritance chain") || !strings.Contains(err.Error(), "not in the same inheritance component") {
		t.Fatalf("err=%v", err)
	}
}

func TestPersist_RemainingBranches(t *testing.T) {
	t.Run("existing application id and in-module models", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open("file:persist-app-id?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.AutoMigrate(&meta.Application{}, &meta.Module{}); err != nil {
			t.Fatal(err)
		}
		if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
			t.Fatal(err)
		}
		appID := sql.NullString{String: "app-auth", Valid: true}
		if err := db.Create(&meta.Application{BaseModel: meta.BaseModel{Id: appID}, Name: "auth"}).Error; err != nil {
			t.Fatal(err)
		}
		s := newBuilderTestScope()
		s.session = &scope.Session{DB: db}
		modRoot := filepath.Join(t.TempDir(), "auth")
		modelPath := filepath.Join(modRoot, "service", "models", "user.ts")
		if err := os.MkdirAll(filepath.Dir(modelPath), 0o755); err != nil {
			t.Fatal(err)
		}
		mod := &meta.Module{Name: "auth", Path: modRoot, ApplicationStr: "auth"}
		b := &ModuleBuilder{runtimeScope: s, module: mod}
		br := withParserResults(&module.BuildResult{Module: mod},
			&parser.ParserResult{Path: modelPath, Model: &meta.Model{Name: "User", Path: modelPath}},
			&parser.ParserResult{Path: "/outside/other.ts", Model: &meta.Model{Name: "Other", Path: "/outside/other.ts"}},
			&parser.ParserResult{Path: "/noop.ts", Model: nil},
		)
		if err := b.persist(br); err != nil {
			t.Fatal(err)
		}
		if !mod.ApplicationId.Valid || mod.ApplicationId.String != appID.String {
			t.Fatalf("ApplicationId=%#v", mod.ApplicationId)
		}
	})

	t.Run("persist module models error", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open("file:persist-models-err?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.AutoMigrate(&meta.Application{}, &meta.Module{}); err != nil {
			t.Fatal(err)
		}
		if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
			t.Fatal(err)
		}
		s := newBuilderTestScope()
		s.session = &scope.Session{DB: db}
		mod := &meta.Module{Name: "auth", Path: t.TempDir(), ApplicationStr: "auth", BaseModel: meta.BaseModel{Id: sql.NullString{String: "mod-1", Valid: true}}}
		if err := db.Create(mod).Error; err != nil {
			t.Fatal(err)
		}
		if err := db.Migrator().DropTable("meta_raw_model"); err != nil {
			t.Fatal(err)
		}
		b := &ModuleBuilder{runtimeScope: s, module: mod}
		br := withParserResults(&module.BuildResult{Module: mod}, &parser.ParserResult{
			Path: filepath.Join(mod.Path, "m.ts"), Model: &meta.Model{Name: "M", Path: filepath.Join(mod.Path, "m.ts")},
		})
		if err := b.persist(br); err == nil || !strings.Contains(err.Error(), "error persisting module models") {
			t.Fatalf("err=%v", err)
		}
	})
}

func TestBuild_WrapperErrors(t *testing.T) {
	mod := &meta.Module{Name: "auth", Path: t.TempDir(), ApplicationStr: "auth"}
	s := newBuilderTestScope()

	t.Run("BuildWithoutPersist failure", func(t *testing.T) {
		b := &ModuleBuilder{runtimeScope: s, module: mod, entryPoint: filepath.Join(t.TempDir(), "missing.ts"), prebuildPlugin: &stubEsbPlugin{name: "pre"}}
		if _, err := b.Build(); err == nil || !strings.Contains(err.Error(), "error prebuilding") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("Persist failure", func(t *testing.T) {
		t.Cleanup(resetBackendCoverageHookDefaults)
		orig := persistModuleRow
		t.Cleanup(func() { persistModuleRow = orig })
		injectMod := &meta.Module{
			Name: "partner", Path: "/virtual/modules/partner",
			ApplicationStr: "partner", ServiceEntryPoint: "service/index.ts",
		}
		pre := &parser.ParserResult{Path: "/virtual/modules/partner/service/models/p.ts", Model: &meta.Model{Name: "Partner", Path: "/virtual/modules/partner/service/models/p.ts"}}
		b, _, _ := newInjectTestBuilder(t, injectMod, []*parser.ParserResult{pre})
		apiBuildFn = func(api.BuildOptions) api.BuildResult { return api.BuildResult{} }
		persistModuleRow = func(*gorm.DB, *meta.Module) error { return errors.New("save boom") }
		if _, err := b.Build(); err == nil || !strings.Contains(err.Error(), "error persisting build result") {
			t.Fatalf("err=%v", err)
		}
	})
}

func TestBundle_ErrorBranches(t *testing.T) {
	t.Cleanup(resetBackendCoverageHookDefaults)
	mod := &meta.Module{Name: "auth", Path: t.TempDir(), ApplicationStr: "auth", ServiceEntryPoint: "service/index.ts"}
	pre := &parser.ParserResult{Path: "/v.ts", RawContent: "export default class X{}", Model: &meta.Model{Name: "X"}}

	t.Run("prebuild error", func(t *testing.T) {
		s := newBuilderTestScope()
		b := &ModuleBuilder{
			runtimeScope: s, module: mod, entryPoint: filepath.Join(t.TempDir(), "nope.ts"),
			prebuildPlugin: &stubEsbPlugin{name: "pre", parserResults: []*parser.ParserResult{pre}},
			buildPlugin:    &stubEsbPlugin{name: "build"},
		}
		if _, err := b.Bundle(); err == nil || !strings.Contains(err.Error(), "error prebuilding") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("update prebuild error", func(t *testing.T) {
		db, err := gorm.Open(sqlite.Open("file:bundle-update-pre?mode=memory&cache=shared"), &gorm.Config{})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
			t.Fatal(err)
		}
		seedMod := sql.NullString{String: "seed-bundle", Valid: true}
		oldPath := "/models/base"
		tipPath := "/models/tip"
		curPath := "/models/current"
		if _, err := modmeta.ReplaceModuleDeclarations(db, seedMod.String, []*meta.Model{
			{Name: "M", Path: oldPath, Application: "auth", BaseModel: meta.BaseModel{Id: sql.NullString{String: "o", Valid: true}}, ModuleId: seedMod},
			{Name: "M", Path: tipPath, Application: "auth", BaseModel: meta.BaseModel{Id: sql.NullString{String: "t", Valid: true}}, ModuleId: seedMod},
		}); err != nil {
			t.Fatal(err)
		}
		s := newBuilderTestScope()
		s.session = &scope.Session{DB: db}
		b := &ModuleBuilder{
			runtimeScope: s, module: mod, entryPoint: "",
			prebuildPlugin: &stubEsbPlugin{name: "pre", parserResults: []*parser.ParserResult{{
				Path: "/models/m.ts", Content: "export default class M extends Base {}",
				Model: &meta.Model{Name: "M", Path: curPath, Extends: oldPath, Application: "auth"},
			}}},
			buildPlugin: &stubEsbPlugin{name: "build"},
			tsParser:    fixedParser{err: errors.New("refresh fail")},
			tsPathAlias: map[string]string{},
		}
		apiBuildFn = func(api.BuildOptions) api.BuildResult { return api.BuildResult{} }
		if _, err := b.Bundle(); err == nil || !strings.Contains(err.Error(), "error generating content") {
			t.Fatalf("err=%v", err)
		}
	})

	t.Run("build error", func(t *testing.T) {
		s := newBuilderTestScope()
		entry := filepath.Join(mod.Path, "index.ts")
		_ = os.WriteFile(entry, []byte("export {}\n"), 0o644)
		b := &ModuleBuilder{
			runtimeScope: s, module: mod, entryPoint: entry, publishDist: false,
			prebuildPlugin: &stubEsbPlugin{name: "pre", parserResults: []*parser.ParserResult{pre}},
			buildPlugin:    &stubEsbPlugin{name: "build", getParserResultsErr: errors.New("bundle build fail")},
		}
		apiBuildFn = func(api.BuildOptions) api.BuildResult { return api.BuildResult{} }
		if _, err := b.Bundle(); err == nil || !strings.Contains(err.Error(), "error building") {
			t.Fatalf("err=%v", err)
		}
	})
}

func TestBundleToDirCtx_NilContextUsesBackground(t *testing.T) {
	b := &ModuleBuilder{
		module:         &meta.Module{ApplicationStr: "auth"},
		prebuildPlugin: &stubEsbPlugin{name: "pre", parserResults: []*parser.ParserResult{}},
		buildPlugin:    &stubEsbPlugin{name: "build", parserResults: []*parser.ParserResult{}},
	}
	if _, err := b.BundleToDirCtx(nil, filepath.Join(t.TempDir(), "dist")); err != nil {
		t.Fatalf("BundleToDirCtx(nil): %v", err)
	}
}
