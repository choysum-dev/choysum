// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package webprebuildplugin

import (
	"strings"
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
	got = runtimeOptionsFromScope(runtimeScope)
	if strings.TrimSpace(got.modulesPath) == "" {
		t.Fatalf("runtimeOptionsFromScope(scope) = %#v", got)
	}
}
