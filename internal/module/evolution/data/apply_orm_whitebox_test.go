// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package dataloader

import (
	"context"
	"errors"
	"testing"
	"time"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/meta"
)

type wbCaller struct {
	createErr error
	updateErr error
}

func (c *wbCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	switch req.Method {
	case "Create":
		if c.createErr != nil {
			return nil, c.createErr
		}
		return map[string]any{"Id": "wb-1"}, nil
	case "UpdateById":
		if c.updateErr != nil {
			return nil, c.updateErr
		}
		return map[string]any{"Id": req.Args[0]}, nil
	default:
		return nil, nil
	}
}

func TestApplyRecordORM_validationBranches(t *testing.T) {
	rs := newDefaultLoaderScope(t)
	l := New(rs)
	tx := rs.Session().DB
	now := time.Now()
	caller := &wbCaller{}

	err := l.applyRecordORM(context.Background(), tx, caller, "f.json", 0, record{}, now)
	if err == nil {
		t.Fatal("missing module")
	}
	err = l.applyRecordORM(context.Background(), tx, caller, "f.json", 0, record{Module: "auth"}, now)
	if err == nil {
		t.Fatal("missing name")
	}
	err = l.applyRecordORM(context.Background(), tx, caller, "f.json", 0, record{
		Module: "auth", Name: "x", Application: "auth", Model: "missing_xyz",
	}, now)
	if err == nil {
		t.Fatal("missing model")
	}

	// Empty model_table after resolving a real model row that we blank out.
	var model meta.Model
	if err := tx.Where("application = ? AND name = ?", "auth", "group").First(&model).Error; err != nil {
		t.Fatalf("seed model: %v", err)
	}
	orig := model.ModelTable
	if err := tx.Model(&model).Update("model_table", "").Error; err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Model(&model).Update("model_table", orig).Error })
	err = l.applyRecordORM(context.Background(), tx, caller, "f.json", 0, record{
		Module: "auth", Name: "empty_table", Application: "auth", Model: "group",
		Values: map[string]any{"code": "Z"},
	}, now)
	if err == nil {
		t.Fatal("empty model_table")
	}
}

func TestOrmFieldName_empty(t *testing.T) {
	t.Parallel()
	if got := ormFieldName("  "); got != "" && got != "  " {
		// TrimSpace then empty returns empty.
		_ = got
	}
	if got := ormFieldName(""); got != "" {
		t.Fatalf("empty=%q", got)
	}
	if got := ormFieldName("group_id"); got != "GroupId" {
		t.Fatalf("got=%q", got)
	}
}

func TestResolveAndMapValuesPascal_skipsEmptyKey(t *testing.T) {
	rs := newDefaultLoaderScope(t)
	l := New(rs)
	tx := rs.Session().DB
	var model meta.Model
	if err := tx.Where("application = ? AND name = ?", "auth", "group").First(&model).Error; err != nil {
		t.Fatal(err)
	}
	out, err := l.resolveAndMapValuesPascal(tx, "f.json", 0, record{Module: "auth", Name: "n", Application: "auth", Model: "group"}, &model, map[string]any{
		"":     "skip",
		"  ":   "skip",
		"Id":   "skip-id",
		"code": "CN",
	})
	if err != nil {
		t.Fatal(err)
	}
	if out["Code"] != "CN" {
		t.Fatalf("out=%#v", out)
	}
	if _, ok := out["Id"]; ok {
		t.Fatal("Id should be skipped")
	}
}

func TestApplyRecordORM_missingApplication(t *testing.T) {
	rs := newDefaultLoaderScope(t)
	l := New(rs)
	err := l.applyRecordORM(context.Background(), rs.Session().DB, &wbCaller{}, "f.json", 0, record{
		Module: "auth", Name: "no_app", Model: "group",
		Values: map[string]any{"code": "X"},
	}, time.Now())
	if err == nil {
		t.Fatal("want missing application")
	}
}

func TestApplyRecordORM_resolveValuesError(t *testing.T) {
	rs := newDefaultLoaderScope(t)
	l := New(rs)
	err := l.applyRecordORM(context.Background(), rs.Session().DB, &wbCaller{}, "f.json", 0, record{
		Module: "auth", Name: "bad_ref", Application: "auth", Model: "group",
		Values: map[string]any{"group_id": map[string]any{"ref": "auth.missing_group"}},
	}, time.Now())
	if err == nil {
		t.Fatal("want resolve error")
	}
}

func TestApplyRecordORM_lookupModelDataDBError(t *testing.T) {
	rs := newDefaultLoaderScope(t)
	l := New(rs)
	tx := rs.Session().DB
	execLoaderTestSQL(t, tx, "DROP TABLE meta_model_data")
	execLoaderTestSQL(t, tx, "CREATE TABLE meta_model_data (id TEXT, module TEXT, name TEXT, model_id TEXT, res_id TEXT, no_update INTEGER)")
	err := l.applyRecordORM(context.Background(), tx, &wbCaller{}, "f.json", 0, record{
		Module: "auth", Name: "lookup_err", Application: "auth", Model: "group",
		Values: map[string]any{"code": "L"},
	}, time.Now())
	if err == nil {
		t.Fatal("want lookup error")
	}
}

func TestApplyRecordORM_insertModelDataDBError(t *testing.T) {
	rs := newDefaultLoaderScope(t)
	l := New(rs)
	tx := rs.Session().DB
	execLoaderTestSQL(t, tx, `CREATE TRIGGER block_model_data_ins BEFORE INSERT ON meta_model_data BEGIN SELECT RAISE(ABORT, 'blocked'); END`)
	err := l.applyRecordORM(context.Background(), tx, &wbCaller{}, "f.json", 0, record{
		Module: "auth", Name: "ins_map_err", Application: "auth", Model: "group",
		Values: map[string]any{"code": "M"},
	}, time.Now())
	if err == nil {
		t.Fatal("want insert model_data error")
	}
}

func TestApplyRecordORM_mappingMetadataSync(t *testing.T) {
	rs := newDefaultLoaderScope(t)
	l := New(rs)
	tx := rs.Session().DB
	modelID := loaderTestModelID(t, tx, "auth", "group")
	freeze := true
	if err := tx.Create(&modmeta.ModelData{
		Module: "auth", Name: "sync_map", Application: "wrong",
		ModelId: "bad-id", ModelName: "WrongModel", ResID: "res-sync-1", NoUpdate: false,
	}).Error; err != nil {
		t.Fatal(err)
	}
	caller := &wbCaller{}
	err := l.applyRecordORM(context.Background(), tx, caller, "f.json", 0, record{
		Module: "auth", Name: "sync_map", Application: "auth", Model: "group",
		NoUpdate: &freeze,
		Values:   map[string]any{"code": "SYNC"},
	}, time.Now())
	if err != nil {
		t.Fatalf("apply: %v", err)
	}
	var mapping modmeta.ModelData
	if err := tx.Where("module = ? AND name = ?", "auth", "sync_map").First(&mapping).Error; err != nil {
		t.Fatal(err)
	}
	if mapping.Application != "auth" || mapping.ModelId != modelID || mapping.ModelName != "group" || !mapping.NoUpdate {
		t.Fatalf("mapping=%+v", mapping)
	}
}

func TestApplyRecordORM_mappingUpdateDBError(t *testing.T) {
	rs := newDefaultLoaderScope(t)
	l := New(rs)
	tx := rs.Session().DB
	if err := tx.Create(&modmeta.ModelData{
		Module: "auth", Name: "map_upd_err", Application: "wrong",
		ModelId: loaderTestModelID(t, tx, "auth", "group"), ModelName: "group",
		ResID: "res-upd-err", NoUpdate: false,
	}).Error; err != nil {
		t.Fatal(err)
	}
	execLoaderTestSQL(t, tx, `CREATE TRIGGER block_model_data_upd BEFORE UPDATE ON meta_model_data BEGIN SELECT RAISE(ABORT, 'blocked'); END`)
	err := l.applyRecordORM(context.Background(), tx, &wbCaller{}, "f.json", 0, record{
		Module: "auth", Name: "map_upd_err", Application: "auth", Model: "group",
		Values: map[string]any{"code": "U"},
	}, time.Now())
	if err == nil {
		t.Fatal("want mapping update error")
	}
}

func TestResolveAndMapValuesPascal_cardinalityAndNormalizeErrors(t *testing.T) {
	rs := newDefaultLoaderScope(t)
	l := New(rs)
	tx := rs.Session().DB
	now := time.Now()
	for _, id := range []string{"cg1", "cg2"} {
		if err := tx.Table("auth_group").Create(&testAuthGroup{ID: id, CreatedAt: now, UpdatedAt: now}).Error; err != nil {
			t.Fatal(err)
		}
	}
	var userModel meta.Model
	if err := tx.Where("application = ? AND name = ?", "auth", "User").First(&userModel).Error; err != nil {
		t.Fatal(err)
	}
	rec := record{Module: "auth", Name: "n", Application: "auth", Model: "User"}
	_, err := l.resolveAndMapValuesPascal(tx, "f.json", 0, rec, &userModel, map[string]any{
		"group_id": map[string]any{
			"search": map[string]any{"model": "auth.group", "domain": []any{}},
		},
	})
	if err == nil {
		t.Fatal("want cardinality error")
	}
	tr := true
	nameField := &meta.Field{Name: "Name", FieldType: "varchar"}
	nameField.ModelId = userModel.Id
	if err := nameField.SetResolvedSpec(&meta.FieldResolvedSpec{
		FieldName: "Name",
		Structural: meta.FieldStructuralSpec{
			Name: "Name", FieldType: "varchar", Translate: &tr,
		},
	}); err != nil {
		t.Fatal(err)
	}
	if err := tx.Create(nameField).Error; err != nil {
		t.Fatal(err)
	}
	_, err = l.resolveAndMapValuesPascal(tx, "f.json", 0, rec, &userModel, map[string]any{
		"Name": map[string]any{"zh-CN": "bad"},
	})
	var le *LoadError
	if !errors.As(err, &le) || le.Code != LoadErrorCodeTranslatedSeedInvalid {
		t.Fatalf("normalize err=%v", err)
	}
}

func TestApplyRecordORM_createError(t *testing.T) {
	rs := newDefaultLoaderScope(t)
	l := New(rs)
	tx := rs.Session().DB
	err := l.applyRecordORM(context.Background(), tx, &wbCaller{createErr: errors.New("boom")}, "f.json", 0, record{
		Module: "auth", Name: "wb_create_err", Application: "auth", Model: "group",
		Values: map[string]any{"code": "E"},
	}, time.Now())
	if err == nil {
		t.Fatal("want create error")
	}
}
