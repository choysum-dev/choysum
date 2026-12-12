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

func TestRenew_SqliteSessionLockRetryThenSuccess(t *testing.T) {
	locker, runtimeScope := newSQLiteLocker(t)
	ctx := context.Background()
	resource := "resource-renew-sqlite-retry"
	if err := locker.Acquire(ctx, resource, "owner-a", time.Minute); err != nil {
		t.Fatalf("Acquire: %v", err)
	}

	db := runtimeScope.Session().WithContext(ctx).Unscoped()
	cb := "lease_renew_sqlite_lock_retry"
	attempts := 0
	if err := db.Callback().Update().Before("gorm:update").Register(cb, func(tx *gorm.DB) {
		attempts++
		if attempts == 1 {
			_ = tx.AddError(errors.New("database is locked"))
		}
	}); err != nil {
		t.Fatalf("register update callback: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Callback().Update().Remove(cb); err != nil {
			t.Fatalf("remove update callback: %v", err)
		}
	})

	if err := locker.Renew(ctx, resource, "owner-a", 2*time.Minute); err != nil {
		t.Fatalf("Renew after lock retry: %v", err)
	}
	if attempts < 2 {
		t.Fatalf("expected lock retry attempts >= 2, got %d", attempts)
	}
}

func TestRenew_SqliteSessionLockTimeout(t *testing.T) {
	locker, runtimeScope := newSQLiteLocker(t)
	ctx := context.Background()
	resource := "resource-renew-sqlite-timeout"
	if err := locker.Acquire(ctx, resource, "owner-a", time.Minute); err != nil {
		t.Fatalf("Acquire: %v", err)
	}

	db := runtimeScope.Session().WithContext(ctx).Unscoped()
	cb := "lease_renew_sqlite_lock_timeout"
	if err := db.Callback().Update().Before("gorm:update").Register(cb, func(tx *gorm.DB) {
		_ = tx.AddError(errors.New("database schema is locked"))
	}); err != nil {
		t.Fatalf("register update callback: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Callback().Update().Remove(cb); err != nil {
			t.Fatalf("remove update callback: %v", err)
		}
	})

	err := locker.Renew(ctx, resource, "owner-a", time.Minute)
	if err == nil || err.Error() != "renew lease: timed out due to database locks" {
		t.Fatalf("Renew timeout = %v", err)
	}
}

func TestRenew_RetriesTransientLocksOnRequiresNewPath(t *testing.T) {
	_, baseScope := newSQLiteLocker(t)
	attempts := 0
	runScope := &stubScope{
		cfg:     &config.Config{Db: &config.DbConfig{Dialect: "postgres"}},
		session: baseScope.Session(),
	}
	runScope.runFn = func(fn func(scope.Scope) error) error {
		attempts++
		if attempts == 1 {
			return errors.New("database is locked")
		}
		return fn(runScope)
	}
	locker := New(runScope)
	ctx := context.Background()
	resource := "resource-renew-retry-reqnew"
	if err := locker.Acquire(ctx, resource, "owner-a", time.Minute); err != nil {
		t.Fatalf("Acquire: %v", err)
	}

	if err := locker.Renew(ctx, resource, "owner-a", 2*time.Minute); err != nil {
		t.Fatalf("Renew with retry: %v", err)
	}
	if attempts < 2 {
		t.Fatalf("expected Renew retry attempts >= 2, got %d", attempts)
	}
}

func TestRelease_RetriesTransientLocksOnRequiresNewPath(t *testing.T) {
	_, baseScope := newSQLiteLocker(t)
	attempts := 0
	runScope := &stubScope{
		cfg:     &config.Config{Db: &config.DbConfig{Dialect: "postgres"}},
		session: baseScope.Session(),
	}
	runScope.runFn = func(fn func(scope.Scope) error) error {
		attempts++
		if attempts == 1 {
			return errors.New("database is locked")
		}
		return fn(runScope)
	}
	locker := New(runScope)
	ctx := context.Background()
	resource := "resource-release-retry-reqnew"
	if err := locker.Acquire(ctx, resource, "owner-a", time.Minute); err != nil {
		t.Fatalf("Acquire: %v", err)
	}

	if err := locker.Release(ctx, resource, "owner-a"); err != nil {
		t.Fatalf("Release with retry: %v", err)
	}
	if attempts < 2 {
		t.Fatalf("expected Release retry attempts >= 2, got %d", attempts)
	}
	if _, ok := fetchLease(t, baseScope, resource); ok {
		t.Fatal("expected lease released")
	}
}

func TestRelease_SqliteSessionDeleteLockedError(t *testing.T) {
	locker, runtimeScope := newSQLiteLocker(t)
	ctx := context.Background()
	resource := "resource-release-sqlite-locked"
	if err := locker.Acquire(ctx, resource, "owner-a", time.Minute); err != nil {
		t.Fatalf("Acquire: %v", err)
	}

	db := runtimeScope.Session().WithContext(ctx).Unscoped()
	cb := "lease_release_sqlite_locked"
	if err := db.Callback().Delete().Before("gorm:delete").Register(cb, func(tx *gorm.DB) {
		_ = tx.AddError(errors.New("database is locked"))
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
		t.Fatalf("Release sqlite locked = %v", err)
	}
}

func TestRelease_SqliteSessionReloadNotHeld(t *testing.T) {
	locker, _ := newSQLiteLocker(t)
	err := locker.Release(context.Background(), "resource-never-held", "owner-a")
	if !errors.Is(err, ErrLeaseNotHeld) {
		t.Fatalf("Release absent = %v, want %v", err, ErrLeaseNotHeld)
	}
}

func TestRelease_SqliteSessionReloadError(t *testing.T) {
	locker, runtimeScope := newSQLiteLocker(t)
	ctx := context.Background()
	resource := "resource-release-reload-err"
	if err := locker.Acquire(ctx, resource, "owner-b", time.Minute); err != nil {
		t.Fatalf("Acquire: %v", err)
	}

	db := runtimeScope.Session().WithContext(ctx).Unscoped()
	takeCB := "lease_release_take_err"
	takeCalls := 0
	if err := db.Callback().Query().After("gorm:query").Register(takeCB, func(tx *gorm.DB) {
		if tx.Statement.Table != "meta_lock_lease" {
			return
		}
		takeCalls++
		if takeCalls == 1 {
			_ = tx.AddError(errors.New("reload boom"))
		}
	}); err != nil {
		t.Fatalf("register query callback: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Callback().Query().Remove(takeCB); err != nil {
			t.Fatalf("remove query callback: %v", err)
		}
	})

	err := locker.Release(ctx, resource, "owner-a")
	if err == nil || !strings.Contains(err.Error(), "release lease reload") {
		t.Fatalf("Release reload error = %v", err)
	}
}

func TestAcquireLease_FastPathUpdateError(t *testing.T) {
	_, runtimeScope := newSQLiteLocker(t)
	db := runtimeScope.Session().WithContext(context.Background()).Unscoped()
	resource := "resource-fast-update-err"
	cb := "lease_acquire_fast_update_err"
	if err := db.Callback().Update().Before("gorm:update").Register(cb, func(tx *gorm.DB) {
		_ = tx.AddError(errors.New("fast update boom"))
	}); err != nil {
		t.Fatalf("register update callback: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Callback().Update().Remove(cb); err != nil {
			t.Fatalf("remove update callback: %v", err)
		}
	})

	err := acquireLease(db, resource, "owner-a", time.Now(), time.Now().Add(time.Minute))
	if err == nil || !strings.Contains(err.Error(), "acquire lease update") {
		t.Fatalf("acquireLease fast update error = %v", err)
	}
}

func TestRelease_RequiresNewReloadNotFound(t *testing.T) {
	_, baseScope := newSQLiteLocker(t)
	runScope := &stubScope{
		cfg:     &config.Config{Db: &config.DbConfig{Dialect: "postgres"}},
		session: baseScope.Session(),
	}
	runScope.runFn = func(fn func(scope.Scope) error) error {
		return fn(runScope)
	}
	locker := New(runScope)

	err := locker.Release(context.Background(), "resource-release-reqnew-missing", "owner-a")
	if !errors.Is(err, ErrLeaseNotHeld) {
		t.Fatalf("Release missing via RequiresNew = %v, want %v", err, ErrLeaseNotHeld)
	}
}

func TestRelease_CanceledDuringRequiresNewLockRetry(t *testing.T) {
	_, baseScope := newSQLiteLocker(t)
	runScope := &stubScope{
		cfg:     &config.Config{Db: &config.DbConfig{Dialect: "postgres"}},
		session: baseScope.Session(),
	}
	runScope.runFn = func(fn func(scope.Scope) error) error {
		return errors.New("database is locked")
	}
	locker := New(runScope)

	cancelCtx, cancel := context.WithCancel(context.Background())
	cancel()
	err := locker.Release(cancelCtx, "resource-release-cancel-reqnew", "owner-a")
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("Release canceled RequiresNew = %v, want context.Canceled", err)
	}
}

func TestRenew_CanceledDuringRequiresNewLockRetryBackoff(t *testing.T) {
	_, baseScope := newSQLiteLocker(t)
	runScope := &stubScope{
		cfg:     &config.Config{Db: &config.DbConfig{Dialect: "postgres"}},
		session: baseScope.Session(),
	}
	runScope.runFn = func(fn func(scope.Scope) error) error {
		return errors.New("database schema is locked")
	}
	locker := New(runScope)

	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(60 * time.Millisecond)
		cancel()
	}()

	err := locker.Renew(ctx, "resource-renew-cancel-reqnew", "owner-a", time.Minute)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("Renew canceled during backoff = %v, want context.Canceled", err)
	}
}

func TestRelease_RequiresNewDeleteError(t *testing.T) {
	_, baseScope := newSQLiteLocker(t)
	ctx := context.Background()
	resource := "resource-release-reqnew-delete-err"
	runScope := &stubScope{
		cfg:     &config.Config{Db: &config.DbConfig{Dialect: "postgres"}},
		session: baseScope.Session(),
	}
	runScope.runFn = func(fn func(scope.Scope) error) error {
		return fn(runScope)
	}
	locker := New(runScope)
	if err := locker.Acquire(ctx, resource, "owner-a", time.Minute); err != nil {
		t.Fatalf("Acquire: %v", err)
	}

	db := baseScope.Session().WithContext(ctx).Unscoped()
	cb := "lease_release_reqnew_delete_err"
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
		t.Fatalf("Release delete wrap = %v", err)
	}
}

func TestRelease_RequiresNewReloadError(t *testing.T) {
	_, baseScope := newSQLiteLocker(t)
	ctx := context.Background()
	resource := "resource-release-reqnew-reload-err"
	runScope := &stubScope{
		cfg:     &config.Config{Db: &config.DbConfig{Dialect: "postgres"}},
		session: baseScope.Session(),
	}
	runScope.runFn = func(fn func(scope.Scope) error) error {
		return fn(runScope)
	}
	locker := New(runScope)
	if err := locker.Acquire(ctx, resource, "owner-b", time.Minute); err != nil {
		t.Fatalf("Acquire: %v", err)
	}

	db := baseScope.Session().WithContext(ctx).Unscoped()
	cb := "lease_release_reqnew_reload_err"
	if err := db.Callback().Query().After("gorm:query").Register(cb, func(tx *gorm.DB) {
		if tx.Statement.Table != "meta_lock_lease" {
			return
		}
		_ = tx.AddError(errors.New("reload boom"))
	}); err != nil {
		t.Fatalf("register query callback: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Callback().Query().Remove(cb); err != nil {
			t.Fatalf("remove query callback: %v", err)
		}
	})

	err := locker.Release(ctx, resource, "owner-a")
	if err == nil || !strings.Contains(err.Error(), "release lease reload") {
		t.Fatalf("Release RequiresNew reload = %v", err)
	}
}

func TestAcquire_NonLockErrorOnRequiresNewRetryPath(t *testing.T) {
	_, baseScope := newSQLiteLocker(t)
	attempts := 0
	runScope := &stubScope{
		cfg:     &config.Config{Db: &config.DbConfig{Dialect: "postgres"}},
		session: baseScope.Session(),
	}
	runScope.runFn = func(fn func(scope.Scope) error) error {
		attempts++
		if attempts == 1 {
			return errors.New("database is locked")
		}
		return errors.New("plain failure")
	}
	locker := New(runScope)

	err := locker.Acquire(context.Background(), "resource-acquire-plain-fail", "owner-a", time.Minute)
	if err == nil || err.Error() != "plain failure" {
		t.Fatalf("Acquire plain failure = %v", err)
	}
}

func TestRenew_SqliteSessionNonLockErrorStopsRetry(t *testing.T) {
	locker, runtimeScope := newSQLiteLocker(t)
	ctx := context.Background()
	resource := "resource-renew-sqlite-plain"
	if err := locker.Acquire(ctx, resource, "owner-a", time.Minute); err != nil {
		t.Fatalf("Acquire: %v", err)
	}

	db := runtimeScope.Session().WithContext(ctx).Unscoped()
	cb := "lease_renew_sqlite_plain_err"
	if err := db.Callback().Update().Before("gorm:update").Register(cb, func(tx *gorm.DB) {
		_ = tx.AddError(errors.New("renew plain boom"))
	}); err != nil {
		t.Fatalf("register update callback: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Callback().Update().Remove(cb); err != nil {
			t.Fatalf("remove update callback: %v", err)
		}
	})

	err := locker.Renew(ctx, resource, "owner-a", 2*time.Minute)
	if err == nil || !strings.Contains(err.Error(), "renew lease:") {
		t.Fatalf("Renew plain error = %v", err)
	}
}

func TestAcquire_CanceledDuringLockRetryBackoff(t *testing.T) {
	_, baseScope := newSQLiteLocker(t)
	attempts := 0
	runScope := &stubScope{
		cfg:     &config.Config{Db: &config.DbConfig{Dialect: "postgres"}},
		session: baseScope.Session(),
	}
	runScope.runFn = func(fn func(scope.Scope) error) error {
		attempts++
		return errors.New("database is locked")
	}
	locker := New(runScope)

	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(60 * time.Millisecond)
		cancel()
	}()

	err := locker.Acquire(ctx, "resource-acquire-cancel-retry", "owner-a", time.Minute)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("Acquire canceled during backoff = %v, want context.Canceled", err)
	}
	if attempts < 1 {
		t.Fatalf("expected at least one Acquire attempt, got %d", attempts)
	}
}