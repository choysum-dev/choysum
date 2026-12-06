// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultscope

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestDefaultTransactionNilGuards_I12(t *testing.T) {
	t.Parallel()
	var tx *defaultTransaction
	if ctx := tx.Context(); ctx != nil {
		t.Fatalf("nil Context = %v", ctx)
	}
	if sess := tx.Session(); sess != nil {
		t.Fatalf("nil Session = %v", sess)
	}
	if err := tx.Savepoint("sp"); !errors.Is(err, scope.ErrSessionUnavailable) {
		t.Fatalf("Savepoint = %v", err)
	}
	if err := tx.RollbackToSavepoint("sp"); !errors.Is(err, scope.ErrSessionUnavailable) {
		t.Fatalf("RollbackToSavepoint = %v", err)
	}
	if err := tx.ReleaseSavepoint("sp"); !errors.Is(err, scope.ErrSessionUnavailable) {
		t.Fatalf("ReleaseSavepoint = %v", err)
	}
	tx.markRollback(errors.New("ignored"))
	if got := tx.rollbackCause(); got != nil {
		t.Fatalf("nil rollbackCause = %v", got)
	}

	zero := &defaultTransaction{}
	zero.markRollback(errors.New("ignored-zero"))
	if got := zero.rollbackCause(); got != nil {
		t.Fatalf("zero-value rollbackCause = %v", got)
	}

	tx = &defaultTransaction{state: &transactionState{}}
	tx.markRollback(nil)
	if tx.state.rollbackCause != nil {
		t.Fatal("nil err should not set cause")
	}
	first := errors.New("first")
	second := errors.New("second")
	tx.markRollback(first)
	tx.markRollback(second)
	if !errors.Is(tx.rollbackCause(), first) {
		t.Fatalf("cause = %v want first", tx.rollbackCause())
	}
}

func TestSQLiteFilePathFromDSN_I12(t *testing.T) {
	t.Parallel()
	if path, ok := sqliteFilePathFromDSN(""); ok || path != "" {
		t.Fatalf("empty = %q ok=%v", path, ok)
	}
	if path, ok := sqliteFilePathFromDSN(":memory:"); ok || path != "" {
		t.Fatalf("memory = %q ok=%v", path, ok)
	}
	if path, ok := sqliteFilePathFromDSN("postgres://localhost/db"); ok || path != "" {
		t.Fatalf("postgres = %q ok=%v", path, ok)
	}
	if path, ok := sqliteFilePathFromDSN("file::memory:"); ok || path != "" {
		t.Fatalf("file memory = %q ok=%v", path, ok)
	}
	got, ok := sqliteFilePathFromDSN("file:/tmp/choysum.sqlite")
	if !ok || got != "/tmp/choysum.sqlite" {
		t.Fatalf("file path = %q ok=%v", got, ok)
	}
	got, ok = sqliteFilePathFromDSN("/var/lib/choysum.sqlite")
	if !ok || got != "/var/lib/choysum.sqlite" {
		t.Fatalf("plain path = %q ok=%v", got, ok)
	}
}

func TestEnsureSQLiteParentDir_I12(t *testing.T) {
	t.Parallel()
	if err := ensureSQLiteParentDir(":memory:"); err != nil {
		t.Fatalf("memory: %v", err)
	}
	root := t.TempDir()
	nested := filepath.Join(root, "a", "b", "db.sqlite")
	if err := ensureSQLiteParentDir(nested); err != nil {
		t.Fatalf("nested: %v", err)
	}
	if st, err := os.Stat(filepath.Dir(nested)); err != nil || !st.IsDir() {
		t.Fatalf("parent dir missing: %v", err)
	}
	if err := ensureSQLiteParentDir("relative.sqlite"); err != nil {
		t.Fatalf("relative: %v", err)
	}
}

func TestFactoryInputNilScope_I12(t *testing.T) {
	t.Parallel()
	var s *defaultScope
	if got := s.FactoryInput(); got != nil {
		t.Fatalf("nil scope FactoryInput = %#v", got)
	}
	s = &defaultScope{}
	if got := s.FactoryInput(); got != nil {
		t.Fatalf("empty scope FactoryInput = %#v", got)
	}
}
