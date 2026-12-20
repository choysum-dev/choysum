// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package lifecycle

import (
	"context"
	"errors"
	"strings"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	"github.com/choysum-dev/choysum/internal/module/evolution/scripts"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	xfmt "golang.org/x/exp/errors/fmt"
	"gorm.io/gorm"
)

// applyPlatformAclLateApplyFn is swapped in tests to skip or fail the JS materializer.
var applyPlatformAclLateApplyFn = applyPlatformAclLateApply

// applyPlatformAclLateApply expands auth platform ACL templates after a module
// install or upgrade. No-ops until auth is installed. Auth install/upgrade
// backfills every installed host; later modules materialize only themselves.
func applyPlatformAclLateApply(
	runtimeScope scope.Scope,
	jsExec jsexecutor.ScriptExecutor,
	moduleName string,
) error {
	moduleName = strings.TrimSpace(moduleName)
	if runtimeScope == nil || moduleName == "" {
		return nil
	}
	installed, err := moduleIsInstalled(runtimeScope, "auth")
	if err != nil {
		return err
	}
	if !installed {
		return nil
	}
	if jsExec == nil {
		return xfmt.Errorf("platform ACL late-apply requires a JS executor")
	}
	ctx := runtimeScope.Context()
	if ctx == nil {
		ctx = context.Background()
	}
	// Attach the runtime scope/session so $choysum.db and install-mode identity
	// lookups share the same exec context as initdata and post hooks.
	ctx = scripts.BuildExecContext(ctx, runtimeScope)
	caller := InstallModeORMCaller(jsExec)
	if caller == nil {
		return xfmt.Errorf("platform ACL late-apply requires a JS executor")
	}
	_, err = caller.Call(ctx, importcaller.CallRequest{
		Model:  "auth.Role",
		Method: "MaterializePlatformAcl",
		Args: []any{map[string]any{
			"Module":   moduleName,
			"AllHosts": moduleName == "auth",
		}},
	})
	if err != nil {
		return xfmt.Errorf("platform ACL late-apply for module %s: %w", moduleName, err)
	}
	return nil
}

func moduleIsInstalled(runtimeScope scope.Scope, name string) (bool, error) {
	if runtimeScope == nil {
		return false, nil
	}
	session := runtimeScope.Session()
	if session == nil || session.DB == nil {
		return false, nil
	}
	var row meta.Module
	err := session.Where("name = ? AND status = ?", name, meta.Installed).Take(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return false, nil
		}
		msg := strings.ToLower(err.Error())
		if strings.Contains(msg, "no such table") || strings.Contains(msg, "does not exist") {
			return false, nil
		}
		return false, xfmt.Errorf("lookup installed module %s: %w", name, err)
	}
	return true, nil
}
