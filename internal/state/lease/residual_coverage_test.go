// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lease

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestRuntimeOptionsFromScope(t *testing.T) {
	t.Parallel()

	if got := runtimeOptionsFromScope(nil); got.dbDialect != "" {
		t.Fatalf("nil scope = %#v", got)
	}

	got := newRuntimeOptions(scope.DatabaseRuntimeOptions{Dialect: "sqlite"}, true)
	if got.dbDialect != "sqlite" {
		t.Fatalf("with dialect = %#v", got)
	}
	got = newRuntimeOptions(scope.DatabaseRuntimeOptions{Dialect: "postgres"}, false)
	if got.dbDialect != "" {
		t.Fatalf("ok=false should ignore dialect, got %#v", got)
	}
}
