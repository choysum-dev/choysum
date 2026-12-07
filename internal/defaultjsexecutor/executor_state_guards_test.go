// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package defaultjsexecutor

import (
	"testing"

	jsexecutor "github.com/choysum-dev/choysum/pkg/jsexecutor"
)

func TestRuntimeInfoIsEmptyWithoutOptions(t *testing.T) {
	t.Parallel()

	if got := (*JsExecutor)(nil).RuntimeInfo(); got != (jsexecutor.RuntimeInfo{}) {
		t.Fatalf("nil executor RuntimeInfo() = %+v", got)
	}
	if got := (&JsExecutor{}).RuntimeInfo(); got != (jsexecutor.RuntimeInfo{}) {
		t.Fatalf("nil options RuntimeInfo() = %+v", got)
	}
}

func TestExecutorUnknownStateStopAndReloadDoNothing(t *testing.T) {
	t.Parallel()

	exec := &JsExecutor{state: uint32(executorState(999))}
	exec.pool = newPool(exec)

	if err := exec.Stop(); err != nil {
		t.Fatalf("Stop(unknown) = %v", err)
	}
	if exec.getState() != executorState(999) {
		t.Fatalf("Stop changed state to %s", exec.getState())
	}
	if err := exec.Reload(); err != nil {
		t.Fatalf("Reload(unknown) = %v", err)
	}
	if exec.getState() != executorState(999) {
		t.Fatalf("Reload changed state to %s", exec.getState())
	}
}

func TestExecuteAcceptsNilContext(t *testing.T) {
	t.Parallel()

	exec, err := newExecutorForTest(
		WithJsEngine(mockEngineFactory()),
		WithMinPoolSize(1),
		WithMaxPoolSize(1),
	)
	if err != nil {
		t.Fatalf("newExecutorForTest() error = %v", err)
	}
	if err := exec.Start(); err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	t.Cleanup(func() { _ = exec.Stop() })

	resp, err := exec.Execute(nil, &JsRequest{Id: "nil-ctx"})
	if err != nil {
		t.Fatalf("Execute(nil) error = %v", err)
	}
	if resp == nil || resp.Id != "nil-ctx" || resp.Result != "ok" {
		t.Fatalf("Execute(nil) = %+v", resp)
	}
}
