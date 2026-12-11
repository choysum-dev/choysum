// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package esmresolver

import (
	"testing"
)

func TestEsmTypeURLBarePackage_ParseAndScopedEdges(t *testing.T) {
	t.Parallel()
	cases := []struct {
		raw  string
		want string
	}{
		{"https://esm.sh/", ""},
		{"https://esm.sh/@scope-only@1.0.0/index.d.ts", "@scope-only"},
		{"https://esm.sh/@scope%2Fpkg@2.0.0/sub/index.d.ts", "@scope/pkg"},
		{"https://esm.sh/v135/vue@3/index.d.ts", "vue"},
	}
	for _, tc := range cases {
		if got := esmTypeURLBarePackage(tc.raw); got != tc.want {
			t.Fatalf("esmTypeURLBarePackage(%q)=%q want %q", tc.raw, got, tc.want)
		}
	}
	if got := bridgedBareSpecifierForTypeURL("https://esm.sh/lodash@4/index.d.ts"); got != "" {
		t.Fatalf("non-bridge package = %q", got)
	}
}

func TestPromoteAmbientModuleForPathsTarget_TrailingContentRejected(t *testing.T) {
	t.Parallel()
	content := `declare module 'pkg' {
  export const ok: number;
}
export const trailing = 1;
`
	if got := promoteAmbientModuleForPathsTarget(content); got != content {
		t.Fatalf("trailing top-level export must block promotion, got %q", got)
	}
}
