// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

import (
	"reflect"
	"testing"
)

func TestSplitExportPath(t *testing.T) {
	t.Parallel()
	if got := splitExportPath(""); got != nil {
		t.Fatalf("empty: got %v", got)
	}
	if got := splitExportPath("  A/B / C  "); !reflect.DeepEqual(got, []string{"A", "B", "C"}) {
		t.Fatalf("trim/split: got %v", got)
	}
}

func TestSearchSelectionFieldsMergesRelationLeaves(t *testing.T) {
	t.Parallel()
	got := searchSelectionFields([]string{
		"Name",
		"CompanyId/Code",
		"CompanyId/DisplayName",
		"CompanyId",
	})
	want := []any{
		"Name",
		"CompanyId",
		map[string]any{
			"CompanyId": []any{"Id", "Code", "DisplayName"},
		},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("merged selection:\n got %#v\nwant %#v", got, want)
	}
}

func TestSearchSelectionFieldsDedupesScalars(t *testing.T) {
	t.Parallel()
	got := searchSelectionFields([]string{"Name", "Name", "  "})
	want := []any{"Name"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("dedupe: got %#v want %#v", got, want)
	}
}

func TestSelectionNodeAddScalarDedupes(t *testing.T) {
	t.Parallel()
	n := newSelectionNode()
	n.addScalar("Id")
	n.addScalar("Id")
	n.addScalar("Name")
	if len(n.scalars) != 2 {
		t.Fatalf("expected 2 scalars, got %v", n.scalars)
	}
}

func TestSelectionNodeAddPathEmptyPartsNoop(t *testing.T) {
	t.Parallel()
	n := newSelectionNode()
	n.addPath(nil)
	n.addPath([]string{})
	if len(n.scalars) != 0 {
		t.Fatalf("expected no scalars, got %v", n.scalars)
	}
}