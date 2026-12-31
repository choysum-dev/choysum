// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backend

import (
	"context"
	"path/filepath"
	"testing"

	"io"
	"log/slog"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine/quickjsengine"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type unitTxScope struct {
	ctx context.Context
	db  *gorm.DB
}

func (s *unitTxScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *unitTxScope) Session() *scope.Session {
	if s == nil || s.db == nil {
		return nil
	}
	return &scope.Session{DB: s.db.WithContext(s.ctx)}
}
func (s *unitTxScope) WithContext(ctx context.Context) scope.Scope {
	clone := *s
	clone.ctx = ctx
	return &clone
}
func (s *unitTxScope) Context() context.Context { return s.ctx }
func (s *unitTxScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}
func (s *unitTxScope) Transactor() scope.Transactor {
	return scope.NewRunSessionTransactor(s)
}
func (s *unitTxScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(&config.Config{})
}

func TestUnitTestTxRestartCommitsAndReleasesWriter(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "unit-tx.sqlite")
	db, err := gorm.Open(sqlite.Open("file:"+dbPath+"?_busy_timeout=200"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.Exec(`CREATE TABLE unit_tx_row (id TEXT PRIMARY KEY)`).Error; err != nil {
		t.Fatalf("create table: %v", err)
	}

	runtimeScope := &unitTxScope{ctx: context.Background(), db: db}
	holder, err := beginUnitTestTx(runtimeScope)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer holder.rollback()

	if err := holder.session.Exec(`INSERT INTO unit_tx_row (id) VALUES ('a')`).Error; err != nil {
		t.Fatalf("insert in suite tx: %v", err)
	}

	other, err := gorm.Open(sqlite.Open("file:"+dbPath+"?_busy_timeout=200"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open second sqlite: %v", err)
	}
	if err := other.Exec(`INSERT INTO unit_tx_row (id) VALUES ('blocked')`).Error; err == nil {
		t.Fatal("expected second writer to wait on the suite transaction")
	}

	if err := holder.restart(); err != nil {
		t.Fatalf("restart: %v", err)
	}
	if err := other.Exec(`INSERT INTO unit_tx_row (id) VALUES ('b')`).Error; err != nil {
		t.Fatalf("second writer after restart: %v", err)
	}

	var count int64
	if err := holder.session.Raw(`SELECT COUNT(*) FROM unit_tx_row`).Scan(&count).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 2 {
		t.Fatalf("count = %d, want 2 committed rows", count)
	}
}

func TestUnitTestSessionAvailable(t *testing.T) {
	if unitTestSessionAvailable(nil) {
		t.Fatal("nil scope should be unavailable")
	}
	if unitTestSessionAvailable(&unitTxScope{ctx: context.Background()}) {
		t.Fatal("scope without db should be unavailable")
	}
}

func openUnitTxDB(t *testing.T) *gorm.DB {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "unit-tx-methods.sqlite")
	db, err := gorm.Open(sqlite.Open("file:"+dbPath+"?_busy_timeout=200"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.Exec(`CREATE TABLE unit_tx_row (id TEXT PRIMARY KEY)`).Error; err != nil {
		t.Fatalf("create table: %v", err)
	}
	return db
}

func TestUnitTestTxMethodsAndHolderGuards(t *testing.T) {
	var nilTx *unitTestTx
	if nilTx.Context() != nil || nilTx.Session() != nil {
		t.Fatal("nil tx accessors should be empty")
	}
	if err := nilTx.Savepoint("sp"); err == nil {
		t.Fatal("nil Savepoint should fail")
	}
	if err := nilTx.RollbackToSavepoint("sp"); err == nil {
		t.Fatal("nil RollbackToSavepoint should fail")
	}
	if err := nilTx.ReleaseSavepoint("sp"); err == nil {
		t.Fatal("nil ReleaseSavepoint should fail")
	}

	if _, err := beginUnitTestTx(nil); err == nil {
		t.Fatal("nil scope begin should fail")
	}
	if _, err := beginUnitTestTx(&unitTxScope{}); err == nil {
		t.Fatal("scope without session begin should fail")
	}

	var nilHolder *unitTestTxHolder
	if err := nilHolder.begin(); err == nil {
		t.Fatal("nil holder begin should fail")
	}
	nilHolder.rollback()
	if err := nilHolder.restart(); err == nil {
		t.Fatal("nil holder restart should fail")
	}
	nilHolder.register(nil)

	db := openUnitTxDB(t)
	runtimeScope := &unitTxScope{db: db}
	holder, err := beginUnitTestTx(runtimeScope)
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer holder.rollback()

	if holder.tx.Context() == nil || holder.tx.Session() == nil {
		t.Fatal("begun tx should expose context and session")
	}
	if err := holder.tx.Savepoint("sp_unit"); err != nil {
		t.Fatalf("Savepoint: %v", err)
	}
	if err := holder.session.Exec(`INSERT INTO unit_tx_row (id) VALUES ('sp')`).Error; err != nil {
		t.Fatalf("insert in savepoint: %v", err)
	}
	if err := holder.tx.RollbackToSavepoint("sp_unit"); err != nil {
		t.Fatalf("RollbackToSavepoint: %v", err)
	}
	if err := holder.tx.Savepoint("sp_keep"); err != nil {
		t.Fatalf("Savepoint keep: %v", err)
	}
	if err := holder.tx.ReleaseSavepoint("sp_keep"); err != nil {
		t.Fatalf("ReleaseSavepoint: %v", err)
	}

	ctx := holder.execContext(nil)
	if _, ok := scope.ScopeFromContext(ctx); !ok {
		t.Fatal("execContext should bind the suite runtime scope")
	}
	decorated := false
	holder.decorate = func(base context.Context) context.Context {
		decorated = true
		return base
	}
	_ = holder.execContext(context.Background())
	if !decorated {
		t.Fatal("execContext should apply decorate")
	}

	if err := holder.restart(); err != nil {
		t.Fatalf("restart: %v", err)
	}
	holder.rollback()
	holder.rollback()
}

func TestBeginUnitTestTxBeginError(t *testing.T) {
	db := openUnitTxDB(t)
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("sql db: %v", err)
	}
	if err := sqlDB.Close(); err != nil {
		t.Fatalf("close: %v", err)
	}
	if _, err := beginUnitTestTx(&unitTxScope{ctx: context.Background(), db: db}); err == nil {
		t.Fatal("closed db begin should fail")
	}
}

func TestUnitTestTxRestartCommitError(t *testing.T) {
	db := openUnitTxDB(t)
	holder, err := beginUnitTestTx(&unitTxScope{ctx: context.Background(), db: db})
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	if err := holder.session.Commit().Error; err != nil {
		t.Fatalf("precommit: %v", err)
	}
	if err := holder.restart(); err == nil {
		t.Fatal("restart after commit should fail")
	}
}

func TestUnitTestTxRegisterRestartTransaction(t *testing.T) {
	db := openUnitTxDB(t)
	holder, err := beginUnitTestTx(&unitTxScope{ctx: context.Background(), db: db})
	if err != nil {
		t.Fatalf("begin: %v", err)
	}
	defer holder.rollback()

	engine, err := quickjsengine.NewFactory()()
	if err != nil {
		t.Fatalf("engine: %v", err)
	}
	defer engine.Close()
	qjs, ok := engine.(*quickjsengine.QuickjsEngine)
	if !ok {
		t.Fatalf("engine type %T", engine)
	}
	holder.register(qjs)
	holder.register(&quickjsengine.QuickjsEngine{})

	if err := holder.session.Exec(`INSERT INTO unit_tx_row (id) VALUES ('before')`).Error; err != nil {
		t.Fatalf("insert: %v", err)
	}
	ret := qjs.Ctx.Eval(`$choysum.unit.restartTransaction()`)
	if ret.IsException() {
		t.Fatalf("restartTransaction: %v", qjs.Ctx.Exception())
	}
	ret.Free()

	var count int64
	if err := holder.session.Raw(`SELECT COUNT(*) FROM unit_tx_row`).Scan(&count).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if count != 1 {
		t.Fatalf("count = %d, want 1", count)
	}

	qjs.Ctx.Globals().Set("$choysum", qjs.Ctx.Object())
	holder.register(qjs)
	if err := holder.session.Commit().Error; err != nil {
		t.Fatalf("commit before failed restart: %v", err)
	}
	failRet := qjs.Ctx.Eval(`$choysum.unit.restartTransaction()`)
	if !failRet.IsException() {
		failRet.Free()
		t.Fatal("expected restartTransaction to throw after commit")
	}
	failRet.Free()
}
