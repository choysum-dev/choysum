// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package dataloader

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/rs/xid"
)

func TestLoadMetaModel_nilMapsInitialize(t *testing.T) {
	_, db := newTestLoader(t)
	l := &Loader{}
	model := &meta.Model{Application: "auth", Name: "Group", ModelTable: "auth_group"}
	model.Id.String = xid.New().String()
	model.Id.Valid = true
	if err := db.Create(model).Error; err != nil {
		t.Fatal(err)
	}
	got, err := l.loadMetaModel(db, "auth", "Group")
	if err != nil || got == nil {
		t.Fatalf("load: %#v %v", got, err)
	}
	if l.metaModelCache == nil || l.modelCache == nil {
		t.Fatal("expected caches allocated on first store")
	}
}

func TestRememberRef_nilLoaderAndBadInputs(t *testing.T) {
	t.Parallel()
	(*Loader)(nil).rememberRef("auth", "x", "id-1")
	l := &Loader{}
	l.rememberRef(" ", "name", "id")
	l.rememberRef("auth", "", "id")
	l.rememberRef("auth", "name", " ")
	if l.refIDCache != nil {
		t.Fatalf("refIDCache should stay nil, got %#v", l.refIDCache)
	}
	l.rememberRef("auth", "valid", "res-1")
	if l.refIDCache == nil {
		t.Fatal("refIDCache should initialize on first store")
	}
}
