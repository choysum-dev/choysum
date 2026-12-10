// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package auth

import "testing"

func TestRuntimeOptionsFromScopeNil(t *testing.T) {
	got := runtimeOptionsFromScope(nil)
	if got.authEnabled || got.authType != "" {
		t.Fatalf("runtimeOptionsFromScope(nil) = %#v, want zero auth options", got)
	}
}
