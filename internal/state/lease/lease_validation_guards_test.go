// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lease

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestSqliteSessionDBRejectsNilDBAndNilContextFallback(t *testing.T) {
	t.Parallel()
	locker := New(&stubScope{
		cfg:     &config.Config{Db: &config.DbConfig{Dialect: "sqlite"}},
		session: &scope.Session{DB: nil},
	})
	if db, ok := locker.sqliteSessionDB(context.Background()); ok || db != nil {
		t.Fatalf("nil DB session = (%v,%v)", db, ok)
	}

	realLocker, _ := newSQLiteLocker(t)
	db, ok := realLocker.sqliteSessionDB(nil)
	if !ok || db == nil {
		t.Fatalf("nil ctx sqlite session = (%v,%v)", db, ok)
	}
}

func TestAcquireRenewReleaseRejectEmptyOwnerResource(t *testing.T) {
	t.Parallel()
	locker := &Locker{runtimeScope: &stubScope{cfg: &config.Config{Db: &config.DbConfig{Dialect: "postgres"}}}}
	if err := locker.Acquire(context.Background(), "resource", "", time.Minute); err == nil || !strings.Contains(err.Error(), "resource/ownerId must be non-empty") {
		t.Fatalf("Acquire empty owner: %v", err)
	}
	if err := locker.Renew(context.Background(), "", "owner", time.Minute); err == nil || !strings.Contains(err.Error(), "resource/ownerId must be non-empty") {
		t.Fatalf("Renew empty resource: %v", err)
	}
	if err := locker.Release(context.Background(), "resource", ""); err == nil || !strings.Contains(err.Error(), "resource/ownerId must be non-empty") {
		t.Fatalf("Release empty owner: %v", err)
	}
}
