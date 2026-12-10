// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultscope

import (
	"context"
	"errors"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/scope"
	"gorm.io/gorm"
)

func defaultTransactionFromTest(t *testing.T, tx scope.Transaction) *defaultTransaction {
	t.Helper()
	localTx, ok := tx.(*defaultTransaction)
	if !ok {
		t.Fatalf("transaction type %T, want *defaultTransaction", tx)
	}
	return localTx
}

func TestTransactorDoGuards(t *testing.T) {
	t.Parallel()
	runtimeScope := NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(testConfig(t)), testLogger()).(*defaultScope)
	transactor := runtimeScope.Transactor().(*defaultTransactor)

	if err := transactor.Do(context.Background(), scope.TransactionOptions{}, nil); !errors.Is(err, scope.ErrTransactionHandlerRequired) {
		t.Fatalf("nil handler = %v", err)
	}

	if err := transactor.Do(context.Background(), scope.TransactionOptions{Propagation: scope.Propagation("bogus")}, func(scope.Scope, scope.Transaction) error {
		return nil
	}); !errors.Is(err, scope.ErrInvalidTransactionPropagation) {
		t.Fatalf("invalid propagation = %v", err)
	}

	called := false
	if err := transactor.Do(nil, scope.TransactionOptions{Propagation: scope.PropagationRequiresNew}, func(scope.Scope, scope.Transaction) error {
		called = true
		return nil
	}); err != nil || !called {
		t.Fatalf("nil call context RequiresNew = (%v,%v)", err, called)
	}
}

func TestTransactorRunFreshBeginGuards(t *testing.T) {
	t.Parallel()
	runtimeScope := NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(testConfig(t)), testLogger()).(*defaultScope)
	transactor := runtimeScope.Transactor().(*defaultTransactor)

	prev := beginGormSession
	t.Cleanup(func() { beginGormSession = prev })

	beginGormSession = func(*gorm.DB, context.Context) *gorm.DB { return nil }
	err := transactor.runFresh(context.Background(), func(scope.Scope, scope.Transaction) error { return nil })
	if !errors.Is(err, scope.ErrSessionUnavailable) {
		t.Fatalf("nil begin db = %v", err)
	}

	beginErr := errors.New("begin failed")
	beginGormSession = func(db *gorm.DB, ctx context.Context) *gorm.DB {
		tx := db.WithContext(ctx)
		tx.Error = beginErr
		return tx
	}
	err = transactor.runFresh(context.Background(), func(scope.Scope, scope.Transaction) error { return nil })
	if !errors.Is(err, beginErr) {
		t.Fatalf("begin error = %v, want %v", err, beginErr)
	}
}

func TestTransactorRunFreshSessionUnavailable(t *testing.T) {
	t.Parallel()
	transactor := &defaultTransactor{scope: &defaultScope{}}
	err := transactor.runFresh(context.Background(), func(scope.Scope, scope.Transaction) error { return nil })
	if !errors.Is(err, scope.ErrSessionUnavailable) {
		t.Fatalf("nil db runFresh = %v", err)
	}

	transactor = &defaultTransactor{scope: nil}
	err = transactor.runFresh(context.Background(), func(scope.Scope, scope.Transaction) error { return nil })
	if !errors.Is(err, scope.ErrSessionUnavailable) {
		t.Fatalf("nil scope runFresh = %v", err)
	}
}

func TestResolveCurrentTransactionFromScopeField(t *testing.T) {
	t.Parallel()
	sess := &scope.Session{}
	tx := &defaultTransaction{session: sess}
	runtimeScope := &defaultScope{tx: tx}

	got, ok := resolveCurrentTransaction(context.Background(), runtimeScope)
	if !ok || got != tx {
		t.Fatalf("resolve from scope.tx = (%v,%v)", got, ok)
	}
}

func TestTransactorRunJoinedFallsBackToTransactionContext(t *testing.T) {
	t.Parallel()
	txCtx := context.WithValue(context.Background(), "tx", "ctx")
	currentTx := &defaultTransaction{ctx: txCtx}
	transactor := &defaultTransactor{scope: &defaultScope{ctx: context.Background()}}

	var joinedScopeCtx context.Context
	err := transactor.runJoined(nil, currentTx, func(joinedScope scope.Scope, joinedTx scope.Transaction) error {
		joinedScopeCtx = joinedScope.Context()
		if joinedTx != currentTx {
			t.Fatal("expected joined handler to receive the current transaction")
		}
		return nil
	})
	if err != nil {
		t.Fatalf("runJoined = %v", err)
	}
	if joinedScopeCtx == nil {
		t.Fatal("expected joined scope context")
	}
	reboundTx, ok := scope.TransactionFromContext(joinedScopeCtx)
	if !ok || reboundTx != currentTx {
		t.Fatalf("joined scope context tx = (%v,%v)", reboundTx, ok)
	}
}

func TestTransactorNestedWithoutParentStartsFreshTransaction(t *testing.T) {
	runtimeScope := NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(testConfig(t)), testLogger()).(*defaultScope)
	if err := runtimeScope.Session().AutoMigrate(&runRecord{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}

	err := runtimeScope.Transactor().Nested(context.Background(), func(nestedScope scope.Scope, nestedTx scope.Transaction) error {
		if nestedScope.Session() == nil || nestedTx.Session() == nil {
			t.Fatal("expected fresh nested transaction session")
		}
		return nestedScope.Session().Create(&runRecord{Name: "nested-root"}).Error
	})
	if err != nil {
		t.Fatalf("Nested on root context: %v", err)
	}

	var count int64
	if err := runtimeScope.Session().Model(&runRecord{}).Where("name = ?", "nested-root").Count(&count).Error; err != nil {
		t.Fatalf("Count: %v", err)
	}
	if count != 1 {
		t.Fatalf("nested-root count = %d, want 1", count)
	}
}

func TestTransactorNestedCommitsThroughSavepoint(t *testing.T) {
	runtimeScope := NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(testConfig(t)), testLogger()).(*defaultScope)
	if err := runtimeScope.Session().AutoMigrate(&runRecord{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}

	const savepoint = "custom_nested_sp"
	err := runtimeScope.Transactor().Required(context.Background(), func(txScope scope.Scope, tx scope.Transaction) error {
		if err := txScope.Session().Create(&runRecord{Name: "outer-nested-ok"}).Error; err != nil {
			return err
		}
		return txScope.Transactor().Do(tx.Context(), scope.TransactionOptions{
			Propagation:   scope.PropagationNested,
			SavepointName: savepoint,
		}, func(nestedScope scope.Scope, nestedTx scope.Transaction) error {
			return nestedScope.Session().Create(&runRecord{Name: "nested-ok"}).Error
		})
	})
	if err != nil {
		t.Fatalf("Required with nested success: %v", err)
	}

	var nestedCount int64
	if err := runtimeScope.Session().Model(&runRecord{}).Where("name = ?", "nested-ok").Count(&nestedCount).Error; err != nil {
		t.Fatalf("Count nested: %v", err)
	}
	if nestedCount != 1 {
		t.Fatalf("nested-ok count = %d, want 1", nestedCount)
	}

	var outerCount int64
	if err := runtimeScope.Session().Model(&runRecord{}).Where("name = ?", "outer-nested-ok").Count(&outerCount).Error; err != nil {
		t.Fatalf("Count outer-nested-ok: %v", err)
	}
	if outerCount != 1 {
		t.Fatalf("outer-nested-ok count = %d, want 1", outerCount)
	}
}

func TestTransactorNestedRollbackCauseWithoutHandlerError(t *testing.T) {
	runtimeScope := NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(testConfig(t)), testLogger()).(*defaultScope)
	if err := runtimeScope.Session().AutoMigrate(&runRecord{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}

	cause := errors.New("mark rollback cause")
	err := runtimeScope.Transactor().Required(context.Background(), func(txScope scope.Scope, tx scope.Transaction) error {
		innerErr := txScope.Transactor().Nested(tx.Context(), func(nestedScope scope.Scope, nestedTx scope.Transaction) error {
			if err := nestedScope.Session().Create(&runRecord{Name: "nested-marked"}).Error; err != nil {
				return err
			}
			defaultTransactionFromTest(t, nestedTx).markRollback(cause)
			return nil
		})
		if !errors.Is(innerErr, cause) {
			t.Fatalf("Nested rollback cause = %v, want %v", innerErr, cause)
		}
		return txScope.Session().Create(&runRecord{Name: "outer-after-mark"}).Error
	})
	if err != nil {
		t.Fatalf("Required: %v", err)
	}

	var markedCount int64
	if err := runtimeScope.Session().Model(&runRecord{}).Where("name = ?", "nested-marked").Count(&markedCount).Error; err != nil {
		t.Fatalf("Count nested-marked: %v", err)
	}
	if markedCount != 0 {
		t.Fatalf("nested-marked count = %d, want 0 (rolled back to savepoint)", markedCount)
	}

	var outerAfterCount int64
	if err := runtimeScope.Session().Model(&runRecord{}).Where("name = ?", "outer-after-mark").Count(&outerAfterCount).Error; err != nil {
		t.Fatalf("Count outer-after-mark: %v", err)
	}
	if outerAfterCount != 1 {
		t.Fatalf("outer-after-mark count = %d, want 1 (committed after nested rollback cause)", outerAfterCount)
	}
}

type stubParentTransaction struct {
	inner         *defaultTransaction
	savepointErr  error
	rollbackToErr error
}

func (s *stubParentTransaction) Context() context.Context {
	if s.inner == nil {
		return nil
	}
	return s.inner.Context()
}

func (s *stubParentTransaction) Session() *scope.Session {
	if s.inner == nil {
		return nil
	}
	return s.inner.Session()
}

func (s *stubParentTransaction) Savepoint(name string) error {
	if s.savepointErr != nil {
		return s.savepointErr
	}
	if s.inner == nil {
		return scope.ErrSessionUnavailable
	}
	return s.inner.Savepoint(name)
}

func (s *stubParentTransaction) RollbackToSavepoint(name string) error {
	if s.rollbackToErr != nil {
		return s.rollbackToErr
	}
	if s.inner == nil {
		return scope.ErrSessionUnavailable
	}
	return s.inner.RollbackToSavepoint(name)
}

func (s *stubParentTransaction) ReleaseSavepoint(name string) error {
	if s.inner == nil {
		return scope.ErrSessionUnavailable
	}
	return s.inner.ReleaseSavepoint(name)
}

func TestTransactorRunNestedSavepointFailure(t *testing.T) {
	t.Parallel()
	runtimeScope := NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(testConfig(t)), testLogger()).(*defaultScope)
	savepointErr := errors.New("savepoint failed")
	err := runtimeScope.Transactor().Required(context.Background(), func(txScope scope.Scope, tx scope.Transaction) error {
		parent := &stubParentTransaction{inner: defaultTransactionFromTest(t, tx), savepointErr: savepointErr}
		return txScope.Transactor().(*defaultTransactor).runNested(tx.Context(), parent, scope.TransactionOptions{}, func(scope.Scope, scope.Transaction) error {
			t.Fatal("handler must not run when savepoint fails")
			return nil
		})
	})
	if !errors.Is(err, savepointErr) {
		t.Fatalf("runNested savepoint error = %v", err)
	}
}

func TestTransactorRunNestedUsesParentContextWhenCallContextNil(t *testing.T) {
	t.Parallel()
	runtimeScope := NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(testConfig(t)), testLogger()).(*defaultScope)
	if err := runtimeScope.Session().AutoMigrate(&runRecord{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}

	txCtx := context.WithValue(context.Background(), "nested-ctx", "parent")
	err := runtimeScope.Transactor().Required(context.Background(), func(txScope scope.Scope, tx scope.Transaction) error {
		txWithCtx := defaultTransactionFromTest(t, tx)
		txWithCtx.ctx = txCtx
		var nestedScopeCtx context.Context
		innerErr := txScope.Transactor().(*defaultTransactor).runNested(nil, txWithCtx, scope.TransactionOptions{SavepointName: "nil_ctx_sp"}, func(nestedScope scope.Scope, _ scope.Transaction) error {
			nestedScopeCtx = nestedScope.Context()
			return nil
		})
		if innerErr != nil {
			return innerErr
		}
		if nestedScopeCtx == nil {
			t.Fatal("expected nested scope context")
		}
		if _, ok := scope.TransactionFromContext(nestedScopeCtx); !ok {
			t.Fatal("expected nested transaction bound to scope context")
		}
		return nil
	})
	if err != nil {
		t.Fatalf("Required: %v", err)
	}
}

func TestTransactorRunNestedJoinsRollbackCauseErrors(t *testing.T) {
	runtimeScope := NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(testConfig(t)), testLogger()).(*defaultScope)
	if err := runtimeScope.Session().AutoMigrate(&runRecord{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}

	cause := errors.New("nested rollback cause")
	rollbackErr := errors.New("rollback to savepoint failed")
	err := runtimeScope.Transactor().Required(context.Background(), func(txScope scope.Scope, tx scope.Transaction) error {
		parent := &stubParentTransaction{inner: defaultTransactionFromTest(t, tx), rollbackToErr: rollbackErr}
		joined := txScope.Transactor().(*defaultTransactor).runNested(tx.Context(), parent, scope.TransactionOptions{SavepointName: "cause_sp"}, func(_ scope.Scope, nestedTx scope.Transaction) error {
			defaultTransactionFromTest(t, nestedTx).markRollback(cause)
			return nil
		})
		if !errors.Is(joined, cause) || !errors.Is(joined, rollbackErr) {
			t.Fatalf("runNested joined rollback cause = %v", joined)
		}
		return joined
	})
	if !errors.Is(err, cause) || !errors.Is(err, rollbackErr) {
		t.Fatalf("Required joined rollback cause = %v", err)
	}
}

func TestTransactorRunNestedJoinsRollbackErrors(t *testing.T) {
	runtimeScope := NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(testConfig(t)), testLogger()).(*defaultScope)
	if err := runtimeScope.Session().AutoMigrate(&runRecord{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}

	nestedErr := errors.New("nested failure")
	rollbackErr := errors.New("rollback to savepoint failed")
	err := runtimeScope.Transactor().Required(context.Background(), func(txScope scope.Scope, tx scope.Transaction) error {
		parent := &stubParentTransaction{inner: defaultTransactionFromTest(t, tx), rollbackToErr: rollbackErr}
		transactor := txScope.Transactor().(*defaultTransactor)
		joined := transactor.runNested(tx.Context(), parent, scope.TransactionOptions{SavepointName: "join_sp"}, func(scope.Scope, scope.Transaction) error {
			return nestedErr
		})
		if !errors.Is(joined, nestedErr) || !errors.Is(joined, rollbackErr) {
			t.Fatalf("runNested joined error = %v", joined)
		}
		return joined
	})
	if !errors.Is(err, nestedErr) || !errors.Is(err, rollbackErr) {
		t.Fatalf("Required joined error = %v", err)
	}
}

func TestDefaultScopeFactoryReturnsLiveScope(t *testing.T) {
	created := scope.NewScopeByName("default", context.Background(), scopetest.FactoryInputFromConfig(testConfig(t)), testLogger())
	if created == nil {
		t.Fatal("expected default scope from registered factory")
	}
	if created.Session() == nil {
		t.Fatal("expected scope session from factory success path")
	}
}

func TestDefaultTransactionReleaseSavepointOnLiveSession(t *testing.T) {
	runtimeScope := NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(testConfig(t)), testLogger()).(*defaultScope)
	err := runtimeScope.Transactor().Required(context.Background(), func(_ scope.Scope, tx scope.Transaction) error {
		const sp = "release_me"
		if err := tx.Savepoint(sp); err != nil {
			return err
		}
		return tx.ReleaseSavepoint(sp)
	})
	if err != nil {
		t.Fatalf("ReleaseSavepoint on sqlite session: %v", err)
	}
}
