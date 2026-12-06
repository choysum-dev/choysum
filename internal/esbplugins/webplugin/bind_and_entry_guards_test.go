// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webplugin

import (
	"testing"

	"github.com/choysum-dev/choysum/internal/esbplugins"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestBindRuntimeState_NilGuards(t *testing.T) {
	t.Parallel()
	(*WebPlugin)(nil).BindRuntimeState(nil, nil)

	plugin := &WebPlugin{}
	plugin.BindRuntimeState(nil, nil)
	if plugin.BasePlugin != nil {
		t.Fatal("nil BasePlugin bind must stay nil")
	}

	runtimeScope := newTestScope(t)
	plugin = &WebPlugin{BasePlugin: &esbplugins.BasePlugin{}}
	mod := &meta.Module{Name: "web", Path: "/virtual/modules/web"}
	plugin.BindRuntimeState(runtimeScope, mod)
	if plugin.Env != runtimeScope || plugin.Module != mod || plugin.Parser == nil {
		t.Fatalf("BindRuntimeState did not wire scope/module/parser: %#v", plugin)
	}

	existing := &WebPlugin{BasePlugin: &esbplugins.BasePlugin{Parser: plugin.Parser}}
	existing.BindRuntimeState(runtimeScope, nil)
	if existing.Env != runtimeScope {
		t.Fatal("existing parser path must still refresh Env")
	}
}

func TestIsEntryPointPath_BlankEntry(t *testing.T) {
	t.Parallel()
	plugin := &WebPlugin{BasePlugin: &esbplugins.BasePlugin{EntryPoint: "   "}}
	if plugin.isEntryPointPath("/repo/web/index.ts") {
		t.Fatal("blank EntryPoint must not match")
	}
}
