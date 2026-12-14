// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"time"

	"github.com/fsnotify/fsnotify"
	xfmt "golang.org/x/exp/errors/fmt"
)

var watchDebounceWindow = 75 * time.Millisecond

// hotreloadWatchErrorsSource supplies the fsnotify error channel (tests may replace).
var hotreloadWatchErrorsSource = func(h *hotreloadState) <-chan error {
	if h == nil {
		return nil
	}
	return h.watchErrors()
}

// hotreloadWatchEventsSource supplies fsnotify events (tests may replace).
var hotreloadWatchEventsSource = func(h *hotreloadState) <-chan fsnotify.Event {
	if h == nil {
		return nil
	}
	return h.watchEvents()
}

func (s *GRPCWebServer) watch() {
	if s == nil {
		return
	}
	defer s.hotreload.finishWatchLoop()
	stopSignal := s.hotreload.watchStopSignal()
	watchEvents := hotreloadWatchEventsSource(&s.hotreload)
	watchErrors := hotreloadWatchErrorsSource(&s.hotreload)
	for {
		select {
		case <-stopSignal:
			return
		case event, ok := <-watchEvents:
			if !ok {
				return
			}
			if event.Has(fsnotify.Write) || event.Has(fsnotify.Remove) || event.Has(fsnotify.Create) || event.Has(fsnotify.Rename) {
				s.enqueueWatchEvent(event.Name)
			}
		case err, ok := <-watchErrors:
			if !ok {
				return
			}
			s.runtimeScope.Logger().Error("watch error", "error", err)
		}
	}
}

func (s *GRPCWebServer) enqueueWatchEvent(file string) bool {
	if s == nil {
		return false
	}
	resolvedFile, err := resolveWatchPath(file)
	if err != nil {
		s.recordDroppedWatchEvent("path_unresolved", file, err)
		return false
	}
	file = resolvedFile
	if shouldIgnoreWatchPath(file) {
		if s.runtimeScope != nil {
			s.runtimeScope.Logger().Debug("watch event ignored", "file", file, "reason", "generated_artifact")
		}
		return false
	}
	watchQueue := s.hotreloadQueue()
	if watchQueue == nil {
		s.recordDroppedWatchEvent("queue_unavailable", file, nil)
		return false
	}

	// Resolve which module this file belongs to (retained for dispatch use).
	module := s.resolveWatchModule(file)
	// Per-module coalesce: Upgrade is whole-module, so menus/po/routes for the
	// same module share one queue slot. Content fingerprint still skips no-op
	// restarts. Unresolved paths fall back to the file path as the busy key.
	busyKey := watchEventBusyKey(module, file)
	if !s.hotreload.beginModuleEvent(busyKey) {
		// Keep a dirty mark so post-upgrade requeue rescans after the in-flight
		// module finishes (coalesce alone would drop mid-flight content changes).
		s.hotreload.markDirtyModule(busyKey, file)
		s.recordCoalescedWatchEvent(file)
		return false
	}
	// Pack both the file path and resolved module name together to ensure dequeue parity.
	eventInfo := file + "|" + module
	select {
	case watchQueue <- eventInfo:
		return true
	default:
		s.hotreload.finishModuleEvent(busyKey)
		// Preserve a newer dirty path already recorded (e.g. during requeue).
		s.hotreload.markDirtyModuleIfAbsent(busyKey, file)
		s.recordDroppedWatchEvent("queue_full", file, nil)
		return false
	}
}

// watchEventBusyKey is the coalesce / finish key for a watch event.
func watchEventBusyKey(module, file string) string {
	if module != "" {
		return module
	}
	return file
}

// requeueDirtyWatchModules enqueues one representative path per module that
// was dropped with queue_full while another upgrade was in flight.
func (s *GRPCWebServer) requeueDirtyWatchModules() {
	if s == nil {
		return
	}
	pending := s.hotreload.takeDirtyModules()
	if len(pending) == 0 {
		return
	}
	for key, file := range pending {
		if shouldIgnoreWatchPath(file) {
			// Ignored editor temps / generated paths must not loop forever as dirty.
			continue
		}
		if s.hotreload.isModuleBusy(key) {
			s.hotreload.markDirtyModuleIfAbsent(key, file)
			continue
		}
		if !s.enqueueWatchEvent(file) {
			// coalesce / queue_full already remapped dirty inside enqueueWatchEvent
			// (IfAbsent on queue_full so a newer path is kept). Do not remake here:
			// path_unresolved / ignored / queue_unavailable drops would loop forever.
			continue
		}
		if s.runtimeScope != nil {
			s.runtimeScope.Logger().Info("watch reload requeued after queue_full", "file", file, "module", key)
		}
	}
}

func (s *GRPCWebServer) recordDroppedWatchEvent(reason string, file string, err error) {
	total := s.hotreload.recordDropped()
	if s.runtimeScope == nil {
		return
	}
	attrs := []any{"file", file, "reason", reason, "dropped_count", total}
	if err != nil {
		attrs = append(attrs, "error", err)
	}
	s.runtimeScope.Logger().Warn("watch event dropped", attrs...)
}

func (s *GRPCWebServer) recordCoalescedWatchEvent(file string) {
	total := s.hotreload.recordCoalesced()
	if s.runtimeScope == nil {
		return
	}
	s.runtimeScope.Logger().Debug("watch event coalesced", "file", file, "coalesced_count", total)
}

func drainWatchDebounceTimer(timer *time.Timer) {
	if timer == nil {
		return
	}
	// Go 1.23+ Timer.Stop no longer requires draining timer.C after expiry.
	_ = timer.Stop()
}

func (s *GRPCWebServer) waitForWatchDebounce(file string) error {
	if s == nil {
		return xfmt.Errorf("waitForWatchDebounce called on nil receiver")
	}
	if s.runtimeScope == nil {
		return xfmt.Errorf("runtime scope is nil")
	}
	if watchDebounceWindow <= 0 {
		return nil
	}
	timer := time.NewTimer(watchDebounceWindow)
	defer drainWatchDebounceTimer(timer)

	select {
	case <-s.runtimeScope.Context().Done():
		return s.runtimeScope.Context().Err()
	case <-timer.C:
		return nil
	}
}
