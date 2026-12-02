// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	module "github.com/choysum-dev/choysum/internal/module/artifact/result"
	"github.com/choysum-dev/choysum/internal/module/evolution/hooks"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	xfmt "golang.org/x/exp/errors/fmt"
)

// ensureInitdataRuntime loads the current module build script onto the executor so
// subsequent ORM initdata / terminology calls can resolve app.Model services.
// CLI install/upgrade share one RuntimeExecutor across the ordered module graph, so
// earlier modules' scripts remain loaded for later depends via GetJsScripts+Reload.
func ensureInitdataRuntime(jsExec jsexecutor.ScriptExecutor, buildResult *module.BuildResult) error {
	if jsExec == nil || buildResult == nil {
		return nil
	}
	script, err := hooks.ScriptFromBuildResult(buildResult)
	if err != nil {
		return xfmt.Errorf("prepare initdata runtime script: %w", err)
	}
	if script == nil {
		return nil
	}
	existing := jsExec.GetJsScripts()
	merged := append([]*jsengine.JsScript{}, existing...)
	merged = append(merged, script)
	if err := jsExec.Reload(merged...); err != nil {
		return xfmt.Errorf("reload initdata runtime scripts: %w", err)
	}
	return nil
}
