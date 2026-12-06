// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendbuilder

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestCheckInheritanceChainShortAndDisconnected(t *testing.T) {
	b := &ModuleBuilder{}
	if err := b.checkInheritanceChain(nil, nil); err != nil {
		t.Fatalf("empty chain: %v", err)
	}
	one := []*meta.Model{{Path: "mods/a.ts", Name: "A"}}
	if err := b.checkInheritanceChain(one, nil); err != nil {
		t.Fatalf("single model: %v", err)
	}

	missingParent := []*meta.Model{
		{Path: "mods/child.ts", Name: "Shared", Extends: "mods/missing.ts"},
		{Path: "mods/other.ts", Name: "Shared"},
	}
	if err := b.checkInheritanceChain(missingParent, map[string]*meta.Model{}); err != nil {
		t.Fatalf("missing parent: %v", err)
	}

	disconnected := []*meta.Model{
		{Path: "mods/left.ts", Name: "Shared", Extends: "mods/left-parent.ts"},
		{Path: "mods/right.ts", Name: "Shared", Extends: "mods/right-parent.ts"},
	}
	pathMap := map[string]*meta.Model{
		"mods/left-parent.ts":  {Path: "mods/left-parent.ts", Name: "Shared"},
		"mods/right-parent.ts": {Path: "mods/right-parent.ts", Name: "Shared"},
	}
	err := b.checkInheritanceChain(disconnected, pathMap)
	if err == nil || !strings.Contains(err.Error(), "not in the same inheritance component") {
		t.Fatalf("disconnected chain = %v", err)
	}
}
