// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package scope

import (
	"context"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
	"gorm.io/gorm"
)

type namedDialector struct {
	gorm.Dialector
	name string
}

func (d namedDialector) Name() string { return d.name }

func TestRuntimeOptionsFromScopeNilScopeGuards(t *testing.T) {
	if _, ok := CompileRuntimeOptionsFromScope(nil); ok {
		t.Fatal("CompileRuntimeOptionsFromScope(nil) ok = true")
	}
	if _, ok := AuthRuntimeOptionsFromScope(nil); ok {
		t.Fatal("AuthRuntimeOptionsFromScope(nil) ok = true")
	}
	if _, ok := ServerRuntimeOptionsFromScope(nil); ok {
		t.Fatal("ServerRuntimeOptionsFromScope(nil) ok = true")
	}
	if _, ok := TaskRuntimeOptionsFromScope(nil); ok {
		t.Fatal("TaskRuntimeOptionsFromScope(nil) ok = true")
	}
	if _, ok := RuntimeEnvironmentOptionsFromScope(nil); ok {
		t.Fatal("RuntimeEnvironmentOptionsFromScope(nil) ok = true")
	}
	if _, ok := DocumentRuntimeOptionsFromScope(nil); ok {
		t.Fatal("DocumentRuntimeOptionsFromScope(nil) ok = true")
	}
	if _, ok := DatabaseRuntimeOptionsFromScope(nil); ok {
		t.Fatal("DatabaseRuntimeOptionsFromScope(nil) ok = true")
	}
	if LogConfigFromScope(noCarrierScope{}) != nil {
		t.Fatal("LogConfigFromScope(no carrier) != nil")
	}
}

func TestCloneHelpersNilNestedBranches(t *testing.T) {
	authInput := factoryTestInput{
		environment: "default",
		cfg: &config.Config{
			Auth: &config.AuthConfig{Enabled: false, Type: "jwt", JWT: nil},
		},
	}
	if _, ok := AuthRuntimeOptionsFromInput(authInput); !ok {
		t.Fatal("AuthRuntimeOptionsFromInput nil JWT ok = false")
	}

	serverInput := factoryTestInput{environment: "default", cfg: &config.Config{}}
	if _, ok := ServerRuntimeOptionsFromInput(serverInput); !ok {
		t.Fatal("ServerRuntimeOptionsFromInput empty server ok = false")
	}

	docInput := factoryTestInput{
		environment: "default",
		cfg: &config.Config{
			Document: &config.DocumentConfig{Attachment: nil},
		},
	}
	if _, ok := DocumentRuntimeOptionsFromInput(docInput); !ok {
		t.Fatal("DocumentRuntimeOptionsFromInput nil attachment ok = false")
	}

	envInput := factoryTestInput{
		environment: "default",
		cfg: &config.Config{
			FrontendEnv: nil,
			BackendEnv:  nil,
		},
	}
	if opts, ok := RuntimeEnvironmentOptionsFromInput(envInput); !ok {
		t.Fatal("RuntimeEnvironmentOptionsFromInput nil env maps ok = false")
	} else if opts.FrontendEnv != nil || opts.BackendEnv != nil {
		t.Fatalf("cloneAnyMap(nil) = %#v", opts)
	}
}

func TestSessionFromContextViaScopeCarrier(t *testing.T) {
	sess := openSQLiteSession(t)
	scope := &runSessionTestScope{ctx: context.Background(), session: sess}
	ctx := ContextWithScope(context.Background(), scope)

	got, ok := SessionFromContext(ctx)
	if !ok || got != sess {
		t.Fatalf("SessionFromContext(scope ctx) = %#v ok=%v", got, ok)
	}

	tx := &contextTestTransaction{ctx: context.Background(), session: nil}
	ctx = ContextWithTransaction(context.Background(), tx)
	if _, ok := SessionFromContext(ctx); ok {
		t.Fatal("SessionFromContext(tx nil session) ok = true")
	}
}

func TestDBForScopeWithoutContext(t *testing.T) {
	sess := openSQLiteSession(t)
	scope := &runSessionTestScope{ctx: context.Background(), session: sess}
	db, ok := DBForScope(nil, scope)
	if !ok || db == nil {
		t.Fatalf("DBForScope(nil ctx) = %#v ok=%v", db, ok)
	}
	if db.Statement == nil {
		t.Fatalf("DBForScope(nil ctx) = %#v", db)
	}
}

func TestContextWithTransactionNilContext(t *testing.T) {
	tx := &contextTestTransaction{ctx: context.Background(), session: &Session{}}
	ctx := ContextWithTransaction(nil, tx)
	if ctx == nil {
		t.Fatal("ContextWithTransaction(nil) = nil")
	}
	if loaded, ok := TransactionFromContext(ctx); !ok || loaded != tx {
		t.Fatalf("TransactionFromContext = %#v ok=%v", loaded, ok)
	}
	if _, ok := TransactionFromContext(nil); ok {
		t.Fatal("TransactionFromContext(nil) ok = true")
	}
}

func TestReleaseSavepointDialectBranches(t *testing.T) {
	sess := openSQLiteSession(t)
	txDB := sess.Begin()
	if txDB.Error != nil {
		t.Fatalf("Begin: %v", txDB.Error)
	}
	t.Cleanup(func() {
		_ = txDB.Rollback().Error
	})
	txSess := &Session{DB: txDB}

	if err := txSess.Savepoint("sp_cov"); err != nil {
		t.Fatalf("Savepoint: %v", err)
	}
	orig := txSess.Dialector
	t.Cleanup(func() { txSess.Dialector = orig })

	for _, dialect := range []string{"postgres", "mysql"} {
		txSess.Dialector = namedDialector{Dialector: orig, name: dialect}
		_ = txSess.ReleaseSavepoint("sp_cov")
	}

	plain := openSQLiteSession(t)
	plain.Dialector = namedDialector{Dialector: plain.Dialector, name: "other"}
	if err := plain.ReleaseSavepoint("ignored"); err != nil {
		t.Fatalf("default dialect ReleaseSavepoint = %v", err)
	}
}