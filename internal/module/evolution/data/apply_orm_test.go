// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package dataloader_test

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	dataloader "github.com/choysum-dev/choysum/internal/module/evolution/data"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/meta"
)

type initdataORMCaller struct {
	creates     int
	createManys int
	updates     int
	last        importcaller.CallRequest
	createsReqs []importcaller.CallRequest
	idSeq       int
}

func (c *initdataORMCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	c.last = req
	switch req.Method {
	case "Create":
		c.creates++
		c.idSeq++
		c.createsReqs = append(c.createsReqs, req)
		return map[string]any{"Id": "orm-row-" + strings.TrimSpace(req.Model) + "-" + strconv.Itoa(c.idSeq)}, nil
	case "CreateMany":
		c.createManys++
		c.createsReqs = append(c.createsReqs, req)
		rows, _ := req.Args[0].([]map[string]any)
		out := make([]any, 0, len(rows))
		for range rows {
			c.idSeq++
			out = append(out, map[string]any{"Id": "orm-row-" + strings.TrimSpace(req.Model) + "-" + strconv.Itoa(c.idSeq)})
		}
		return out, nil
	case "UpdateById":
		c.updates++
		return map[string]any{"Id": req.Args[0]}, nil
	default:
		return nil, nil
	}
}

type errORMCaller struct {
	method string
	err    error
}

func (c *errORMCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	if c.method != "" && req.Method != c.method {
		return map[string]any{"Id": "id-1"}, nil
	}
	return nil, c.err
}

func TestApplyFilesORM_GuardsAndEmpty(t *testing.T) {
	t.Parallel()
	if err := (*dataloader.Loader)(nil).ApplyFilesORM(context.Background(), &meta.Module{Name: "x", Path: "/tmp"}, nil, &initdataORMCaller{}); err == nil {
		t.Fatal("nil loader")
	}
	runtimeScope := dataloader.NewDefaultLoaderScopeForTest(t)
	loader := dataloader.New(runtimeScope)
	if err := loader.ApplyFilesORM(context.Background(), nil, []string{"a.json"}, &initdataORMCaller{}); err != nil {
		t.Fatalf("nil mod: %v", err)
	}
	if err := loader.ApplyFilesORM(context.Background(), &meta.Module{Name: "auth"}, []string{"a.json"}, &initdataORMCaller{}); err == nil {
		t.Fatal("empty path")
	}
	if err := loader.ApplyFilesORM(context.Background(), &meta.Module{Name: "auth", Path: t.TempDir()}, []string{"a.json"}, nil); err == nil {
		t.Fatal("nil caller")
	}
	if err := dataloader.New(nil).ApplyFilesORM(context.Background(), &meta.Module{Name: "auth", Path: t.TempDir()}, nil, &initdataORMCaller{}); err == nil {
		t.Fatal("nil runtime scope")
	}
	if err := loader.ApplyFilesORM(context.Background(), &meta.Module{Name: "auth", Path: t.TempDir()}, nil, &initdataORMCaller{}); err != nil {
		t.Fatalf("empty files: %v", err)
	}
	if err := loader.ApplyFilesORM(context.Background(), &meta.Module{Name: "auth", Path: t.TempDir()}, []string{" ", "."}, &initdataORMCaller{}); err != nil {
		t.Fatalf("blank files: %v", err)
	}
}

func TestApplyFilesORM_CreatesMappingAndCallsCreate(t *testing.T) {
	runtimeScope := dataloader.NewDefaultLoaderScopeForTest(t)
	dir := t.TempDir()
	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "country_like", "application": "auth", "model": "group",
				"values": map[string]any{"code": "CN"},
			},
		},
	})
	mod := &meta.Module{Name: "auth", ApplicationStr: "auth", Path: dir}
	loader := dataloader.New(runtimeScope)
	caller := &initdataORMCaller{}
	if err := loader.ApplyFilesORM(context.Background(), mod, []string{"data.json"}, caller); err != nil {
		t.Fatalf("ApplyFilesORM: %v", err)
	}
	if caller.creates != 1 {
		t.Fatalf("Create calls = %d, want 1", caller.creates)
	}
	if caller.last.Method != "Create" || caller.last.Model != "auth.group" {
		t.Fatalf("last Create call = %+v", caller.last)
	}
	vals, _ := caller.last.Args[0].(map[string]any)
	if vals["Code"] != "CN" {
		t.Fatalf("vals = %#v, want PascalCase Code", vals)
	}
	var mapping modmeta.ModelData
	db := runtimeScope.Session().DB
	if err := db.Where("module = ? AND name = ?", "auth", "country_like").First(&mapping).Error; err != nil {
		t.Fatalf("mapping: %v", err)
	}
	if mapping.ResID == "" || mapping.ModelName != "group" {
		t.Fatalf("mapping = %#v", mapping)
	}
	var count int64
	if err := db.Table("auth_group").Count(&count).Error; err != nil {
		t.Fatalf("count auth_group: %v", err)
	}
	if count != 0 {
		t.Fatalf("SQL path should not insert auth_group rows, count = %d", count)
	}
}

func TestApplyFilesORM_NoUpdateSkipsUpdate(t *testing.T) {
	runtimeScope := dataloader.NewDefaultLoaderScopeForTest(t)
	dir := t.TempDir()
	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "frozen_group", "application": "auth", "model": "group",
				"noupdate": true,
				"values":   map[string]any{"code": "X"},
			},
		},
	})
	mod := &meta.Module{Name: "auth", ApplicationStr: "auth", Path: dir}
	loader := dataloader.New(runtimeScope)
	caller := &initdataORMCaller{}
	ctx := context.Background()
	if err := loader.ApplyFilesORM(ctx, mod, []string{"data.json"}, caller); err != nil {
		t.Fatalf("first ApplyFilesORM: %v", err)
	}
	if caller.creates != 1 {
		t.Fatalf("creates = %d, want 1", caller.creates)
	}

	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "frozen_group", "application": "auth", "model": "group",
				"values": map[string]any{"code": "Y"},
			},
		},
	})
	caller2 := &initdataORMCaller{}
	if err := loader.ApplyFilesORM(ctx, mod, []string{"data.json"}, caller2); err != nil {
		t.Fatalf("second ApplyFilesORM: %v", err)
	}
	if caller2.updates != 0 || caller2.creates != 0 {
		t.Fatalf("expected no ORM writes on noupdate mapping, creates=%d updates=%d", caller2.creates, caller2.updates)
	}
}

func TestApplyFilesORM_UpdatesExistingMapping(t *testing.T) {
	runtimeScope := dataloader.NewDefaultLoaderScopeForTest(t)
	dir := t.TempDir()
	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "upd_group", "application": "auth", "model": "group",
				"values": map[string]any{"code": "A", "Id": "skip", "CreatedAt": "skip"},
			},
		},
	})
	mod := &meta.Module{Name: "auth", ApplicationStr: "auth", Path: dir}
	loader := dataloader.New(runtimeScope)
	caller := &initdataORMCaller{}
	ctx := context.Background()
	if err := loader.ApplyFilesORM(ctx, mod, []string{"data.json"}, caller); err != nil {
		t.Fatalf("first: %v", err)
	}
	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "upd_group", "application": "auth", "model": "group",
				"noupdate": true,
				"values":   map[string]any{"code": "B"},
			},
		},
	})
	caller2 := &initdataORMCaller{}
	if err := loader.ApplyFilesORM(ctx, mod, []string{"data.json"}, caller2); err != nil {
		t.Fatalf("second: %v", err)
	}
	if caller2.updates != 1 {
		t.Fatalf("updates=%d want 1", caller2.updates)
	}
	vals, _ := caller2.last.Args[1].(map[string]any)
	if vals["Code"] != "B" {
		t.Fatalf("update vals=%#v", vals)
	}
}

func TestApplyFilesORM_UpdateByIdError(t *testing.T) {
	runtimeScope := dataloader.NewDefaultLoaderScopeForTest(t)
	dir := t.TempDir()
	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "upd_err", "application": "auth", "model": "group",
				"values": map[string]any{"code": "E1"},
			},
		},
	})
	mod := &meta.Module{Name: "auth", ApplicationStr: "auth", Path: dir}
	loader := dataloader.New(runtimeScope)
	ctx := context.Background()
	if err := loader.ApplyFilesORM(ctx, mod, []string{"data.json"}, &initdataORMCaller{}); err != nil {
		t.Fatalf("create: %v", err)
	}
	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "upd_err", "application": "auth", "model": "group",
				"values": map[string]any{"code": "E2"},
			},
		},
	})
	err := loader.ApplyFilesORM(ctx, mod, []string{"data.json"}, &errORMCaller{method: "UpdateById", err: errors.New("update failed")})
	if err == nil {
		t.Fatal("want update error")
	}
}

func TestApplyFilesORM_MissingFileAndCreateError(t *testing.T) {
	runtimeScope := dataloader.NewDefaultLoaderScopeForTest(t)
	loader := dataloader.New(runtimeScope)
	dir := t.TempDir()
	mod := &meta.Module{Name: "auth", ApplicationStr: "auth", Path: dir}
	if err := loader.ApplyFilesORM(context.Background(), mod, []string{"missing.json"}, &initdataORMCaller{}); err == nil {
		t.Fatal("want missing file error")
	}
	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "bad_create", "application": "auth", "model": "group",
				"values": map[string]any{"code": "Z"},
			},
		},
	})
	if err := loader.ApplyFilesORM(context.Background(), mod, []string{"data.json"}, &errORMCaller{method: "Create", err: errors.New("create boom")}); err == nil {
		t.Fatal("want create error")
	}
}

// Base-master style: cross-file xml_id ref + i18n Name bag reach ORM Create vals.
func TestApplyFilesORM_CrossFileRefAndNameBag(t *testing.T) {
	runtimeScope := dataloader.NewDefaultLoaderScopeForTest(t)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "currencies.json"), mustJSON(t, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "currency_usd", "application": "auth", "model": "group",
				"noupdate": true,
				"values": map[string]any{
					"code": "USD",
					"Name": map[string]any{"en_US": "US Dollar", "zh_CN": "美元"},
				},
			},
		},
	}), 0o644); err != nil {
		t.Fatalf("write currencies: %v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "countries.json"), mustJSON(t, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "country_us", "application": "auth", "model": "User",
				"noupdate": true,
				"values": map[string]any{
					"code":     "US",
					"Name":     map[string]any{"en_US": "United States"},
					"group_id": map[string]any{"ref": "auth.currency_usd"},
				},
			},
		},
	}), 0o644); err != nil {
		t.Fatalf("write countries: %v", err)
	}

	mod := &meta.Module{Name: "auth", ApplicationStr: "auth", Path: dir}
	caller := &initdataORMCaller{}
	if err := dataloader.New(runtimeScope).ApplyFilesORM(context.Background(), mod, []string{"countries.json", "currencies.json"}, caller); err != nil {
		t.Fatalf("ApplyFilesORM: %v", err)
	}
	if caller.creates != 2 {
		t.Fatalf("creates = %d, want 2", caller.creates)
	}

	var currencyCreate, countryCreate *importcaller.CallRequest
	for i := range caller.createsReqs {
		req := &caller.createsReqs[i]
		switch req.Model {
		case "auth.group":
			currencyCreate = req
		case "auth.User":
			countryCreate = req
		}
	}
	if currencyCreate == nil || countryCreate == nil {
		t.Fatalf("creates = %#v, want group then User", caller.createsReqs)
	}
	currencyVals, _ := currencyCreate.Args[0].(map[string]any)
	nameBag, _ := currencyVals["Name"].(map[string]any)
	if nameBag["en_US"] != "US Dollar" || nameBag["zh_CN"] != "美元" {
		t.Fatalf("currency Name bag = %#v", currencyVals["Name"])
	}
	countryVals, _ := countryCreate.Args[0].(map[string]any)
	if countryVals["GroupId"] != "orm-row-auth.group-1" {
		t.Fatalf("resolved GroupId = %#v, want orm-row-auth.group-1", countryVals["GroupId"])
	}

	db := runtimeScope.Session().DB
	var currencyMapping, countryMapping modmeta.ModelData
	if err := db.Where("module = ? AND name = ?", "auth", "currency_usd").First(&currencyMapping).Error; err != nil {
		t.Fatalf("currency mapping: %v", err)
	}
	if err := db.Where("module = ? AND name = ?", "auth", "country_us").First(&countryMapping).Error; err != nil {
		t.Fatalf("country mapping: %v", err)
	}
	if !currencyMapping.NoUpdate || !countryMapping.NoUpdate {
		t.Fatalf("noupdate flags = currency:%v country:%v", currencyMapping.NoUpdate, countryMapping.NoUpdate)
	}
	if currencyMapping.ResID == "" || countryMapping.ResID == "" {
		t.Fatalf("mappings missing ResID: %#v %#v", currencyMapping, countryMapping)
	}
}

func TestApplyFilesORM_CreateManySameModelRun(t *testing.T) {
	runtimeScope := dataloader.NewDefaultLoaderScopeForTest(t)
	dir := t.TempDir()
	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "g1", "application": "auth", "model": "group",
				"values": map[string]any{"code": "A"},
			},
			map[string]any{
				"module": "auth", "name": "g2", "application": "auth", "model": "group",
				"values": map[string]any{"code": "B"},
			},
			map[string]any{
				"module": "auth", "name": "g3", "application": "auth", "model": "group",
				"values": map[string]any{"code": "C"},
			},
		},
	})
	mod := &meta.Module{Name: "auth", ApplicationStr: "auth", Path: dir}
	caller := &initdataORMCaller{}
	if err := dataloader.New(runtimeScope).ApplyFilesORM(context.Background(), mod, []string{"data.json"}, caller); err != nil {
		t.Fatalf("ApplyFilesORM: %v", err)
	}
	if caller.createManys != 1 || caller.creates != 0 {
		t.Fatalf("createManys=%d creates=%d want 1 CreateMany", caller.createManys, caller.creates)
	}
	if caller.last.Method != "CreateMany" || caller.last.Model != "auth.group" {
		t.Fatalf("last=%+v", caller.last)
	}
	rows, _ := caller.last.Args[0].([]map[string]any)
	if len(rows) != 3 {
		t.Fatalf("CreateMany rows=%d want 3", len(rows))
	}
	db := runtimeScope.Session().DB
	for _, name := range []string{"g1", "g2", "g3"} {
		var mapping modmeta.ModelData
		if err := db.Where("module = ? AND name = ?", "auth", name).First(&mapping).Error; err != nil {
			t.Fatalf("mapping %s: %v", name, err)
		}
		if mapping.ResID == "" {
			t.Fatalf("mapping %s missing ResID", name)
		}
	}
}

func mustJSON(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	return b
}
func TestApplyFilesORM_refFlushAndCreateManyErrors(t *testing.T) {
	runtimeScope := dataloader.NewDefaultLoaderScopeForTest(t)
	dir := t.TempDir()
	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "parent_g", "application": "auth", "model": "group",
				"values": map[string]any{"code": "P"},
			},
			map[string]any{
				"module": "auth", "name": "parent_g2", "application": "auth", "model": "group",
				"values": map[string]any{"code": "P2"},
			},
			map[string]any{
				"module": "auth", "name": "child_u", "application": "auth", "model": "User",
				"values": map[string]any{
					"code":     "C",
					"group_id": map[string]any{"ref": "auth.parent_g"},
				},
			},
		},
	})
	mod := &meta.Module{Name: "auth", ApplicationStr: "auth", Path: dir}
	loader := dataloader.New(runtimeScope)
	if err := loader.ApplyFilesORM(context.Background(), mod, []string{"data.json"}, &errORMCaller{method: "CreateMany", err: errors.New("many failed")}); err == nil {
		t.Fatal("want CreateMany error on ref flush")
	}
}

func TestApplyFilesORM_existingRecordFlushesPending(t *testing.T) {
	runtimeScope := dataloader.NewDefaultLoaderScopeForTest(t)
	dir := t.TempDir()
	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "batch_g", "application": "auth", "model": "group",
				"values": map[string]any{"code": "B1"},
			},
		},
	})
	mod := &meta.Module{Name: "auth", ApplicationStr: "auth", Path: dir}
	loader := dataloader.New(runtimeScope)
	caller := &initdataORMCaller{}
	if err := loader.ApplyFilesORM(context.Background(), mod, []string{"data.json"}, caller); err != nil {
		t.Fatalf("first create: %v", err)
	}
	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{
				"module": "auth", "name": "batch_g2", "application": "auth", "model": "group",
				"values": map[string]any{"code": "B2"},
			},
			map[string]any{
				"module": "auth", "name": "batch_g3", "application": "auth", "model": "group",
				"values": map[string]any{"code": "B3"},
			},
			map[string]any{
				"module": "auth", "name": "batch_g", "application": "auth", "model": "group",
				"values": map[string]any{"code": "B1-upd"},
			},
		},
	})
	caller2 := &initdataORMCaller{}
	if err := loader.ApplyFilesORM(context.Background(), mod, []string{"data.json"}, caller2); err != nil {
		t.Fatalf("mixed batch: %v", err)
	}
	if caller2.createManys != 1 || caller2.updates != 1 {
		t.Fatalf("createManys=%d updates=%d want 1 each", caller2.createManys, caller2.updates)
	}
}

func TestApplyFilesORM_ValidationErrors(t *testing.T) {
	runtimeScope := dataloader.NewDefaultLoaderScopeForTest(t)
	dir := t.TempDir()
	loader := dataloader.New(runtimeScope)
	mod := &meta.Module{Name: "auth", ApplicationStr: "auth", Path: dir}

	if err := os.WriteFile(filepath.Join(dir, "bad.json"), []byte("{"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := loader.ApplyFilesORM(context.Background(), mod, []string{"bad.json"}, &initdataORMCaller{}); err == nil {
		t.Fatal("want decode error")
	}

	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{"module": "auth", "application": "auth", "model": "group", "values": map[string]any{"code": "1"}},
		},
	})
	if err := loader.ApplyFilesORM(context.Background(), mod, []string{"data.json"}, &initdataORMCaller{}); err == nil {
		t.Fatal("want missing name")
	}

	dataloader.WriteDataFileForTest(t, dir, map[string]any{
		"records": []any{
			map[string]any{"module": "auth", "name": "no_model", "application": "auth", "model": "missing_model_xyz", "values": map[string]any{"code": "1"}},
		},
	})
	if err := loader.ApplyFilesORM(context.Background(), mod, []string{"data.json"}, &initdataORMCaller{}); err == nil {
		t.Fatal("want resolve model error")
	}
}
