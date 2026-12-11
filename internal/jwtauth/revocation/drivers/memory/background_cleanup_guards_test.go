// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package memory

import (
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/jwtauth/revocation"
	"github.com/choysum-dev/choysum/pkg/auth"
)

func TestMemoryStoreBackgroundCleanupRunsOnTicker(t *testing.T) {
	original := memoryRevocationCleanupInterval
	t.Cleanup(func() { memoryRevocationCleanupInterval = original })
	memoryRevocationCleanupInterval = 5 * time.Millisecond

	storeIface, err := NewMemoryStore(newMemoryScope())
	if err != nil {
		t.Fatalf("NewMemoryStore: %v", err)
	}
	store := storeIface.(*MemoryStore)
	t.Cleanup(func() { _ = store.Close() })

	store.mu.Lock()
	store.tokens["expired-ticker"] = &revocation.StandardToken{
		TokenID: "expired-ticker", UserID: "user-ticker", TokenType: auth.AccessToken,
		RevokedAt: time.Now(), ExpiresAt: time.Now().Add(-time.Minute), Reason: "old",
	}
	store.userIndex["user-ticker"] = []string{"expired-ticker"}
	store.mu.Unlock()

	deadline := time.After(2 * time.Second)
	for {
		store.mu.RLock()
		_, present := store.tokens["expired-ticker"]
		store.mu.RUnlock()
		if !present {
			return
		}
		select {
		case <-deadline:
			t.Fatal("background cleanup did not remove expired token")
		case <-time.After(10 * time.Millisecond):
		}
	}
}
