// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later
//

package extract

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLoadPathAliasFromModulesTsconfig_MissingFile(t *testing.T) {
	t.Parallel()
	got, err := LoadPathAliasFromModulesTsconfig(t.TempDir())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(got) != 0 {
		t.Fatalf("expected empty map, got %#v", got)
	}
}

func TestLoadPathAliasFromModulesTsconfig_ValidTsconfig(t *testing.T) {
	root := t.TempDir()
	tsconfig := `{
  "compilerOptions": {
    "baseUrl": ".",
    "paths": {
      "@demo/*": ["web/*"]
    }
  }
}`
	if err := os.WriteFile(filepath.Join(root, "tsconfig.json"), []byte(tsconfig), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := LoadPathAliasFromModulesTsconfig(root)
	if err != nil {
		t.Fatalf("LoadPathAliasFromModulesTsconfig: %v", err)
	}
	target, ok := got["@demo/*"]
	if !ok || !strings.HasSuffix(filepath.ToSlash(target), "/web/*") {
		t.Fatalf("alias map = %#v, want @demo/* ending with /web/*", got)
	}
}

func TestCollectTemplateRegex_SkipsNonLiteralMustache(t *testing.T) {
	opts := CollectOptions{RelPath: "web/a.vue", ModuleName: "demo"}
	template := `<template><span>{{ count }}</span><span>{{ _t(count) }}</span><span>{{ _t('literal') }}</span></template>`
	terms, issues := CollectTemplateRegex(opts, template)
	for _, term := range terms {
		if term.Src == "count" {
			t.Fatalf("dynamic expression should not become a term: %+v", term)
		}
	}
	if len(issues) == 0 {
		t.Fatal("expected non-literal issue for _t(count)")
	}
	if len(terms) != 1 || terms[0].Src != "literal" {
		t.Fatalf("terms=%#v issues=%#v", terms, issues)
	}
}

func TestCollectVue_MalformedSFC(t *testing.T) {
	opts := CollectOptions{RelPath: "web/broken.vue", ModuleName: "demo"}
	terms, issues := CollectVue(opts, "not a vue file")
	if len(terms) != 0 {
		t.Fatalf("expected no terms from malformed SFC, got %#v", terms)
	}
	if len(issues) == 0 {
		t.Fatal("expected extract issue for malformed vue")
	}
}

func TestWritePotSortedAndUniqueReferences(t *testing.T) {
	var buf strings.Builder
	entries := []PotEntry{
		{Msgctxt: "b@x", Msgid: "Beta", Kind: "literal", References: []string{"z.ts:1", "a.ts:2", "a.ts:2", " "}},
		{Msgctxt: "a@x", Msgid: "Alpha", Kind: "literal"},
	}
	if err := WritePot(&buf, "demo", entries); err != nil {
		t.Fatalf("WritePot: %v", err)
	}
	out := buf.String()
	idxA := strings.Index(out, "msgctxt \"a@x\"")
	idxB := strings.Index(out, "msgctxt \"b@x\"")
	if idxA < 0 || idxB < 0 || idxA > idxB {
		t.Fatalf("entries not sorted a@x before b@x:\n%s", out)
	}
	if strings.Count(out, "#: a.ts:2") != 1 {
		t.Fatalf("duplicate references not uniqueSorted:\n%s", out)
	}
	if strings.Index(out, "#: a.ts:2") > strings.Index(out, "#: z.ts:1") {
		t.Fatalf("references not sorted:\n%s", out)
	}
	if strings.Contains(out, "#:  \n") || strings.Contains(out, "#: \n") {
		t.Fatalf("blank reference should be dropped:\n%s", out)
	}
}