// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtime

import (
	"testing"
)

func TestHasPathListSeparatorWindowsBranches(t *testing.T) {
	t.Parallel()
	original := runValidationGOOS
	t.Cleanup(func() { runValidationGOOS = original })
	runValidationGOOS = "windows"

	if !HasPathListSeparator(`C:\a;b`) {
		t.Fatal("expected semicolon to separate paths on windows")
	}
	if !HasPathListSeparator(`C:\temp;D:\temp`) {
		t.Fatal("expected semicolon-separated list")
	}
	if HasPathListSeparator(`C:\temp`) {
		t.Fatal("drive letter path should not count as list separator")
	}
	if !HasPathListSeparator(`relative:more`) {
		t.Fatal("colon outside drive prefix should count on windows")
	}
	if HasPathListSeparator(`plain`) {
		t.Fatal("plain path should not have list separator")
	}
}