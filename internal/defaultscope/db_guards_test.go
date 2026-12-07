// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultscope

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"fmt"
	"io"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
	"gorm.io/gorm"
)

func TestNewDbNilLoggerUsesDiscardHandler(t *testing.T) {
	dsn := filepath.Join(t.TempDir(), "nil-logger.db")

	var db *gorm.DB
	func() {
		defer func() {
			if recover() != nil {
				t.Fatal("newDb with nil logger must not panic on sqlite open")
			}
		}()
		db = newDb(context.Background(), scope.DatabaseRuntimeOptions{Dialect: "sqlite", DSN: dsn}, nil)
	}()
	if db == nil {
		t.Fatal("expected db with nil logger")
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("db.DB: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := sqlDB.Ping(); err != nil {
		t.Fatalf("Ping with nil logger db: %v", err)
	}

	runtimeScope := newDefaultScopeFromInput(context.Background(), scopetest.FactoryInputFromConfig(&config.Config{
		Db: &config.DbConfig{Dialect: "sqlite", DSN: dsn},
	}), nil)
	if runtimeScope == nil || runtimeScope.Session() == nil {
		t.Fatal("expected live scope when factory input uses nil logger")
	}
}

func TestSQLiteFilePathFromDSNParseFailure(t *testing.T) {
	t.Parallel()
	if path, ok := sqliteFilePathFromDSN("http://[::1"); ok || path != "" {
		t.Fatalf("invalid url = %q ok=%v", path, ok)
	}
}

func TestEnsureMySQLTimezoneTablesViaProbeDriver(t *testing.T) {
	t.Parallel()

	probeErr := errors.New("probe query failed")

	cases := []struct {
		name     string
		value    bool
		queryErr error
		wantErr  string
	}{
		{name: "ready", value: true, wantErr: ""},
		{name: "missing tables", value: false, wantErr: "timezone tables are missing"},
		{name: "query error", queryErr: probeErr, wantErr: "timezone tables probe failed"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			driverName := "mysql_tz_probe_" + xid.New().String()
			var regCount atomic.Int32
			sql.Register(driverName, probeDriver{
				registered: &regCount,
				value:      tc.value,
				queryErr:   tc.queryErr,
			})

			sqlDB, err := sql.Open(driverName, "ignored")
			if err != nil {
				t.Fatalf("sql.Open: %v", err)
			}
			t.Cleanup(func() { _ = sqlDB.Close() })

			err = ensureMySQLTimezoneTables(sqlDB)
			if regCount.Load() != 1 {
				t.Fatalf("probe driver Open calls = %d, want 1", regCount.Load())
			}
			if tc.wantErr == "" {
				if err != nil {
					t.Fatalf("ensureMySQLTimezoneTables = %v, want nil", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("ensureMySQLTimezoneTables = %v, want error containing %q", err, tc.wantErr)
			}
		})
	}
}

type probeDriver struct {
	registered *atomic.Int32
	value      bool
	queryErr   error
}

func (d probeDriver) Open(name string) (driver.Conn, error) {
	if d.registered != nil {
		d.registered.Add(1)
	}
	return probeConn{value: d.value, queryErr: d.queryErr}, nil
}

type probeConn struct {
	value    bool
	queryErr error
}

func (c probeConn) Prepare(query string) (driver.Stmt, error) {
	return probeStmt{value: c.value, queryErr: c.queryErr}, nil
}

func (c probeConn) Close() error { return nil }

func (c probeConn) Begin() (driver.Tx, error) {
	return nil, fmt.Errorf("Begin not implemented")
}

type probeStmt struct {
	value    bool
	queryErr error
}

func (s probeStmt) Close() error { return nil }

func (s probeStmt) NumInput() int { return 0 }

func (s probeStmt) Exec([]driver.Value) (driver.Result, error) {
	return driver.RowsAffected(0), nil
}

func (s probeStmt) Query([]driver.Value) (driver.Rows, error) {
	if s.queryErr != nil {
		return nil, s.queryErr
	}
	return &probeRows{value: s.value}, nil
}

type probeRows struct {
	value bool
	done  bool
}

func (r *probeRows) Columns() []string { return []string{"ok"} }

func (r *probeRows) Close() error { return nil }

func (r *probeRows) Next(dest []driver.Value) error {
	if r.done {
		return io.EOF
	}
	r.done = true
	dest[0] = r.value
	return nil
}
