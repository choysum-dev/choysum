// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package registry

import "testing"

func TestRuntimeOptionsFromScopeNil(t *testing.T) {
	got := runtimeOptionsFromScope(nil)
	if got.serverRegister != "" {
		t.Fatalf("runtimeOptionsFromScope(nil) = %#v, want empty register", got)
	}
}