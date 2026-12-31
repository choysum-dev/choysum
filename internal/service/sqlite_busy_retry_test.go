// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"errors"
	"log/slog"
	"testing"

	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type sqliteBusyScope struct {
	session *scope.Session
}

func (s sqliteBusyScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s sqliteBusyScope) Session() *scope.Session              { return s.session }
func (s sqliteBusyScope) WithContext(context.Context) scope.Scope {
	return s
}
func (s sqliteBusyScope) Context() context.Context { return context.Background() }
func (s sqliteBusyScope) Logger() *slog.Logger     { return slog.Default() }
func (s sqliteBusyScope) Transactor() scope.Transactor {
	return scope.NewRunSessionTransactor(s)
}
func (s sqliteBusyScope) FactoryInput() scope.FactoryInput { return nil }

func openSQLiteBusyScope(t *testing.T) sqliteBusyScope {
	t.Helper()
	db, err := gorm.Open(sqlite.Open("file:"+t.TempDir()+"/busy.db"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	return sqliteBusyScope{session: &scope.Session{DB: db}}
}

func TestRetrySQLiteBusyRetriesLockedSnapshot(t *testing.T) {
	runtimeScope := openSQLiteBusyScope(t)
	calls := 0
	err := retrySQLiteBusy(runtimeScope, func() error {
		calls++
		if calls < 3 {
			return errors.New("database is locked")
		}
		return nil
	})
	if err != nil {
		t.Fatalf("retrySQLiteBusy = %v", err)
	}
	if calls != 3 {
		t.Fatalf("calls = %d, want 3", calls)
	}
}

func TestRetrySQLiteBusyDoesNotRetryOtherErrors(t *testing.T) {
	runtimeScope := openSQLiteBusyScope(t)
	want := errors.New("cycle")
	calls := 0
	err := retrySQLiteBusy(runtimeScope, func() error {
		calls++
		return want
	})
	if !errors.Is(err, want) {
		t.Fatalf("retrySQLiteBusy = %v, want %v", err, want)
	}
	if calls != 1 {
		t.Fatalf("calls = %d, want 1", calls)
	}
}

func TestRetrySQLiteBusyExhaustsAttempts(t *testing.T) {
	runtimeScope := openSQLiteBusyScope(t)
	calls := 0
	err := retrySQLiteBusy(runtimeScope, func() error {
		calls++
		return errors.New("locking protocol")
	})
	if err == nil {
		t.Fatal("expected locked error")
	}
	if calls != sqliteBusyRetryAttempts {
		t.Fatalf("calls = %d, want %d", calls, sqliteBusyRetryAttempts)
	}
}

func TestRetrySQLiteBusyNilRun(t *testing.T) {
	if err := retrySQLiteBusy(nil, nil); err != nil {
		t.Fatalf("nil run = %v", err)
	}
}

func TestSQLiteScopeAndBusyHelpers(t *testing.T) {
	if sqliteScope(nil) {
		t.Fatal("nil scope should not be sqlite")
	}
	if sqliteScope(sqliteBusyScope{}) {
		t.Fatal("scope without session should not be sqlite")
	}
	if sqliteBusy(nil) {
		t.Fatal("nil error should not be busy")
	}
	if !sqliteBusy(errors.New("database is busy")) {
		t.Fatal("busy message should match")
	}
	if sqliteBusy(errors.New("cycle")) {
		t.Fatal("cycle should not match busy")
	}
}

func TestRetrySQLiteBusySkipsNonSQLiteScope(t *testing.T) {
	calls := 0
	err := retrySQLiteBusy(sqliteBusyScope{}, func() error {
		calls++
		return errors.New("database is locked")
	})
	if err == nil {
		t.Fatal("expected locked error")
	}
	if calls != 1 {
		t.Fatalf("calls = %d, want 1", calls)
	}
}
