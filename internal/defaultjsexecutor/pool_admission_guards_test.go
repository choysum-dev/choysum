// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultjsexecutor

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/choysum-dev/choysum/pkg/jsengine"
)

func TestPoolAdmissionRejectsStoppingAndStopped(t *testing.T) {
	t.Parallel()

	exec := &JsExecutor{options: &JsExecutorOption{minPoolSize: 1, maxPoolSize: 1, queueSize: 1}}
	p := newPool(exec)
	exec.pool = p
	th := newThread(exec, "parked", 1)
	p.threads.Store(uint32(1), th)
	ids := []uint32{1}
	p.threadIds.Store(&ids)
	atomic.StoreUint32(&p.threadCount, 1)

	p.setState(poolStateStopping)
	if _, err := p.createThread(); !errors.Is(err, errPoolStopping) {
		t.Fatalf("createThread(stopping) = %v", err)
	}
	if p.selectThread(&jsengine.JsRequest{}) != nil {
		t.Fatal("selectThread(stopping) returned a thread")
	}
	if err := p.reload(); !errors.Is(err, errPoolStopping) {
		t.Fatalf("reload(stopping) = %v", err)
	}
	if got := atomic.LoadUint32(&p.threadCount); got != 1 {
		t.Fatalf("threadCount = %d, want 1", got)
	}

	p.setState(poolStateStopped)
	if _, err := p.createThread(); !errors.Is(err, errPoolStopped) {
		t.Fatalf("createThread(stopped) = %v", err)
	}
}

func TestWarmupSkipsWhenMinPoolIsZero(t *testing.T) {
	t.Parallel()

	exec := &JsExecutor{options: &JsExecutorOption{minPoolSize: 0, maxPoolSize: 1, queueSize: 1}}
	p := newPool(exec)
	if err := p.warmupMinThreadsParallel(); err != nil {
		t.Fatalf("warmupMinThreadsParallel() error = %v", err)
	}
	if got := atomic.LoadUint32(&p.threadCount); got != 0 {
		t.Fatalf("threadCount = %d, want 0", got)
	}
}

func TestPerformCleanupSkipsWhenPoolIsNotRunning(t *testing.T) {
	t.Parallel()

	exec := &JsExecutor{options: &JsExecutorOption{
		minPoolSize:   0,
		maxPoolSize:   2,
		queueSize:     1,
		maxExecutions: 1,
	}}
	p := newPool(exec)
	exec.pool = p
	th := newThread(exec, "idle", 1)
	atomic.StoreUint32(&th.taskID, 5)
	p.threads.Store(uint32(1), th)
	atomic.StoreUint32(&p.threadCount, 2)
	p.setState(poolStateCold)

	p.performCleanup()

	if _, ok := p.threads.Load(uint32(1)); !ok {
		t.Fatal("cleanup removed a thread while the pool was cold")
	}
	if got := atomic.LoadUint32(&p.threadCount); got != 2 {
		t.Fatalf("threadCount = %d, want 2", got)
	}
}

func TestReplenishStopsAfterPoolLeavesRunning(t *testing.T) {
	t.Parallel()

	exec := &JsExecutor{options: &JsExecutorOption{minPoolSize: 4, maxPoolSize: 4, queueSize: 1}}
	p := newPool(exec)
	exec.pool = p
	t.Cleanup(func() { _ = p.stop() })
	p.setState(poolStateRunning)
	exec.engineFactory = func() (JsEngine, error) {
		p.setState(poolStateStopping)
		return &mockEngine{}, nil
	}

	p.replenish()

	if got := atomic.LoadUint32(&p.threadCount); got != 1 {
		t.Fatalf("threadCount = %d, want 1 after the pool left running", got)
	}
	if p.getState() != poolStateStopping {
		t.Fatalf("state = %s, want stopping", p.getState())
	}
}

func TestGetOrCreateThreadLogsLoadTriggeredCreate(t *testing.T) {
	t.Parallel()

	var logs bytes.Buffer
	exec := &JsExecutor{
		logger: slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})),
		options: &JsExecutorOption{
			minPoolSize:     0,
			maxPoolSize:     2,
			queueSize:       1,
			createThreshold: 0.5,
			selectThreshold: 0.75,
		},
		engineFactory: mockEngineFactory(),
	}
	p := newPool(exec)
	exec.pool = p
	t.Cleanup(func() { _ = p.stop() })
	p.setState(poolStateRunning)

	th, err := p.getOrCreateThread(nil)
	if err != nil {
		t.Fatalf("getOrCreateThread() error = %v", err)
	}
	if th == nil {
		t.Fatal("getOrCreateThread() returned nil")
	}
	if got := atomic.LoadUint32(&p.threadCount); got != 1 {
		t.Fatalf("threadCount = %d, want 1", got)
	}
	if !strings.Contains(logs.String(), "thread creation triggered by load") {
		t.Fatalf("logs = %s", logs.String())
	}
}

func TestPoolExecutePrefersFinishedResultForCanceledContext(t *testing.T) {
	t.Parallel()

	exec := &JsExecutor{options: &JsExecutorOption{
		minPoolSize:     1,
		maxPoolSize:     1,
		queueSize:       256,
		createThreshold: 1,
		selectThreshold: 1,
	}}
	p := newPool(exec)
	exec.pool = p
	p.setState(poolStateRunning)
	th := newThread(exec, "idle", 1)
	th.setState(threadStateRunning)
	p.threads.Store(uint32(1), th)
	ids := []uint32{1}
	p.threadIds.Store(&ids)
	atomic.StoreUint32(&p.threadCount, 1)
	// The worker is not started. Close its channels so a later stop cannot
	// block on an action nobody will receive.
	t.Cleanup(th.closeOwnedChannels)

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	missing := newTask(ctx, &jsengine.JsRequest{Id: "missing-result"})
	got, err := p.execute(missing)
	if got != nil || !errors.Is(err, context.Canceled) {
		t.Fatalf("execute(no result) = (%v, %v), want context.Canceled", got, err)
	}

	// The result is already buffered and the context is already canceled, so
	// both select arms return that response. Repeating the call covers the
	// ctx.Done arm without the assertion depending on which arm is chosen.
	want := &jsengine.JsResponse{Id: "already-finished"}
	for range 128 {
		task := newTask(ctx, &jsengine.JsRequest{Id: "already-finished"})
		task.resultChan <- &taskResult{response: want}
		got, err = p.execute(task)
		if err != nil || got != want {
			t.Fatalf("execute(buffered) = (%v, %v), want the buffered response", got, err)
		}
	}
}
