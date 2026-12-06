// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package memory

import (
	"context"
	"testing"

	"github.com/choysum-dev/choysum/internal/jwtauth/revocation"
)

func TestMemoryStoreRevokeAllEmptyUserAndClearsIndex(t *testing.T) {
	storeIface, err := NewMemoryStore(newMemoryScope())
	if err != nil {
		t.Fatal(err)
	}
	store := storeIface.(*MemoryStore)
	t.Cleanup(func() { _ = store.Close() })

	n, err := store.RevokeAllUserTokens(context.Background(), "nobody", "", "because")
	if err != nil || n != 0 {
		t.Fatalf("empty user = (%d, %v)", n, err)
	}

	store.mu.Lock()
	store.userIndex["user-1"] = []string{"only"}
	store.mu.Unlock()
	n, err = store.RevokeAllUserTokens(context.Background(), "user-1", "", "")
	if err != nil || n != 1 {
		t.Fatalf("revoke all = (%d, %v)", n, err)
	}
	store.mu.Lock()
	_, indexed := store.userIndex["user-1"]
	tok, ok := store.tokens["only"].(*revocation.StandardToken)
	var reason, userID string
	if ok {
		reason = tok.GetReason()
		userID = tok.GetUserID()
	}
	store.mu.Unlock()
	if indexed {
		t.Fatal("user index still contains user-1")
	}
	if !ok || reason != "bulk revocation" || userID != "user-1" {
		t.Fatalf("revoked token ok=%v reason=%q user=%q", ok, reason, userID)
	}
}
