// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtime

import (
	"context"
	"testing"
)

func TestCommandRuntimeScopeResidualBranches(t *testing.T) {
	t.Parallel()

	sc := NewScopeWithoutDB(nil, nil, nil)
	if sc.Context() == nil {
		t.Fatal("nil ctx should default to background")
	}
	if err := sc.Run(nil); err != nil {
		t.Fatalf("Run(nil) = %v", err)
	}

	withNilCtx := sc.WithContext(nil)
	if withNilCtx.Context() != sc.Context() {
		t.Fatal("WithContext(nil) should keep existing context")
	}

	var nilScope *commandRuntimeScope
	if nilScope.WithContext(context.Background()) != nil {
		t.Fatal("nil receiver WithContext should return nil")
	}
}