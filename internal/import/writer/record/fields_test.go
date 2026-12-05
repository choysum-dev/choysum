// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

import "testing"

func TestDefaultImportFieldsAlwaysEmpty(t *testing.T) {
	for _, model := range []string{"partner.Partner", "base.Country", "base.Company", "auth.User", "base.Currency"} {
		got, err := DefaultImportFields(model)
		if err != nil {
			t.Fatalf("%s: %v", model, err)
		}
		if len(got) != 0 {
			t.Fatalf("%s: got %v, want empty", model, got)
		}
	}
}
