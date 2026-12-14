// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"testing"
	"time"
)

func TestDrainWatchDebounceTimerAfterFired(t *testing.T) {
	timer := time.NewTimer(time.Millisecond)
	time.Sleep(20 * time.Millisecond)
	drainWatchDebounceTimer(timer)
	drainWatchDebounceTimer(nil)
}
