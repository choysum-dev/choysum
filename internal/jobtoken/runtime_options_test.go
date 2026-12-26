// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import "testing"

func TestRuntimeOptionsFromScopeNil(t *testing.T) {
	opts := runtimeOptionsFromScope(nil)
	if opts.authConfigured {
		t.Fatal("nil scope must not mark auth as configured")
	}
}
