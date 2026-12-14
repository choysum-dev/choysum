// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"testing"
)

func TestShouldSkipTypeOnlyAlias_HashAndEmptyBase(t *testing.T) {
	t.Parallel()
	if !shouldSkipTypeOnlyAlias("types", "./pkg/foo.d.ts#fragment") {
		t.Fatal("hash suffix should still skip type-only target")
	}
	if shouldSkipTypeOnlyAlias("types", "/") {
		t.Fatal("empty base should not skip")
	}
}

func TestShouldSkipTypeOnlyAlias_EmptyPathBase(t *testing.T) {
	t.Parallel()
	if shouldSkipTypeOnlyAlias("types", "#fragment") {
		t.Fatal("fragment-only path should not skip")
	}
}

func TestShouldSkipTypeOnlyAlias_EmptyBasePath(t *testing.T) {
	t.Parallel()
	if shouldSkipTypeOnlyAlias("types", "?only=types") {
		t.Fatal("query-only should not skip")
	}
}

func TestShouldSkipTypeOnlyAlias_EmptyPathBaseHook(t *testing.T) {
	t.Parallel()
	prev := pathBaseForShouldSkipFn
	t.Cleanup(func() { pathBaseForShouldSkipFn = prev })
	pathBaseForShouldSkipFn = func(string) string { return "" }
	if shouldSkipTypeOnlyAlias("types", "any-target") {
		t.Fatal("empty base should not skip")
	}
}
