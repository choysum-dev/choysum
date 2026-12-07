// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultjsexecutor

import (
	"bytes"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"
)

func TestRunLogsCloseErrorWhenTaskQueueEnds(t *testing.T) {
	t.Parallel()

	var logs bytes.Buffer
	closeErr := errors.New("close failed")
	engine := &mockEngine{closeFunc: func() error { return closeErr }}
	exec := &JsExecutor{
		logger:        slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelError})),
		engineFactory: func() (JsEngine, error) { return engine, nil },
		options:       &JsExecutorOption{queueSize: 1},
	}
	th := newThread(exec, "close-on-exit", 7)
	go th.run()

	select {
	case err := <-th.initCh:
		if err != nil {
			t.Fatalf("init error = %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for thread init")
	}

	th.taskQueue <- nil

	select {
	case <-th.doneCh:
	case <-time.After(2 * time.Second):
		t.Fatal("timeout waiting for thread shutdown")
	}
	if !engine.closeCalled {
		t.Fatal("Close was not called while the thread was exiting")
	}
	if th.getState() != threadStateStopped {
		t.Fatalf("state = %s, want stopped", th.getState())
	}
	text := logs.String()
	if !strings.Contains(text, "js engine close failed") || !strings.Contains(text, "close failed") || !strings.Contains(text, "close-on-exit") {
		t.Fatalf("logs = %s", text)
	}
}

func TestLoadAppendPanicKeepsThreadRunning(t *testing.T) {
	t.Parallel()

	var logs bytes.Buffer
	engine := &mockEngine{loadFunc: func([]*JsScript) error { panic("append boom") }}
	exec := &JsExecutor{
		logger:        slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelError})),
		engineFactory: mockEngineFactory(),
		options:       &JsExecutorOption{queueSize: 1},
	}
	th := newThread(exec, "append-panic", 8)
	th.jsEngine = engine
	th.setState(threadStateRunning)
	req := &threadActionRequest{
		action:  actionLoadAppend,
		scripts: []*JsScript{{FileName: "extra.js", Content: "1"}},
		done:    make(chan error, 1),
	}

	if terminal := th.executeAction(req); terminal {
		t.Fatal("load append panic should keep the thread alive")
	}
	if th.getState() != threadStateRunning {
		t.Fatalf("state = %s, want running", th.getState())
	}
	err := <-req.done
	if err == nil || !strings.Contains(err.Error(), "panic in executeAction") || !strings.Contains(err.Error(), "append boom") {
		t.Fatalf("executeAction() error = %v", err)
	}
	text := logs.String()
	if !strings.Contains(text, "thread action panic recovered") || !strings.Contains(text, "load_append") {
		t.Fatalf("logs = %s", text)
	}
}
