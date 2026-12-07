// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package cspmiddleware

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/scope"
)

type nilFactoryScope struct{ stubScope }

func (nilFactoryScope) FactoryInput() scope.FactoryInput { return nil }

func TestRuntimeOptionsFromScopeNilAndMissingServerInput(t *testing.T) {
	nilOpts := runtimeOptionsFromScope(nil)
	if nilOpts.cspConfig == nil || nilOpts.hstsConfig == nil {
		t.Fatal("nil scope should still carry default security configs")
	}
	missing := runtimeOptionsFromScope(&nilFactoryScope{})
	if missing.cspConfig == nil || missing.hstsConfig == nil {
		t.Fatal("missing server input should still carry default security configs")
	}
	if missing.environment != "" || missing.useHTTPS || len(missing.excludedPaths) != 0 {
		t.Fatalf("missing server input = %#v", missing)
	}
}
