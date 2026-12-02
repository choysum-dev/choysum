// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultjsexecutor

import (
	"errors"
	"io"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	jsexecutorcontract "github.com/choysum-dev/choysum/pkg/jsexecutor"
)

func TestJsExecutor_LastLoadAppendTiming_NilReceiver(t *testing.T) {
	t.Parallel()
	var executor *JsExecutor
	if got := executor.LastLoadAppendTiming(); got != (jsexecutorcontract.LoadAppendTiming{}) {
		t.Fatalf("nil receiver timing = %#v, want zero", got)
	}
	executor.setLastLoadAppendTiming(jsexecutorcontract.LoadAppendTiming{Added: 1})
}

func TestJsExecutor_LoadAppend_ErrorWhenPoolNotInitialized(t *testing.T) {
	executor := &JsExecutor{}
	err := executor.LoadAppend(&JsScript{FileName: "a.js", Content: "1"})
	if err == nil || !strings.Contains(err.Error(), "thread pool is not initialized") {
		t.Fatalf("LoadAppend(nil pool) = %v", err)
	}
}

func TestJsExecutor_LoadAppend_ErrorWhenNotStarted(t *testing.T) {
	executor, err := newExecutorForTest(WithJsEngine(mockEngineFactory()))
	if err != nil {
		t.Fatalf("newExecutorForTest: %v", err)
	}
	err = executor.LoadAppend(&JsScript{FileName: "a.js", Content: "1"})
	if !errors.Is(err, errExecutorNotStarted) {
		t.Fatalf("LoadAppend(not started) = %v, want %v", err, errExecutorNotStarted)
	}
}

func TestJsExecutor_LoadAppend_StateBranches(t *testing.T) {
	tests := []struct {
		name          string
		state         executorState
		stopRequested bool
		want          error
	}{
		{name: "starting", state: executorStateStarting, want: errExecutorNotStarted},
		{name: "reloading", state: executorStateReloading, want: errExecutorReloading},
		{name: "running stop requested", state: executorStateRunning, stopRequested: true, want: errExecutorStopping},
		{name: "stopping", state: executorStateStopping, want: errExecutorStopping},
		{name: "stopped", state: executorStateStopped, want: errExecutorStopped},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			executor := newLifecycleBranchTestExecutor()
			executor.setState(tt.state)
			executor.stopRequested = tt.stopRequested
			err := executor.LoadAppend(&JsScript{FileName: "a.js", Content: "1"})
			if !errors.Is(err, tt.want) {
				t.Fatalf("LoadAppend() in state %s returned %v, want %v", tt.state, err, tt.want)
			}
		})
	}

	t.Run("unknown state no-op", func(t *testing.T) {
		executor := newLifecycleBranchTestExecutor()
		executor.setState(executorState(999))
		if err := executor.LoadAppend(&JsScript{FileName: "a.js", Content: "1"}); err != nil {
			t.Fatalf("LoadAppend(unknown state) = %v, want nil", err)
		}
	})
}

func TestJsExecutor_LoadAppend_DoesNotAppendOnLoadFailure(t *testing.T) {
	executor, err := newExecutorForTest(
		WithJsEngine(mockEngineFactory()),
		WithJsScripts(&JsScript{FileName: "a.js", Content: "1"}),
	)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if err := executor.Start(); err != nil {
		t.Fatalf("start: %v", err)
	}
	defer executor.Stop()

	err = executor.LoadAppend(&JsScript{FileName: "bad.js", Content: "x"})
	if err == nil || !strings.Contains(err.Error(), "load failed due to bad script") {
		t.Fatalf("LoadAppend(bad) = %v", err)
	}
	got := executor.GetJsScripts()
	if len(got) != 1 || got[0].FileName != "a.js" {
		t.Fatalf("scripts after failed append = %#v", got)
	}
}

func TestJsExecutor_LoadAppendRejectedDuringStop(t *testing.T) {
	tracker := &blockingReloadTracker{
		reloadLoadReady:   make(chan struct{}),
		releaseReloadLoad: make(chan struct{}),
	}
	executor, err := newExecutorForTest(
		WithJsEngine(func() (JsEngine, error) { return tracker.newEngine(), nil }),
	)
	if err != nil {
		t.Fatalf("create: %v", err)
	}
	if err := executor.Start(); err != nil {
		t.Fatalf("start: %v", err)
	}
	tracker.enableReloadBlocking()

	appendDone := make(chan error, 1)
	go func() {
		appendDone <- executor.LoadAppend(&JsScript{FileName: "during-stop.js", Content: "var a = 1;"})
	}()

	select {
	case <-tracker.reloadLoadReady:
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for LoadAppend to enter engine load")
	}

	stopDone := make(chan error, 1)
	go func() {
		stopDone <- executor.Stop()
	}()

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
			t.Fatal("timeout waiting for Stop() to mark stopRequested")
		case <-ticker.C:
		}
	}

	close(tracker.releaseReloadLoad)

	if err := <-appendDone; !errors.Is(err, errExecutorStopping) {
		t.Fatalf("expected errExecutorStopping, got %v", err)
	}
	if err := <-stopDone; err != nil {
		t.Fatalf("expected stop to succeed, got %v", err)
	}
}

type timedLoadMock struct {
	mockEngine
	scriptCount int
	byteCount   int
	evalMs      int64
	compileMs   int64
	loadDelay   time.Duration
}

func (m *timedLoadMock) LastLoadTiming() (int, int, int64, int64) {
	return m.scriptCount, m.byteCount, m.evalMs, m.compileMs
}

func (m *timedLoadMock) Load(scripts []*JsScript) error {
	if m.loadDelay > 0 {
		time.Sleep(m.loadDelay)
	}
	return m.mockEngine.Load(scripts)
}

func TestPool_loadAppend_TimingAndErrors(t *testing.T) {
	t.Run("admission error when stopping", func(t *testing.T) {
		exec := &JsExecutor{
			engineFactory: mockEngineFactory(),
			logger:        slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelDebug})),
			options:       &JsExecutorOption{minPoolSize: 1, maxPoolSize: 1, queueSize: 1},
		}
		p := newPool(exec)
		if err := p.start(); err != nil {
			t.Fatalf("start: %v", err)
		}
		p.setState(poolStateStopping)
		err := p.loadAppend([]*JsScript{{FileName: "a.js", Content: "1"}})
		if !errors.Is(err, errPoolStopping) {
			t.Fatalf("loadAppend(stopping) = %v, want %v", err, errPoolStopping)
		}
		_ = p.stop()
	})

	t.Run("thread load failure", func(t *testing.T) {
		exec := &JsExecutor{
			engineFactory: mockEngineFactory(),
			logger:        slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelDebug})),
			options:       &JsExecutorOption{minPoolSize: 1, maxPoolSize: 1, queueSize: 1},
		}
		p := newPool(exec)
		if err := p.start(); err != nil {
			t.Fatalf("start: %v", err)
		}
		defer p.stop()

		err := p.loadAppend([]*JsScript{{FileName: "bad.js", Content: "x"}})
		if err == nil || !strings.Contains(err.Error(), "failed to load-append thread") {
			t.Fatalf("loadAppend(bad) = %v", err)
		}
		timing := exec.LastLoadAppendTiming()
		if timing.ThreadCount != 1 || timing.Added != 1 {
			t.Fatalf("timing after error = %+v", timing)
		}
	})

	t.Run("records max thread and engine timing", func(t *testing.T) {
		var n atomic.Int32
		exec := &JsExecutor{
			engineFactory: func() (JsEngine, error) {
				id := n.Add(1)
				delay := time.Duration(0)
				evalMs := int64(3)
				compileMs := int64(1)
				if id == 2 {
					delay = 15 * time.Millisecond
					evalMs = 9
					compileMs = 7
				}
				return &timedLoadMock{
					mockEngine:  mockEngine{},
					scriptCount: 1,
					byteCount:   4,
					evalMs:      evalMs,
					compileMs:   compileMs,
					loadDelay:   delay,
				}, nil
			},
			logger: slog.New(slog.NewTextHandler(io.Discard, &slog.HandlerOptions{Level: slog.LevelDebug})),
			options: &JsExecutorOption{
				minPoolSize: 2,
				maxPoolSize: 2,
				queueSize:   1,
			},
		}
		p := newPool(exec)
		if err := p.start(); err != nil {
			t.Fatalf("start: %v", err)
		}
		defer p.stop()

		if err := p.loadAppend([]*JsScript{{FileName: "a.js", Content: "1234"}}); err != nil {
			t.Fatalf("loadAppend: %v", err)
		}
		timing := exec.LastLoadAppendTiming()
		if timing.EvalMsMax != 9 || timing.CompileProbeMsMax != 7 {
			t.Fatalf("timing maxes = eval %d compile %d, want 9 and 7", timing.EvalMsMax, timing.CompileProbeMsMax)
		}
		if timing.ThreadMsMax < 10 {
			t.Fatalf("thread_ms_max = %d, want slow thread to dominate", timing.ThreadMsMax)
		}
	})

	t.Run("admission error on second thread while stopping", func(t *testing.T) {
		ready := make(chan struct{})
		release := make(chan struct{})
		exec := &JsExecutor{
			engineFactory: func() (JsEngine, error) {
				return &blockingAppendHoldEngine{ready: ready, release: release}, nil
			},
			logger:  slog.Default(),
			options: &JsExecutorOption{minPoolSize: 2, maxPoolSize: 2, queueSize: 1},
		}
		p := newPool(exec)
		if err := p.start(); err != nil {
			t.Fatalf("start: %v", err)
		}

		appendDone := make(chan error, 1)
		go func() {
			appendDone <- p.loadAppend([]*JsScript{{FileName: "hold.js", Content: "1"}})
		}()

		select {
		case <-ready:
		case <-time.After(2 * time.Second):
			t.Fatal("timeout waiting for first thread LoadAppend to block")
		}

		p.setState(poolStateStopping)
		close(release)

		err := <-appendDone
		if !errors.Is(err, errPoolStopping) {
			t.Fatalf("loadAppend mid-stop = %v, want %v", err, errPoolStopping)
		}
		_ = p.stop()
	})
}

type blockingAppendHoldEngine struct {
	mockEngine
	ready   chan struct{}
	release chan struct{}
	once    sync.Once
}

func (e *blockingAppendHoldEngine) Load(scripts []*JsScript) error {
	for _, script := range scripts {
		if script != nil && script.FileName == "hold.js" {
			e.once.Do(func() { close(e.ready) })
			<-e.release
			return nil
		}
	}
	return nil
}

func TestThreadAction_String_LoadAppend(t *testing.T) {
	if got := actionLoadAppend.String(); got != "load_append" {
		t.Fatalf("actionLoadAppend.String() = %q, want load_append", got)
	}
}

func TestThread_loadAppend_Paths(t *testing.T) {
	t.Run("executeAction nil engine", func(t *testing.T) {
		exec := &JsExecutor{
			logger:  slog.Default(),
			options: &JsExecutorOption{queueSize: 1},
		}
		th := newThread(exec, "load_append_nil_engine", 901)
		th.setState(threadStateRunning)
		done := make(chan error, 1)
		th.executeAction(&threadActionRequest{
			action:  actionLoadAppend,
			scripts: []*JsScript{{FileName: "a.js", Content: "1"}},
			done:    done,
		})
		err := <-done
		if err == nil || !strings.Contains(err.Error(), "has no js engine for load append") {
			t.Fatalf("expected nil engine error, got %v", err)
		}
		if state := th.getState(); state != threadStateRunning {
			t.Fatalf("state = %s, want running", state)
		}
	})

	t.Run("executeAction load error logs timing", func(t *testing.T) {
		exec := &JsExecutor{
			logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
			options: &JsExecutorOption{queueSize: 1},
		}
		th := newThread(exec, "load_append_load_err", 902)
		th.jsEngine = &mockEngine{}
		th.setState(threadStateRunning)
		done := make(chan error, 1)
		th.executeAction(&threadActionRequest{
			action:  actionLoadAppend,
			scripts: []*JsScript{{FileName: "bad.js", Content: "12"}, nil},
			done:    done,
		})
		err := <-done
		if err == nil || !strings.Contains(err.Error(), "load failed due to bad script") {
			t.Fatalf("expected load error, got %v", err)
		}
	})

	t.Run("executeAction uses LastLoadTiming when available", func(t *testing.T) {
		exec := &JsExecutor{
			options: &JsExecutorOption{queueSize: 1},
		}
		th := newThread(exec, "load_append_timed", 903)
		th.jsEngine = &timedLoadMock{
			mockEngine:  mockEngine{},
			scriptCount: 2,
			byteCount:   8,
			evalMs:      11,
			compileMs:   5,
		}
		th.setState(threadStateRunning)
		done := make(chan error, 1)
		req := &threadActionRequest{
			action:  actionLoadAppend,
			scripts: []*JsScript{{FileName: "a.js", Content: "1"}},
			done:    done,
		}
		th.executeAction(req)
		if err := <-done; err != nil {
			t.Fatalf("executeAction: %v", err)
		}
		if req.evalMs != 11 || req.compileMs != 5 || req.bytes != 8 {
			t.Fatalf("request timing = eval=%d compile=%d bytes=%d", req.evalMs, req.compileMs, req.bytes)
		}
	})

	t.Run("loadAppend sendActionRequest failure", func(t *testing.T) {
		exec := &JsExecutor{
			engineFactory: mockEngineFactory(),
			options:       &JsExecutorOption{queueSize: 1},
		}
		th := newThread(exec, "load_append_send_err", 907)
		close(th.actionQueue)
		_, _, _, err := th.loadAppend([]*JsScript{{FileName: "a.js", Content: "1"}})
		if err == nil || !strings.Contains(err.Error(), "is stopped") {
			t.Fatalf("loadAppend(closed action queue) = %v", err)
		}
	})

	t.Run("loadAppend on stopped thread", func(t *testing.T) {
		exec := &JsExecutor{
			engineFactory: mockEngineFactory(),
			options:       &JsExecutorOption{queueSize: 1},
		}
		th := newThread(exec, "load_append_stopped", 904)
		close(th.doneCh)
		_, _, _, err := th.loadAppend([]*JsScript{{FileName: "a.js", Content: "1"}})
		if err == nil || !strings.Contains(err.Error(), "is stopped") {
			t.Fatalf("loadAppend(stopped) = %v", err)
		}
	})

	t.Run("loadAppend while running", func(t *testing.T) {
		exec := &JsExecutor{
			engineFactory: mockEngineFactory(),
			options:       &JsExecutorOption{queueSize: 1},
		}
		th := newThread(exec, "load_append_run", 905)
		_ = th.initEngine()
		go th.run()
		time.Sleep(10 * time.Millisecond)
		defer th.stop()

		evalMs, compileMs, bytes, err := th.loadAppend([]*JsScript{{FileName: "a.js", Content: "ab"}})
		if err != nil {
			t.Fatalf("loadAppend: %v", err)
		}
		if evalMs < 0 || bytes != 2 || compileMs != 0 {
			t.Fatalf("timing = eval=%d compile=%d bytes=%d", evalMs, compileMs, bytes)
		}
	})

	t.Run("loadAppend returns stopped when doneCh closes first", func(t *testing.T) {
		ready := make(chan struct{})
		release := make(chan struct{})
		exec := &JsExecutor{
			engineFactory: func() (JsEngine, error) {
				return &blockingAppendHoldEngine{ready: ready, release: release}, nil
			},
			options: &JsExecutorOption{queueSize: 1},
		}
		th := newThread(exec, "load_append_done_closed", 906)
		go th.run()

		select {
		case err := <-th.initCh:
			if err != nil {
				t.Fatalf("thread init: %v", err)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("timeout waiting for thread init")
		}

		errCh := make(chan error, 1)
		go func() {
			_, _, _, err := th.loadAppend([]*JsScript{{FileName: "hold.js", Content: "1"}})
			errCh <- err
		}()

		select {
		case <-ready:
		case <-time.After(2 * time.Second):
			t.Fatal("timeout waiting for load append to block")
		}
		close(th.doneCh)

		err := <-errCh
		if err == nil || !strings.Contains(err.Error(), "is stopped") {
			t.Fatalf("expected stopped error, got %v", err)
		}
		close(release)
	})
}