// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package httpauth

import "testing"

func TestRuntimeOptionsFromScopeNilScope(t *testing.T) {
	opts := runtimeOptionsFromScope(nil)
	if opts.enabled || opts.httpAuth != nil {
		t.Fatalf("nil scope options = %#v", opts)
	}
}
