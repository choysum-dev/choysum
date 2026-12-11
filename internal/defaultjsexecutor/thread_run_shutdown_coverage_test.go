// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultjsexecutor

import (
	"testing"
	"time"
)

func TestThreadRunExitsOnClosedActionQueueFirstSelect(t *testing.T) {
	exec := &JsExecutor{
		engineFactory: mockEngineFactory(),
		options:       &JsExecutorOption{queueSize: 1},
	}
	th := newThread(exec, "t_closed_action_first_select", 885)
	close(th.actionQueue)
	go th.run()

	select {
	case err := <-th.initCh:
		if err != nil {
			t.Fatalf("thread init failed: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for thread init")
	}

	select {
	case <-th.doneCh:
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for thread shutdown")
	}
}

func TestThreadRunExitsOnClosedActionQueueBlockingSelect(t *testing.T) {
	exec := &JsExecutor{
		engineFactory: mockEngineFactory(),
		options:       &JsExecutorOption{queueSize: 1},
	}
	th := newThread(exec, "t_closed_action_blocking_select", 886)
	go th.run()

	select {
	case err := <-th.initCh:
		if err != nil {
			t.Fatalf("thread init failed: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for thread init")
	}

	go func() {
		time.Sleep(30 * time.Millisecond)
		close(th.actionQueue)
	}()

	select {
	case <-th.doneCh:
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for thread shutdown")
	}
}

func TestCloseChanSafelyIgnoresDoubleClose(t *testing.T) {
	closeChanSafely[struct{}](nil)
	ch := make(chan struct{})
	closeChanSafely(ch)
	closeChanSafely(ch)
}

func TestRecoverClosePanicConsumesPanic(t *testing.T) {
	defer func() {
		if recover() != nil {
			t.Fatal("expected recoverClosePanic to swallow panic")
		}
	}()
	func() {
		defer recoverClosePanic()
		panic("close panic")
	}()
}
