// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package ormupsert_test

import (
	"context"
	"testing"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/import/writer/ormupsert"
)

type stubCaller struct {
	last importcaller.CallRequest
	resp any
	err  error
}

func (s *stubCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	s.last = req
	return s.resp, s.err
}

func TestCreate_ReturnsId(t *testing.T) {
	t.Parallel()
	c := &stubCaller{resp: map[string]any{"Id": "row-1"}}
	id, err := ormupsert.Create(context.Background(), c, "base.Country", map[string]any{"Code": "CN"})
	if err != nil || id != "row-1" {
		t.Fatalf("Create = %q %v", id, err)
	}
	if c.last.Method != "Create" || c.last.Model != "base.Country" {
		t.Fatalf("last call = %+v", c.last)
	}
}

func TestRecordID_Variants(t *testing.T) {
	t.Parallel()
	cases := []any{
		map[string]any{"Id": "a"},
		map[string]any{"records": []any{map[string]any{"Id": "a"}}},
		[]any{map[string]any{"id": "a"}},
	}
	for _, c := range cases {
		id, ok := ormupsert.RecordID(c)
		if !ok || id != "a" {
			t.Fatalf("RecordID(%#v) = %q %v", c, id, ok)
		}
	}
}

func TestExistsByID(t *testing.T) {
	t.Parallel()
	c := &stubCaller{resp: []any{map[string]any{"Id": "x"}}}
	ok, err := ormupsert.ExistsByID(context.Background(), c, "base.Country", "x")
	if err != nil || !ok {
		t.Fatalf("ExistsByID = %v %v", ok, err)
	}
	ok, err = ormupsert.ExistsByID(context.Background(), c, "base.Country", "")
	if err != nil || ok {
		t.Fatalf("empty id ExistsByID = %v %v", ok, err)
	}
}
