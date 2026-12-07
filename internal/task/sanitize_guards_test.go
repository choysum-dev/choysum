// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import "testing"

func TestSanitizeAndTruncateRejectsUnmarshalableValues(t *testing.T) {
	_, err := sanitizeAndTruncate([]any{make(chan int)}, 32)
	if err == nil {
		t.Fatal("expected encode error for a channel inside a slice")
	}
	_, err = sanitizeAndTruncate(map[string]any{"rows": []any{func() {}}}, 32)
	if err == nil {
		t.Fatal("expected encode error for a function nested in a map")
	}
}
