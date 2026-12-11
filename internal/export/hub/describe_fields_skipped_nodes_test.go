// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package hub

import (
	"testing"

	"github.com/choysum-dev/choysum/internal/export/proto/exportpb"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestDescribeFieldsSkipsNonExportableFieldNodes(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.AutoMigrate(&meta.Model{}, &meta.Field{}); err != nil {
		t.Fatal(err)
	}
	model := &meta.Model{Name: "Partner", Application: "partner", Path: "/tmp", ModelTable: "partner_partner"}
	if err := db.Create(model).Error; err != nil {
		t.Fatal(err)
	}
	for _, field := range []meta.Field{
		{Name: "Name", FieldType: "varchar", ModelId: model.Id, FieldString: "Name"},
		{Name: "Lines", FieldType: "One2Many", ModelId: model.Id, Relation: "One2Many"},
	} {
		if err := db.Create(&field).Error; err != nil {
			t.Fatal(err)
		}
	}

	resp, err := describeFields(runtimeScope.Context(), runtimeScope, &exportpb.DescribeFieldsRequest{Model: "partner.Partner"})
	if err != nil {
		t.Fatalf("describeFields: %v", err)
	}
	if len(resp.GetFields()) != 1 || resp.GetFields()[0].GetPath() != "Name" {
		t.Fatalf("fields = %#v, want only Name", resp.GetFields())
	}
}
