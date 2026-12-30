// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/evolution/schema"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestSchemaPlan_ReadOnlyModuleLookup(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatalf("auto migrate module: %v", err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	manager := NewModuleManager(runtimeScope, nil)

	if _, err := manager.SchemaPlan(context.Background(), ""); err == nil || !strings.Contains(err.Error(), "empty") {
		t.Fatalf("empty name: %v", err)
	}
	if _, err := manager.SchemaPlan(context.Background(), "missing"); err == nil || !strings.Contains(err.Error(), "not installed") {
		t.Fatalf("missing module: %v", err)
	}
	nilSessionManager := &ModuleManager{runtimeScope: &schemaPlanNilSessionScope{inner: runtimeScope}}
	if _, err := nilSessionManager.SchemaPlan(context.Background(), "demo"); err == nil || !strings.Contains(err.Error(), "runtime scope is nil") {
		t.Fatalf("nil session: %v", err)
	}

	mod := &meta.Module{Name: "demo", Status: meta.Installed, Version: "1.0.0"}
	if err := db.Create(mod).Error; err != nil {
		t.Fatalf("seed module: %v", err)
	}
	uninstalled := &meta.Module{Name: "gone", Status: meta.Uninstalled, Version: "1.0.0"}
	if err := db.Create(uninstalled).Error; err != nil {
		t.Fatalf("seed uninstalled: %v", err)
	}
	if _, err := manager.SchemaPlan(context.Background(), "gone"); err == nil || !strings.Contains(err.Error(), "not installed") {
		t.Fatalf("uninstalled module: %v", err)
	}
	dep := &meta.Module{Name: "dep", Status: meta.Installed, Version: "1.0.0"}
	if err := db.Create(dep).Error; err != nil {
		t.Fatalf("seed dep: %v", err)
	}
	if err := db.Model(mod).Association("Dependencies").Append(dep); err != nil {
		t.Fatalf("link dep: %v", err)
	}
	// Child depending on demo exercises Dependents Preload on SchemaPlan(demo).
	child := &meta.Module{Name: "child", Status: meta.Installed, Version: "1.0.0"}
	if err := db.Create(child).Error; err != nil {
		t.Fatalf("seed child: %v", err)
	}
	if err := db.Model(child).Association("Dependencies").Append(mod); err != nil {
		t.Fatalf("link child->demo: %v", err)
	}
	_, err := manager.SchemaPlan(context.Background(), "demo")
	// Dual-store tables are intentionally not created by SchemaPlan; migrator prep may fail.
	if err == nil {
		t.Fatal("expected SchemaPlan to fail without dual-store tables")
	}
	if db.Migrator().HasTable(&modmeta.LockLease{}) {
		t.Fatal("SchemaPlan must not AutoMigrate meta lock lease tables")
	}
	if !db.Migrator().HasTable(&meta.Module{}) {
		t.Fatal("expected module table to remain")
	}

	// With dual-store present, SchemaPlan should succeed without calling ensureMetaTables.
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatalf("seed catalog: %v", err)
	}
	plan, err := manager.SchemaPlan(context.Background(), "demo")
	if err != nil {
		t.Fatalf("SchemaPlan with catalog: %v", err)
	}
	_ = plan

	// PlanOnly error: circular extends make NewMigrator fail before plan; force Validate
	// failure by installing a uniqueIndex model on a populated table via declarations + effective.
	if err := db.Exec(`CREATE TABLE sales_guarded (code text)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO sales_guarded (code) VALUES ('a'), ('a')`).Error; err != nil {
		t.Fatal(err)
	}
	unique := true
	field := &meta.Field{Name: "Code"}
	if err := field.SetResolvedSpec(&meta.FieldResolvedSpec{
		FieldName: "Code",
		Structural: meta.FieldStructuralSpec{
			Name: "Code", FieldType: "varchar",
			StorageHints: &meta.FieldStructuralStorageHints{UniqueIndexEnabled: &unique},
		},
		Migration: meta.FieldMigrationDecision{
			ShouldCreateColumn: true, ResolvedColumnType: "varchar", StorageKind: "physical",
		},
	}); err != nil {
		t.Fatal(err)
	}
	decls := []*meta.Model{{
		Name: "Guarded", Path: "/guarded.ts", Application: "sales", ModelTable: "sales_guarded",
		ModuleId: mod.Id, Fields: []*meta.Field{field},
	}}
	if _, err := modmeta.ReplaceModuleDeclarations(db, mod.Id.String, decls); err != nil {
		t.Fatalf("declarations: %v", err)
	}
	if err := db.Create(&meta.Model{
		Name: "Guarded", Path: "/guarded.ts", Application: "sales", ModelTable: "sales_guarded",
		ModuleId: mod.Id, Fields: []*meta.Field{field},
	}).Error; err != nil {
		// Effective model may need dual-store APIs; ignore if Create is blocked.
		t.Logf("effective model seed: %v", err)
	}
	if _, err := manager.SchemaPlan(context.Background(), "demo"); err == nil || !strings.Contains(err.Error(), "guarded") {
		t.Fatalf("expected guarded SchemaPlan error, got %v", err)
	}

	sqlDB, dbErr := db.DB()
	if dbErr != nil {
		t.Fatal(dbErr)
	}
	_ = sqlDB.Close()
	if _, err := manager.SchemaPlan(context.Background(), "demo"); err == nil {
		t.Fatal("expected closed-db error")
	}
}

func TestSchemaPlan_MetaCatalogDependHasNoModuleDDL(t *testing.T) {
	t.Parallel()
	src := readMetaCatalogDependModelSource(t)
	var autoMigrate *bool
	if strings.Contains(src, "autoMigrate: false") {
		disabled := false
		autoMigrate = &disabled
	}

	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(modmeta.CatalogEntities()...); err != nil {
		t.Fatalf("catalog bootstrap: %v", err)
	}
	if !db.Migrator().HasTable(&modmeta.ModuleCatalogDepend{}) {
		t.Fatal("catalog AutoMigrate must create meta_module_catalog_depend")
	}

	mod := &meta.Module{Name: "meta", Status: meta.Installed, Version: "1.0.0"}
	if err := db.Create(mod).Error; err != nil {
		t.Fatalf("seed meta module: %v", err)
	}
	decls := []*meta.Model{{
		Name:        "MetaModuleCatalogDepend",
		Path:        "modules/meta/service/models/module_catalog_depend.ts",
		Application: "meta",
		ModelTable:  "meta_module_catalog_depend",
		ModuleId:    mod.Id,
		AutoMigrate: autoMigrate,
		Fields: []*meta.Field{
			catalogDependPlanField(t, "ModuleId"),
			catalogDependPlanField(t, "DependId"),
		},
	}}
	if _, err := modmeta.ReplaceModuleDeclarations(db, mod.Id.String, decls); err != nil {
		t.Fatalf("declarations: %v", err)
	}
	if err := db.Migrator().DropTable(&modmeta.ModuleCatalogDepend{}); err != nil {
		t.Fatalf("drop depend table: %v", err)
	}

	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	plan, err := NewModuleManager(runtimeScope, nil).SchemaPlan(context.Background(), "meta")
	if err != nil {
		t.Fatalf("SchemaPlan meta: %v", err)
	}
	for _, op := range plan.Ops {
		if op.Table != "meta_module_catalog_depend" {
			continue
		}
		if op.Kind == schema.OpCreateTable || op.Kind == schema.OpAddColumn || op.Kind == schema.OpCreateJoinTable {
			t.Fatalf("meta schema plan must not DDL catalog depend table: %+v", op)
		}
	}
	if db.Migrator().HasTable(&modmeta.ModuleCatalogDepend{}) {
		t.Fatal("SchemaPlan must not recreate meta_module_catalog_depend")
	}
}

func catalogDependPlanField(t *testing.T, name string) *meta.Field {
	t.Helper()
	field := &meta.Field{Name: name}
	if err := field.SetResolvedSpec(&meta.FieldResolvedSpec{
		FieldName: name,
		Structural: meta.FieldStructuralSpec{
			Name: name, FieldType: "ManyToOne",
		},
		Migration: meta.FieldMigrationDecision{
			ShouldCreateColumn: true, ResolvedColumnType: "char", StorageKind: "physical",
		},
	}); err != nil {
		t.Fatalf("resolved spec %s: %v", name, err)
	}
	return field
}

func readMetaCatalogDependModelSource(t *testing.T) string {
	t.Helper()
	_, thisFile, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	root := filepath.Clean(filepath.Join(filepath.Dir(thisFile), "..", "..", ".."))
	path := filepath.Join(root, "modules", "meta", "service", "models", "module_catalog_depend.ts")
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}
	return string(data)
}

func TestService_SchemaPlanDelegates(t *testing.T) {
	t.Parallel()
	db := newModuleSourceSnapshotSyncDB(t)
	if err := db.AutoMigrate(&meta.Module{}); err != nil {
		t.Fatalf("auto migrate module: %v", err)
	}
	runtimeScope := newModuleSourceSnapshotSyncScope(t.TempDir(), db)
	svc := NewService(runtimeScope, nil)
	if _, err := svc.SchemaPlan(context.Background(), "  "); err == nil || !strings.Contains(err.Error(), "empty") {
		t.Fatalf("expected empty module error, got %v", err)
	}
}

type schemaPlanNilSessionScope struct {
	inner scope.Scope
}

func (s *schemaPlanNilSessionScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *schemaPlanNilSessionScope) Transactor() scope.Transactor         { return s.inner.Transactor() }
func (s *schemaPlanNilSessionScope) Session() *scope.Session              { return nil }
func (s *schemaPlanNilSessionScope) WithContext(ctx context.Context) scope.Scope {
	return &schemaPlanNilSessionScope{inner: s.inner.WithContext(ctx)}
}
func (s *schemaPlanNilSessionScope) Context() context.Context { return s.inner.Context() }
func (s *schemaPlanNilSessionScope) Logger() *slog.Logger     { return s.inner.Logger() }
