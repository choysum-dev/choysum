// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scopetest

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

type stubScope struct {
	ctx     context.Context
	session *scope.Session
	cfg     *config.Config
}

func (e *stubScope) Run(fn func(scope.Scope) error) error { return fn(e) }
func (e *stubScope) Transactor() scope.Transactor {
	return NewPassthroughTransactor(e)
}
func (e *stubScope) Session() *scope.Session { return e.session }
func (e *stubScope) WithContext(ctx context.Context) scope.Scope {
	clone := *e
	clone.ctx = ctx
	return &clone
}
func (e *stubScope) Context() context.Context {
	if e.ctx != nil {
		return e.ctx
	}
	return context.Background()
}
func (e *stubScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}
func (e *stubScope) Config() *config.Config { return e.cfg }
func (e *stubScope) FactoryInput() scope.FactoryInput {
	return FactoryInputFromConfig(e.cfg)
}

func TestPassthroughTransactor(t *testing.T) {
	root := &stubScope{ctx: context.Background(), session: &scope.Session{}, cfg: &config.Config{}}
	tr := NewPassthroughTransactor(root)

	t.Run("required creates transaction when absent", func(t *testing.T) {
		called := false
		err := tr.Required(context.Background(), func(s scope.Scope, tx scope.Transaction) error {
			called = true
			if tx == nil {
				t.Fatal("expected transaction")
			}
			if tx.Context() == nil {
				t.Fatal("expected tx context")
			}
			if tx.Session() != root.session {
				t.Fatalf("session = %#v", tx.Session())
			}
			return nil
		})
		if err != nil || !called {
			t.Fatalf("Required() err=%v called=%v", err, called)
		}
	})

	t.Run("do defaults empty propagation to required", func(t *testing.T) {
		err := tr.Do(context.Background(), scope.TransactionOptions{}, func(scope.Scope, scope.Transaction) error {
			return nil
		})
		if err != nil {
			t.Fatalf("Do(empty propagation) = %v", err)
		}
	})

	t.Run("required reuses existing transaction", func(t *testing.T) {
		existing := &passthroughTransaction{ctx: context.Background(), session: root.session}
		ctx := scope.ContextWithTransaction(context.Background(), existing)
		err := tr.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationRequired}, func(_ scope.Scope, tx scope.Transaction) error {
			if tx != existing {
				t.Fatalf("expected existing tx, got %#v", tx)
			}
			return nil
		})
		if err != nil {
			t.Fatalf("Do(reuse) = %v", err)
		}
	})

	t.Run("nil context still runs required", func(t *testing.T) {
		err := tr.Do(nil, scope.TransactionOptions{Propagation: scope.PropagationRequired}, func(scope.Scope, scope.Transaction) error {
			return nil
		})
		if err != nil {
			t.Fatalf("Do(nil ctx) = %v", err)
		}
	})

	t.Run("requires new and nested are unsupported", func(t *testing.T) {
		if err := tr.RequiresNew(context.Background(), func(scope.Scope, scope.Transaction) error { return nil }); !errors.Is(err, scope.ErrRequiresNewUnsupported) {
			t.Fatalf("RequiresNew() = %v", err)
		}
		if err := tr.Nested(context.Background(), func(scope.Scope, scope.Transaction) error { return nil }); !errors.Is(err, scope.ErrNestedUnsupported) {
			t.Fatalf("Nested() = %v", err)
		}
	})

	t.Run("invalid propagation", func(t *testing.T) {
		err := tr.Do(context.Background(), scope.TransactionOptions{Propagation: "nope"}, func(scope.Scope, scope.Transaction) error {
			return nil
		})
		if err == nil || !errors.Is(err, scope.ErrInvalidTransactionPropagation) {
			t.Fatalf("Do(invalid) = %v", err)
		}
	})

	t.Run("transaction nil guards and session savepoints", func(t *testing.T) {
		var nilTx *passthroughTransaction
		if nilTx.Context() != nil {
			t.Fatal("nil Context() should be nil")
		}
		if nilTx.Session() != nil {
			t.Fatal("nil Session() should be nil")
		}
		if err := nilTx.Savepoint("sp"); !errors.Is(err, scope.ErrSessionUnavailable) {
			t.Fatalf("nil Savepoint() = %v", err)
		}
		if err := nilTx.RollbackToSavepoint("sp"); !errors.Is(err, scope.ErrSessionUnavailable) {
			t.Fatalf("nil RollbackToSavepoint() = %v", err)
		}
		if err := nilTx.ReleaseSavepoint("sp"); !errors.Is(err, scope.ErrSessionUnavailable) {
			t.Fatalf("nil ReleaseSavepoint() = %v", err)
		}

		noSession := &passthroughTransaction{}
		if err := noSession.Savepoint("sp"); !errors.Is(err, scope.ErrSessionUnavailable) {
			t.Fatalf("Savepoint(nil session) = %v", err)
		}

		withSession := &passthroughTransaction{session: &scope.Session{}}
		if err := withSession.Savepoint("sp"); !errors.Is(err, scope.ErrSessionUnavailable) {
			t.Fatalf("Savepoint(empty session) = %v", err)
		}
		if err := withSession.RollbackToSavepoint("sp"); !errors.Is(err, scope.ErrSessionUnavailable) {
			t.Fatalf("RollbackToSavepoint(empty session) = %v", err)
		}
		if err := withSession.ReleaseSavepoint("sp"); !errors.Is(err, scope.ErrSessionUnavailable) {
			t.Fatalf("ReleaseSavepoint(empty session) = %v", err)
		}
	})
}
