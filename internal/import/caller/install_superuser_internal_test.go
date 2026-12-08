// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package caller

import "testing"

func TestPeekContextUserID_nilContext(t *testing.T) {
	if got := peekContextUserID(nil); got != "" {
		t.Fatalf("nil rpcCtx: %q", got)
	}
	if got := peekContextUserID(map[string]any{}); got != "" {
		t.Fatalf("empty map: %q", got)
	}
	if got := peekContextUserID(map[string]any{"identity": "nope"}); got != "" {
		t.Fatalf("non-map identity: %q", got)
	}
}
