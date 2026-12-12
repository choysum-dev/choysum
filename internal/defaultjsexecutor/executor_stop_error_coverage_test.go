// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultjsexecutor

import (
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/jsengine"
)

func TestJsExecutorStartReturnsPoolStopErrorDuringStopRequested(t *testing.T) {
	blocker := newStartWarmupBlocker()
	executor := &JsExecutor{
		options:       &JsExecutorOption{minPoolSize: 1, maxPoolSize: 1, queueSize: 1},
		engineFactory: blocker.factory(),
		state:         uint32(executorStateNew),
	}
	executor.pool = newPool(executor)

	stopErr := errors.New("pool stop failed during start")
	prev := poolStopReturnErr
	poolStopReturnErr = stopErr
	t.Cleanup(func() { poolStopReturnErr = prev })

	startDone := make(chan error, 1)
	go func() { startDone <- executor.Start() }()

	select {
	case <-blocker.loadStarted:
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for Start warmup")
	}

	stopDone := make(chan error, 1)
	go func() { stopDone <- executor.Stop() }()

	deadline := time.After(2 * time.Second)
	ticker := time.NewTicker(5 * time.Millisecond)
	defer ticker.Stop()
	for {
		executor.controlMu.Lock()
		requested := executor.stopRequested
		executor.controlMu.Unlock()
		if requested {
			break
		}
		select {
		case <-deadline:
			t.Fatal("timeout waiting for stopRequested")
		case <-ticker.C:
		}
	}

	close(blocker.releaseLoad)

	if err := <-startDone; !errors.Is(err, stopErr) {
		t.Fatalf("Start() = %v, want %v", err, stopErr)
	}
	if err := <-stopDone; !errors.Is(err, stopErr) {
		t.Fatalf("Stop() = %v, want %v", err, stopErr)
	}
}

func TestJsExecutorReloadReturnsPoolStopErrorDuringStopRequested(t *testing.T) {
	reloadStarted := make(chan struct{})
	releaseReload := make(chan struct{})
	var loadCount atomic.Int32
	var reloadOnce sync.Once

	factory := func() (jsengine.JsEngine, error) {
		return &mockEngine{
			loadFunc: func(scripts []*JsScript) error {
				if loadCount.Add(1) > 1 {
					reloadOnce.Do(func() { close(reloadStarted) })
					<-releaseReload
				}
				_ = scripts
				return nil
			},
		}, nil
	}

	executor, err := newExecutorForTest(
		WithJsEngine(factory),
		func(e *JsExecutor) {
			e.options.minPoolSize = 1
			e.options.maxPoolSize = 1
		},
	)
	if err != nil {
		t.Fatalf("newExecutorForTest: %v", err)
	}
	if err := executor.Start(); err != nil {
		t.Fatalf("Start: %v", err)
	}
	t.Cleanup(func() { _ = executor.Stop() })

	stopErr := errors.New("pool stop failed during reload")
	prev := poolStopReturnErr
	poolStopReturnErr = stopErr
	t.Cleanup(func() { poolStopReturnErr = prev })

	reloadDone := make(chan error, 1)
	go func() { reloadDone <- executor.Reload() }()

	select {
	case <-reloadStarted:
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for reload to block")
	}

	stopDone := make(chan error, 1)
	go func() { stopDone <- executor.Stop() }()

	deadline := time.After(2 * time.Second)
	ticker := time.NewTicker(5 * time.Millisecond)
	defer ticker.Stop()
	for {
		executor.controlMu.Lock()
		requested := executor.stopRequested
		executor.controlMu.Unlock()
		if requested {
			break
		}
		select {
		case <-deadline:
			t.Fatal("timeout waiting for stopRequested during reload")
		case <-ticker.C:
		}
	}

	close(releaseReload)

	if err := <-reloadDone; !errors.Is(err, stopErr) {
		t.Fatalf("Reload() = %v, want %v", err, stopErr)
	}
	if err := <-stopDone; !errors.Is(err, stopErr) {
		t.Fatalf("Stop() = %v, want %v", err, stopErr)
	}
}
