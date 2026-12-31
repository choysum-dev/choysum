// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backend

import (
	"context"

	"github.com/buke/quickjs-go"
	"github.com/choysum-dev/choysum/pkg/jsengine/quickjsengine"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
)

// unitTestTx is a suite transaction that backend unit tests can commit and
// replace so independent gRPC transactions are not blocked by SQLite's writer lock.
type unitTestTx struct {
	ctx     context.Context
	session *scope.Session
}

func (tx *unitTestTx) Context() context.Context {
	if tx == nil {
		return nil
	}
	return tx.ctx
}

func (tx *unitTestTx) Session() *scope.Session {
	if tx == nil {
		return nil
	}
	return tx.session
}

func (tx *unitTestTx) Savepoint(name string) error {
	if tx == nil || tx.session == nil {
		return scope.ErrSessionUnavailable
	}
	return tx.session.Savepoint(name)
}

func (tx *unitTestTx) RollbackToSavepoint(name string) error {
	if tx == nil || tx.session == nil {
		return scope.ErrSessionUnavailable
	}
	return tx.session.RollbackToSavepoint(name)
}

func (tx *unitTestTx) ReleaseSavepoint(name string) error {
	if tx == nil || tx.session == nil {
		return scope.ErrSessionUnavailable
	}
	return tx.session.ReleaseSavepoint(name)
}

type unitTestTxHolder struct {
	testScope    scope.Scope
	baseCtx      context.Context
	db           *gorm.DB
	session      *scope.Session
	tx           *unitTestTx
	runtimeScope scope.Scope
	decorate     func(context.Context) context.Context
}

func beginUnitTestTx(testScope scope.Scope) (*unitTestTxHolder, error) {
	if testScope == nil {
		return nil, scope.ErrSessionUnavailable
	}
	session := testScope.Session()
	if session == nil || session.DB == nil {
		return nil, scope.ErrSessionUnavailable
	}
	holder := &unitTestTxHolder{
		testScope: testScope,
		baseCtx:   testScope.Context(),
		db:        session.DB,
	}
	if holder.baseCtx == nil {
		holder.baseCtx = context.Background()
	}
	if err := holder.begin(); err != nil {
		return nil, err
	}
	return holder, nil
}

func (h *unitTestTxHolder) begin() error {
	if h == nil || h.db == nil {
		return scope.ErrSessionUnavailable
	}
	begun := h.db.WithContext(h.baseCtx).Begin()
	if begun.Error != nil {
		return begun.Error
	}
	h.session = &scope.Session{DB: begun}
	h.tx = &unitTestTx{session: h.session}
	h.tx.ctx = scope.ContextWithTransaction(h.baseCtx, h.tx)
	h.runtimeScope = h.testScope.WithContext(h.tx.ctx)
	return nil
}

func (h *unitTestTxHolder) rollback() {
	if h == nil || h.session == nil {
		return
	}
	_ = h.session.Rollback()
	h.session = nil
	h.tx = nil
}

// restart commits the current suite transaction and begins a new one so later
// independent writers can take the SQLite lock. Committed rows stay visible.
func (h *unitTestTxHolder) restart() error {
	if h == nil || h.session == nil {
		return scope.ErrSessionUnavailable
	}
	if err := h.session.Commit().Error; err != nil {
		_ = h.session.Rollback()
		h.session = nil
		h.tx = nil
		return err
	}
	h.session = nil
	h.tx = nil
	return h.begin()
}

func (h *unitTestTxHolder) execContext(parent context.Context) context.Context {
	if parent == nil {
		parent = h.baseCtx
	}
	// Drop the previous suite transaction so SessionFromContext binds to the new one.
	ctx := scope.ContextWithoutTransaction(parent)
	ctx = scope.ContextWithScope(ctx, h.runtimeScope)
	if h.decorate != nil {
		ctx = h.decorate(ctx)
	}
	return ctx
}

func (h *unitTestTxHolder) register(engine *quickjsengine.QuickjsEngine) {
	if h == nil || engine == nil || engine.Ctx == nil {
		return
	}
	jsCtx := engine.Ctx
	choysum := jsCtx.Globals().Get("$choysum")
	if choysum.IsUndefined() {
		choysum = jsCtx.Object()
	}
	unit := jsCtx.Object()
	unit.Set("restartTransaction", jsCtx.NewFunction(func(ctx *quickjs.Context, this *quickjs.Value, args []*quickjs.Value) *quickjs.Value {
		if err := h.restart(); err != nil {
			return ctx.ThrowError(err)
		}
		engine.SwapExecContext(h.execContext(scope.ContextWithoutTransaction(engine.ExecContext())))
		return ctx.Undefined()
	}))
	choysum.Set("unit", unit)
	jsCtx.Globals().Set("$choysum", choysum)
}

func unitTestSessionAvailable(testScope scope.Scope) bool {
	if testScope == nil {
		return false
	}
	session := testScope.Session()
	return session != nil && session.DB != nil
}
