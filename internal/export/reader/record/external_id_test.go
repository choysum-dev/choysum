// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

import (
	"context"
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
