// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webplugin

import (
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/esbplugins"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestIsEntryPointPath_CleanSlashEquivalence(t *testing.T) {
	t.Parallel()
	entry := filepath.FromSlash("/repo/modules/web/web/index.ts")
	plugin := &WebPlugin{
		BasePlugin: &esbplugins.BasePlugin{
			Module:     &meta.Module{Name: "web", Path: "/repo/modules/web"},
			EntryPoint: entry,
		},
	}
	if !plugin.isEntryPointPath(filepath.FromSlash("/repo/modules/web/web/./index.ts")) {
		t.Fatal("clean-equivalent ./ path must match")
	}
	parentHop := filepath.FromSlash("/repo/modules/web/web/../web/index.ts")
	if !plugin.isEntryPointPath(parentHop) {
		t.Fatalf("parent-hop path must match after clean: %q", parentHop)
	}
	if plugin.isEntryPointPath("") {
		t.Fatal("empty path must not match")
	}
	if plugin.isEntryPointPath(filepath.FromSlash("/repo/modules/web/web/other.ts")) {
		t.Fatal("non-entry path must not match")
	}
}
