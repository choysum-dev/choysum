// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scope

import (
	"context"
	"errors"
	"fmt"
	"sync/atomic"
	"testing"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

var sqliteSessionSeq atomic.Uint64

func TestSessionNilSavepointHelpers(t *testing.T) {
	var nilSession *Session
	if err := nilSession.Savepoint("sp"); !errors.Is(err, ErrSessionUnavailable) {
		t.Fatalf("nil Savepoint = %v", err)
	}
	if err := nilSession.RollbackToSavepoint("sp"); !errors.Is(err, ErrSessionUnavailable) {
		t.Fatalf("nil RollbackToSavepoint = %v", err)
	}
	if err := nilSession.ReleaseSavepoint("sp"); !errors.Is(err, ErrSessionUnavailable) {
		t.Fatalf("nil ReleaseSavepoint = %v", err)
	}

	empty := &Session{}
	if err := empty.Savepoint("sp"); !errors.Is(err, ErrSessionUnavailable) {
		t.Fatalf("empty Savepoint = %v", err)
	}
	if err := empty.RollbackToSavepoint("sp"); !errors.Is(err, ErrSessionUnavailable) {
		t.Fatalf("empty RollbackToSavepoint = %v", err)
	}
	if err := empty.ReleaseSavepoint("sp"); !errors.Is(err, ErrSessionUnavailable) {
		t.Fatalf("empty ReleaseSavepoint = %v", err)
	}
}

func openSQLiteSession(t *testing.T) *Session {
	t.Helper()
	// Unique DSN per call (even within the same test) avoids shared-cache collisions.
	dsn := fmt.Sprintf(
		"file:scope-session-%s-%d?mode=memory&cache=shared",
		t.Name(),
		sqliteSessionSeq.Add(1),
	)
	db, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("gorm.Open: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("db.DB: %v", err)
	}
	t.Cleanup(func() {
		if err := sqlDB.Close(); err != nil {
			t.Errorf("sqlDB.Close: %v", err)
		}
	})
	return &Session{DB: db}
}

func TestSessionSavepointRoundTripSQLite(t *testing.T) {
	sess := openSQLiteSession(t)
	txDB := sess.Begin()
	if txDB.Error != nil {
		t.Fatalf("Begin: %v", txDB.Error)
	}
	txSess := &Session{DB: txDB}
	t.Cleanup(func() {
		if err := txDB.Rollback().Error; err != nil {
			t.Errorf("Rollback cleanup: %v", err)
		}
	})

	if err := txSess.Savepoint("sp1"); err != nil {
		t.Fatalf("Savepoint: %v", err)
	}
	if err := txSess.ReleaseSavepoint("sp1"); err != nil {
		t.Fatalf("ReleaseSavepoint: %v", err)
	}
	if err := txSess.Savepoint("sp2"); err != nil {
		t.Fatalf("Savepoint sp2: %v", err)
	}
	if err := txSess.RollbackToSavepoint("sp2"); err != nil {
		t.Fatalf("RollbackToSavepoint: %v", err)
	}
}

func TestSessionForScopeAndDBForScope(t *testing.T) {
	if _, ok := SessionForScope(context.Background(), nil); ok {
		t.Fatal("SessionForScope(bg, nil) ok = true")
	}
	if _, ok := DBForScope(context.Background(), nil); ok {
		t.Fatal("DBForScope(bg, nil) ok = true")
	}

	sess := openSQLiteSession(t)
	scope := &runSessionTestScope{ctx: context.Background(), session: sess}

	got, ok := SessionForScope(context.Background(), scope)
	if !ok || got != sess {
		t.Fatalf("SessionForScope = %#v ok=%v", got, ok)
	}
	db, ok := DBForScope(context.Background(), scope)
	if !ok || db == nil || db.Statement == nil {
		t.Fatalf("DBForScope = %#v ok=%v", db, ok)
	}
	if sqlDB, err := db.DB(); err != nil {
		t.Fatalf("db.DB: %v", err)
	} else if want, err := sess.DB.DB(); err != nil {
		t.Fatalf("sess.DB.DB: %v", err)
	} else if sqlDB != want {
		t.Fatalf("DBForScope returned different *sql.DB")
	}

	ctxSess := openSQLiteSession(t)
	tx := &contextTestTransaction{ctx: context.Background(), session: ctxSess}
	ctx := ContextWithTransaction(context.Background(), tx)
	got, ok = SessionForScope(ctx, scope)
	if !ok || got != ctxSess {
		t.Fatalf("SessionForScope(tx ctx) = %#v ok=%v", got, ok)
	}
	db, ok = DBForScope(ctx, scope)
	if !ok || db == nil {
		t.Fatalf("DBForScope(tx ctx) = %#v ok=%v", db, ok)
	}
	if sqlDB, err := db.DB(); err != nil {
		t.Fatalf("db.DB(tx): %v", err)
	} else if want, err := ctxSess.DB.DB(); err != nil {
		t.Fatalf("ctxSess.DB.DB: %v", err)
	} else if sqlDB != want {
		t.Fatalf("DBForScope(tx ctx) returned wrong *sql.DB")
	}

	emptyScope := &runSessionTestScope{ctx: context.Background(), session: nil}
	if _, ok := SessionForScope(context.Background(), emptyScope); ok {
		t.Fatal("SessionForScope empty session ok = true")
	}
	if _, ok := DBForScope(context.Background(), emptyScope); ok {
		t.Fatal("DBForScope empty session ok = true")
	}

	if _, ok := DBForScope(context.Background(), &runSessionTestScope{session: &Session{}}); ok {
		t.Fatal("DBForScope session without DB ok = true")
	}
}

func TestRunSessionTransactionNilHelpersAndDoGuards(t *testing.T) {
	var nilTx *runSessionTransaction
	if nilTx.Context() != nil {
		t.Fatal("nil Context() != nil")
	}
	if nilTx.Session() != nil {
		t.Fatal("nil Session() != nil")
	}
	if err := nilTx.Savepoint("sp"); !errors.Is(err, ErrSessionUnavailable) {
		t.Fatalf("nil Savepoint = %v", err)
	}
	if err := nilTx.RollbackToSavepoint("sp"); !errors.Is(err, ErrSessionUnavailable) {
		t.Fatalf("nil RollbackToSavepoint = %v", err)
	}
	if err := nilTx.ReleaseSavepoint("sp"); !errors.Is(err, ErrSessionUnavailable) {
		t.Fatalf("nil ReleaseSavepoint = %v", err)
	}

	tr := NewRunSessionTransactor(nil)
	if err := tr.Do(context.Background(), TransactionOptions{}, func(Scope, Transaction) error { return nil }); !errors.Is(err, ErrTransactorUnavailable) {
		t.Fatalf("Do(nil scope) = %v", err)
	}
	tr = NewRunSessionTransactor(&runSessionTestScope{ctx: context.Background(), session: &Session{}})
	if err := tr.Do(context.Background(), TransactionOptions{}, nil); !errors.Is(err, ErrTransactionHandlerRequired) {
		t.Fatalf("Do(nil fn) = %v", err)
	}

	called := false
	sess := openSQLiteSession(t)
	scope := &runSessionTestScope{ctx: context.Background(), session: sess}
	if err := NewRunSessionTransactor(scope).Do(context.Background(), TransactionOptions{}, func(txScope Scope, tx Transaction) error {
		called = true
		if tx.Session() != sess {
			t.Fatalf("tx.Session() = %#v", tx.Session())
		}
		if tx.Context() == nil {
			t.Fatal("tx.Context() = nil")
		}
		if got, ok := TransactionFromContext(txScope.Context()); !ok || got != tx {
			t.Fatalf("TransactionFromContext(txScope) = %#v ok=%v", got, ok)
		}
		if got, ok := SessionForScope(txScope.Context(), txScope); !ok || got != sess {
			t.Fatalf("SessionForScope(txScope) = %#v ok=%v", got, ok)
		}
		if got, ok := DBForScope(txScope.Context(), txScope); !ok || got == nil {
			t.Fatalf("DBForScope(txScope) = %#v ok=%v", got, ok)
		} else if sqlDB, err := got.DB(); err != nil {
			t.Fatalf("DBForScope(txScope).DB: %v", err)
		} else if want, err := sess.DB.DB(); err != nil {
			t.Fatalf("sess.DB.DB: %v", err)
		} else if sqlDB != want {
			t.Fatalf("DBForScope(txScope) returned wrong *sql.DB")
		}
		return nil
	}); err != nil {
		t.Fatalf("Do(empty propagation) = %v", err)
	}
	if !called {
		t.Fatal("expected callback")
	}

	bare := &runSessionTransaction{ctx: context.Background(), session: nil}
	if err := bare.Savepoint("sp"); !errors.Is(err, ErrSessionUnavailable) {
		t.Fatalf("bare Savepoint = %v", err)
	}
	if err := bare.RollbackToSavepoint("sp"); !errors.Is(err, ErrSessionUnavailable) {
		t.Fatalf("bare RollbackToSavepoint = %v", err)
	}
	if err := bare.ReleaseSavepoint("sp"); !errors.Is(err, ErrSessionUnavailable) {
		t.Fatalf("bare ReleaseSavepoint = %v", err)
	}
}
