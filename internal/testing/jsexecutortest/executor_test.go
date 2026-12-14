// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jsexecutortest

import (
	"context"
	"errors"
	"testing"

	"github.com/choysum-dev/choysum/pkg/jsengine"
)

func TestUninitializedExecutorMethods(t *testing.T) {
	t.Parallel()
	ex := NewUninitializedExecutor()
	if got := ex.GetJsScripts(); got != nil {
		t.Fatalf("GetJsScripts = %#v", got)
	}
	ex.SetJsScripts([]*jsengine.JsScript{{FileName: "x.js"}})
	ex.AppendJsScripts(&jsengine.JsScript{FileName: "y.js"})
	if err := ex.Start(); !errors.Is(err, errExecutorNotInitialized) {
		t.Fatalf("Start = %v", err)
	}
	if resp, err := ex.Execute(context.Background(), &jsengine.JsRequest{}); resp != nil || !errors.Is(err, errExecutorNotInitialized) {
		t.Fatalf("Execute = %#v %v", resp, err)
	}
	if err := ex.Stop(); !errors.Is(err, errExecutorNotInitialized) {
		t.Fatalf("Stop = %v", err)
	}
	if err := ex.Reload(&jsengine.JsScript{FileName: "z.js"}); !errors.Is(err, errExecutorNotInitialized) {
		t.Fatalf("Reload = %v", err)
	}
}
