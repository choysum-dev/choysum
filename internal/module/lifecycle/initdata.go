// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	dataloader "github.com/choysum-dev/choysum/internal/module/evolution/data"
	importpkg "github.com/choysum-dev/choysum/pkg/import"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	xfmt "golang.org/x/exp/errors/fmt"
)

func applyInitdata(
	ctx context.Context,
	runtimeScope scope.Scope,
	mod *meta.Module,
	caller importpkg.Caller,
	withDemo bool,
	jsExec jsexecutor.ScriptExecutor,
) error {
	if mod == nil {
		return nil
	}
	dataFiles, err := dataloader.ManifestDataFiles(mod)
	if err != nil {
		return err
	}
	var demoFiles []string
	if withDemo {
		demoFiles, err = dataloader.ManifestDemoFiles(mod)
		if err != nil {
			return err
		}
	}
	if len(dataFiles) == 0 && len(demoFiles) == 0 {
		return nil
	}
	if jsExec == nil {
		return xfmt.Errorf("initdata ORM requires a JS executor (InstallModeCaller)")
	}
	spec := importpkg.Spec{
		Profile:     importpkg.ProfileInitdata,
		Caller:      caller,
		Policy:      importpkg.PolicyAtomic,
		Module:      mod.Name,
		Application: mod.ApplicationStr,
		Source: importpkg.Source{
			Format: "json",
			Path:   mod.Path,
		},
		Options: importpkg.Options{
			WithDemo:      withDemo,
			InitdataFiles: dataFiles,
			DemoFiles:     demoFiles,
		},
	}
	runCtx := importcaller.ContextWithCaller(ctx, InstallModeORMCaller(jsExec))
	_, err = importpkg.Run(runCtx, runtimeScope, spec)
	return err
}

// InstallModeORMCaller wraps a ScriptExecutor so initdata/terminology writers
// persist through TS ORM under install_mode.
func InstallModeORMCaller(jsExec jsexecutor.ScriptExecutor) importcaller.Caller {
	if jsExec == nil {
		return nil
	}
	return importcaller.InstallModeCaller{
		Inner: importcaller.ExecutorCaller{Engine: scriptExecutorAsEngine{inner: jsExec}},
	}
}

// scriptExecutorAsEngine adapts jsexecutor.ScriptExecutor to jsengine.JsEngine for ExecutorCaller.
type scriptExecutorAsEngine struct {
	inner jsexecutor.ScriptExecutor
}

func (a scriptExecutorAsEngine) Load(_ []*jsengine.JsScript) error { return nil }

func (a scriptExecutorAsEngine) Execute(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	return a.inner.Execute(ctx, req)
}

func (a scriptExecutorAsEngine) Close() error { return nil }
