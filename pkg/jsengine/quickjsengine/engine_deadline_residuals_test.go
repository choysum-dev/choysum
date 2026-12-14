// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsengine

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/jsengine"
)

// pastDeadlineOpenCtx reports an expired deadline while Done stays open and Err
// stays nil, so interruptRequested / Execute take the deadline-only branches
// that a normal WithDeadline context never reaches (Done closes first).
type pastDeadlineOpenCtx struct{}

func (pastDeadlineOpenCtx) Deadline() (time.Time, bool) {
	return time.Now().Add(-time.Hour), true
}
func (pastDeadlineOpenCtx) Done() <-chan struct{} { return nil }
func (pastDeadlineOpenCtx) Err() error            { return nil }
func (pastDeadlineOpenCtx) Value(any) any         { return nil }

func TestInterruptRequestedPastDeadlineWithoutDone(t *testing.T) {
	if interruptRequested(pastDeadlineOpenCtx{}) != 1 {
		t.Fatal("expected interrupt when deadline is past even if Done is open")
	}
}

func TestExecuteExceptionPastDeadlineWithoutCtxErr(t *testing.T) {
	engine := newTestQuickjsEngine(t)
	if err := engine.Load([]*jsengine.JsScript{{
		FileName: "throw.js",
		Content:  `globalThis.$choysum = { __rpc__: () => { throw new Error("boom"); } };`,
	}}); err != nil {
		t.Fatalf("Load: %v", err)
	}

	_, err := engine.Execute(pastDeadlineOpenCtx{}, &jsengine.JsRequest{Id: "1", Service: "demo"})
	if !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("err = %v, want DeadlineExceeded", err)
	}
}
