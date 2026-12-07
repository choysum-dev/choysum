// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestFindVueChildrenWithSameName_ExtendsOutsideRegistry(t *testing.T) {
	t.Parallel()
	results := []*ParserResult{
		{
			Path: "/app/orphan.vue",
			VueComponent: &meta.Component{
				Name:    "Orphan",
				Extends: "/app/missing-parent.vue",
			},
		},
		{
			Path: "/app/leaf.vue",
			VueComponent: &meta.Component{
				Name:    "Orphan",
				Extends: "/app/orphan.vue",
			},
		},
	}
	sorted := findVueChildrenWithSameName(results, "Orphan")
	if len(sorted) != 2 {
		t.Fatalf("sorted = %#v", sorted)
	}
}

func TestFindVueChildrenWithSameName_VisitedShortCircuit(t *testing.T) {
	t.Parallel()
	results := []*ParserResult{
		{Path: "/app/a.vue", VueComponent: &meta.Component{Name: "Dup"}},
		{Path: "/app/b.vue", VueComponent: &meta.Component{Name: "Dup", Extends: "/app/a.vue"}},
	}
	first := findVueChildrenWithSameName(results, "Dup")
	second := findVueChildrenWithSameName(append(results, first...), "Dup")
	if len(first) != 2 || len(second) != 2 {
		t.Fatalf("first=%#v second=%#v", first, second)
	}
}
