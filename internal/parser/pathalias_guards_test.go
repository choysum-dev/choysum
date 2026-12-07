// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import "testing"

func TestShouldSkipTypeOnlyAlias_QueryOnlyTarget(t *testing.T) {
	t.Parallel()
	if shouldSkipTypeOnlyAlias("vue", "?only=query") {
		t.Fatal("query-only target should not be skipped as type-only")
	}
	if !shouldSkipTypeOnlyAlias("types", "./pkg/foo.d.mts.extra") {
		t.Fatal("expected .d.mts. infix to be skipped")
	}
}
