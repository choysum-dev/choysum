// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package dataloader

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"
	"time"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type nilSessionLoaderScope struct {
	inner scope.Scope
}

func (s *nilSessionLoaderScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *nilSessionLoaderScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(s)
}
func (s *nilSessionLoaderScope) Session() *scope.Session { return nil }
func (s *nilSessionLoaderScope) WithContext(context.Context) scope.Scope {
	return s
}
func (s *nilSessionLoaderScope) Context() context.Context {
	if s.inner != nil {
		return s.inner.Context()
	}
	return context.Background()
}
func (s *nilSessionLoaderScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}
func (s *nilSessionLoaderScope) Config() *config.Config { return &config.Config{} }
func (s *nilSessionLoaderScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(s.Config())
}

type txWithoutSession struct {
	ctx context.Context
}

func (t txWithoutSession) Context() context.Context                 { return t.ctx }
func (t txWithoutSession) Session() *scope.Session                  { return nil }
func (t txWithoutSession) Savepoint(string) error                   { return nil }
func (t txWithoutSession) RollbackToSavepoint(string) error         { return nil }
func (t txWithoutSession) ReleaseSavepoint(string) error            { return nil }

func TestBuildModuleRules_Guards(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)
	_ = l

	if _, err := buildModuleRules(db, nil); err == nil || !strings.Contains(err.Error(), "nil owner module") {
		t.Fatalf("nil owner: %v", err)
	}
	if _, err := buildModuleRules(db, &meta.Module{ApplicationStr: "auth"}); err == nil || !strings.Contains(err.Error(), "empty name") {
		t.Fatalf("empty name: %v", err)
	}

	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("db: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	if _, err := buildModuleRules(db, &meta.Module{Name: "auth", ApplicationStr: "auth"}); err == nil {
		t.Fatal("expected loadModuleIndex error on closed db")
	}
}

func TestBuildModuleRules_AllowedNilAndEmptyDepName(t *testing.T) {
	t.Parallel()
	db := newLoaderTestDB(t)
	if err := db.Exec(
		`INSERT INTO meta_module (id, name, application_str, path) VALUES (?, ?, ?, ?)`,
		"", "blank_id_mod", "auth", "/tmp",
	).Error; err != nil {
		t.Fatalf("insert blank-id module: %v", err)
	}
	rules, err := buildModuleRules(db, &meta.Module{Name: "blank_id_mod", ApplicationStr: "auth"})
	if err != nil {
		t.Fatalf("buildModuleRules: %v", err)
	}
	if _, ok := rules.Allowed["blank_id_mod"]; !ok {
		t.Fatalf("owner missing from allowed: %#v", rules.Allowed)
	}

	rules, err = buildModuleRulesFromOwner(&meta.Module{
		Name:           "owner",
		ApplicationStr: "auth",
		Dependencies:   []*meta.Module{{Name: "  ", ApplicationStr: "auth"}, {Name: "leaf", ApplicationStr: "auth"}},
	})
	if err != nil {
		t.Fatalf("buildModuleRulesFromOwner: %v", err)
	}
	if _, ok := rules.Allowed["leaf"]; !ok {
		t.Fatalf("expected leaf allowed: %#v", rules.Allowed)
	}
}

func TestBuildModuleRules_DependencyClosureError(t *testing.T) {
	t.Parallel()
	db := newLoaderTestDB(t)
	if err := db.Exec(`DROP TABLE meta_module_dependencies`).Error; err != nil {
		t.Fatalf("drop deps: %v", err)
	}
	if _, err := buildModuleRules(db, &meta.Module{Name: "auth", ApplicationStr: "auth"}); err == nil {
		t.Fatal("expected dependencyClosure error")
	}
}

func TestLoadModuleIndexAndDependencyClosure_Edges(t *testing.T) {
	t.Parallel()
	db := newLoaderTestDB(t)
	if err := db.Exec(`INSERT INTO meta_module (id, name, application_str, path) VALUES (?, ?, ?, ?)`, xid.New().String(), "  ", "auth", "/tmp").Error; err != nil {
		t.Fatalf("insert blank name module: %v", err)
	}
	modules, _, err := loadModuleIndex(db)
	if err != nil {
		t.Fatalf("loadModuleIndex: %v", err)
	}
	if _, ok := modules[""]; ok {
		t.Fatal("blank module name must be skipped")
	}

	var auth meta.Module
	if err := db.Where("name = ?", "auth").First(&auth).Error; err != nil {
		t.Fatalf("lookup auth: %v", err)
	}
	addon := &meta.Module{}
	if err := db.Where("name = ?", "auth_addon").First(addon).Error; err != nil {
		t.Fatalf("lookup auth_addon: %v", err)
	}
	base := &meta.Module{}
	if err := db.Where("name = ?", "base").First(base).Error; err != nil {
		t.Fatalf("lookup base: %v", err)
	}
	// Diamond edges so a dependency is queued twice before it is marked seen.
	if err := db.Exec(`INSERT INTO meta_module_dependencies (module_id, depend_module_id) VALUES (?, ?), (?, ?), (?, ?), (?, ?), (?, ?)`,
		auth.Id.String, "  ",
		"  ", auth.Id.String,
		auth.Id.String, addon.Id.String,
		auth.Id.String, base.Id.String,
		addon.Id.String, base.Id.String,
	).Error; err != nil {
		t.Fatalf("insert dep edges: %v", err)
	}
	idToName := map[string]string{
		auth.Id.String:  "auth",
		addon.Id.String: "auth_addon",
		base.Id.String:  "base",
	}
	got, err := dependencyClosure(db, auth.Id.String, idToName)
	if err != nil {
		t.Fatalf("dependencyClosure: %v", err)
	}
	if _, ok := got["base"]; !ok {
		t.Fatalf("expected base in closure: %#v", got)
	}

	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	_ = sqlDB.Close()
	if _, err := dependencyClosure(db, auth.Id.String, idToName); err == nil {
		t.Fatal("expected dependency query error")
	}
}

func TestLoadError_EmptyMessageAndParts(t *testing.T) {
	t.Parallel()
	if got := (&LoadError{RecordIndex: -1}).Error(); got != "data load error" {
		t.Fatalf("empty LoadError = %q", got)
	}
	if got := (&LoadError{Message: "boom", RecordIndex: -1}).Error(); got != "boom" {
		t.Fatalf("message-only = %q", got)
	}
}

func TestApplyModule_DemoApplyFilesError(t *testing.T) {
	t.Parallel()
	l, _ := newTestLoader(t)
	dir := t.TempDir()
	writeNamedDataFile(t, dir, "data.json", map[string]any{"records": []any{}})
	dataPaths, _ := json.Marshal([]string{"data.json"})
	demoPaths, _ := json.Marshal([]string{"missing-demo.json"})
	mod := &meta.Module{Name: "auth", Path: dir, DataStr: dataPaths, DemoStr: demoPaths, ApplicationStr: "auth"}
	if err := l.ApplyModule(context.Background(), mod, ApplyOptions{WithDemo: true}); err == nil {
		t.Fatal("expected missing demo file error")
	}
}

func TestLoaderTransactionDB_AndApplyFilesEmpty(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)
	if err := l.applyFiles(context.Background(), &meta.Module{Name: "auth", Path: t.TempDir(), ApplicationStr: "auth"}, nil); err != nil {
		t.Fatalf("empty relPaths: %v", err)
	}

	got, err := loaderTransactionDB(&testScope{db: db}, nil)
	if err != nil || got == nil {
		t.Fatalf("scope-only db: %#v err=%v", got, err)
	}
	if _, err := loaderTransactionDB(&nilSessionLoaderScope{}, nil); err == nil || !strings.Contains(err.Error(), "nil db session") {
		t.Fatalf("nil session: %v", err)
	}
	if _, err := loaderTransactionDB(nil, nil); err == nil {
		t.Fatal("expected nil scope error")
	}
	got, err = loaderTransactionDB(&nilSessionLoaderScope{inner: &testScope{db: db}}, txWithoutSession{ctx: context.Background()})
	if err == nil || !strings.Contains(err.Error(), "nil db session") {
		t.Fatalf("tx without session and nil scope session: %v / %#v", err, got)
	}
}

func TestWithApplyTransaction_LoaderDBError(t *testing.T) {
	t.Parallel()
	l := New(&nilSessionLoaderScope{})
	err := l.withApplyTransaction(context.Background(), func(*gorm.DB) error {
		t.Fatal("fn must not run")
		return nil
	})
	if err == nil || !strings.Contains(err.Error(), "nil db session") {
		t.Fatalf("err=%v", err)
	}
}

func TestPlanBatchRecordOrder_GuardsAndEmptyFileRel(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)
	if _, err := l.planBatchRecordOrder(db, nil, nil); err == nil || !strings.Contains(err.Error(), "nil owner module") {
		t.Fatalf("nil owner: %v", err)
	}
	if order, err := l.planBatchRecordOrder(db, &meta.Module{Name: "auth", ApplicationStr: "auth"}, nil); err != nil || order != nil {
		t.Fatalf("empty records: %#v err=%v", order, err)
	}
	if _, err := l.planBatchRecordOrder(db, &meta.Module{Name: "  ", ApplicationStr: "auth"}, []batchRecord{{}}); err == nil {
		t.Fatal("expected buildModuleRules error")
	}

	batch := []batchRecord{
		{FilePath: "/tmp/a.json", FileRel: "", RecordIndex: 0, Rec: record{Module: "auth", Name: "g1", Application: "auth", Model: "group", Values: map[string]any{}}},
		{FilePath: "/tmp/b.json", FileRel: "b.json", RecordIndex: 0, Rec: record{Module: "auth", Name: "g1", Application: "auth", Model: "group", Values: map[string]any{}}},
	}
	_, err := l.planBatchRecordOrder(db, &meta.Module{Name: "auth", ApplicationStr: "auth"}, batch)
	var le *LoadError
	if !errors.As(err, &le) || le.Code != LoadErrorCodeDuplicateNameInInput || !strings.Contains(le.Message, "a.json") {
		t.Fatalf("duplicate with empty FileRel: %#v", err)
	}
}

func TestTopoOrderOrCycleBatch_SortDepAdjAndCycleCanonicalize(t *testing.T) {
	t.Parallel()
	records := []batchRecord{
		{FileRel: "f.json", FilePath: "/tmp/f.json", RecordIndex: 0, Rec: record{Module: "m", Name: "a", Application: "app", Model: "A"}},
		{FileRel: "f.json", FilePath: "/tmp/f.json", RecordIndex: 1, Rec: record{Module: "m", Name: "b", Application: "app", Model: "B"}},
		{FileRel: "f.json", FilePath: "/tmp/f.json", RecordIndex: 2, Rec: record{Module: "m", Name: "c", Application: "app", Model: "C"}},
	}
	// c depends on a+b (multi dep sort); a fans out to b+c (multi adj sort).
	dep := [][]int{{}, {0}, {0, 1}}
	adj := [][]int{{1, 2}, {2}, {}}
	indeg := []int{0, 1, 2}
	order, err := topoOrderOrCycleBatch(records, dep, adj, indeg, nil)
	if err != nil || len(order) != 3 || order[0] != 0 {
		t.Fatalf("order=%v err=%v", order, err)
	}

	// Cycle with empty FileRel + min-key rotation (lexicographically smaller name not first).
	cycleRecords := []batchRecord{
		{FilePath: "/tmp/z.json", FileRel: "", RecordIndex: 0, Rec: record{Module: "m", Name: "z", Application: "app", Model: "A"}},
		{FilePath: "/tmp/a.json", FileRel: "", RecordIndex: 0, Rec: record{Module: "m", Name: "a", Application: "app", Model: "A"}},
	}
	dep = [][]int{{1}, {0}}
	adj = [][]int{{1}, {0}}
	indeg = []int{1, 1}
	_, err = topoOrderOrCycleBatch(cycleRecords, dep, adj, indeg, nil)
	if err == nil || !strings.Contains(err.Error(), "circular ref detected") {
		t.Fatalf("cycle err=%v", err)
	}
	if !strings.Contains(err.Error(), "file=a.json") && !strings.Contains(err.Error(), "file=z.json") {
		t.Fatalf("expected Base path in cycle message: %v", err)
	}

	// Incomplete topo without a findCycle path.
	_, err = topoOrderOrCycleBatch(
		[]batchRecord{{FileRel: "x.json", FilePath: "/tmp/x.json", Rec: record{Name: "only"}}},
		[][]int{{}},
		[][]int{{}},
		[]int{1},
		nil,
	)
	if err == nil || err.Error() != "circular ref detected" {
		t.Fatalf("empty-cycle fallback=%v", err)
	}
}

func TestTopoOrderOrCycle_EmptyCycleFallback(t *testing.T) {
	t.Parallel()
	_, err := topoOrderOrCycle(
		[]record{{Name: "stuck"}},
		[][]int{{}},
		[][]int{{}},
		[]int{1},
		nil,
		"/tmp/data.json",
	)
	if err == nil || err.Error() != "circular ref detected" {
		t.Fatalf("err=%v", err)
	}
}

func TestPlanRecordOrder_BuildRulesAndTopoErrors(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)
	if _, err := l.planRecordOrder(db, &meta.Module{Name: "  ", ApplicationStr: "auth"}, "/tmp/d.json", []record{{}}); err == nil {
		t.Fatal("expected buildModuleRules error")
	}

	// Existing external ref + cycle forces topoOrderOrCycle error path after neededByModule.
	if err := db.Create(&modmeta.ModelData{
		Module: "auth", Name: "existing", Application: "auth", ModelName: "group",
		ModelId: loaderTestModelID(t, db, "auth", "group"), ResID: "gid-x",
	}).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}
	records := []record{
		{Module: "auth", Name: "a", Application: "auth", Model: "group", Values: map[string]any{
			"Other": map[string]any{"ref": "auth.b"},
			"Ext":   map[string]any{"ref": "auth.existing"},
		}},
		{Module: "auth", Name: "b", Application: "auth", Model: "group", Values: map[string]any{
			"Other": map[string]any{"ref": "auth.a"},
		}},
	}
	_, err := l.planRecordOrder(db, &meta.Module{Name: "auth", ApplicationStr: "auth"}, "/tmp/d.json", records)
	var le *LoadError
	if !errors.As(err, &le) || le.Code != LoadErrorCodeRefCycle {
		t.Fatalf("expected cycle after external lookup, got %#v", err)
	}

	// Internal-only cycle still returns topo error when neededByModule is empty (L1137).
	onlyInternal := []record{
		{Module: "auth", Name: "a", Application: "auth", Model: "group", Values: map[string]any{"X": map[string]any{"ref": "auth.b"}}},
		{Module: "auth", Name: "b", Application: "auth", Model: "group", Values: map[string]any{"X": map[string]any{"ref": "auth.a"}}},
	}
	_, err = l.planRecordOrder(db, &meta.Module{Name: "auth", ApplicationStr: "auth"}, "/tmp/d.json", onlyInternal)
	if !errors.As(err, &le) || le.Code != LoadErrorCodeRefCycle {
		t.Fatalf("internal cycle: %#v", err)
	}
}

func TestCollectRefOccurrences_EmptyKeyAndNil(t *testing.T) {
	t.Parallel()
	if got := collectRefOccurrencesAny(nil, "values.x"); got != nil {
		t.Fatalf("nil any=%#v", got)
	}
	occ := collectRefOccurrences(map[string]any{
		"":    map[string]any{"ref": "auth.skip"},
		"ref": map[string]any{"ref": "auth.keep"},
	})
	if len(occ) != 1 || occ[0].Ref != "auth.keep" {
		t.Fatalf("occ=%#v", occ)
	}
}

func TestApplyRecord_ResolveValuesError(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)
	err := l.applyRecord(db, "/tmp/d.json", 0, record{
		Module: "auth", Name: "boom", Application: "auth", Model: "group",
		Values: map[string]any{"Parent": map[string]any{"ref": "auth.missing"}},
	}, time.Now())
	if err == nil {
		t.Fatal("expected resolveAndMapValues error from applyRecord")
	}
}

func TestApplyRecord_InsertAndUpdateDBErrors(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)
	now := time.Now()
	rec := record{Module: "auth", Name: "boom", Application: "auth", Model: "group", Values: map[string]any{}}

	// Break inserts by dropping the target table after model lookup is still valid.
	if err := db.Exec(`DROP TABLE auth_group`).Error; err != nil {
		t.Fatalf("drop: %v", err)
	}
	err := l.applyRecord(db, "/tmp/d.json", 0, rec, now)
	var le *LoadError
	if !errors.As(err, &le) || le.Code != LoadErrorCodeDBInsertRecord {
		t.Fatalf("insert err=%#v", err)
	}

	// Recreate table and seed mapping, then drop again for update path.
	if err := db.AutoMigrate(&testAuthGroup{}); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	if err := db.Table("auth_group").Create(&testAuthGroup{ID: "existing"}).Error; err != nil {
		t.Fatalf("seed row: %v", err)
	}
	if err := db.Create(&modmeta.ModelData{
		Module: "auth", Name: "boom", Application: "auth", ModelName: "group",
		ModelId: loaderTestModelID(t, db, "auth", "group"), ResID: "existing",
	}).Error; err != nil {
		t.Fatalf("seed mapping: %v", err)
	}
	if err := db.Exec(`DROP TABLE auth_group`).Error; err != nil {
		t.Fatalf("drop2: %v", err)
	}
	err = l.applyRecord(db, "/tmp/d.json", 1, rec, now)
	if !errors.As(err, &le) || le.Code != LoadErrorCodeDBUpdateRecord {
		t.Fatalf("update err=%#v", err)
	}
}

func TestResolveAndMapValues_EmptyKeyAndErrors(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)
	rec := record{Module: "auth", Name: "u", Application: "auth", Model: "User"}
	cols, err := l.resolveAndMapValues(db, "/tmp/d.json", 0, rec, nil, map[string]any{
		"":    "skip",
		"Name": "ok",
	})
	if err != nil || cols["name"] != "ok" || len(cols) != 1 {
		t.Fatalf("cols=%#v err=%v", cols, err)
	}
	if _, err := l.resolveAndMapValues(db, "/tmp/d.json", 0, rec, nil, map[string]any{
		"GroupID": map[string]any{"ref": "auth.missing"},
	}); err == nil {
		t.Fatal("expected resolveValue error")
	}

	for _, id := range []string{"u-a", "u-b"} {
		if err := db.Table("auth_user").Create(map[string]any{
			"id": id, "created_at": time.Now(), "updated_at": time.Now(), "group_id": "g",
		}).Error; err != nil {
			t.Fatalf("seed %s: %v", id, err)
		}
	}
	if _, err := l.resolveAndMapValues(db, "/tmp/d.json", 0, rec, nil, map[string]any{
		"GroupID": map[string]any{
			"search": map[string]any{
				"model":  "auth.User",
				"domain": []any{[]any{"group_id", "=", "g"}},
			},
		},
	}); err == nil {
		t.Fatal("expected cardinality error from search")
	}
}

func TestParseRefQuerySpec_RefByAndSearchGuards(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name string
		in   any
		want string
	}{
		{"refBy not object", map[string]any{"refBy": "x"}, "refBy value must be an object"},
		{"refBy missing model", map[string]any{"refBy": map[string]any{}}, "refBy missing model"},
		{"refBy model type", map[string]any{"refBy": map[string]any{"model": 1}}, "refBy model must be a string"},
		{"refBy missing field", map[string]any{"refBy": map[string]any{"model": "auth.User"}}, "refBy missing field"},
		{"refBy field type", map[string]any{"refBy": map[string]any{"model": "auth.User", "field": 1}}, "refBy field must be a string"},
		{"refBy empty field", map[string]any{"refBy": map[string]any{"model": "auth.User", "field": " "}}, "refBy field must not be empty"},
		{"refBy missing value", map[string]any{"refBy": map[string]any{"model": "auth.User", "field": "id"}}, "refBy missing value"},
		{"search not object", map[string]any{"search": "x"}, "search value must be an object"},
		{"orderBy type", map[string]any{"search": map[string]any{"model": "auth.User", "orderBy": 1}}, "search orderBy must be a string"},
		{"limit type", map[string]any{"search": map[string]any{"model": "auth.User", "limit": "1"}}, "search limit must be a number"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, ok, err := parseRefQuerySpec(tc.in)
			if !ok || err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("ok=%v err=%v want %q", ok, err, tc.want)
			}
		})
	}
	spec, ok, err := parseRefQuerySpec(map[string]any{"search": map[string]any{"model": "auth.User", "limit": 3}})
	if err != nil || !ok || spec.Search.Limit != 3 {
		t.Fatalf("int limit: %#v ok=%v err=%v", spec, ok, err)
	}
}

func TestResolveValue_InvalidShapeAndNestedError(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)
	rec := record{Module: "auth", Name: "u", Application: "auth", Model: "User"}
	_, err := l.resolveValue(db, "/tmp/d.json", 0, rec, "values.x", map[string]any{"refBy": "bad"})
	var le *LoadError
	if !errors.As(err, &le) || le.Code != LoadErrorCodeRefSearchInvalidShape {
		t.Fatalf("shape err=%#v", err)
	}
	_, err = l.resolveValue(db, "/tmp/d.json", 0, rec, "values.arr", []any{
		map[string]any{"ref": "auth.missing"},
	})
	if err == nil {
		t.Fatal("expected nested resolve error")
	}
}

func TestResolveRefByAndResolveRef_Errors(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)
	if _, err := l.resolveRefBy(db, "auth.User", "id;DROP", "x"); err == nil {
		t.Fatal("expected resolveRefBySearch domain error")
	}
	if _, err := l.resolveRef(db, "not-a-ref"); err == nil {
		t.Fatal("expected splitRef error")
	}
}

func TestResolveRefBySearch_AndResolveSearchModel_Errors(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)
	if _, err := l.resolveRefBySearch(db, searchSpec{Model: "User"}); err == nil || !strings.Contains(err.Error(), "resolve search model") {
		t.Fatalf("short model: %v", err)
	}
	if err := db.Create(&meta.Model{Name: "EmptyTable", Application: "auth", Path: "/tmp", ModelTable: ""}).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}
	if _, _, err := resolveSearchModel(db, "auth.EmptyTable"); err == nil || !strings.Contains(err.Error(), "empty model_table") {
		t.Fatalf("empty table: %v", err)
	}

	if err := db.Exec(`DROP TABLE auth_user`).Error; err != nil {
		t.Fatalf("drop user table: %v", err)
	}
	if _, err := l.resolveRefBySearch(db, searchSpec{Model: "auth.User"}); err == nil || !strings.Contains(err.Error(), "search auth.User") {
		t.Fatalf("expected scan/search error, got %v", err)
	}
}

func TestApplyDomainToQuery_ChildErrorsAndNotArity(t *testing.T) {
	t.Parallel()
	_, db := newTestLoader(t)
	q := db.Table("auth_user")
	if _, err := applyDomainToQuery(q, []any{"!", []any{"id", "=", "x"}, []any{"id", "=", "y"}}); err == nil || !strings.Contains(err.Error(), "NOT combinator") {
		t.Fatalf("NOT arity: %v", err)
	}
	if _, err := applyDomainToQuery(q, []any{"&", []any{"id", "regexp", "x"}, []any{"id", "=", "y"}}); err == nil {
		t.Fatal("expected & child error")
	}
	if _, err := applyDomainToQuery(q, []any{"|", []any{"id", "regexp", "x"}, []any{"id", "=", "y"}}); err == nil {
		t.Fatal("expected | child error")
	}
	if _, err := applyDomainToQuery(q, []any{"!", []any{"id", "regexp", "x"}}); err == nil {
		t.Fatal("expected ! child error")
	}
}

func TestApplyLeafNode_DirectGuards(t *testing.T) {
	t.Parallel()
	_, db := newTestLoader(t)
	q := db.Table("auth_user")

	if _, err := applyLeafNode(q, []any{1, "=", "x"}); err == nil || !strings.Contains(err.Error(), "field must be a string") {
		t.Fatalf("field type: %v", err)
	}
	if _, err := applyLeafNode(q, []any{"id", 1, "x"}); err == nil || !strings.Contains(err.Error(), "operator must be a string") {
		t.Fatalf("op type: %v", err)
	}
	if _, err := applyLeafNode(q, []any{"id", "regexp", "x"}); err == nil || !strings.Contains(err.Error(), "unsupported search operator") {
		t.Fatalf("unsupported: %v", err)
	}

	for _, op := range []string{"=", ">", "like", "ilike", "in", "not_in"} {
		if _, err := applyLeafNode(q, []any{"id", op}); err == nil || !strings.Contains(err.Error(), "requires a value") {
			t.Fatalf("op %s missing value: %v", op, err)
		}
	}

	prev := validOperators["bogus"]
	validOperators["bogus"] = true
	t.Cleanup(func() {
		if prev {
			validOperators["bogus"] = true
		} else {
			delete(validOperators, "bogus")
		}
	})
	if _, err := applyLeafNode(q, []any{"id", "bogus", 1}); err == nil || !strings.Contains(err.Error(), "unsupported search operator") {
		t.Fatalf("default branch: %v", err)
	}
}

func TestEnforceReferenceCardinality_Default(t *testing.T) {
	t.Parallel()
	rec := record{Module: "auth", Name: "u"}
	got, err := enforceReferenceCardinality([]string{"a"}, refCardinality(99), "/tmp/d.json", 0, rec, "values.x", "search")
	if err != nil {
		t.Fatalf("err=%v", err)
	}
	ids, ok := got.([]string)
	if !ok || len(ids) != 1 || ids[0] != "a" {
		t.Fatalf("got=%#v", got)
	}
}

func TestResolveModelRef_Invalid(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)
	if _, err := l.resolveModelRef(db, "User"); err == nil || !strings.Contains(err.Error(), "resolve modelRef") {
		t.Fatalf("err=%v", err)
	}
}

func TestPlanBatchRecordOrder_ExternalExistingSkip(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)
	if err := db.Create(&modmeta.ModelData{
		Module: "auth", Name: "seed_group", Application: "auth", ModelName: "group",
		ModelId: loaderTestModelID(t, db, "auth", "group"), ResID: "gid-seed",
	}).Error; err != nil {
		t.Fatalf("seed: %v", err)
	}
	batch := []batchRecord{
		{FileRel: "a.json", FilePath: "/tmp/a.json", RecordIndex: 0, Rec: record{
			Module: "auth", Name: "parent", Application: "auth", Model: "group",
			Values: map[string]any{},
		}},
		{FileRel: "a.json", FilePath: "/tmp/a.json", RecordIndex: 1, Rec: record{
			Module: "auth", Name: "child", Application: "auth", Model: "User",
			Values: map[string]any{
				"GroupID":  map[string]any{"ref": "auth.parent"},
				"GroupID2": map[string]any{"ref": "auth.seed_group"},
			},
		}},
	}
	order, err := l.planBatchRecordOrder(db, &meta.Module{Name: "auth", ApplicationStr: "auth"}, batch)
	if err != nil || len(order) != 2 || order[0] != 0 {
		t.Fatalf("order=%v err=%v", order, err)
	}
}

func TestApplyFiles_UsesClosedScopeSession(t *testing.T) {
	// Ensure withApplyTransaction error surfaces through ApplyFiles when session vanishes.
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "x.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	seedLoaderTestSchema(t, db)
	l := New(&testScope{db: db})
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	_ = sqlDB.Close()
	dir := t.TempDir()
	writeDataFile(t, dir, map[string]any{"records": []any{
		map[string]any{"module": "auth", "name": "g", "application": "auth", "model": "group", "values": map[string]any{}},
	}})
	if err := l.ApplyFiles(context.Background(), &meta.Module{Name: "auth", Path: dir, ApplicationStr: "auth"}, []string{"data.json"}); err == nil {
		t.Fatal("expected closed-db apply error")
	}
}


func TestResolveAndMapValues_TranslatedSeedError(t *testing.T) {
	t.Parallel()
	l, db := newTestLoader(t)

	modelID := xid.New().String()
	model := &meta.Model{}
	model.Id.String = modelID
	model.Id.Valid = true
	model.Application = "demo"
	model.Name = "Item"
	model.ModelTable = "demo_item"
	if err := db.Create(model).Error; err != nil {
		t.Fatalf("create model: %v", err)
	}

	trueVal := true
	field := &meta.Field{Name: "Name", FieldType: "varchar"}
	field.ModelId.String = modelID
	field.ModelId.Valid = true
	spec := &meta.FieldResolvedSpec{
		FieldName: "Name",
		Structural: meta.FieldStructuralSpec{
			Name:      "Name",
			FieldType: "varchar",
			Translate: &trueVal,
		},
		Migration: meta.FieldMigrationDecision{
			StorageKind:        "physical",
			ShouldCreateColumn: true,
			ResolvedColumnType: "jsonobject",
			ReasonCode:         "TRANSLATE_LANG_MAP",
		},
	}
	if err := field.SetResolvedSpec(spec); err != nil {
		t.Fatalf("SetResolvedSpec: %v", err)
	}
	if err := db.Create(field).Error; err != nil {
		t.Fatalf("create field: %v", err)
	}

	rec := record{Module: "demo", Name: "item_1", Application: "demo", Model: "Item"}
	_, err := l.resolveAndMapValues(db, "/tmp/data.json", 0, rec, model, map[string]any{
		"Name": map[string]any{"zh_CN": "你好"},
	})
	var le *LoadError
	if !errors.As(err, &le) || le.Code != LoadErrorCodeTranslatedLangUnknown {
		t.Fatalf("expected translated seed error via resolveAndMapValues, got %#v", err)
	}
}
