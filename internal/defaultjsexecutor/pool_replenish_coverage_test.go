// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultjsexecutor

import (
	"testing"
)

func TestPoolRequestReplenishDefaultBranchWhenChannelFull(t *testing.T) {
	exec := &JsExecutor{
		engineFactory: mockEngineFactory(),
		options:       &JsExecutorOption{minPoolSize: 1, maxPoolSize: 1, queueSize: 1},
	}
	p := newPool(exec)
	p.setState(poolStateRunning)

	p.replenishChan <- struct{}{}
	p.requestReplenish()
	if len(p.replenishChan) != 1 {
		t.Fatalf("replenishChan len = %d, want 1 after full-channel request", len(p.replenishChan))
	}
}
