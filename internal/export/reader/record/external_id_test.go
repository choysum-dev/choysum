// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

import (
	"context"
	"errors"
	"strings"
	"testing"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
)

type scriptedCaller struct {
	responses map[string]any
	fail      error
	calls     []importcaller.CallRequest
}

func (c *scriptedCaller) Call(ctx context.Context, req importcaller.CallRequest) (any, error) {
	c.calls = append(c.calls, req)
	if c.fail != nil {
		return nil, c.fail
	}
	key := req.Model + "." + req.Method
	if c.responses != nil {
		if v, ok := c.responses[key]; ok {
			return v, nil
		}
	}
	return nil, nil
}

func TestPrependExternalIDPath(t *testing.T) {
	got := prependExternalIDPath([]string{"Name", "ExternalId", "Code"})
	if len(got) != 3 || got[0] != ExternalIDPath || got[1] != "Name" || got[2] != "Code" {
		t.Fatalf("got %#v", got)
	}
}

func TestSearchFieldsForExport(t *testing.T) {
	got := searchFieldsForExport([]string{ExternalIDPath, "Name", "CompanyId/ExternalId"}, true)
	if len(got) != 3 || got[0] != "Name" || got[1] != "CompanyId/Id" || got[2] != "Id" {
		t.Fatalf("got %#v", got)
	}
	got = searchFieldsForExport([]string{"Id", "Name"}, false)
	if len(got) != 2 || got[0] != "Id" || got[1] != "Name" {
		t.Fatalf("normal %#v", got)
	}
}

func TestEnsureExportExternalID(t *testing.T) {
	caller := &scriptedCaller{responses: map[string]any{
		"meta.MetaModelData.EnsureImportExternalId": map[string]any{"ExternalId": "import.row-1"},
	}}
	got, err := ensureExportExternalID(context.Background(), caller, "base.Country", "row-1")
	if err != nil || got != "import.row-1" {
		t.Fatalf("got %q err=%v", got, err)
	}
	if len(caller.calls) != 1 || caller.calls[0].Method != "EnsureImportExternalId" {
		t.Fatalf("calls %#v", caller.calls)
	}
}

func TestPrependExternalIDPathSkipsBlank(t *testing.T) {
	got := prependExternalIDPath([]string{"", "  ", "Name", ExternalIDPath})
	if len(got) != 2 || got[0] != ExternalIDPath || got[1] != "Name" {
		t.Fatalf("got %#v", got)
	}
}

func TestSearchFieldsForExportEdges(t *testing.T) {
	got := searchFieldsForExport([]string{"", "  Name  ", "Name", "Id", "Parent/Child/ExternalId"}, true)
	if len(got) != 3 || got[0] != "Name" || got[1] != "Id" || got[2] != "Parent/Child/Id" {
		t.Fatalf("with id %#v", got)
	}
	got = searchFieldsForExport(nil, true)
	if len(got) != 1 || got[0] != "Id" {
		t.Fatalf("only id %#v", got)
	}
	got = searchFieldsForExport([]string{"  ", "Code"}, false)
	if len(got) != 1 || got[0] != "Code" {
		t.Fatalf("no id inject %#v", got)
	}
}

func TestEnsureExportExternalIDBranches(t *testing.T) {
	if _, err := ensureExportExternalID(context.Background(), &scriptedCaller{}, "base.Country", "  "); err == nil {
		t.Fatal("expected missing id")
	}
	if _, err := ensureExportExternalID(context.Background(), nil, "base.Country", "row-1"); err == nil || !strings.Contains(err.Error(), "import caller is required") {
		t.Fatalf("nil caller: %v", err)
	}

	caller := &scriptedCaller{fail: errors.New("dial down")}
	if _, err := ensureExportExternalID(context.Background(), caller, "base.Country", "row-1"); err == nil || !strings.Contains(err.Error(), "dial down") {
		t.Fatalf("call err = %v", err)
	}

	caller = &scriptedCaller{responses: map[string]any{
		"meta.MetaModelData.EnsureImportExternalId": "  import.row-2  ",
	}}
	got, err := ensureExportExternalID(context.Background(), caller, "base.Country", "row-2")
	if err != nil || got != "import.row-2" {
		t.Fatalf("string got %q err=%v", got, err)
	}

	for _, raw := range []any{"  ", map[string]any{"ExternalId": "  "}, map[string]any{}, 7} {
		caller = &scriptedCaller{responses: map[string]any{
			"meta.MetaModelData.EnsureImportExternalId": raw,
		}}
		if _, err := ensureExportExternalID(context.Background(), caller, "base.Country", "row-3"); err == nil || !strings.Contains(err.Error(), "empty key") {
			t.Fatalf("raw %#v err=%v", raw, err)
		}
	}
}

func TestFillRelatedExternalIDCells(t *testing.T) {
	ctx := context.Background()
	records := []map[string]any{{"Name": "A"}}
	if err := fillRelatedExternalIDCells(ctx, &scriptedCaller{}, records, []string{"Name", "", "/ExternalId", "A/B/ExternalId"}, nil); err != nil {
		t.Fatalf("skips: %v", err)
	}

	err := fillRelatedExternalIDCells(ctx, &scriptedCaller{}, records, []string{"CompanyId/ExternalId"}, map[string]string{})
	if err == nil || !strings.Contains(err.Error(), "unknown relation model") {
		t.Fatalf("unknown model: %v", err)
	}

	blankFK := []map[string]any{
		{},
		nil,
		{"CompanyId": nil},
		{"CompanyId": map[string]any{"Name": "no-id"}},
		{"CompanyId": "  "},
	}
	if err := fillRelatedExternalIDCells(ctx, &scriptedCaller{fail: errors.New("should not dial")}, blankFK, []string{"CompanyId/ExternalId"}, map[string]string{"CompanyId": "base.Company"}); err != nil {
		t.Fatalf("blank fk: %v", err)
	}

	caller := &scriptedCaller{fail: errors.New("rel down")}
	err = fillRelatedExternalIDCells(ctx, caller, []map[string]any{{"CompanyId": map[string]any{"Id": "co-1"}}}, []string{"CompanyId/ExternalId"}, map[string]string{"CompanyId": "base.Company"})
	if err == nil || !strings.Contains(err.Error(), "row 0") || !strings.Contains(err.Error(), "rel down") {
		t.Fatalf("ensure wrap: %v", err)
	}

	caller = &scriptedCaller{responses: map[string]any{
		"meta.MetaModelData.EnsureImportExternalId": "import.co",
	}}
	filled := []map[string]any{
		{"CompanyId/Id": "co-flat"},
		{"CompanyId/Id": "co-nil", "CompanyId": nil},
		{"CompanyId": map[string]any{"Id": "co-map", "Name": "Main"}},
		{"CompanyId": "co-scalar"},
	}
	if err := fillRelatedExternalIDCells(ctx, caller, filled, []string{"Name", "CompanyId/ExternalId"}, map[string]string{"CompanyId": "base.Company"}); err != nil {
		t.Fatalf("fill: %v", err)
	}
	want := []map[string]any{
		{"ExternalId": "import.co"},
		{"ExternalId": "import.co"},
		{"Id": "co-map", "Name": "Main", "ExternalId": "import.co"},
		{"Id": "co-scalar", "ExternalId": "import.co"},
	}
	for i, rec := range filled {
		got, _ := rec["CompanyId"].(map[string]any)
		for k, v := range want[i] {
			if got[k] != v {
				t.Fatalf("row %d CompanyId = %#v, want key %s=%v", i, got, k, v)
			}
		}
	}
}
