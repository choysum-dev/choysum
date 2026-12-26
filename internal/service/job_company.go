// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"strings"

	"github.com/choysum-dev/choysum/internal/jobtoken"
	"github.com/choysum-dev/choysum/pkg/scope"
)

// hydrateJobCompanyContext fills missing company scope on a task-worker JS context
// from the scheduler user row. Job tokens issued before company stamping, and
// internal identities without company claims, otherwise fail method access.
func hydrateJobCompanyContext(runtimeScope scope.Scope, jsCtx map[string]interface{}, schedulerUserID string) {
	if jsCtx == nil {
		return
	}
	ctxMap, _ := jsCtx["ctx"].(map[string]any)
	if ctxMap == nil {
		ctxMap = map[string]any{}
		jsCtx["ctx"] = ctxMap
	}
	if existing, _ := ctxMap["activeCompanyId"].(string); strings.TrimSpace(existing) != "" {
		return
	}
	active, enabled := jobtoken.LookupUserCompanyScope(runtimeScope, schedulerUserID)
	if active == "" {
		return
	}
	ctxMap["activeCompanyId"] = active
	if len(enabled) > 0 {
		ctxMap["enabledCompanyIds"] = append([]string(nil), enabled...)
	}
}
