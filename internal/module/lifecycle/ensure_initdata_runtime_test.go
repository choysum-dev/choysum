// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"testing"

	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/evanw/esbuild/pkg/api"
)

type reloadCaptureExec struct {
	scripts  []*jsengine.JsScript
	reloaded []*jsengine.JsScript
}

func (e *reloadCaptureExec) Execute(context.Context, *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	return nil, nil
}
func (e *reloadCaptureExec) GetJsScripts() []*jsengine.JsScript { return e.scripts }
func (e *reloadCaptureExec) SetJsScripts(scripts []*jsengine.JsScript) {
	e.scripts = scripts
}
func (e *reloadCaptureExec) Reload(scripts ...*jsengine.JsScript) error {
	e.reloaded = append([]*jsengine.JsScript{}, scripts...)
	return nil
}
func (e *reloadCaptureExec) AppendJsScripts(...*jsengine.JsScript) {}
func (e *reloadCaptureExec) Start() error                          { return nil }
func (e *reloadCaptureExec) Stop() error                           { return nil }

func TestEnsureInitdataRuntime_mergesBuildScript(t *testing.T) {
	t.Parallel()
	exec := &reloadCaptureExec{
		scripts: []*jsengine.JsScript{{FileName: "existing.js", Content: "1"}},
	}
	buildResult := &module.BuildResult{
		EsbuildResult: &api.BuildResult{
			OutputFiles: []api.OutputFile{{Path: "index.js", Contents: []byte("console.log(1)")}},
		},
	}
	if err := EnsureInitdataRuntime(exec, nil, buildResult); err != nil {
		t.Fatalf("EnsureInitdataRuntime: %v", err)
	}
	if len(exec.reloaded) < 2 {
		t.Fatalf("reloaded = %d, want existing + build script", len(exec.reloaded))
	}
}

func TestEnsureInitdataRuntime_nilSafe(t *testing.T) {
	t.Parallel()
	if err := EnsureInitdataRuntime(nil, nil, nil); err != nil {
		t.Fatalf("nil args: %v", err)
	}
}
