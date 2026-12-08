// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package mdns

import (
	"testing"
	"time"
)

func TestResetBrowseTimerDrainsExpiredTimer(t *testing.T) {
	t.Parallel()
	timer := time.NewTimer(time.Millisecond)
	select {
	case <-timer.C:
	case <-time.After(time.Second):
		t.Fatal("expected timer to expire before reset")
	}
	resetBrowseTimer(timer, 5*time.Millisecond)
	select {
	case <-timer.C:
	case <-time.After(time.Second):
		t.Fatal("timer should fire after draining expired channel and reset")
	}
}
