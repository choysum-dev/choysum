// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package vueparser

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestRuntimeOptions_Residuals(t *testing.T) {
	t.Parallel()
	if got := newRuntimeOptions(scope.PathsRuntimeOptions{ModulesPath: "/ignored"}, false); got.modulesPath != "" {
		t.Fatalf("!ok must ignore ModulesPath, got %#v", got)
	}
	if got := newRuntimeOptions(scope.PathsRuntimeOptions{ModulesPath: "/m"}, true); got.modulesPath != "/m" {
		t.Fatalf("ok = %#v", got)
	}
	if got := runtimeOptionsFromScope(nil); got.modulesPath != "" {
		t.Fatalf("nil scope = %#v", got)
	}
}
