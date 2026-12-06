// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import "testing"

func TestTrimCSSWrapperClearsUnsyncableRawPath(t *testing.T) {
	got := trimCSSWrapperSuffix("https://esm.sh/pkg%2Ecss%2Ejs?x=1")
	if got != "https://esm.sh/pkg.css?x=1" {
		t.Fatalf("trimmed url = %q", got)
	}
}

func TestBareImportAssetAndDiscoverFallback(t *testing.T) {
	if isBarePackageImportSpecifier("theme.css") {
		t.Fatal("css specifier was treated as a package")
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
}

func TestBraceAndCommentGuards(t *testing.T) {
	src := "{`\\``}"
	end := findMatchingBrace(src, 0)
	if end != len(src)-1 {
		t.Fatalf("brace end = %d, want %d", end, len(src)-1)
	}
	if !isOnlyComments("// eof") {
		t.Fatal("line comment without newline was not comment-only")
	}
}
