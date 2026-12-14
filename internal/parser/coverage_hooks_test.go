// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import "testing"

func TestTsgoImportExportTopLevelStatements_NilSource(t *testing.T) {
	t.Parallel()
	if got := tsgoImportExportTopLevelStatements(nil); got != nil {
		t.Fatalf("nil source = %#v", got)
	}
}