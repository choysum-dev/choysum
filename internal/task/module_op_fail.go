// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/choysum-dev/choysum/internal/module/ops"
	"github.com/choysum-dev/choysum/pkg/scope"
)

const (
	moduleOpCleanupTimeout   = 5 * time.Second
	moduleOpCleanupRetryWait = 50 * time.Millisecond
)

// failModuleOpIfJobFailed marks a still-running module operation failed when its
// Execute job ends without the worker updating the operation row.
func (d *Dispatcher) failModuleOpIfJobFailed(ctx context.Context, job *Job, errObj any) {
	d.finishModuleOpIfJobEnded(ctx, job, errObj, false)
}

// cancelModuleOpIfJobCancelled marks a still-running module operation cancelled
// when its Execute job is cancelled.
func (d *Dispatcher) cancelModuleOpIfJobCancelled(ctx context.Context, job *Job, reason string) {
	d.finishModuleOpIfJobEnded(ctx, job, map[string]any{"message": reason}, true)
}

func (d *Dispatcher) finishModuleOpIfJobEnded(ctx context.Context, job *Job, errObj any, cancelled bool) {
	if d == nil || d.runtimeScope == nil || !isMetaModuleOpJob(job) {
		return
	}
	operationID := moduleOpOperationID(job)
	if operationID == "" {
		return
	}
	ctx, cancel := moduleOpCleanupContext(ctx)
	defer cancel()

	var lastErr error
	for attempt := 0; attempt < 3; attempt++ {
		if attempt > 0 {
			time.Sleep(moduleOpCleanupRetryWait)
		}
		status, err := lookupModuleOpStatus(ctx, d.runtimeScope, operationID)
		if err != nil {
			lastErr = err
			continue
		}
		if isTerminalModuleOpStatus(status) {
			return
		}

		message := jobFailureMessage(errObj)
		if message == "" {
			if cancelled {
				message = "module operation job cancelled"
			} else {
				message = "module operation job failed"
			}
		}
		host := &ops.Ops{Scope: d.runtimeScope, Events: d.events}
		var writeErr error
		if cancelled {
			writeErr = host.CancelIfNonTerminal(ctx, operationID, message)
		} else {
			writeErr = host.FailIfNonTerminal(ctx, operationID, "task", "JOB_FAILED", message)
		}
		if writeErr == nil {
			return
		}
		lastErr = writeErr
	}
	if lastErr != nil {
		if lg := d.runtimeScope.Logger(); lg != nil {
			lg.Warn("module operation finish after job end", "op", operationID, "job", strings.TrimSpace(job.Id), "error", lastErr)
		}
	}
}

func moduleOpCleanupContext(ctx context.Context) (context.Context, context.CancelFunc) {
	base := context.Background()
	if ctx != nil && ctx.Err() == nil {
		base = context.WithoutCancel(ctx)
	}
	return context.WithTimeout(base, moduleOpCleanupTimeout)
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
