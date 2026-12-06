// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"net/url"
	"testing"
)

func TestTrimCSSWrapperClearsUnsyncableRawPath(t *testing.T) {
	got := trimCSSWrapperSuffix("https://esm.sh/pkg%2Ecss%2Ejs?x=1")
	if got != "https://esm.sh/pkg.css?x=1" {
		t.Fatalf("trimmed url = %q", got)
	}
	parsed, err := url.Parse(got)
	if err != nil {
		t.Fatalf("parse trimmed url: %v", err)
	}
	if parsed.RawPath != "" {
		t.Fatalf("raw path still set: %q", parsed.RawPath)
	}
}

func TestBareImportAssetAndDiscoverFallback(t *testing.T) {
	if !isBarePackageImportSpecifier("vue") {
		t.Fatal("bare package specifier was rejected")
	}
	if isBarePackageImportSpecifier("theme.css") {
		t.Fatal("css specifier was treated as a package")
	}
	if !isBarePackageImportSpecifier("vue") {
		t.Fatal("vue was not a bare package specifier")
	}
	if !isBarePackageImportSpecifier("@scope/pkg") {
		t.Fatal("@scope/pkg was not a bare package specifier")
	}
	if got := typeFetchDiscoverSpec("./local", ""); got != "./local" {
		t.Fatalf("discover spec = %q", got)
	}
	if got := typeFetchDiscoverSpec("theme.css", "1.0.0"); got != "theme.css@1.0.0" {
		t.Fatalf("asset discover spec = %q", got)
	}
}

func TestMergeTypeFetchTargetsDropsDuplicateBase(t *testing.T) {
	got := mergeTypeFetchTargets(
		[]typeFetchDependencyTarget{
			{name: "vue", version: "3.5.0"},
			{name: "vue", version: "3.5.0"},
		},
		[]typeFetchDependencyTarget{{name: "pinia", version: "2.1.0"}},
	)
	if len(got) != 2 || got[0].name != "vue" || got[0].version != "3.5.0" || got[1].name != "pinia" || got[1].version != "2.1.0" {
		t.Fatalf("merged = %#v", got)
	}
	// Dedup key is name@version: distinct versions of the same package are both kept.
	conflict := mergeTypeFetchTargets(
		[]typeFetchDependencyTarget{{name: "vue", version: "3.5.0"}},
		[]typeFetchDependencyTarget{{name: "vue", version: "3.4.0"}},
	)
	if len(conflict) != 2 || conflict[0].version != "3.5.0" || conflict[1].version != "3.4.0" {
		t.Fatalf("conflict merged = %#v", conflict)
	}
}

func TestBraceAndCommentGuards(t *testing.T) {
	// Escaped backtick inside the template must not close it; matching `}` is
	// not the final character, so a "return len-1" regression fails.
	src := "{`\\``} trailing"
	end := findMatchingBrace(src, 0)
	if end != 5 {
		t.Fatalf("brace end = %d, want 5", end)
	}
	if !isOnlyComments("// eof") {
		t.Fatal("line comment without newline was not comment-only")
	}
}
