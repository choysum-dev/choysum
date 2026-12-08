// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lease

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
)

func TestRenewLeaseOnDB_UpdateErrorWrapped(t *testing.T) {
	locker, runtimeScope := newSQLiteLocker(t)
	ctx := context.Background()
	if err := locker.Acquire(ctx, "resource-renew-update-err", "owner-a", time.Minute); err != nil {
		t.Fatalf("Acquire: %v", err)
	}

	db := runtimeScope.Session().WithContext(ctx).Unscoped()
	cb := "lease_n3_renew_update_err"
	if err := db.Callback().Update().Before("gorm:update").Register(cb, func(tx *gorm.DB) {
		_ = tx.AddError(errors.New("renew update boom"))
	}); err != nil {
		t.Fatalf("register update callback: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Callback().Update().Remove(cb); err != nil {
			t.Fatalf("remove update callback: %v", err)
		}
	})

	err := renewLeaseOnDB(db, "resource-renew-update-err", "owner-a", time.Now().Add(2*time.Minute))
	if err == nil || !strings.Contains(err.Error(), "renew lease:") {
		t.Fatalf("renewLeaseOnDB = %v, want wrapped renew lease error", err)
	}
}

func TestRelease_SqliteSessionDeleteError(t *testing.T) {
	locker, runtimeScope := newSQLiteLocker(t)
	ctx := context.Background()
	resource := "resource-release-delete-err"
	if err := locker.Acquire(ctx, resource, "owner-a", time.Minute); err != nil {
		t.Fatalf("Acquire: %v", err)
	}

	db := runtimeScope.Session().WithContext(ctx).Unscoped()
	cb := "lease_n3_release_delete_err"
	if err := db.Callback().Delete().Before("gorm:delete").Register(cb, func(tx *gorm.DB) {
		_ = tx.AddError(errors.New("delete boom"))
	}); err != nil {
		t.Fatalf("register delete callback: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Callback().Delete().Remove(cb); err != nil {
			t.Fatalf("remove delete callback: %v", err)
		}
	})

	err := locker.Release(ctx, resource, "owner-a")
	if err == nil || !strings.Contains(err.Error(), "release lease:") {
		t.Fatalf("Release = %v, want delete wrap", err)
	}
}

func TestRenew_CanceledDuringSqliteLockRetry(t *testing.T) {
	locker, runtimeScope := newSQLiteLocker(t)
	ctx := context.Background()
	resource := "resource-renew-cancel-lock"
	if err := locker.Acquire(ctx, resource, "owner-a", time.Minute); err != nil {
		t.Fatalf("Acquire: %v", err)
	}

	db := runtimeScope.Session().WithContext(ctx).Unscoped()
	cb := "lease_n3_renew_lock"
	if err := db.Callback().Update().Before("gorm:update").Register(cb, func(tx *gorm.DB) {
		_ = tx.AddError(errors.New("database is locked"))
	}); err != nil {
		t.Fatalf("register update callback: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Callback().Update().Remove(cb); err != nil {
			t.Fatalf("remove update callback: %v", err)
		}
	})

	cancelCtx, cancel := context.WithCancel(ctx)
	cancel()
	err := locker.Renew(cancelCtx, resource, "owner-a", time.Minute)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("Renew canceled = %v, want context.Canceled", err)
	}
}

func TestRenewRelease_NonLockedErrorOnRequiresNewPath(t *testing.T) {
	_, baseScope := newSQLiteLocker(t)
	runScope := &stubScope{
		cfg:     &config.Config{Db: &config.DbConfig{Dialect: "postgres"}},
		session: baseScope.Session(),
	}
	runScope.runFn = func(fn func(scope.Scope) error) error {
		return errors.New("connection reset by peer")
	}
	locker := New(runScope)

	err := locker.Renew(context.Background(), "resource-n3-renew-reset", "owner-a", time.Minute)
	if err == nil || !strings.Contains(err.Error(), "connection reset") {
		t.Fatalf("Renew = %v, want connection reset", err)
	}

	err = locker.Release(context.Background(), "resource-n3-release-reset", "owner-a")
	if err == nil || !strings.Contains(err.Error(), "connection reset") {
		t.Fatalf("Release = %v, want connection reset", err)
	}
}
