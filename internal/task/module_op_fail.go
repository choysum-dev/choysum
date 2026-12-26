// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"fmt"
	"strings"

	"github.com/choysum-dev/choysum/internal/module/ops"
	"github.com/choysum-dev/choysum/pkg/scope"
)

// failModuleOpIfJobFailed marks a still-running module operation failed when its
// Execute job ends without the worker updating the operation row.
func (d *Dispatcher) failModuleOpIfJobFailed(ctx context.Context, job *Job, errObj any) {
	if d == nil || d.runtimeScope == nil || !isMetaModuleOpJob(job) {
		return
	}
	operationID := moduleOpOperationID(job)
	if operationID == "" {
		return
	}
	if ctx == nil {
		ctx = context.Background()
	}

	status, err := lookupModuleOpStatus(ctx, d.runtimeScope, operationID)
	if err != nil || isTerminalModuleOpStatus(status) {
		return
	}

	message := jobFailureMessage(errObj)
	if message == "" {
		message = "module operation job failed"
	}
	host := &ops.Ops{Scope: d.runtimeScope, Events: d.events}
	if failErr := host.ForceFailTerminal(ctx, operationID, "task", "JOB_FAILED", message); failErr != nil {
		if lg := d.runtimeScope.Logger(); lg != nil {
			lg.Warn("module operation fail after job failure", "op", operationID, "job", strings.TrimSpace(job.Id), "error", failErr)
		}
	}
}

func lookupModuleOpStatus(ctx context.Context, runtimeScope scope.Scope, operationID string) (string, error) {
	sess, ok := scope.SessionForScope(ctx, runtimeScope)
	if !ok || sess == nil || sess.DB == nil {
		return "", fmt.Errorf("ops session unavailable")
	}
	var status string
	if err := sess.WithContext(ctx).Table("meta_module_operation").Select("status").Where("id = ?", operationID).Take(&status).Error; err != nil {
		return "", err
	}
	return strings.ToLower(strings.TrimSpace(status)), nil
}

func isTerminalModuleOpStatus(status string) bool {
	switch strings.ToLower(strings.TrimSpace(status)) {
	case ops.StatusSucceeded, ops.StatusFailed, ops.StatusCancelled:
		return true
	default:
		return false
	}
}

func jobFailureMessage(errObj any) string {
	switch typed := errObj.(type) {
	case nil:
		return ""
	case string:
		return strings.TrimSpace(typed)
	case map[string]any:
		if msg, ok := typed["message"].(string); ok {
			return strings.TrimSpace(msg)
		}
		if msg, ok := typed["error"].(string); ok {
			return strings.TrimSpace(msg)
		}
	}
	return strings.TrimSpace(fmt.Sprintf("%v", errObj))
}
