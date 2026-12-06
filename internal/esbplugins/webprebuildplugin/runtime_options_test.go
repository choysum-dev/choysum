// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webprebuildplugin

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestNewRuntimeOptions_NotOK(t *testing.T) {
	t.Parallel()
	got := newRuntimeOptions(scope.PathsRuntimeOptions{ModulesPath: "/modules"}, false)
	if got.modulesPath != "" {
		t.Fatalf("newRuntimeOptions(!ok) = %#v", got)
	}
	got = newRuntimeOptions(scope.PathsRuntimeOptions{ModulesPath: "/modules"}, true)
	if got.modulesPath != "/modules" {
		t.Fatalf("newRuntimeOptions(ok) = %#v", got)
	}
}

func TestRuntimeOptionsFromScope_Nil(t *testing.T) {
	t.Parallel()
	got := runtimeOptionsFromScope(nil)
	if got.modulesPath != "" {
		t.Fatalf("runtimeOptionsFromScope(nil) = %#v", got)
	}

	runtimeScope := newTestScope(t)
	stub, ok := runtimeScope.(*stubScope)
	if !ok || stub.cfg == nil {
		t.Fatal("expected stubScope with config")
	}
	got = runtimeOptionsFromScope(runtimeScope)
	if got.modulesPath != stub.cfg.ModulesPath {
		t.Fatalf("runtimeOptionsFromScope(scope).modulesPath = %q, want %q", got.modulesPath, stub.cfg.ModulesPath)
	}
}
