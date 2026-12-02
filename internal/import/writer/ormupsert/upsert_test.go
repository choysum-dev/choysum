// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package ormupsert_test

import (
	"context"
	"errors"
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

func TestCreateMany_ReturnsOrderedIds(t *testing.T) {
	t.Parallel()
	c := &stubCaller{resp: []any{
		map[string]any{"Id": "a"},
		map[string]any{"Id": "b"},
	}}
	ids, err := ormupsert.CreateMany(context.Background(), c, "base.Country", []map[string]any{
		{"Code": "CN"},
		{"Code": "US"},
	})
	if err != nil {
		t.Fatalf("CreateMany: %v", err)
	}
	if len(ids) != 2 || ids[0] != "a" || ids[1] != "b" {
		t.Fatalf("ids=%#v", ids)
	}
	if c.last.Method != "CreateMany" || c.last.Model != "base.Country" {
		t.Fatalf("last=%+v", c.last)
	}
	rows, _ := c.last.Args[0].([]map[string]any)
	if len(rows) != 2 {
		t.Fatalf("args rows=%#v", c.last.Args)
	}
}

func TestCreateMany_ErrorBranches(t *testing.T) {
	t.Parallel()
	if _, err := ormupsert.CreateMany(context.Background(), nil, "base.Country", nil); err == nil {
		t.Fatal("nil caller")
	}
	if _, err := ormupsert.CreateMany(context.Background(), &stubCaller{}, " ", nil); err == nil {
		t.Fatal("empty model")
	}
	ids, err := ormupsert.CreateMany(context.Background(), &stubCaller{}, "base.Country", nil)
	if err != nil || ids != nil {
		t.Fatalf("empty vals: %v %#v", err, ids)
	}
	c := &stubCaller{err: errors.New("boom")}
	if _, err := ormupsert.CreateMany(context.Background(), c, "base.Country", []map[string]any{{}}); err == nil {
		t.Fatal("want call error")
	}
	c = &stubCaller{resp: []any{map[string]any{"Id": "only-one"}}}
	if _, err := ormupsert.CreateMany(context.Background(), c, "base.Country", []map[string]any{{}, {}}); err == nil {
		t.Fatal("want length mismatch")
	}
	c = &stubCaller{resp: []any{map[string]any{"Name": "x"}, map[string]any{"Id": "b"}}}
	if _, err := ormupsert.CreateMany(context.Background(), c, "base.Country", []map[string]any{{}, {}}); err == nil {
		t.Fatal("want missing Id")
	}
}

func TestCreate_ErrorBranches(t *testing.T) {
	t.Parallel()
	if _, err := ormupsert.Create(context.Background(), nil, "base.Country", nil); err == nil {
		t.Fatal("nil caller")
	}
	if _, err := ormupsert.Create(context.Background(), &stubCaller{}, "  ", nil); err == nil {
		t.Fatal("empty model")
	}
	c := &stubCaller{err: errors.New("boom")}
	if _, err := ormupsert.Create(context.Background(), c, "base.Country", nil); err == nil {
		t.Fatal("want call error")
	}
	c = &stubCaller{resp: map[string]any{"Name": "x"}}
	if _, err := ormupsert.Create(context.Background(), c, "base.Country", nil); err == nil {
		t.Fatal("want missing Id error")
	}
}

func TestUpdateById(t *testing.T) {
	t.Parallel()
	c := &stubCaller{resp: map[string]any{"Id": "row-1"}}
	if err := ormupsert.UpdateById(context.Background(), c, "base.Country", "row-1", map[string]any{"Code": "US"}); err != nil {
		t.Fatalf("UpdateById: %v", err)
	}
	if c.last.Method != "UpdateById" {
		t.Fatalf("method=%q", c.last.Method)
	}
	if err := ormupsert.UpdateById(context.Background(), nil, "base.Country", "row-1", nil); err == nil {
		t.Fatal("nil caller")
	}
	if err := ormupsert.UpdateById(context.Background(), c, "", "row-1", nil); err == nil {
		t.Fatal("empty model")
	}
	if err := ormupsert.UpdateById(context.Background(), c, "base.Country", " ", nil); err == nil {
		t.Fatal("empty id")
	}
	c.err = errors.New("update boom")
	if err := ormupsert.UpdateById(context.Background(), c, "base.Country", "row-1", nil); err == nil {
		t.Fatal("want call error")
	}
}

func TestRecordID_Variants(t *testing.T) {
	t.Parallel()
	cases := []any{
		map[string]any{"Id": "a"},
		map[string]any{"id": "a"},
		map[string]any{"records": []any{map[string]any{"Id": "a"}}},
		map[string]any{"Records": []any{map[string]any{"Id": "a"}}},
		[]any{map[string]any{"id": "a"}},
	}
	for _, c := range cases {
		id, ok := ormupsert.RecordID(c)
		if !ok || id != "a" {
			t.Fatalf("RecordID(%#v) = %q %v", c, id, ok)
		}
	}
	if id, ok := ormupsert.RecordID(nil); ok || id != "" {
		t.Fatalf("nil RecordID = %q %v", id, ok)
	}
	if id, ok := ormupsert.RecordID([]any{}); ok || id != "" {
		t.Fatalf("empty slice RecordID = %q %v", id, ok)
	}
	if id, ok := ormupsert.RecordID(map[string]any{"records": []any{}}); ok || id != "" {
		t.Fatalf("empty records RecordID = %q %v", id, ok)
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
	c.err = errors.New("search boom")
	if _, err := ormupsert.ExistsByID(context.Background(), c, "base.Country", "x"); err == nil {
		t.Fatal("want search error")
	}
}

func TestRecordIDs_zeroWantLen(t *testing.T) {
	t.Parallel()
	ids, err := ormupsert.RecordIDs([]any{map[string]any{"Id": "x"}}, 0)
	if err != nil || ids != nil {
		t.Fatalf("want nil,nil got %#v %v", ids, err)
	}
}

func TestRecordIDs_mapAndSliceShapes(t *testing.T) {
	t.Parallel()
	for name, resp := range map[string]any{
		"records": map[string]any{"records": []any{map[string]any{"Id": "a"}, map[string]any{"Id": "b"}}},
		"Records": map[string]any{"Records": []any{map[string]any{"id": "a"}, map[string]any{"id": "b"}}},
		"Id map":  map[string]any{"Id": "solo"},
		"id map":  map[string]any{"id": "solo"},
	} {
		resp := resp
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			want := 2
			if name == "Id map" || name == "id map" {
				want = 1
			}
			ids, err := ormupsert.RecordIDs(resp, want)
			if err != nil {
				t.Fatalf("RecordIDs: %v", err)
			}
			if len(ids) != want {
				t.Fatalf("ids=%#v", ids)
			}
		})
	}
	if _, err := ormupsert.RecordIDs(map[string]any{"Name": "x"}, 1); err == nil {
		t.Fatal("empty recordRows should fail RecordIDs")
	}
}

func TestCreateMany_recordsMapShape(t *testing.T) {
	t.Parallel()
	c := &stubCaller{resp: map[string]any{
		"records": []any{
			map[string]any{"Id": "r1"},
			map[string]any{"Id": "r2"},
		},
	}}
	ids, err := ormupsert.CreateMany(context.Background(), c, "base.Country", []map[string]any{{}, {}})
	if err != nil || len(ids) != 2 || ids[0] != "r1" {
		t.Fatalf("ids=%#v err=%v", ids, err)
	}
}

func TestSearchID(t *testing.T) {
	t.Parallel()
	c := &stubCaller{resp: map[string]any{"records": []any{map[string]any{"Id": "z"}}}}
	id, err := ormupsert.SearchID(context.Background(), c, "base.Country", map[string]any{"Code": "CN"})
	if err != nil || id != "z" {
		t.Fatalf("SearchID = %q %v", id, err)
	}
	if _, err := ormupsert.SearchID(context.Background(), nil, "base.Country", nil); err == nil {
		t.Fatal("nil caller")
	}
	if _, err := ormupsert.SearchID(context.Background(), c, " ", nil); err == nil {
		t.Fatal("empty model")
	}
	c.err = errors.New("search fail")
	if _, err := ormupsert.SearchID(context.Background(), c, "base.Country", nil); err == nil {
		t.Fatal("want call error")
	}
}
