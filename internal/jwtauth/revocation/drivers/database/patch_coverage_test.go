// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package database

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth/autherrors"
)

func TestEnsureAuthTokenStoreColumnsNilSession(t *testing.T) {
	if err := ensureAuthTokenStoreColumns(nil, "auth_token"); err == nil || !strings.Contains(err.Error(), "database session is unavailable") {
		t.Fatalf("nil session error = %v", err)
	}
}

func TestNewDatabaseStoreFailsWhenSessionIsUnavailable(t *testing.T) {
	_, err := NewDatabaseStore(newDatabaseTestScope(nil))
	if err == nil || !autherrors.IsAuthError(err, autherrors.ErrRevocationStoreFailed) {
		t.Fatalf("expected revocation store init failure, got %v", err)
	}
	if !strings.Contains(err.Error(), "database session is unavailable") {
		t.Fatalf("expected missing session error, got %v", err)
	}
}
