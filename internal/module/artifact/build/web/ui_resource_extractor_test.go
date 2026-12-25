// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webmodulebuilder

import "testing"

func TestUiPathSegmentsAndMenuRouteMatchers(t *testing.T) {
	t.Parallel()

	if got := uiPathSegments(""); got != nil {
		t.Fatalf("empty path segments = %#v", got)
	}
	if got := uiPathSegments("/"); got != nil {
		t.Fatalf("root path segments = %#v", got)
	}
	if got := uiPathSegments("auth/users"); len(got) != 2 || got[0] != "auth" || got[1] != "users" {
		t.Fatalf("normalized segments = %#v", got)
	}

	if routePathHasMenuPrefix("", "/auth") || routePathHasMenuPrefix("/", "/auth") || routePathHasMenuPrefix("/auth", "") {
		t.Fatal("empty or root menu/route must not match prefix")
	}
	if !routePathHasMenuPrefix("/auth", "/auth/users") || routePathHasMenuPrefix("/auth/users", "/auth") {
		t.Fatal("prefix matcher true/false cases")
	}
	if !routePathBelongsToMenu("/auth", "/auth") || !routePathBelongsToMenu("/auth", "/auth/users") {
		t.Fatal("exact or child route path should belong to the menu")
	}

	if routePathBelongsToMenu("", "/auth") || routePathBelongsToMenu("/", "/auth") || routePathBelongsToMenu("/auth", "") {
		t.Fatal("empty or root menu/route must not belong")
	}
	if routePathBelongsToMenu("/auth/users/admin", "/auth/users") {
		t.Fatal("shorter route must not belong to a deeper menu")
	}
	if !routePathBelongsToMenu("/auth/users/:id", "/auth/users/42") {
		t.Fatal("param menu segment should match a concrete route segment")
	}
	if routePathBelongsToMenu("/auth/users", "/crm/users") {
		t.Fatal("mismatched first segment must not belong")
	}
}
