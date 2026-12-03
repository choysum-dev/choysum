// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

import (
	"testing"
)

func TestFormatCell_scalarAndM2O(t *testing.T) {
	tests := []struct {
		name   string
		record map[string]any
		field  string
		want   string
	}{
		{name: "string", record: map[string]any{"Name": "Alpha"}, field: "Name", want: "Alpha"},
		{name: "bool", record: map[string]any{"IsActive": true}, field: "IsActive", want: "true"},
		{name: "int", record: map[string]any{"Count": 7}, field: "Count", want: "7"},
		{name: "int64", record: map[string]any{"Count": int64(9)}, field: "Count", want: "9"},
		{name: "float", record: map[string]any{"Rate": 1.5}, field: "Rate", want: "1.5"},
		{name: "float whole", record: map[string]any{"Rate": float64(2)}, field: "Rate", want: "2"},
		{name: "nil", record: map[string]any{"Name": nil}, field: "Name", want: ""},
		{name: "slash flat", record: map[string]any{"DefaultCurrencyId/Code": "CNY"}, field: "DefaultCurrencyId/Code", want: "CNY"},
		{name: "slash nested", record: map[string]any{"DefaultCurrencyId": map[string]any{"Code": "USD"}}, field: "DefaultCurrencyId/Code", want: "USD"},
		{name: "slash multi-hop", record: map[string]any{
			"ParentId": map[string]any{"ParentId": map[string]any{"Code": "ROOT"}},
		}, field: "ParentId/ParentId/Code", want: "ROOT"},
		{name: "slash missing", record: map[string]any{}, field: "DefaultCurrencyId/Code", want: ""},
		{name: "default type", record: map[string]any{"X": struct{ V string }{V: "z"}}, field: "X", want: "{z}"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := formatCell(tc.record, tc.field); got != tc.want {
				t.Fatalf("formatCell() = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestRecordRows_empty(t *testing.T) {
	if got := recordRows(nil, []string{"Name"}); got != nil {
		t.Fatalf("recordRows(nil) = %#v", got)
	}
}

func TestSearchSelectionFields_slashPaths(t *testing.T) {
	got := searchSelectionFields([]string{"Name", "ParentId/Code", " a / b / c ", "", "  "})
	if len(got) != 3 {
		t.Fatalf("len = %d, want 3; %#v", len(got), got)
	}
	if got[0] != "Name" {
		t.Fatalf("scalar = %#v", got[0])
	}
	oneHop, ok := got[1].(map[string]any)
	if !ok {
		t.Fatalf("one-hop type = %#v", got[1])
	}
	leaf, ok := oneHop["ParentId"].([]any)
	if !ok || len(leaf) != 1 || leaf[0] != "Code" {
		t.Fatalf("one-hop = %#v", oneHop)
	}
	twoHop, ok := got[2].(map[string]any)
	if !ok {
		t.Fatalf("two-hop type = %#v", got[2])
	}
	mid, ok := twoHop["a"].([]any)
	if !ok || len(mid) != 1 {
		t.Fatalf("two-hop a = %#v", twoHop)
	}
	inner, ok := mid[0].(map[string]any)
	if !ok {
		t.Fatalf("two-hop mid = %#v", mid[0])
	}
	code, ok := inner["b"].([]any)
	if !ok || len(code) != 1 || code[0] != "c" {
		t.Fatalf("two-hop leaf = %#v", inner)
	}

	// Slash-only / whitespace segments collapse; a lone cleaned segment stays scalar.
	edge := searchSelectionFields([]string{"///", " /Code/ "})
	if len(edge) != 1 || edge[0] != "Code" {
		t.Fatalf("edge = %#v", edge)
	}
}

func TestParseSearchRecords_errors(t *testing.T) {
	if rows, err := parseSearchRecords(nil); err != nil || rows != nil {
		t.Fatalf("nil result = %#v, err = %v", rows, err)
	}
	if _, err := parseSearchRecords("bad"); err == nil {
		t.Fatal("expected type error")
	}
	if _, err := parseSearchRecords([]any{"bad"}); err == nil {
		t.Fatal("expected record type error")
	}
}
