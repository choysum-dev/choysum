// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package dataloader

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestSplitModel_Guards(t *testing.T) {
	t.Parallel()
	if _, _, err := splitModel("Partner"); err == nil {
		t.Fatal("expected error for short name")
	}
	if _, _, err := splitModel(".Partner"); err == nil {
		t.Fatal("expected error for empty app")
	}
	if _, _, err := splitModel("base."); err == nil {
		t.Fatal("expected error for empty model")
	}
	app, name, err := splitModel("base.Partner")
	if err != nil || app != "base" || name != "Partner" {
		t.Fatalf("splitModel = %q %q %v", app, name, err)
	}
}

func TestRefNotFoundMessage(t *testing.T) {
	t.Parallel()
	if got := refNotFoundMessage("auth", ""); got != "ref not found" {
		t.Fatalf("empty ref = %q", got)
	}
	if got := refNotFoundMessage("auth", "bad"); !strings.Contains(got, "ref not found") {
		t.Fatalf("invalid ref = %q", got)
	}
	got := refNotFoundMessage("auth", "base.company_main")
	if !strings.Contains(got, "missing dependency") || !strings.Contains(got, "base") {
		t.Fatalf("cross-module hint = %q", got)
	}
	if got := refNotFoundMessage("base", "base.company_main"); got != "ref not found" {
		t.Fatalf("same-module = %q", got)
	}
}

func TestRecordModelFull(t *testing.T) {
	t.Parallel()
	if got := recordModelFull(record{Application: "base", Model: "Partner"}, nil); got != "base.Partner" {
		t.Fatalf("from record = %q", got)
	}
	model := &meta.Model{Application: "auth", Name: "User"}
	if got := recordModelFull(record{}, model); got != "auth.User" {
		t.Fatalf("from model = %q", got)
	}
	if got := recordModelFull(record{Model: "OnlyName"}, nil); got != "OnlyName" {
		t.Fatalf("name only = %q", got)
	}
}

func TestParseRefQuerySpec_Shapes(t *testing.T) {
	t.Parallel()
	if _, ok, err := parseRefQuerySpec("plain"); ok || err != nil {
		t.Fatalf("non-map must be ignored: ok=%v err=%v", ok, err)
	}
	if _, ok, err := parseRefQuerySpec(map[string]any{"ref": 1}); !ok || err == nil {
		t.Fatal("non-string ref must error")
	}
	if _, ok, err := parseRefQuerySpec(map[string]any{"ref": "  "}); !ok || err == nil {
		t.Fatal("empty ref must error")
	}
	spec, ok, err := parseRefQuerySpec(map[string]any{"ref": "base.company_main"})
	if err != nil || !ok || spec.Ref != "base.company_main" {
		t.Fatalf("ref shape = %#v ok=%v err=%v", spec, ok, err)
	}
}
