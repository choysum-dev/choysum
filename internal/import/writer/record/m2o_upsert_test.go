// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record_test

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/import/plan"
	recordplan "github.com/choysum-dev/choysum/internal/import/plan/record"
	recordwriter "github.com/choysum-dev/choysum/internal/import/writer/record"
	importpkg "github.com/choysum-dev/choysum/pkg/import"
)

func TestResolveM2O_Validation(t *testing.T) {
	runtimeScope := newCountryImportScope(t)
	db := runtimeScope.Session().DB
	caller := &scriptedCaller{responses: map[string]any{
		"base.Currency.Search": []any{map[string]any{"Id": "cur-1"}},
	}}
	unit := recordplan.Unit{Index: 1, Model: "base.Country"}

	if _, err := recordwriter.ResolveM2O(context.Background(), db, caller, unit, "DefaultCurrencyId", "CNY"); err == nil {
		t.Fatal("expected invalid path")
	}
	if _, err := recordwriter.ResolveM2O(context.Background(), db, caller, unit, "Name/Code", "CNY"); err == nil {
		t.Fatal("expected non-M2O field error")
	}
	if _, err := recordwriter.ResolveM2O(context.Background(), db, caller, unit, "DefaultCurrencyId/Bogus", "CNY"); err == nil {
		t.Fatal("expected unknown lookup field")
	}
	if _, err := recordwriter.ResolveM2O(context.Background(), db, caller, unit, "DefaultCurrencyId/id", "x"); err == nil {
		t.Fatal("expected lowercase id lookup rejected")
	}
	id, err := recordwriter.ResolveM2O(context.Background(), db, caller, unit, "DefaultCurrencyId/Id", "x")
	if err != nil || id != "cur-1" {
		t.Fatalf("Id lookup: %q %v", id, err)
	}
	caller.responses["base.Currency.Search"] = []any{}
	if _, err := recordwriter.ResolveM2O(context.Background(), db, caller, unit, "DefaultCurrencyId/Code", "NOPE"); err == nil {
		t.Fatal("expected not found")
	}
	caller.fail = errors.New("unique constraint")
	_, err = recordwriter.ResolveM2O(context.Background(), db, caller, unit, "DefaultCurrencyId/Code", "CNY")
	imp, ok := importpkg.AsError(err)
	if !ok || imp.Code != importpkg.CodeDuplicateKey {
		t.Fatalf("error = %v", err)
	}

	caller.fail = nil
	caller.responses["base.Currency.Search"] = []any{
		map[string]any{"Id": "cur-1"},
		map[string]any{"Id": "cur-2"},
	}
	_, err = recordwriter.ResolveM2O(context.Background(), db, caller, unit, "DefaultCurrencyId/Code", "CNY")
	imp, ok = importpkg.AsError(err)
	if !ok || imp.Code != importpkg.CodeConstraint {
		t.Fatalf("ambiguous error = %v", err)
	}

	caller.responses["meta.MetaModelData.Search"] = []any{
		map[string]any{"ResId": "cur-1", "Application": "base", "ModelName": "Currency"},
	}
	id, err = recordwriter.ResolveM2O(context.Background(), db, caller, unit, "DefaultCurrencyId/ExternalId", "import.cur-1")
	if err != nil || id != "cur-1" {
		t.Fatalf("ExternalId lookup: %q %v", id, err)
	}
}

func TestUpsertRecord_ErrorPaths(t *testing.T) {
	runtimeScope := newCountryImportScope(t)
	unit := recordplan.Unit{
		Index:  1,
		Model:  "base.Country",
		Values: map[string]string{"Name": "X", "Code": "EP1", "IsActive": "true", "ZipRequired": "true", "StateRequired": "false"},
	}
	if err := recordwriter.UpsertRecord(context.Background(), runtimeScope, unit); err == nil {
		t.Fatal("expected missing import caller")
	}

	ctx := importcaller.ContextWithCaller(context.Background(), &scriptedCaller{})
	if err := recordwriter.UpsertRecord(ctx, nil, unit); err == nil {
		t.Fatal("expected missing scope")
	}

	unit.Values = map[string]string{}
	if err := recordwriter.UpsertRecord(ctx, runtimeScope, unit); err == nil {
		t.Fatal("expected empty values")
	}

	unit.Values = map[string]string{"Name": "X", "Code": "EP1", "IsActive": "maybe"}
	if err := recordwriter.UpsertRecord(ctx, runtimeScope, unit); err == nil {
		t.Fatal("expected invalid bool")
	}

	unit.ExternalID = "bad."
	unit.Values = map[string]string{"Name": "X", "Code": "EP1", "IsActive": "true", "ZipRequired": "1", "StateRequired": "0"}
	if err := recordwriter.UpsertRecord(ctx, runtimeScope, unit); err == nil {
		t.Fatal("expected invalid external id")
	}

	unit.ExternalID = ""
	unit.Values = map[string]string{"Name": "X", "Partner.Name": "Y", "Code": "EP1", "IsActive": "true", "ZipRequired": "true", "StateRequired": "false"}
	if err := recordwriter.UpsertRecord(ctx, runtimeScope, unit); err == nil {
		t.Fatal("expected O2M unsupported")
	}

	unit.Values = map[string]string{"Name": "X", "Code": "EP1", "IsActive": "true", "ZipRequired": "true", "StateRequired": "false", "": "x"}
	caller := &scriptedCaller{responses: map[string]any{
		"base.Country.Search": []any{},
		"base.Country.Create": map[string]any{"Id": "n1"},
	}}
	ctx = importcaller.ContextWithCaller(context.Background(), caller)
	if err := recordwriter.UpsertRecord(ctx, runtimeScope, unit); err != nil {
		t.Fatalf("empty field path skip: %v", err)
	}
}

func TestWriter_UnknownModel(t *testing.T) {
	runtimeScope := newCountryImportScope(t)
	ctx := importcaller.ContextWithCaller(context.Background(), &scriptedCaller{})
	err := recordwriter.Writer{}.Write(ctx, runtimeScope, []plan.Unit{recordplan.Unit{
		Index:  1,
		Model:  "base.Partner",
		Values: map[string]string{"Name": "X"},
	}})
	if err == nil {
		t.Fatal("expected unknown model")
	}
}

func TestWithImportFileContext_AllBranches(t *testing.T) {
	if recordwriter.WithImportFileContext(nil) != nil {
		t.Fatal("nil scope")
	}
	runtimeScope := newExternalIDTestScope(t)
	marked := recordwriter.WithImportFileContext(runtimeScope)
	if !recordwriter.ImportFileFromContext(marked.Context()) {
		t.Fatal("expected import file marker")
	}
	again := recordwriter.WithImportFileContext(marked)
	if again != marked {
		t.Fatal("expected idempotent WithImportFileContext")
	}
}

func TestResolveM2O_ExternalIDBranches(t *testing.T) {
	runtimeScope := newCountryImportScope(t)
	db := runtimeScope.Session().DB
	unit := recordplan.Unit{Index: 3, Model: "base.Country"}
	path := "DefaultCurrencyId/ExternalId"
	ctx := context.Background()

	caller := &scriptedCaller{responses: map[string]any{}}
	if _, err := recordwriter.ResolveM2O(ctx, db, caller, unit, path, "  "); err == nil {
		t.Fatal("expected empty ExternalId")
	}
	if _, err := recordwriter.ResolveM2O(ctx, db, caller, unit, path, "mod."); err == nil {
		t.Fatal("expected invalid ExternalId")
	}

	caller.fail = errors.New("search down")
	if _, err := recordwriter.ResolveM2O(ctx, db, caller, unit, path, "import.cur-1"); err == nil || !strings.Contains(err.Error(), "search down") {
		t.Fatalf("search err = %v", err)
	}
	caller.fail = nil

	caller.responses["meta.MetaModelData.Search"] = "nope"
	if _, err := recordwriter.ResolveM2O(ctx, db, caller, unit, path, "import.cur-1"); err == nil {
		t.Fatal("expected not found for non-slice")
	}
	caller.responses["meta.MetaModelData.Search"] = []map[string]any{}
	if _, err := recordwriter.ResolveM2O(ctx, db, caller, unit, path, "import.cur-1"); err == nil {
		t.Fatal("expected not found for empty slice")
	}

	caller.responses["meta.MetaModelData.Search"] = []map[string]any{
		{"ResId": "a", "Application": "base", "ModelName": "Currency"},
		{"ResId": "b", "Application": "base", "ModelName": "Currency"},
	}
	_, err := recordwriter.ResolveM2O(ctx, db, caller, unit, path, "import.cur-1")
	imp, ok := importpkg.AsError(err)
	if !ok || imp.Code != importpkg.CodeConstraint {
		t.Fatalf("ambiguous = %v", err)
	}

	caller.responses["meta.MetaModelData.Search"] = []map[string]any{{
		"ResId": "cur-1", "Application": "partner", "ModelName": "Partner",
	}}
	_, err = recordwriter.ResolveM2O(ctx, db, caller, unit, path, "import.cur-1")
	imp, ok = importpkg.AsError(err)
	if !ok || imp.Code != importpkg.CodeInvalidFormat {
		t.Fatalf("model mismatch = %v", err)
	}

	caller.responses["meta.MetaModelData.Search"] = []map[string]any{{
		"ResId": "cur-1", "Application": "", "ModelName": "Currency",
	}}
	_, err = recordwriter.ResolveM2O(ctx, db, caller, unit, path, "import.cur-1")
	imp, ok = importpkg.AsError(err)
	if !ok || imp.Code != importpkg.CodeExternalIDNotFound {
		t.Fatalf("empty Application = %v", err)
	}

	for _, resID := range []any{"", nil} {
		caller.responses["meta.MetaModelData.Search"] = []any{map[string]any{
			"ResId": resID, "Application": "base", "ModelName": "Currency",
		}}
		_, err = recordwriter.ResolveM2O(ctx, db, caller, unit, path, "import.cur-1")
		imp, ok = importpkg.AsError(err)
		if !ok || imp.Code != importpkg.CodeExternalIDNotFound {
			t.Fatalf("empty ResId %#v = %v", resID, err)
		}
	}

	caller.responses["meta.MetaModelData.Search"] = []map[string]any{{
		"ResId": "cur-9", "Application": "base", "ModelName": "Currency",
	}}
	id, err := recordwriter.ResolveM2O(ctx, db, caller, unit, path, "  import.cur-9  ")
	if err != nil || id != "cur-9" {
		t.Fatalf("[]map ExternalId = %q %v", id, err)
	}
}

func TestResolveM2O_SearchResultShapes(t *testing.T) {
	runtimeScope := newCountryImportScope(t)
	db := runtimeScope.Session().DB
	unit := recordplan.Unit{Index: 4, Model: "base.Country"}
	ctx := context.Background()
	caller := &scriptedCaller{responses: map[string]any{
		"base.Currency.Search": []map[string]any{{"Id": "cur-map"}, {"Name": "skip"}},
	}}
	id, err := recordwriter.ResolveM2O(ctx, db, caller, unit, "DefaultCurrencyId/Id", "x")
	if err != nil || id != "cur-map" {
		t.Fatalf("map slice id = %q %v", id, err)
	}

	caller.responses["base.Currency.Search"] = 7
	if _, err := recordwriter.ResolveM2O(ctx, db, caller, unit, "DefaultCurrencyId/Code", "CNY"); err == nil {
		t.Fatal("expected not found for unexpected search type")
	}
}

type scriptedCaller struct {
	responses map[string]any
	fail      error
	calls     []string
}

func (c *scriptedCaller) Call(ctx context.Context, req importcaller.CallRequest) (any, error) {
	key := req.Model + "." + req.Method
	c.calls = append(c.calls, key)
	if c.fail != nil {
		return nil, c.fail
	}
	if c.responses == nil {
		return nil, fmt.Errorf("no response for %s", key)
	}
	v, ok := c.responses[key]
	if !ok {
		return nil, fmt.Errorf("unsupported %s", key)
	}
	return v, nil
}
