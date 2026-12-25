// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package hub

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/export/proto/exportpb"
	importwriter "github.com/choysum-dev/choysum/internal/import/writer/record"
	"github.com/choysum-dev/choysum/pkg/meta"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"gorm.io/gorm"
)

func TestDescribeFieldsNilRequestDirect(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	_, err := describeFields(runtimeScope.Context(), runtimeScope, nil)
	if err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestDescribeFieldsMissingModel(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	_, err := describeFields(runtimeScope.Context(), runtimeScope, &exportpb.DescribeFieldsRequest{})
	if err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestDescribeFieldsUnknownModel(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	_, err := describeFields(runtimeScope.Context(), runtimeScope, &exportpb.DescribeFieldsRequest{Model: "missing.App"})
	if err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestExportFieldNodeSkipsUnsupportedFields(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	if node, err := exportFieldNode(db, meta.Field{Name: "Id", FieldType: "varchar"}, "", "", false); err != nil || node == nil || node.GetPath() != "Id" {
		t.Fatalf("Id node=%#v err=%v", node, err)
	}
	if node, err := exportFieldNode(db, meta.Field{Name: "Lines", FieldType: "One2Many"}, "", "", false); err != nil || node != nil {
		t.Fatalf("One2Many node=%#v err=%v", node, err)
	}
	if node, err := exportFieldNode(db, meta.Field{Name: "Payload", FieldType: "json"}, "", "", false); err != nil || node != nil {
		t.Fatalf("json node=%#v err=%v", node, err)
	}
}

func TestExportFieldNodeManyToOneChildren(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedPartnerModelMeta(t, runtimeScope.Session().DB)
	db := runtimeScope.Session().DB
	if err := db.AutoMigrate(&meta.Model{}, &meta.Field{}); err != nil {
		t.Fatal(err)
	}
	company := &meta.Model{Name: "Company", Application: "base", Path: "/tmp", ModelTable: "base_company"}
	if err := db.Create(company).Error; err != nil {
		t.Fatal(err)
	}
	partner := &meta.Model{}
	if err := db.Where("application = ? AND name = ?", "partner", "Partner").First(partner).Error; err != nil {
		t.Fatal(err)
	}
	for _, field := range []meta.Field{
		{Name: "Code", FieldType: "varchar", ModelId: company.Id, FieldString: "Code"},
		{Name: "Name", FieldType: "varchar", ModelId: company.Id, FieldString: "Name"},
	} {
		if err := db.Create(&field).Error; err != nil {
			t.Fatal(err)
		}
	}
	m2o := meta.Field{
		Name:          "CompanyId",
		FieldType:     "ManyToOneId",
		RelationModel: "base.Company",
		ModelId:       partner.Id,
		FieldString:   "Company",
	}
	node, err := exportFieldNode(db, m2o, "", "", false)
	if err != nil {
		t.Fatalf("exportFieldNode: %v", err)
	}
	if node == nil || !node.GetExpandable() || len(node.GetChildren()) != 0 {
		t.Fatalf("expected expandable stub without children, got %#v", node)
	}
}

func TestExportFieldNodeRelationFromResolvedSpec(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	field := &meta.Field{Name: "CurrencyId", FieldType: "ManyToOneId", FieldString: "Currency"}
	spec := &meta.FieldResolvedSpec{
		Structural: meta.FieldStructuralSpec{
			Relation: map[string]any{"targetModel": "base.Currency"},
		},
	}
	if err := field.SetResolvedSpec(spec); err != nil {
		t.Fatal(err)
	}
	node, err := exportFieldNode(db, *field, "", "", false)
	if err != nil || node == nil || node.GetPath() != "CurrencyId" {
		t.Fatalf("node=%#v err=%v", node, err)
	}
}

func TestFieldLabelFallback(t *testing.T) {
	if got := importwriter.FieldLabel(&meta.Field{Name: "Code"}); got != "Code" {
		t.Fatalf("label = %q", got)
	}
	if got := importwriter.FieldLabel(nil); got != "" {
		t.Fatalf("label = %q", got)
	}
}

func TestShouldSkipExportFieldRelationName(t *testing.T) {
	field := &meta.Field{Name: "Contacts", Relation: "One2Many"}
	if !shouldSkipExportField(field, false) {
		t.Fatal("expected skip for One2Many relation")
	}
}

func TestImportwriterFieldRelationTargetErrors(t *testing.T) {
	if _, err := importwriter.FieldRelationTarget(&meta.Field{Name: "X"}); err == nil {
		t.Fatal("expected missing target")
	}
	if _, err := importwriter.FieldRelationTarget(&meta.Field{Name: "X", RelationModel: "Currency"}); err == nil {
		t.Fatal("expected app.Model target")
	}
}

func TestDescribeFieldsUnavailableSession(t *testing.T) {
	_, err := describeFields(context.Background(), nilDBScope{ctx: context.Background()}, &exportpb.DescribeFieldsRequest{Model: "base.Country"})
	if err == nil || status.Code(err) != codes.Unavailable {
		t.Fatalf("err = %v", err)
	}
}

func TestDescribeFieldsReturnsCatalogForUnknownExportModel(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.AutoMigrate(&meta.Model{}, &meta.Field{}); err != nil {
		t.Fatal(err)
	}
	model := &meta.Model{Name: "Currency", Application: "base", Path: "/tmp", ModelTable: "base_currency"}
	if err := db.Create(model).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Field{Name: "Name", FieldType: "varchar", ModelId: model.Id, FieldString: "Name"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Field{Name: "Code", FieldType: "varchar", ModelId: model.Id, FieldString: "Code"}).Error; err != nil {
		t.Fatal(err)
	}
	resp, err := describeFields(runtimeScope.Context(), runtimeScope, &exportpb.DescribeFieldsRequest{Model: "base.Currency"})
	if err != nil {
		t.Fatalf("describeFields: %v", err)
	}
	if len(resp.GetFields()) == 0 {
		t.Fatal("expected catalog fields")
	}
}

func TestExportFieldNodeInvalidRelationTargetInDB(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	field := meta.Field{
		Name:          "CompanyId",
		FieldType:     "ManyToOneId",
		RelationModel: "missing.Company",
		FieldString:   "Company",
	}
	node, err := exportFieldNode(db, field, "", "", false)
	if err != nil || node == nil || len(node.GetChildren()) != 0 {
		t.Fatalf("node=%#v err=%v", node, err)
	}
}

func TestExportFieldNodeResolvedSpecBadRelationType(t *testing.T) {
	field := &meta.Field{Name: "CurrencyId", FieldType: "ManyToOneId"}
	_ = field.SetResolvedSpec(&meta.FieldResolvedSpec{
		Structural: meta.FieldStructuralSpec{
			Relation: map[string]any{"targetModel": 123},
		},
	})
	if _, err := importwriter.FieldRelationTarget(field); err == nil {
		t.Fatal("expected relation target error")
	}
}

func TestDescribeFieldsJSONRoundTripFields(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedPartnerModelFields(t, runtimeScope.Session().DB)
	h := New(withAllowACL(Deps{RuntimeScope: runtimeScope}))
	ctx := authCtx(t)
	resp, err := h.DescribeFields(ctx, &exportpb.DescribeFieldsRequest{Model: "partner.Partner"})
	if err != nil {
		t.Fatalf("DescribeFields: %v", err)
	}
	raw, err := json.Marshal(resp.GetFields())
	if err != nil || len(raw) == 0 {
		t.Fatalf("marshal fields: %v raw=%s", err, raw)
	}
}

func TestShouldSkipExportFieldEdgeCases(t *testing.T) {
	if !shouldSkipExportField(nil, false) {
		t.Fatal("nil field should skip")
	}
	if shouldSkipExportField(&meta.Field{Name: "Id", FieldType: "varchar"}, false) {
		t.Fatal("Id should be exportable")
	}
	if !shouldSkipExportField(&meta.Field{Name: "Payload", FieldType: "jsonb"}, false) {
		t.Fatal("jsonb should skip")
	}
	secret := &meta.Field{Name: "PasswordHash", FieldType: "varchar"}
	trueVal := true
	if err := secret.SetResolvedSpec(&meta.FieldResolvedSpec{
		FieldName:  "PasswordHash",
		Structural: meta.FieldStructuralSpec{Name: "PasswordHash", FieldType: "varchar", Secret: &trueVal},
	}); err != nil {
		t.Fatal(err)
	}
	if !shouldSkipExportField(secret, false) {
		t.Fatal("secret should skip export")
	}
}

func TestImportwriterFieldIsManyToOneNil(t *testing.T) {
	if importwriter.FieldIsManyToOne(nil) {
		t.Fatal("nil field is not m2o")
	}
}

func TestImportwriterFieldIsManyToOneRelationName(t *testing.T) {
	if !importwriter.FieldIsManyToOne(&meta.Field{Name: "CompanyId", Relation: "ManyToOne"}) {
		t.Fatal("expected ManyToOne relation")
	}
}

func TestExportFieldNodeManyToOneIsExpandableStub(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.AutoMigrate(&meta.Model{}, &meta.Field{}); err != nil {
		t.Fatal(err)
	}
	company := &meta.Model{Name: "Company", Application: "base", Path: "/tmp", ModelTable: "base_company"}
	if err := db.Create(company).Error; err != nil {
		t.Fatal(err)
	}
	for _, field := range []meta.Field{
		{Name: "Extra", FieldType: "varchar", ModelId: company.Id, FieldString: "Extra"},
		{Name: "Code", FieldType: "varchar", ModelId: company.Id, FieldString: "Code"},
	} {
		if err := db.Create(&field).Error; err != nil {
			t.Fatal(err)
		}
	}
	node, err := exportFieldNode(db, meta.Field{
		Name:          "CompanyId",
		FieldType:     "ManyToOneId",
		RelationModel: "base.Company",
		FieldString:   "Company",
	}, "", "", false)
	if err != nil || node == nil || !node.GetExpandable() || len(node.GetChildren()) != 0 {
		t.Fatalf("expected expandable stub, got %#v err=%v", node, err)
	}
}

func TestShouldSkipExportFieldEmptyName(t *testing.T) {
	if !shouldSkipExportField(&meta.Field{Name: "   "}, false) {
		t.Fatal("expected empty name to skip")
	}
}

func TestExportFieldNodeBasicField(t *testing.T) {
	field := meta.Field{Name: "Name", FieldType: "varchar", FieldString: "Name"}
	node, err := exportFieldNode(newHubTestScope(t).Session().DB, field, "", "", false)
	if err != nil || node == nil || node.GetPath() != "Name" {
		t.Fatalf("node=%#v err=%v", node, err)
	}
}

func TestHubDescribeFieldsUnsupportedExportModel(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.AutoMigrate(&meta.Model{}, &meta.Field{}); err != nil {
		t.Fatal(err)
	}
	model := &meta.Model{Name: "Currency", Application: "base", Path: "/tmp", ModelTable: "base_currency"}
	if err := db.Create(model).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Field{Name: "Name", FieldType: "varchar", ModelId: model.Id, FieldString: "Name"}).Error; err != nil {
		t.Fatal(err)
	}
	h := New(withAllowACL(Deps{RuntimeScope: runtimeScope}))
	ctx := authCtx(t)
	resp, err := h.DescribeFields(ctx, &exportpb.DescribeFieldsRequest{Model: "base.Currency"})
	if err != nil {
		t.Fatalf("DescribeFields: %v", err)
	}
	if len(resp.GetFields()) == 0 {
		t.Fatal("expected catalog fields")
	}
}

func TestDescribeFieldsImportCompatibleKeepsId(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedPartnerModelFields(t, runtimeScope.Session().DB)
	db := runtimeScope.Session().DB
	partnerModel := &meta.Model{}
	if err := db.Where("application = ? AND name = ?", "partner", "Partner").First(partnerModel).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Field{Name: "Id", FieldType: "varchar", ModelId: partnerModel.Id, FieldString: "Id"}).Error; err != nil {
		t.Fatal(err)
	}
	resp, err := describeFields(runtimeScope.Context(), runtimeScope, &exportpb.DescribeFieldsRequest{
		Model:            "partner.Partner",
		ImportCompatible: true,
	})
	if err != nil {
		t.Fatalf("describeFields: %v", err)
	}
	found := false
	for _, node := range resp.GetFields() {
		if node.GetPath() == "Id" {
			found = true
			break
		}
	}
	if !found {
		t.Fatal("Id must remain in import-compatible export catalog")
	}
	if shouldSkipExportField(&meta.Field{Name: "Id", FieldType: "varchar"}, true) {
		t.Fatal("import-compatible export must keep root Id")
	}
	if !shouldSkipExportField(&meta.Field{Name: "DisplayName", FieldType: "varchar", IsReadonly: true}, true) {
		t.Fatal("readonly fields must still be skipped")
	}
}

func TestDescribeFieldsIncludesIdFieldInTree(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedPartnerModelFields(t, runtimeScope.Session().DB)
	db := runtimeScope.Session().DB
	partnerModel := &meta.Model{}
	if err := db.Where("application = ? AND name = ?", "partner", "Partner").First(partnerModel).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Field{Name: "Id", FieldType: "varchar", ModelId: partnerModel.Id, FieldString: "Id"}).Error; err != nil {
		t.Fatal(err)
	}
	resp, err := describeFields(runtimeScope.Context(), runtimeScope, &exportpb.DescribeFieldsRequest{Model: "partner.Partner"})
	if err != nil {
		t.Fatalf("describeFields: %v", err)
	}
	found := false
	for _, node := range resp.GetFields() {
		if node.GetPath() == "Id" {
			found = true
			break
		}
	}
	if !found {
		t.Fatal("Id field should be present in the export field tree")
	}
}

func TestExportFieldNodeUsesFieldNameWhenLabelMissing(t *testing.T) {
	node, err := exportFieldNode(newHubTestScope(t).Session().DB, meta.Field{Name: "Code", FieldType: "varchar"}, "", "", false)
	if err != nil || node == nil || node.GetLabel() != "Code" {
		t.Fatalf("node=%#v err=%v", node, err)
	}
}

func TestDescribeFieldsListFieldsError(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedPartnerModelMeta(t, runtimeScope.Session().DB)
	if err := runtimeScope.Session().DB.Exec("DROP TABLE meta_field").Error; err != nil {
		t.Fatal(err)
	}
	_, err := describeFields(runtimeScope.Context(), runtimeScope, &exportpb.DescribeFieldsRequest{Model: "partner.Partner"})
	if err == nil || status.Code(err) != codes.Internal {
		t.Fatalf("err = %v", err)
	}
}

func TestExportFieldNodeListFieldsErrorOnRelation(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Model{Name: "Company", Application: "base", Path: "/tmp", ModelTable: "base_company"}).Error; err != nil {
		t.Fatal(err)
	}
	node, err := exportFieldNode(db, meta.Field{
		Name:          "CompanyId",
		FieldType:     "ManyToOneId",
		RelationModel: "base.Company",
		FieldString:   "Company",
	}, "", "", false)
	if err != nil || node == nil || !node.GetExpandable() || len(node.GetChildren()) != 0 {
		t.Fatalf("node=%#v err=%v", node, err)
	}
}

func TestShouldSkipExportFieldBinaryAndMany2Many(t *testing.T) {
	if !shouldSkipExportField(&meta.Field{Name: "Attachment", FieldType: "binary"}, false) {
		t.Fatal("binary should skip")
	}
	if !shouldSkipExportField(&meta.Field{Name: "Tags", Relation: "Many2Many"}, false) {
		t.Fatal("Many2Many relation should skip")
	}
}

func TestImportwriterFieldRelationTargetResolvedSpecMissingTarget(t *testing.T) {
	field := &meta.Field{Name: "CurrencyId", FieldType: "ManyToOneId"}
	_ = field.SetResolvedSpec(&meta.FieldResolvedSpec{
		Structural: meta.FieldStructuralSpec{Relation: map[string]any{"targetModel": ""}},
	})
	if _, err := importwriter.FieldRelationTarget(field); err == nil {
		t.Fatal("expected missing target")
	}
}

func TestDescribeFieldsParentPathLoadsRelatedFields(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.AutoMigrate(&meta.Model{}, &meta.Field{}); err != nil {
		t.Fatal(err)
	}
	company := &meta.Model{Name: "Company", Application: "base", Path: "/tmp", ModelTable: "base_company"}
	if err := db.Create(company).Error; err != nil {
		t.Fatal(err)
	}
	partner := &meta.Model{Name: "Partner", Application: "partner", Path: "/tmp", ModelTable: "partner_partner"}
	if err := db.Create(partner).Error; err != nil {
		t.Fatal(err)
	}
	for _, field := range []meta.Field{
		{Name: "Id", FieldType: "varchar", ModelId: company.Id, FieldString: "Id"},
		{Name: "Code", FieldType: "varchar", ModelId: company.Id, FieldString: "Code"},
		{Name: "Name", FieldType: "varchar", ModelId: company.Id, FieldString: "Company Name"},
		{Name: "Extra", FieldType: "varchar", ModelId: company.Id, FieldString: "Extra"},
		{Name: "CompanyId", FieldType: "ManyToOne", RelationModel: "base.Company", ModelId: partner.Id, FieldString: "Company"},
	} {
		if err := db.Create(&field).Error; err != nil {
			t.Fatal(err)
		}
	}

	root, err := describeFields(runtimeScope.Context(), runtimeScope, &exportpb.DescribeFieldsRequest{Model: "partner.Partner"})
	if err != nil {
		t.Fatalf("root describe: %v", err)
	}
	var companyNode *exportpb.ExportFieldNode
	for _, node := range root.GetFields() {
		if node.GetPath() == "CompanyId" {
			companyNode = node
			break
		}
	}
	if companyNode == nil || !companyNode.GetExpandable() || len(companyNode.GetChildren()) != 0 {
		t.Fatalf("CompanyId stub = %#v", companyNode)
	}

	child, err := describeFields(runtimeScope.Context(), runtimeScope, &exportpb.DescribeFieldsRequest{
		Model:      "partner.Partner",
		ParentPath: "CompanyId",
	})
	if err != nil {
		t.Fatalf("parent_path describe: %v", err)
	}
	paths := map[string]string{}
	for _, node := range child.GetFields() {
		paths[node.GetPath()] = node.GetLabel()
	}
	for _, want := range []string{"CompanyId/Id", "CompanyId/Code", "CompanyId/Name", "CompanyId/Extra"} {
		if _, ok := paths[want]; !ok {
			t.Fatalf("missing %s in %#v", want, paths)
		}
	}
	if paths["CompanyId/Name"] != "Company / Company Name" {
		t.Fatalf("label = %q", paths["CompanyId/Name"])
	}
}

func TestExportFieldNodeReturnsNodeWhenRelationTargetFails(t *testing.T) {
	field := meta.Field{Name: "CurrencyId", FieldType: "ManyToOneId", FieldString: "Currency"}
	if err := field.SetResolvedSpec(&meta.FieldResolvedSpec{
		Structural: meta.FieldStructuralSpec{
			Relation: map[string]any{"targetModel": 123},
		},
	}); err != nil {
		t.Fatal(err)
	}
	node, err := exportFieldNode(newHubTestScope(t).Session().DB, field, "", "", false)
	if err != nil || node == nil || node.GetPath() != "CurrencyId" || len(node.GetChildren()) != 0 {
		t.Fatalf("node=%#v err=%v", node, err)
	}
}

func TestImportwriterFieldRelationTargetUsesRelationModel(t *testing.T) {
	target, err := importwriter.FieldRelationTarget(&meta.Field{
		Name: "CompanyId", FieldType: "ManyToOneId", RelationModel: "base.Company",
	})
	if err != nil || target != "base.Company" {
		t.Fatalf("target=%q err=%v", target, err)
	}
}

func TestDescribeFieldsParentPathErrors(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.AutoMigrate(&meta.Model{}, &meta.Field{}); err != nil {
		t.Fatal(err)
	}
	partner := &meta.Model{Name: "Partner", Application: "partner", Path: "/tmp", ModelTable: "partner_partner"}
	if err := db.Create(partner).Error; err != nil {
		t.Fatal(err)
	}
	for _, field := range []meta.Field{
		{Name: "Name", FieldType: "varchar", ModelId: partner.Id},
		{Name: "CompanyId", FieldType: "ManyToOne", RelationModel: "base.Company", ModelId: partner.Id},
	} {
		if err := db.Create(&field).Error; err != nil {
			t.Fatal(err)
		}
	}

	cases := []struct {
		parentPath string
		wantSub    string
	}{
		{parentPath: "//Name", wantSub: "empty path segment"},
		{parentPath: "MissingRelation", wantSub: "unknown field"},
		{parentPath: "Name", wantSub: "not an expandable relation"},
	}
	for _, tc := range cases {
		_, err := describeFields(runtimeScope.Context(), runtimeScope, &exportpb.DescribeFieldsRequest{
			Model:      "partner.Partner",
			ParentPath: tc.parentPath,
		})
		if err == nil || status.Code(err) != codes.InvalidArgument || !strings.Contains(err.Error(), tc.wantSub) {
			t.Fatalf("parent_path=%q err = %v, want invalid argument containing %q", tc.parentPath, err, tc.wantSub)
		}
	}
}

func TestResolveExportPathTargetListFieldsError(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.AutoMigrate(&meta.Model{}, &meta.Field{}); err != nil {
		t.Fatal(err)
	}
	partner := &meta.Model{Name: "Partner", Application: "partner", Path: "/tmp", ModelTable: "partner_partner"}
	company := &meta.Model{Name: "Company", Application: "base", Path: "/tmp", ModelTable: "base_company"}
	for _, model := range []*meta.Model{partner, company} {
		if err := db.Create(model).Error; err != nil {
			t.Fatal(err)
		}
	}
	if err := db.Create(&meta.Field{
		Name: "CompanyId", FieldType: "ManyToOne", RelationModel: "base.Company", ModelId: partner.Id,
	}).Error; err != nil {
		t.Fatal(err)
	}

	prev := listDescribeModelFields
	listDescribeModelFields = func(*gorm.DB, *meta.Model) ([]meta.Field, error) {
		return nil, fmt.Errorf("list fields boom")
	}
	t.Cleanup(func() { listDescribeModelFields = prev })

	_, _, err := resolveExportPathTarget(db, partner, "CompanyId", false)
	if err == nil || !strings.Contains(err.Error(), "list fields boom") {
		t.Fatalf("resolveExportPathTarget() err = %v", err)
	}
}

func TestResolveExportPathTargetRelationTargetAndModelErrors(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.AutoMigrate(&meta.Model{}, &meta.Field{}); err != nil {
		t.Fatal(err)
	}
	partner := &meta.Model{Name: "Partner", Application: "partner", Path: "/tmp", ModelTable: "partner_partner"}
	if err := db.Create(partner).Error; err != nil {
		t.Fatal(err)
	}

	brokenTarget := meta.Field{Name: "BrokenTarget", FieldType: "ManyToOne", ModelId: partner.Id}
	if err := db.Create(&brokenTarget).Error; err != nil {
		t.Fatal(err)
	}
	if _, _, err := resolveExportPathTarget(db, partner, "BrokenTarget", false); err == nil {
		t.Fatal("expected relation target error")
	}
	if err := db.Create(&meta.Field{
		Name: "CurrencyId", FieldType: "ManyToOne", RelationModel: "missing.Model", ModelId: partner.Id,
	}).Error; err != nil {
		t.Fatal(err)
	}
	if _, _, err := resolveExportPathTarget(db, partner, "CurrencyId", false); err == nil {
		t.Fatal("expected model lookup error")
	}
}

func TestDescribeFieldsSkipsBrokenFieldNodes(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedPartnerModelMeta(t, runtimeScope.Session().DB)
	db := runtimeScope.Session().DB
	partnerModel := &meta.Model{}
	if err := db.Where("application = ? AND name = ?", "partner", "Partner").First(partnerModel).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&meta.Field{
		Name: "Broken", FieldType: "ManyToOneId", RelationModel: "missing.Model", ModelId: partnerModel.Id,
	}).Error; err != nil {
		t.Fatal(err)
	}
	resp, err := describeFields(runtimeScope.Context(), runtimeScope, &exportpb.DescribeFieldsRequest{Model: "partner.Partner"})
	if err != nil {
		t.Fatalf("describeFields: %v", err)
	}
	if len(resp.GetFields()) == 0 {
		t.Fatal("expected at least one field node")
	}
}

func TestDescribeFieldsImportCompatibleParentPathExternalID(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.AutoMigrate(&meta.Model{}, &meta.Field{}); err != nil {
		t.Fatal(err)
	}
	company := &meta.Model{Name: "Company", Application: "base", Path: "/tmp", ModelTable: "base_company"}
	partner := &meta.Model{Name: "Partner", Application: "partner", Path: "/tmp", ModelTable: "partner_partner"}
	for _, model := range []*meta.Model{company, partner} {
		if err := db.Create(model).Error; err != nil {
			t.Fatal(err)
		}
	}
	for _, field := range []meta.Field{
		{Name: "Code", FieldType: "varchar", ModelId: company.Id, FieldString: "Code"},
		{Name: "CompanyId", FieldType: "ManyToOne", RelationModel: "base.Company", ModelId: partner.Id, FieldString: "Company"},
	} {
		if err := db.Create(&field).Error; err != nil {
			t.Fatal(err)
		}
	}

	resp, err := describeFields(runtimeScope.Context(), runtimeScope, &exportpb.DescribeFieldsRequest{
		Model:            "partner.Partner",
		ParentPath:       "CompanyId",
		ImportCompatible: true,
	})
	if err != nil {
		t.Fatalf("describeFields: %v", err)
	}
	fields := resp.GetFields()
	if len(fields) == 0 || fields[0].GetPath() != "CompanyId/"+importwriter.ExternalIDPath || fields[0].GetLabel() != "Company / External ID" {
		t.Fatalf("fields = %#v", fields)
	}
	foundCode := false
	for _, node := range fields[1:] {
		if node.GetPath() == "CompanyId/Code" && node.GetLabel() == "Company / Code" {
			foundCode = true
		}
	}
	if !foundCode {
		t.Fatalf("missing prefixed code in %#v", fields)
	}
}
