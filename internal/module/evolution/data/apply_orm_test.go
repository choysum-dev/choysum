// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package dataloader_test

import (
	"context"
	"strconv"
	"strings"
	"testing"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	dataloader "github.com/choysum-dev/choysum/internal/module/evolution/data"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/meta"
)

type initdataORMCaller struct {
	creates int
	updates int
	last    importcaller.CallRequest
	idSeq   int
}

func (c *initdataORMCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	c.last = req
	switch req.Method {
	case "Create":
		c.creates++
		c.idSeq++
		return map[string]any{"Id": "orm-row-" + strings.TrimSpace(req.Model) + "-" + strconv.Itoa(c.idSeq)}, nil
	case "UpdateById":
		c.updates++
		return map[string]any{"Id": req.Args[0]}, nil
	default:
		return nil, nil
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
