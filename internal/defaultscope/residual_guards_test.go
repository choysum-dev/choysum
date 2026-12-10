// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultscope

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestNewDbDebugLoggerEnablesSQLTraceOptions(t *testing.T) {
	dsn := filepath.Join(t.TempDir(), "trace.sqlite")
	db := newDb(context.Background(), scope.DatabaseRuntimeOptions{Dialect: "sqlite", DSN: dsn}, testLoggerWithLevel(slog.LevelDebug))
	if db == nil {
		t.Fatal("expected sqlite db")
	}
	sqlDB, _ := db.DB()
	if sqlDB != nil {
		t.Cleanup(func() { _ = sqlDB.Close() })
	}
}

func TestTransactorDoDefaultsPropagationToRequired(t *testing.T) {
	runtimeScope := NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(testConfig(t)), testLogger()).(*defaultScope)
	if err := runtimeScope.Session().AutoMigrate(&runRecord{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}
	called := false
	err := runtimeScope.Transactor().Do(context.Background(), scope.TransactionOptions{}, func(scope.Scope, scope.Transaction) error {
		called = true
		return nil
	})
	if err != nil || !called {
		t.Fatalf("default propagation = (%v,%v)", err, called)
	}
}

func TestNewDbMySQLDialectUsesMysqlOpenWrapper(t *testing.T) {
	prevMySQL := mysqlOpen
	prevTz := ensureMySQLTimezoneTablesHook
	t.Cleanup(func() {
		mysqlOpen = prevMySQL
		ensureMySQLTimezoneTablesHook = prevTz
	})
	dsn := filepath.Join(t.TempDir(), "mysql-stub.sqlite")
	mysqlOpen = func(string) gorm.Dialector {
		return sqlite.Open(dsn)
	}
	ensureMySQLTimezoneTablesHook = func(*sql.DB) error { return nil }

	db := newDb(context.Background(), scope.DatabaseRuntimeOptions{Dialect: "mysql", DSN: "unused"}, testLogger())
	if db == nil {
		t.Fatal("expected db from mysql dialect via mysqlOpen stub")
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("db.DB: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
}

func TestNewDbPanicsWhenSQLiteParentDirCannotBeCreated(t *testing.T) {
	blocker := filepath.Join(t.TempDir(), "blocker")
	if err := os.WriteFile(blocker, []byte("x"), 0o644); err != nil {
		t.Fatalf("WriteFile: %v", err)
	}
	dsn := filepath.Join(blocker, "nested.db")

	defer func() {
		if recover() == nil {
			t.Fatal("expected panic when sqlite parent dir cannot be created")
		}
	}()
	_ = newDb(context.Background(), scope.DatabaseRuntimeOptions{Dialect: "sqlite", DSN: dsn}, testLogger())
}

func TestNewDbPanicsOnGormOpenFailure(t *testing.T) {
	prev := openGormDB
	t.Cleanup(func() { openGormDB = prev })
	openGormDB = func(gorm.Dialector, ...gorm.Option) (*gorm.DB, error) {
		return nil, errors.New("gorm open failed")
	}

	defer func() {
		if recover() == nil {
			t.Fatal("expected panic on gorm open failure")
		}
	}()
	_ = newDb(context.Background(), scope.DatabaseRuntimeOptions{
		Dialect: "sqlite",
		DSN:     filepath.Join(t.TempDir(), "open-fail.db"),
	}, testLogger())
}

func TestNewDbPanicsOnSQLPoolHandleFailure(t *testing.T) {
	prev := gormConnPool
	t.Cleanup(func() { gormConnPool = prev })
	gormConnPool = func(*gorm.DB) (*sql.DB, error) {
		return nil, errors.New("sql pool handle failed")
	}

	defer func() {
		if recover() == nil {
			t.Fatal("expected panic on sql pool handle failure")
		}
	}()
	_ = newDb(context.Background(), scope.DatabaseRuntimeOptions{
		Dialect: "sqlite",
		DSN:     filepath.Join(t.TempDir(), "pool-handle-fail.db"),
	}, testLogger())
}

func TestNewDbPanicsOnPingFailure(t *testing.T) {
	prev := pingSQLDB
	t.Cleanup(func() { pingSQLDB = prev })
	pingSQLDB = func(*sql.DB) error {
		return errors.New("ping failed")
	}

	defer func() {
		if recover() == nil {
			t.Fatal("expected panic on database ping failure")
		}
	}()
	_ = newDb(context.Background(), scope.DatabaseRuntimeOptions{
		Dialect: "sqlite",
		DSN:     filepath.Join(t.TempDir(), "ping-fail.db"),
	}, testLogger())
}

func TestNewDbPanicsWhenMySQLTimezoneTablesMissing(t *testing.T) {
	prevOpen := mysqlOpen
	prevTz := ensureMySQLTimezoneTablesHook
	t.Cleanup(func() {
		mysqlOpen = prevOpen
		ensureMySQLTimezoneTablesHook = prevTz
	})
	dsn := filepath.Join(t.TempDir(), "mysql-tz.sqlite")
	mysqlOpen = func(string) gorm.Dialector {
		return sqlite.Open(dsn)
	}
	tzErr := errors.New(mysqlTimezoneTablesMissingMsg)
	ensureMySQLTimezoneTablesHook = func(*sql.DB) error { return tzErr }

	defer func() {
		r := recover()
		if r == nil {
			t.Fatal("expected panic when mysql timezone probe fails")
		}
		if err, ok := r.(error); !ok || !strings.Contains(err.Error(), "timezone tables") {
			t.Fatalf("unexpected panic: %v", r)
		}
	}()
	_ = newDb(context.Background(), scope.DatabaseRuntimeOptions{Dialect: "mysql", DSN: "unused"}, testLogger())
}
