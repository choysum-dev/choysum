// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"sync/atomic"
	"time"

	logutil "github.com/choysum-dev/choysum/internal/logger"
	"github.com/choysum-dev/choysum/internal/module/lifecycle"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/scope"
	xfmt "golang.org/x/exp/errors/fmt"
)

func (s *GRPCWebServer) dispatchWatchHandler(file string) (int, error) {
	if s == nil {
		return 0, xfmt.Errorf("dispatchWatchHandler called on nil receiver")
	}
	resolvedFile, err := resolveWatchPath(file)
	if err != nil {
		return 0, xfmt.Errorf("Failed to resolve watched file path: %w", err)
	}
	return s.dispatchWatchHandlerResolved(resolvedFile)
}

func (s *GRPCWebServer) dispatchWatchHandlerResolved(resolvedFile string) (int, error) {
	if s == nil {
		return 0, xfmt.Errorf("dispatchWatchHandlerResolved called on nil receiver")
	}
	if s.runtimeScope == nil {
		return 0, xfmt.Errorf("runtime scope is nil")
	}
	s.runtimeScope.Logger().Debug("watch file detected", "file", resolvedFile)

	seenModules := map[string]struct{}{}
	dispatched := 0
	for _, target := range s.hotreload.watchTargetsSnapshot() {
		contained, err := isWatchedPath(target.root, resolvedFile)
		if err != nil {
			return dispatched, xfmt.Errorf("Failed to evaluate watched path containment: %w", err)
		}
		if !contained {
			continue
		}
		if _, seen := seenModules[target.moduleName]; seen {
			continue
		}
		seenModules[target.moduleName] = struct{}{}
		if err := s.dispatchWatchTarget(target, resolvedFile); err != nil {
			return dispatched, err
		}
		dispatched++
	}

	return dispatched, nil
}

func (s *GRPCWebServer) dispatchWatchTarget(target registeredWatchTarget, file string) error {
	if s == nil {
		return xfmt.Errorf("dispatchWatchTarget called on nil receiver")
	}
	// Packaged PO always uses terminology-only reload even when the watch
	// target was registered with the full-module Upgrade callback.
	handle := target.handle
	if isModuleI18nPoWatchPath(file) {
		handle = s.handleWatchedTerminologyReload
	} else if handle == nil {
		handle = s.handleWatchedModuleUpgrade
	}
	if err := handle(target.moduleName, file); err != nil {
		return xfmt.Errorf("Failed to call watch callback for %s: %w", target.serviceName, err)
	}
	return nil
}

// hotreloadUpgradeContext attaches ProgressLine / ProgressTicker (when present)
// and QuietProgress so nested lifecycle Upgrade reuses the watch spinner instead
// of starting a second ticker on the same stderr line (which looks like a
// double-speed flicker), and demotes detail/boundary Info under that spinner.
func hotreloadUpgradeContext(ctx context.Context, line *logutil.ProgressLine, ticker *logutil.ProgressTicker) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	if line != nil {
		ctx = logutil.WithProgressLine(ctx, line)
	}
	if ticker != nil {
		ctx = logutil.WithProgressTicker(ctx, ticker)
	}
	return logutil.WithQuietProgress(ctx)
}

func (s *GRPCWebServer) handleWatchedModuleUpgrade(moduleName string, file string) error {
	if s == nil {
		return xfmt.Errorf("handleWatchedModuleUpgrade called on nil receiver")
	}
	if s.runtimeScope == nil {
		return xfmt.Errorf("runtime scope is nil")
	}
	s.runtimeScope.Logger().Debug("watch module upgrade started", "module", moduleName, "file", file)
	s.hotreload.setProgressMessage(fmt.Sprintf("Upgrading module: %s", moduleName))
	s.hotreload.progressMu.Lock()
	line := s.hotreload.progressLine
	ticker := s.hotreload.progressTicker
	s.hotreload.progressMu.Unlock()
	ctx := s.runtimeScope.Context()
	if ctx == nil {
		ctx = context.Background()
	}
	ctx = hotreloadUpgradeContext(ctx, line, ticker)
	if err := hotreloadModuleUpgrade(s, ctx, moduleName); err != nil {
		return xfmt.Errorf("error running watch handler: %w", err)
	}
	s.runtimeScope.Logger().Debug("watch module upgraded", "module", moduleName, "file", file)
	return nil
}

// hotreloadTerminologyReload imports packaged PO for a watched module (tests may stub).
var hotreloadTerminologyReload = func(s *GRPCWebServer, moduleName string) (lifecycle.TerminologyReloadStats, error) {
	return lifecycle.ReloadModuleTerminology(s.runtimeScope, moduleName)
}

// handleWatchedTerminologyReload imports modules/<m>/i18n/*.po without Upgrade/restart.
func (s *GRPCWebServer) handleWatchedTerminologyReload(moduleName string, file string) error {
	if s == nil {
		return xfmt.Errorf("handleWatchedTerminologyReload called on nil receiver")
	}
	if s.runtimeScope == nil {
		return xfmt.Errorf("runtime scope is nil")
	}
	moduleName = strings.TrimSpace(moduleName)
	if moduleName == "" {
		return xfmt.Errorf("module name is required")
	}
	s.runtimeScope.Logger().Debug("watch terminology reload started", "module", moduleName, "file", file)
	s.hotreload.setProgressMessage(fmt.Sprintf("Reloading terminology: %s", moduleName))
	stats, err := hotreloadTerminologyReload(s, moduleName)
	if err != nil {
		return xfmt.Errorf("error reloading terminology for %s: %w", moduleName, err)
	}
	s.runtimeScope.Logger().Info(
		"watch terminology reload completed",
		"module", moduleName,
		"file", file,
		"upserted", stats.Upserted,
		"skipped_override", stats.SkippedOverride,
		"rejected_no_ctxt", stats.RejectedNoCtxt,
		"skipped_obsolete", stats.SkippedObsolete,
		"purged_retired", stats.PurgedRetired,
	)
	return nil
}

// newHotreloadCompilerExecutor builds the per-upgrade Compiler pool (default 1,1).
// Tests may stub it to assert Upgrade never receives the serve Runtime executor.
var newHotreloadCompilerExecutor = func(runtimeScope scope.Scope, opts ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
	return jsexecutor.NewCompilerExecutor(runtimeScope, opts...)
}

// hotreloadLifecycleUpgrade runs ModuleManager Upgrade on the given compiler executor.
var hotreloadLifecycleUpgrade = func(opScope scope.Scope, compilerExecutor jsexecutor.ScriptExecutor, ctx context.Context, moduleName string) error {
	return lifecycle.NewService(opScope, compilerExecutor).Upgrade(ctx, lifecycle.UpgradeRequest{Input: moduleName})
}

// hotreloadModuleUpgrade runs nested lifecycle Upgrade for a watched module.
// Uses a dedicated Compiler executor (default pool 1,1) so LoadAppend does not
// fan out across the serve Runtime RPC pool. Tests may stub it to observe the
// QuietProgress context.
var hotreloadModuleUpgrade = func(s *GRPCWebServer, ctx context.Context, moduleName string) error {
	if s == nil {
		return xfmt.Errorf("hotreloadModuleUpgrade called on nil receiver")
	}
	opScope := s.runtimeScope.WithContext(ctx)
	compilerExecutor, err := newHotreloadCompilerExecutor(opScope)
	if err != nil {
		return xfmt.Errorf("create hotreload compiler executor: %w", err)
	}
	if err := compilerExecutor.Start(); err != nil {
		return xfmt.Errorf("start hotreload compiler executor: %w", err)
	}
	defer func() { _ = compilerExecutor.Stop() }()
	return hotreloadLifecycleUpgrade(opScope, compilerExecutor, ctx, moduleName)
}

func (s *GRPCWebServer) handleWatchedFileChange(file string) error {
	if s == nil {
		return xfmt.Errorf("handleWatchedFileChange called on nil receiver")
	}
	resolvedFile, err := resolveWatchPath(file)
	if err != nil {
		return xfmt.Errorf("Failed to resolve watched file path: %w", err)
	}
	return s.handleWatchedFileChangeResolved(resolvedFile)
}

func (s *GRPCWebServer) handleWatchedFileChangeResolved(resolvedFile string) error {
	if s == nil {
		return xfmt.Errorf("handleWatchedFileChangeResolved called on nil receiver")
	}
	if s.runtimeScope == nil {
		return xfmt.Errorf("runtime scope is nil")
	}
	if shouldIgnoreWatchPath(resolvedFile) {
		s.runtimeScope.Logger().Debug("watch file ignored", "file", resolvedFile, "reason", "generated_artifact")
		return nil
	}
	// Skip reload when file content hasn't actually changed (e.g. no-op
	// save or atomic-save that produces an identical file). The check runs
	// after debounce so temp-file rename sequences have already settled.
	if !s.hotreload.contentChangedResolved(resolvedFile) {
		return nil
	}

	line := s.hotreload.beginProgressSpinner()
	if line != nil {
		s.hotreload.setProgressMessage(fmt.Sprintf("Detected change: %s", filepath.Base(resolvedFile)))
	}
	defer s.hotreload.stopProgressSpinner()

	dispatched, err := s.dispatchWatchHandlerResolved(resolvedFile)
	if err != nil {
		if errors.Is(err, context.Canceled) || (s.runtimeScope.Context() != nil && errors.Is(s.runtimeScope.Context().Err(), context.Canceled)) {
			s.runtimeScope.Logger().Debug("watch handler canceled", "error", err)
			return nil
		}
		// Module install/upgrade/uninstall holds module_management; a concurrent
		// watch Upgrade must not kill the server — soft-defer and auto-retry.
		if isModuleLeaseConflict(err) {
			s.clearWatchModuleFingerprints(resolvedFile)
			s.hotreload.finishProgress("→", fmt.Sprintf("Deferred (module busy): %s", filepath.Base(resolvedFile)))
			s.runtimeScope.Logger().Warn(
				"watch reload deferred: module management lease busy",
				"file", resolvedFile,
				"error", err,
			)
			s.scheduleLeaseConflictRetry(resolvedFile)
			// Surface the conflict so serve() can keep the process alive.
			return err
		}
		// Evict module fingerprints so a coalesced sibling retry is not
		// skipped when a later checkout restored the original file bytes.
		s.clearWatchModuleFingerprints(resolvedFile)
		s.hotreload.finishProgress("✗", fmt.Sprintf("Hotreload failed: %s", filepath.Base(resolvedFile)))
		return xfmt.Errorf("Failed to dispatch watch handler: %w", err)
	}
	// Skip restart when no module matched the changed file (e.g. file outside
	// any registered watch root).
	if dispatched == 0 {
		s.hotreload.finishProgress("→", fmt.Sprintf("Skipped (no module matched): %s", filepath.Base(resolvedFile)))
		s.runtimeScope.Logger().Debug("watch file did not match any module, skipping restart", "file", resolvedFile)
		return nil
	}

	// Packaged PO hotreload only upserts TranslationTerm + TermStore; keep the
	// running process (no Upgrade/restart) so FE can revalidate catalog hash.
	if isModuleI18nPoWatchPath(resolvedFile) {
		s.hotreload.clearLeaseRetry(resolvedFile)
		s.hotreload.stopProgressSpinner()
		s.runtimeScope.Logger().Info(
			"watch reload completed",
			"file", resolvedFile,
			"terminology_only", true,
			"watch_dropped_count", s.watchDroppedCount(),
			"watch_coalesced_count", s.watchCoalescedCount(),
		)
		return nil
	}

	s.hotreload.setProgressMessage("Restarting runtime...")
	if err := s.restart(); err != nil {
		// Evict module fingerprints so a coalesced sibling retry is not
		// skipped when a later checkout restored the original file bytes.
		s.clearWatchModuleFingerprints(resolvedFile)
		s.hotreload.finishProgress("✗", "Restart failed")
		return xfmt.Errorf("Failed to restart server: %w", err)
	}

	s.hotreload.clearLeaseRetry(resolvedFile)
	// Success: erase the live spinner only. A permanent "✓ Hotreload done"
	// line duplicates the Info log below and pollutes the TTY on every save;
	// dropped/coalesced stay on the structured log.
	s.hotreload.stopProgressSpinner()
	s.runtimeScope.Logger().Info(
		"watch reload completed",
		"file", resolvedFile,
		"watch_dropped_count", s.watchDroppedCount(),
		"watch_coalesced_count", s.watchCoalescedCount(),
	)
	return nil
}

// scheduleLeaseConflictRetry requeues a deferred watch path after a short
// backoff so overlapping CLI upgrade / sibling-module hotreload does not
// require another manual save. Caps attempts; cleared on successful reload.
func (s *GRPCWebServer) scheduleLeaseConflictRetry(file string) {
	if s == nil || file == "" {
		return
	}
	if hotreloadLeaseRetryMax <= 0 || hotreloadLeaseRetryBase <= 0 {
		return
	}
	attempt := s.hotreload.nextLeaseRetry(file)
	if attempt > hotreloadLeaseRetryMax {
		s.hotreload.clearLeaseRetry(file)
		if s.runtimeScope != nil {
			s.runtimeScope.Logger().Warn(
				"watch reload lease-conflict retries exhausted; save the file again after module ops finish",
				"file", file,
				"attempts", attempt-1,
			)
		}
		return
	}
	shift := attempt - 1
	if shift > 4 {
		shift = 4
	}
	delay := hotreloadLeaseRetryBase * time.Duration(1<<uint(shift))
	if s.runtimeScope != nil {
		s.runtimeScope.Logger().Info(
			"watch reload scheduled after lease conflict",
			"file", file,
			"attempt", attempt,
			"delay_ms", delay.Milliseconds(),
		)
	}
	go func() {
		timer := time.NewTimer(delay)
		defer timer.Stop()
		var done <-chan struct{}
		if s.runtimeScope != nil && s.runtimeScope.Context() != nil {
			done = s.runtimeScope.Context().Done()
		}
		select {
		case <-timer.C:
		case <-done:
			s.hotreload.clearLeaseRetry(file)
			return
		}
		// Re-check after the timer: context may have canceled while we waited.
		if !hotreloadRetryStillActive(done) {
			s.hotreload.clearLeaseRetry(file)
			return
		}
		if !s.enqueueWatchEvent(file) {
			// Dropped enqueue must not leave a stale retry budget entry.
			s.hotreload.clearLeaseRetry(file)
			return
		}
		if s.runtimeScope != nil {
			s.runtimeScope.Logger().Info("watch reload retry enqueued after lease conflict", "file", file, "attempt", attempt)
		}
	}()
}

// hotreloadForceRetryInactive forces the post-timer still-active check to fail (tests).
var hotreloadForceRetryInactive atomic.Bool

// hotreloadRetryStillActive is false when the runtime context was canceled
// between the retry timer firing and enqueue.
func hotreloadRetryStillActive(done <-chan struct{}) bool {
	if hotreloadForceRetryInactive.Load() {
		return false
	}
	if done == nil {
		return true
	}
	select {
	case <-done:
		return false
	default:
		return true
	}
}

func (s *GRPCWebServer) handleQueuedWatchEvent(eventInfo string) error {
	if s == nil {
		return xfmt.Errorf("handleQueuedWatchEvent called on nil receiver")
	}
	if s.runtimeScope == nil {
		return xfmt.Errorf("runtime scope is nil")
	}
	// eventInfo format: "file|module"
	var file, module string
	if idx := strings.LastIndex(eventInfo, "|"); idx >= 0 {
		file = eventInfo[:idx]
		module = eventInfo[idx+1:]
	} else {
		file = eventInfo
	}
	busyKey := watchEventBusyKey(module, file)
	// Release the same busy key used at enqueue, then requeue modules dropped
	// with queue_full while this (or another) upgrade held the queue.
	defer func() {
		s.hotreload.finishModuleEvent(busyKey)
		s.requeueDirtyWatchModules()
	}()

	if err := s.waitForWatchDebounce(file); err != nil {
		if errors.Is(err, context.Canceled) {
			return nil
		}
		return xfmt.Errorf("Failed to wait for watch debounce: %w", err)
	}
	return s.handleWatchedFileChange(file)
}
