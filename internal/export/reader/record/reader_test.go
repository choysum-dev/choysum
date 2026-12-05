// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/defaultscope"
	exportplan "github.com/choysum-dev/choysum/internal/export/plan"
	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	exportpkg "github.com/choysum-dev/choysum/pkg/export"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
)

type stubCaller struct {
	result any
	err    error
}

func (c *stubCaller) Call(context.Context, importcaller.CallRequest) (any, error) {
	return c.result, c.err
}

func TestReader_TemplateMode(t *testing.T) {
	result, err := Reader{}.Read(context.Background(), nil, exportplan.Plan{
		Profile: exportpkg.ProfileRecord,
		Model:   "base.Country",
		Mode:    exportpkg.ModeTemplate,
		Fields:  []string{"Name", "Code"},
	})
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if len(result.Headers) != 2 || result.Headers[0] != "Name" {
		t.Fatalf("headers = %#v", result.Headers)
	}
}

func TestReader_RequiresCaller(t *testing.T) {
	_, err := Reader{}.Read(context.Background(), nil, exportplan.Plan{
		Profile: exportpkg.ProfileRecord,
		Model:   "base.Country",
		Mode:    exportpkg.ModeData,
		Fields:  []string{"Name"},
	})
	if err == nil {
		t.Fatal("expected caller error")
	}
}

func TestReader_RequiresFields(t *testing.T) {
	_, err := Reader{}.Read(context.Background(), nil, exportplan.Plan{
		Profile: exportpkg.ProfileRecord,
		Model:   "base.Country",
		Mode:    exportpkg.ModeData,
	})
	if err == nil {
		t.Fatal("expected missing fields error")
	}
}

func TestReader_SearchError(t *testing.T) {
	ctx := importcaller.ContextWithCaller(context.Background(), &stubCaller{err: errors.New("boom")})
	_, err := Reader{}.Read(ctx, nil, exportplan.Plan{
		Profile: exportpkg.ProfileRecord,
		Model:   "base.Country",
		Mode:    exportpkg.ModeData,
		Fields:  []string{"Name"},
	})
	if err == nil {
		t.Fatal("expected search error")
	}
}

func TestReader_WithLimitOffset(t *testing.T) {
	ctx := importcaller.ContextWithCaller(context.Background(), &stubCaller{
		result: []any{map[string]any{"Name": "A", "Code": "C1"}},
	})
	result, err := Reader{}.Read(ctx, nil, exportplan.Plan{
		Profile: exportpkg.ProfileRecord,
		Model:   "base.Country",
		Mode:    exportpkg.ModeData,
		Fields:  []string{"Name", "Code"},
		Limit:   1,
		Offset:  2,
	})
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if result.Outcomes.Total != 1 {
		t.Fatalf("total = %d", result.Outcomes.Total)
	}
}

func TestReader_InvalidSearchResult(t *testing.T) {
	ctx := importcaller.ContextWithCaller(context.Background(), &stubCaller{result: "bad"})
	_, err := Reader{}.Read(ctx, nil, exportplan.Plan{
		Profile: exportpkg.ProfileRecord,
		Model:   "base.Country",
		Mode:    exportpkg.ModeData,
		Fields:  []string{"Name"},
	})
	if err == nil {
		t.Fatal("expected search result type error")
	}
}

func TestReader_InvalidDomain(t *testing.T) {
	ctx := importcaller.ContextWithCaller(context.Background(), &stubCaller{})
	_, err := Reader{}.Read(ctx, nil, exportplan.Plan{
		Profile: exportpkg.ProfileRecord,
		Model:   "base.Country",
		Mode:    exportpkg.ModeData,
		Fields:  []string{"Name"},
		Domain:  "not-json",
	})
	if err == nil {
		t.Fatal("expected domain error")
	}
}

type fnCaller struct {
	fn func(importcaller.CallRequest) (any, error)
}

func (c fnCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	return c.fn(req)
}

func TestReader_ImportCompatibleTemplate(t *testing.T) {
	result, err := Reader{}.Read(context.Background(), nil, exportplan.Plan{
		Profile:          exportpkg.ProfileRecord,
		Model:            "base.Country",
		Mode:             exportpkg.ModeTemplate,
		ImportCompatible: true,
		Fields:           []string{"Name", "Code"},
	})
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if len(result.Headers) != 3 || result.Headers[0] != ExternalIDPath || result.Headers[1] != "Name" || result.Headers[2] != "Code" {
		t.Fatalf("headers = %#v", result.Headers)
	}
}

func TestReader_ImportCompatibleData(t *testing.T) {
	runtimeScope := newRecordReaderScope(t)
	seedExportRelationMeta(t, runtimeScope.Session().DB)

	var ensures int
	ctx := importcaller.ContextWithCaller(context.Background(), fnCaller{fn: func(req importcaller.CallRequest) (any, error) {
		switch req.Model + "." + req.Method {
		case "base.Country.Search":
			return []any{map[string]any{
				"Id":        "c1",
				"Name":      "Alpha",
				"CompanyId": map[string]any{"Id": "co-1"},
			}}, nil
		case "meta.MetaModelData.EnsureImportExternalId":
			ensures++
			return "import." + fmt.Sprint(ensures), nil
		default:
			return nil, fmt.Errorf("unexpected %s.%s", req.Model, req.Method)
		}
	}})
	result, err := Reader{}.Read(ctx, runtimeScope, exportplan.Plan{
		Profile:          exportpkg.ProfileRecord,
		Model:            "base.Country",
		Mode:             exportpkg.ModeData,
		ImportCompatible: true,
		Fields:           []string{"Name", "CompanyId/ExternalId"},
	})
	if err != nil {
		t.Fatalf("Read: %v", err)
	}
	if ensures != 2 || len(result.Rows) != 1 {
		t.Fatalf("ensures=%d rows=%#v", ensures, result.Rows)
	}
	row := result.Rows[0]
	if len(row) != 3 || row[0] != "import.1" || row[1] != "Alpha" || row[2] != "import.2" {
		t.Fatalf("row = %#v headers=%#v", row, result.Headers)
	}
}

func TestReader_ImportCompatibleErrors(t *testing.T) {
	plan := exportplan.Plan{
		Profile:          exportpkg.ProfileRecord,
		Model:            "base.Country",
		Mode:             exportpkg.ModeData,
		ImportCompatible: true,
		Fields:           []string{"Name"},
	}
	ctx := importcaller.ContextWithCaller(context.Background(), fnCaller{fn: func(req importcaller.CallRequest) (any, error) {
		if req.Method == "Search" {
			return []any{map[string]any{"Name": "Alpha"}}, nil
		}
		return nil, errors.New("unexpected ensure")
	}})
	if _, err := (Reader{}).Read(ctx, nil, plan); err == nil || !strings.Contains(err.Error(), "missing Id") {
		t.Fatalf("missing id: %v", err)
	}

	ctx = importcaller.ContextWithCaller(context.Background(), fnCaller{fn: func(req importcaller.CallRequest) (any, error) {
		if req.Method == "Search" {
			return []any{map[string]any{"Id": "c1", "Name": "Alpha"}}, nil
		}
		return nil, errors.New("ensure boom")
	}})
	if _, err := (Reader{}).Read(ctx, nil, plan); err == nil || !strings.Contains(err.Error(), "ensure boom") {
		t.Fatalf("ensure: %v", err)
	}

	plan.Fields = []string{"Name", "CompanyId/ExternalId"}
	ctx = importcaller.ContextWithCaller(context.Background(), fnCaller{fn: func(req importcaller.CallRequest) (any, error) {
		if req.Method == "Search" {
			return []any{map[string]any{"Id": "c1", "Name": "Alpha"}}, nil
		}
		return "import.c1", nil
	}})
	if _, err := (Reader{}).Read(ctx, nil, plan); err == nil || !strings.Contains(err.Error(), "database session unavailable") {
		t.Fatalf("session: %v", err)
	}

	runtimeScope := newRecordReaderScope(t)
	seedExportRelationMeta(t, runtimeScope.Session().DB)
	var ensures int
	ctx = importcaller.ContextWithCaller(context.Background(), fnCaller{fn: func(req importcaller.CallRequest) (any, error) {
		switch req.Model + "." + req.Method {
		case "base.Country.Search":
			return []any{map[string]any{
				"Id":        "c1",
				"Name":      "Alpha",
				"CompanyId": map[string]any{"Id": "co-1"},
			}}, nil
		case "meta.MetaModelData.EnsureImportExternalId":
			ensures++
			if ensures > 1 {
				return nil, errors.New("rel boom")
			}
			return "import.root", nil
		default:
			return nil, fmt.Errorf("unexpected %s.%s", req.Model, req.Method)
		}
	}})
	if _, err := (Reader{}).Read(ctx, runtimeScope, plan); err == nil || !strings.Contains(err.Error(), "rel boom") {
		t.Fatalf("related ensure: %v", err)
	}
}

func TestRelationModelsForExternalIDFields(t *testing.T) {
	ctx := context.Background()
	if models, err := relationModelsForExternalIDFields(ctx, nil, "base.Country", []string{"Name", "A/B/ExternalId", "/ExternalId"}); err != nil || models != nil {
		t.Fatalf("no relations: %#v %v", models, err)
	}
	if _, err := relationModelsForExternalIDFields(ctx, nil, "base.Country", []string{"CompanyId/ExternalId"}); err == nil || !strings.Contains(err.Error(), "database session unavailable") {
		t.Fatalf("session: %v", err)
	}

	runtimeScope := newRecordReaderScope(t)
	seedExportRelationMeta(t, runtimeScope.Session().DB)
	if _, err := relationModelsForExternalIDFields(ctx, runtimeScope, "missing.Model", []string{"CompanyId/ExternalId"}); err == nil || !strings.Contains(err.Error(), "model lookup failed") {
		t.Fatalf("lookup: %v", err)
	}
	if _, err := relationModelsForExternalIDFields(ctx, runtimeScope, "base.Country", []string{"Missing/ExternalId"}); err == nil || !strings.Contains(err.Error(), "unknown relation") {
		t.Fatalf("unknown: %v", err)
	}
	if _, err := relationModelsForExternalIDFields(ctx, runtimeScope, "base.Country", []string{"Nickname/ExternalId"}); err == nil || !strings.Contains(err.Error(), "not ManyToOne") {
		t.Fatalf("not m2o: %v", err)
	}
	if _, err := relationModelsForExternalIDFields(ctx, runtimeScope, "base.Country", []string{"Broken/ExternalId"}); err == nil || !strings.Contains(err.Error(), "Broken") {
		t.Fatalf("target: %v", err)
	}
	got, err := relationModelsForExternalIDFields(ctx, runtimeScope, "base.Country", []string{"CompanyId/ExternalId", "Name"})
	if err != nil || got["CompanyId"] != "base.Company" {
		t.Fatalf("got %#v err=%v", got, err)
	}
}

func newRecordReaderScope(t *testing.T) scope.Scope {
	t.Helper()
	cfg := &config.Config{
		Db: &config.DbConfig{
			Dialect: "sqlite",
			DSN:     filepath.Join(t.TempDir(), "record-reader.db"),
		},
	}
	return defaultscope.NewDefaultScope(
		context.Background(),
		scopetest.FactoryInputFromConfig(cfg),
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)
}

func seedExportRelationMeta(t *testing.T, db *gorm.DB) {
	t.Helper()
	if err := db.AutoMigrate(&meta.Model{}, &meta.Field{}); err != nil {
		t.Fatal(err)
	}
	company := &meta.Model{Name: "Company", Application: "base", Path: "/tmp", ModelTable: "base_company"}
	country := &meta.Model{Name: "Country", Application: "base", Path: "/tmp", ModelTable: "base_country"}
	if err := db.Create(company).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(country).Error; err != nil {
		t.Fatal(err)
	}
	for _, field := range []meta.Field{
		{Name: "Name", FieldType: "varchar", ModelId: country.Id},
		{Name: "Nickname", FieldType: "varchar", ModelId: country.Id},
		{Name: "CompanyId", FieldType: "ManyToOne", RelationModel: "base.Company", ModelId: country.Id},
		{Name: "Broken", FieldType: "ManyToOne", ModelId: country.Id},
	} {
		if err := db.Create(&field).Error; err != nil {
			t.Fatal(err)
		}
	}
}

func TestFillExternalIDColumn_NilRecord(t *testing.T) {
	err := fillExternalIDColumn(context.Background(), &scriptedCaller{}, "base.Country", []map[string]any{nil})
	if err == nil || !strings.Contains(err.Error(), "is nil") {
		t.Fatalf("nil record: %v", err)
	}
}
