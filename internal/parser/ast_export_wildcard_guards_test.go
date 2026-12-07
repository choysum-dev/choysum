// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import "testing"

func TestParseExport_DoubleWildcardAndTypeOnlyNamed(t *testing.T) {
	t.Parallel()
	content := `
export type { RemoteType } from './remote'
export * from './wild_a'
export * from './wild_b'
export { local as Renamed }
import { local } from './local'
`
	_, ctx := mustParseTSGoCtx(t, "/virtual/modules/test/service/wild.ts", content)
	if ctx.exports["RemoteType"] == nil || !ctx.exports["RemoteType"].IsTypeOnly {
		t.Fatalf("type-only remote export = %#v", ctx.exports["RemoteType"])
	}
	if ctx.exports["Renamed"] == nil || ctx.exports["Renamed"].ReferenceIdent != "local" {
		t.Fatalf("renamed export = %#v", ctx.exports["Renamed"])
	}
	wild := ctx.exports["*"]
	if wild == nil || len(wild.Wildcard) != 2 {
		t.Fatalf("double wildcard = %#v", wild)
	}
}
