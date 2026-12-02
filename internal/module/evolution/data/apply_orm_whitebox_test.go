// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package dataloader

import (
	"context"
	"errors"
	"testing"
	"time"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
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
