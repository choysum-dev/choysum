// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lease

import (
	"context"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestSqliteSessionDB_Guards(t *testing.T) {
	t.Parallel()
	if db, ok := New(nil).sqliteSessionDB(context.Background()); ok || db != nil {
		t.Fatalf("nil scope = (%v,%v)", db, ok)
	}
	nonSQLite := New(&stubScope{cfg: &config.Config{Db: &config.DbConfig{Dialect: "postgres"}}})
	if db, ok := nonSQLite.sqliteSessionDB(context.Background()); ok || db != nil {
		t.Fatalf("non-sqlite = (%v,%v)", db, ok)
	}
}
