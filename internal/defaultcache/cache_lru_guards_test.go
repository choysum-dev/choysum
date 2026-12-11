// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultcache

import (
	"errors"
	"testing"

	lru "github.com/hashicorp/golang-lru/v2"
)

func TestNewInMemoryPropagatesLRUConstructionError(t *testing.T) {
	t.Parallel()
	original := newLRUCache
	t.Cleanup(func() { newLRUCache = original })
	newLRUCache = func(int) (*lru.Cache[string, *storedEntry], error) {
		return nil, errors.New("lru boom")
	}

	if _, err := NewInMemory(Options{MaxEntries: 4}); err == nil || err.Error() != "lru boom" {
		t.Fatalf("NewInMemory() error = %v, want lru boom", err)
	}
}
