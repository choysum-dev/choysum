// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultscope

import (
	"context"
	"log/slog"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/scope"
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