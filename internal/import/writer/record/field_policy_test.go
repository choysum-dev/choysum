// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
)

func ptrBool(v bool) *bool { return &v }

func TestFieldIsManyToOne(t *testing.T) {
	if FieldIsManyToOne(nil) {
		t.Fatal("nil")
	}
	if !FieldIsManyToOne(&meta.Field{FieldType: "ManyToOne"}) {
		t.Fatal("ManyToOne")
	}
	if !FieldIsManyToOne(&meta.Field{FieldType: "manytooneid"}) {
		t.Fatal("ManyToOneId")
	}
	if !FieldIsManyToOne(&meta.Field{Relation: "ManyToOne"}) {
		t.Fatal("Relation")
	}
	if FieldIsManyToOne(&meta.Field{FieldType: "varchar"}) {
		t.Fatal("varchar")
	}
}

func TestSkipUnsupportedAndImportWritable(t *testing.T) {
	if !SkipUnsupportedRelationOrBlob(nil) {
		t.Fatal("nil unsupported")
	}
	if SkipUnsupportedRelationOrBlob(&meta.Field{Name: "Id", FieldType: "varchar"}) {
		t.Fatal("Id allowed in export catalog")
	}
	if !SkipUnsupportedRelationOrBlob(&meta.Field{Name: "Lines", FieldType: "one2many"}) {
		t.Fatal("o2m")
	}
	if !SkipImportWritable(&meta.Field{Name: "Id", FieldType: "varchar"}) {
		t.Fatal("Id skipped for import")
	}
	if !SkipImportWritable(&meta.Field{Name: "DisplayName", FieldType: "varchar", IsReadonly: true}) {
		t.Fatal("readonly skipped for import")
	}
	if SkipImportWritable(&meta.Field{Name: "Name", FieldType: "varchar"}) {
		t.Fatal("Name importable")
	}
	if !SkipUnsupportedRelationOrBlob(&meta.Field{Name: "   ", FieldType: "varchar"}) {
		t.Fatal("blank name")
	}
	if !SkipUnsupportedRelationOrBlob(&meta.Field{Name: "Contacts", FieldType: "varchar", Relation: "One2Many"}) {
		t.Fatal("One2Many relation")
	}
	if !SkipUnsupportedRelationOrBlob(&meta.Field{Name: "Tags", FieldType: "varchar", Relation: " Many2Many "}) {
		t.Fatal("Many2Many relation")
	}
	if !SkipImportWritable(nil) {
		t.Fatal("nil import")
	}
	secret := &meta.Field{Name: "PasswordHash", FieldType: "varchar"}
	if err := secret.SetResolvedSpec(&meta.FieldResolvedSpec{
		FieldName:  "PasswordHash",
		Structural: meta.FieldStructuralSpec{Name: "PasswordHash", FieldType: "varchar", Secret: ptrBool(true)},
	}); err != nil {
		t.Fatal(err)
	}
	if !SkipUnsupportedRelationOrBlob(secret) {
		t.Fatal("secret skipped in export catalog")
	}
	if !SkipImportWritable(secret) {
		t.Fatal("secret skipped for import")
	}
	if !SkipImportWritable(&meta.Field{Name: "Blob", FieldType: "binary"}) {
		t.Fatal("binary import")
	}
}

func TestFieldLabelAndRelationTarget(t *testing.T) {
	if FieldLabel(nil) != "" {
		t.Fatal("nil label")
	}
	if FieldLabel(&meta.Field{Name: "Code", FieldString: "Currency Code"}) != "Currency Code" {
		t.Fatal("FieldString")
	}
	if FieldLabel(&meta.Field{Name: "Code"}) != "Code" {
		t.Fatal("fallback name")
	}
	_, err := FieldRelationTarget(&meta.Field{Name: "CompanyId", FieldType: "ManyToOne"})
	if err == nil {
		t.Fatal("expected missing target")
	}
	got, err := FieldRelationTarget(&meta.Field{
		Name: "CompanyId", FieldType: "ManyToOne", RelationModel: "base.Company",
	})
	if err != nil || got != "base.Company" {
		t.Fatalf("got %q err %v", got, err)
	}
}
