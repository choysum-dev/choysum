// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package database

import (
	"context"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth/autherrors"
	"gorm.io/gorm"
)

func TestDatabaseStoreNilContextUsesStoreContext(t *testing.T) {
	session := newDatabaseTestSession(t, "nilctx.db")
	precreateAuthTokenTable(t, session)
	store, err := NewDatabaseStore(newDatabaseTestScope(session))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })

	var nilCtx context.Context
	revoked, err := store.IsRevoked(nilCtx, "missing-token")
	if err != nil || revoked {
		t.Fatalf("IsRevoked = (%v, %v)", revoked, err)
	}
	n, err := store.RevokeAllUserTokens(nilCtx, "user-x", "keep", "why")
	if err != nil || n != 0 {
		t.Fatalf("RevokeAllUserTokens = (%d, %v)", n, err)
	}
	n, err = store.CleanExpired(nilCtx)
	if err != nil || n != 0 {
		t.Fatalf("CleanExpired = (%d, %v)", n, err)
	}
}

func TestWithDBReportsMissingSession(t *testing.T) {
	store := &DatabaseStore{
		runtimeScope: newDatabaseTestScope(nil),
		tableName:    "auth_token",
		ctx:          context.Background(),
		cancel:       func() {},
	}
	err := store.withDB(context.Background(), func(*gorm.DB) error { return nil })
	if err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) || !strings.Contains(err.Error(), "database session is unavailable") {
		t.Fatalf("withDB = %v", err)
	}
}
