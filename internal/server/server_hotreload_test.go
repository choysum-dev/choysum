// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"bytes"
	"context"
	"errors"
	"github.com/choysum-dev/choysum/internal/logger"
	"github.com/choysum-dev/choysum/internal/module/lifecycle"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/oerrors"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/fsnotify/fsnotify"
	xfmt "golang.org/x/exp/errors/fmt"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestServerHotreloadLifecycleRecreatesWatcherForReuse(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	runtimeScope.cfg.Server.HotReload = true
	srv := &GRPCWebServer{runtimeScope: runtimeScope}

	if err := srv.startHotreloadLifecycle(); err != nil {
		t.Fatalf("startHotreloadLifecycle() first error = %v", err)
	}
	firstWatcher := srv.hotreloadWatcher()
	if firstWatcher == nil || srv.hotreloadQueue() == nil {
		t.Fatal("expected startHotreloadLifecycle to initialize watcher and queue")
	}
	srv.hotreloadQueue() <- "stale.ts"
	srv.stopHotreloadLifecycle()

	if err := srv.startHotreloadLifecycle(); err != nil {
		t.Fatalf("startHotreloadLifecycle() second error = %v", err)
	}
	defer srv.stopHotreloadLifecycle()
	if srv.hotreloadWatcher() == nil {
		t.Fatal("expected second hotreload lifecycle start to recreate watcher")
	}
	if srv.hotreloadWatcher() == firstWatcher {
		t.Fatal("expected second hotreload lifecycle start to create a new watcher instance")
	}
	select {
	case got := <-srv.hotreloadQueue():
		t.Fatalf("unexpected stale queued watch event after lifecycle restart: %q", got)
	default:
	}
}

func TestServerWatchHelpers(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{runtimeScope: runtimeScope}

	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		t.Fatalf("NewWatcher() error = %v", err)
	}
	defer watcher.Close()

	root := t.TempDir()
	moduleDir := filepath.Join(root, "modules", "demo")
	nestedDir := filepath.Join(moduleDir, "sub")
	if err := os.MkdirAll(nestedDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{filepath.Join(root, "missing"), moduleDir}}
	srv.hotreload = hotreloadState{watcher: watcher}
	runtimeScope.cfg.Server.HotReload = true

	if err := srv.applyRegistrationWatchPlansWithHandler(tracked.watchPlans(), tracked.watchCallback); err != nil {
		t.Fatalf("applyRegistrationWatchPlansWithHandler() error = %v", err)
	}
	watchList := watcher.WatchList()
	if len(watchList) == 0 {
		t.Fatal("expected registerWatchDir to add directories to watcher")
	}
	watchSet := map[string]bool{}
	for _, item := range watchList {
		watchSet[item] = true
	}
	resolvedModuleDir, err := resolveWatchPath(moduleDir)
	if err != nil {
		t.Fatalf("resolveWatchPath(moduleDir) error = %v", err)
	}
	resolvedNestedDir, err := resolveWatchPath(nestedDir)
	if err != nil {
		t.Fatalf("resolveWatchPath(nestedDir) error = %v", err)
	}
	if !watchSet[resolvedModuleDir] || !watchSet[resolvedNestedDir] {
		t.Fatalf("unexpected watch list: %#v", watchList)
	}

	changedFile := filepath.Join(nestedDir, "handler.ts")
	if err := os.WriteFile(changedFile, []byte("export {}"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if _, err := srv.dispatchWatchHandler(changedFile); err != nil {
		t.Fatalf("dispatchWatchHandler() error = %v", err)
	}
	if tracked.callCount() != 1 {
		t.Fatalf("watch handler calls = %d, want 1", tracked.callCount())
	}
	resolvedChangedFile, err := resolveWatchPath(changedFile)
	if err != nil {
		t.Fatalf("resolveWatchPath() error = %v", err)
	}
	firstCall, ok := tracked.firstCall()
	if !ok {
		t.Fatal("expected first watch callback")
	}
	if firstCall.module != "demo" || firstCall.file != resolvedChangedFile {
		t.Fatalf("unexpected watch callback: %#v", firstCall)
	}

	siblingDir := filepath.Join(root, "modules", "demo-sibling")
	if err := os.MkdirAll(siblingDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	siblingFile := filepath.Join(siblingDir, "handler.ts")
	if err := os.WriteFile(siblingFile, []byte("export {}"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if _, err := srv.dispatchWatchHandler(siblingFile); err != nil {
		t.Fatalf("dispatchWatchHandler() sibling path error = %v", err)
	}
	if tracked.callCount() != 1 {
		t.Fatalf("watch handler calls after sibling path = %d, want 1", tracked.callCount())
	}

	tracked.watchErr = errors.New("watch failed")
	if _, err := srv.dispatchWatchHandler(changedFile); err == nil {
		t.Fatal("expected dispatchWatchHandler to propagate watch handler error")
	}

	quietSrv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{watcher: watcher}}
	runtimeScope.cfg.Server.HotReload = false
	if err := quietSrv.applyRegistrationWatchPlansWithHandler((&fakeWatchedService{name: "demo", watchDirs: []string{moduleDir}}).watchPlans(), nil); err != nil {
		t.Fatalf("applyRegistrationWatchPlansWithHandler() with hot reload disabled error = %v", err)
	}
}

func TestIsWatchedPathBoundaries(t *testing.T) {
	root := t.TempDir()
	moduleDir := filepath.Join(root, "modules", "demo")
	nestedDir := filepath.Join(moduleDir, "sub")
	if err := os.MkdirAll(nestedDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}

	tests := []struct {
		name      string
		moduleDir string
		file      string
		want      bool
	}{
		{name: "same directory event", moduleDir: moduleDir, file: moduleDir, want: true},
		{name: "parent escape", moduleDir: nestedDir, file: filepath.Join(moduleDir, "handler.ts"), want: false},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, err := isWatchedPath(tc.moduleDir, tc.file)
			if err != nil {
				t.Fatalf("isWatchedPath() error = %v", err)
			}
			if got != tc.want {
				t.Fatalf("isWatchedPath(%q, %q) = %v, want %v", tc.moduleDir, tc.file, got, tc.want)
			}
		})
	}
}

func TestServerRegisterWatchDirAndDispatchWatchHandlerResolvesSymlinks(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	runtimeScope.cfg.Server.HotReload = true

	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		t.Fatalf("NewWatcher() error = %v", err)
	}
	defer watcher.Close()

	root := t.TempDir()
	logicalModulesDir := filepath.Join(root, "modules")
	if err := os.MkdirAll(logicalModulesDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	realModuleDir := filepath.Join(root, "real", "demo")
	realNestedDir := filepath.Join(realModuleDir, "sub")
	if err := os.MkdirAll(realNestedDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	symlinkModuleDir := filepath.Join(logicalModulesDir, "demo")
	if err := os.Symlink(realModuleDir, symlinkModuleDir); err != nil {
		t.Skipf("Symlink not supported: %v", err)
	}

	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{symlinkModuleDir}}
	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{watcher: watcher}}

	if err := srv.applyRegistrationWatchPlansWithHandler(tracked.watchPlans(), tracked.watchCallback); err != nil {
		t.Fatalf("applyRegistrationWatchPlansWithHandler() error = %v", err)
	}
	watchSet := map[string]bool{}
	for _, item := range watcher.WatchList() {
		watchSet[item] = true
	}
	resolvedModuleDir, err := resolveWatchPath(symlinkModuleDir)
	if err != nil {
		t.Fatalf("resolveWatchPath(module) error = %v", err)
	}
	resolvedNestedDir, err := resolveWatchPath(filepath.Join(symlinkModuleDir, "sub"))
	if err != nil {
		t.Fatalf("resolveWatchPath(nested) error = %v", err)
	}
	if !watchSet[resolvedModuleDir] || !watchSet[resolvedNestedDir] {
		t.Fatalf("unexpected watch list for symlinked module: %#v", watcher.WatchList())
	}

	logicalChangedFile := filepath.Join(symlinkModuleDir, "sub", "handler.ts")
	if err := os.WriteFile(logicalChangedFile, []byte("export {}"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if _, err := srv.dispatchWatchHandler(logicalChangedFile); err != nil {
		t.Fatalf("dispatchWatchHandler() error = %v", err)
	}
	firstCall, ok := tracked.firstCall()
	if !ok {
		t.Fatal("expected watch callback for symlinked module")
	}
	resolvedChangedFile, err := resolveWatchPath(logicalChangedFile)
	if err != nil {
		t.Fatalf("resolveWatchPath(file) error = %v", err)
	}
	if firstCall.module != "demo" || firstCall.file != resolvedChangedFile {
		t.Fatalf("unexpected symlink watch callback: %#v", firstCall)
	}
}

func TestShouldIgnoreWatchPath(t *testing.T) {
	cases := []struct {
		path string
		want bool
	}{
		{filepath.Join("modules", "web", "web", "styles", "choy-tailwind.generated.css"), true},
		{filepath.Join("modules", "web", "web", "styles", ".choy-tailwind-2477883981.tmp"), true},
		{filepath.Join(".choysum", "generated", "styles", "choy-tailwind.generated.css"), true},
		{filepath.Join(".choysum", "generated", "styles", ".choy-tailwind-deadbeef.tmp"), true},
		{filepath.Join("work", "modules", "choysum", ".choysum", "generated", "styles", "choy-tailwind.generated.css"), true},
		{filepath.Join("generated", "styles", "choy-tailwind.generated.css"), true},
		{filepath.Join("custom", "home", "generated", "styles", "choy-tailwind.generated.css"), true},
		{filepath.Join("modules", "foo", "web", "generated", "styles", "choy-tailwind.generated.css"), false},
		{filepath.Join("modules", "docs", "choy-tailwind.generated.css"), false},
		{filepath.Join("modules", "docs", ".choy-tailwind-fixture.tmp"), false},
		{filepath.Join("modules", "partner", "web", "web", "styles", "choy-tailwind.generated.css"), false},
		{filepath.Join("modules", "partner", "web", "web", "styles", ".choy-tailwind-1.tmp"), false},
		{filepath.Join("modules", "myweb", "web", "styles", "choy-tailwind.generated.css"), false},
		{filepath.Join("modules", "web", "web", "components", "field", "Foo.vue"), false},
		{filepath.Join("modules", "partner", "web", "views", "PartnerFormView.vue"), false},
		{filepath.Join("modules", "web", "web", "components", "field", "ChoyOneToManyKanbanField.mount.test.ts"), true},
		{filepath.Join("modules", "core", "service", "orm", "model", "model_update.test.ts"), true},
		{filepath.Join("modules", "web", "web", "components", "field", "Foo.spec.tsx"), true},
		{filepath.Join("modules", "web", "web", "route", "XXMoksr9"), true},
		{filepath.Join("modules", "base", "i18n", "XXd1jJQ9"), true},
		{filepath.Join("modules", "web", "web", "route", "routes.ts"), false},
		{filepath.Join("modules", "base", "i18n", "zh_CN.po"), false},
		{filepath.Join("modules", "auth", "i18n", "auth.pot"), true},
		{filepath.Join("modules", "base", "i18n", "base.pot"), true},
		{filepath.Join("modules", "auth", "service", "auth.pot"), false},
		{filepath.Join("modules", "web", "Makefile"), false},
		{filepath.Join("tmp", "other.tmp"), false},
		{filepath.Join("styles", ".choy-tailwind-x.tmp.bak"), false},
	}
	for _, tc := range cases {
		if got := shouldIgnoreWatchPath(tc.path); got != tc.want {
			t.Fatalf("shouldIgnoreWatchPath(%q) = %v, want %v", tc.path, got, tc.want)
		}
	}
}

func TestIsModuleLeaseConflict(t *testing.T) {
	leaseErr := oerrors.New("meta.lock", "LEASE_CONFLICT", "lease is busy").WithMetadata("retry_after_ms", "60000")
	if !isModuleLeaseConflict(leaseErr) {
		t.Fatal("expected raw LEASE_CONFLICT to match")
	}
	if !isModuleLeaseConflict(xfmt.Errorf("error running watch handler: %w", leaseErr)) {
		t.Fatal("expected wrapped LEASE_CONFLICT to match")
	}
	if isModuleLeaseConflict(errors.New("watch failed")) {
		t.Fatal("expected plain error not to match")
	}
	if isModuleLeaseConflict(oerrors.New("meta.lock", "OTHER", "nope")) {
		t.Fatal("expected other meta.lock codes not to match")
	}
}

func TestEnqueueWatchEventIgnoresChoyTailwindArtifacts(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{queue: make(chan string, 2)}}
	root := t.TempDir()
	styles := filepath.Join(root, "modules", "web", "web", "styles")
	if err := os.MkdirAll(styles, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	generated := filepath.Join(styles, "choy-tailwind.generated.css")
	tmp := filepath.Join(styles, ".choy-tailwind-deadbeef.tmp")
	source := filepath.Join(styles, "theme.css")
	for _, path := range []string{generated, tmp, source} {
		if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
			t.Fatalf("WriteFile(%s) error = %v", path, err)
		}
	}

	if srv.enqueueWatchEvent(generated) {
		t.Fatal("expected generated CSS watch event to be ignored")
	}
	if srv.enqueueWatchEvent(tmp) {
		t.Fatal("expected Tailwind tmp watch event to be ignored")
	}
	if !srv.enqueueWatchEvent(source) {
		t.Fatal("expected non-generated CSS watch event to enqueue")
	}
	select {
	case <-srv.hotreloadQueue():
	default:
		t.Fatal("expected source watch event to remain queued")
	}
	assertHotreloadCounters(t, srv, 0, 0, "ignored generated artifacts must not count as drops/coalesces")
}

func TestHandleWatchedFileChangeMarksHotreloadFailed(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	changedFile := filepath.Join(root, "handler.ts")
	if err := os.WriteFile(changedFile, []byte("export {}"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	tracked := &fakeWatchedService{
		name:      "demo",
		watchDirs: []string{root},
		watchErr:  errors.New("watch boom"),
	}
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{watcher: mustNewWatcher(t), queue: make(chan string, 1)},
	}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	var progress bytes.Buffer
	srv.hotreload.progressLine = logger.NewProgressLine(&progress)

	err := srv.handleWatchedFileChange(changedFile)
	if err == nil {
		t.Fatal("expected handleWatchedFileChange to propagate watch handler error")
	}
	if tracked.callCount() != 1 {
		t.Fatalf("watch handler calls = %d, want 1", tracked.callCount())
	}
	if !strings.Contains(progress.String(), "Hotreload failed") {
		t.Fatalf("progress = %q, want Hotreload failed marker", progress.String())
	}
}

func TestHandleWatchedFileChangeDefersOnLeaseConflict(t *testing.T) {
	prevMax := hotreloadLeaseRetryMax
	hotreloadLeaseRetryMax = 0
	t.Cleanup(func() { hotreloadLeaseRetryMax = prevMax })

	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	changedFile := filepath.Join(root, "handler.ts")
	if err := os.WriteFile(changedFile, []byte("export {}"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	leaseErr := oerrors.New("meta.lock", "LEASE_CONFLICT", "lease is busy").WithMetadata("retry_after_ms", "60000")
	tracked := &fakeWatchedService{
		name:      "web",
		watchDirs: []string{root},
		watchErr:  xfmt.Errorf("error running watch handler: %w", leaseErr),
	}
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{watcher: mustNewWatcher(t), queue: make(chan string, 1)},
	}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	var progress bytes.Buffer
	srv.hotreload.progressLine = logger.NewProgressLine(&progress)

	err := srv.handleWatchedFileChange(changedFile)
	if !isModuleLeaseConflict(err) {
		t.Fatalf("handleWatchedFileChange() error = %v, want LEASE_CONFLICT", err)
	}
	if tracked.callCount() != 1 {
		t.Fatalf("watch handler calls = %d, want 1", tracked.callCount())
	}
	if !strings.Contains(progress.String(), "Deferred (module busy)") {
		t.Fatalf("progress = %q, want deferred marker", progress.String())
	}
}

func TestScheduleLeaseConflictRetryRequeuesFile(t *testing.T) {
	prevBase, prevMax := hotreloadLeaseRetryBase, hotreloadLeaseRetryMax
	hotreloadLeaseRetryBase = 20 * time.Millisecond
	hotreloadLeaseRetryMax = 2
	t.Cleanup(func() {
		hotreloadLeaseRetryBase = prevBase
		hotreloadLeaseRetryMax = prevMax
	})

	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	changedFile := filepath.Join(root, "retry.ts")
	if err := os.WriteFile(changedFile, []byte("export {}"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{queue: make(chan string, 2)},
	}
	srv.hotreload.storeWatchTargets([]registeredWatchTarget{{
		serviceName: "web",
		moduleName:  "web",
		root:        root,
	}})

	resolvedFile, err := resolveWatchPath(changedFile)
	if err != nil {
		t.Fatalf("resolveWatchPath() error = %v", err)
	}
	srv.scheduleLeaseConflictRetry(resolvedFile)

	select {
	case event := <-srv.hotreloadQueue():
		if !strings.HasPrefix(event, resolvedFile) {
			t.Fatalf("retry event = %q, want prefix %q", event, resolvedFile)
		}
	case <-time.After(500 * time.Millisecond):
		t.Fatal("timed out waiting for lease-conflict retry enqueue")
	}
}

func TestScheduleLeaseConflictRetryExhaustedClearsBudget(t *testing.T) {
	prevBase, prevMax := hotreloadLeaseRetryBase, hotreloadLeaseRetryMax
	hotreloadLeaseRetryBase = 5 * time.Millisecond
	hotreloadLeaseRetryMax = 1
	t.Cleanup(func() {
		hotreloadLeaseRetryBase = prevBase
		hotreloadLeaseRetryMax = prevMax
	})

	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{queue: make(chan string, 2)},
	}
	file := filepath.Join(t.TempDir(), "exhaust.ts")
	// First schedule consumes the only retry slot and eventually enqueues.
	srv.scheduleLeaseConflictRetry(file)
	select {
	case <-srv.hotreloadQueue():
	case <-time.After(500 * time.Millisecond):
		t.Fatal("timed out waiting for first retry enqueue")
	}
	// Second schedule exceeds max and clears the map entry without enqueueing.
	srv.scheduleLeaseConflictRetry(file)
	select {
	case event := <-srv.hotreloadQueue():
		t.Fatalf("unexpected retry event after exhaustion: %q", event)
	case <-time.After(80 * time.Millisecond):
	}
	if got := srv.hotreload.nextLeaseRetry(file); got != 1 {
		t.Fatalf("after clear, nextLeaseRetry = %d, want 1", got)
	}
	srv.hotreload.clearLeaseRetry(file)
	srv.hotreload.clearLeaseRetry(file) // nil-map / missing key no-op path after delete
}

func TestScheduleLeaseConflictRetryCapsBackoffShift(t *testing.T) {
	prevBase, prevMax := hotreloadLeaseRetryBase, hotreloadLeaseRetryMax
	hotreloadLeaseRetryBase = 5 * time.Millisecond
	hotreloadLeaseRetryMax = 8
	t.Cleanup(func() {
		hotreloadLeaseRetryBase = prevBase
		hotreloadLeaseRetryMax = prevMax
	})

	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{queue: make(chan string, 8)},
	}
	file := filepath.Join(t.TempDir(), "shift.ts")
	// Drive attempt high enough that shift clamps at 4 (attempt-1 > 4).
	for i := 0; i < 6; i++ {
		srv.scheduleLeaseConflictRetry(file)
	}
	// Drain at least one enqueue to prove scheduling still works under the clamp.
	select {
	case <-srv.hotreloadQueue():
	case <-time.After(800 * time.Millisecond):
		t.Fatal("timed out waiting for clamped-backoff retry enqueue")
	}
}

func TestHotreloadRetryStillActive(t *testing.T) {
	// Not parallel: shares hotreloadForceRetryInactive with retry scheduling tests.
	hotreloadForceRetryInactive.Store(false)
	if !hotreloadRetryStillActive(nil) {
		t.Fatal("nil done must stay active")
	}
	// Background().Done() is nil; use a live cancelable context for the select/default path.
	live, stopLive := context.WithCancel(context.Background())
	t.Cleanup(stopLive)
	if !hotreloadRetryStillActive(live.Done()) {
		t.Fatal("live cancelable done must stay active")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if hotreloadRetryStillActive(ctx.Done()) {
		t.Fatal("canceled done must be inactive")
	}
	hotreloadForceRetryInactive.Store(true)
	t.Cleanup(func() { hotreloadForceRetryInactive.Store(false) })
	if hotreloadRetryStillActive(nil) {
		t.Fatal("force-inactive must win over nil done")
	}
}

func TestScheduleLeaseConflictRetryClearsBudgetWhenEnqueueDropped(t *testing.T) {
	prevBase, prevMax := hotreloadLeaseRetryBase, hotreloadLeaseRetryMax
	hotreloadLeaseRetryBase = 5 * time.Millisecond
	hotreloadLeaseRetryMax = 3
	t.Cleanup(func() {
		hotreloadLeaseRetryBase = prevBase
		hotreloadLeaseRetryMax = prevMax
	})

	runtimeScope := newRichServerTestScope(t)
	// Capacity 0 so enqueueWatchEvent always drops.
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{queue: make(chan string)},
	}
	file := filepath.Join(t.TempDir(), "dropped.ts")
	srv.scheduleLeaseConflictRetry(file)
	time.Sleep(40 * time.Millisecond)
	if got := srv.hotreload.nextLeaseRetry(file); got != 1 {
		t.Fatalf("after dropped enqueue, nextLeaseRetry = %d, want 1 (budget cleared)", got)
	}
	srv.hotreload.clearLeaseRetry(file)
}

func TestScheduleLeaseConflictRetryAbortsOnContextCancel(t *testing.T) {
	prevBase, prevMax := hotreloadLeaseRetryBase, hotreloadLeaseRetryMax
	hotreloadLeaseRetryBase = 200 * time.Millisecond
	hotreloadLeaseRetryMax = 3
	t.Cleanup(func() {
		hotreloadLeaseRetryBase = prevBase
		hotreloadLeaseRetryMax = prevMax
	})

	ctx, cancel := context.WithCancel(context.Background())
	runtimeScope := newRichServerTestScope(t)
	runtimeScope.ctx = ctx
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{queue: make(chan string, 2)},
	}
	file := filepath.Join(t.TempDir(), "cancel.ts")
	srv.scheduleLeaseConflictRetry(file)
	cancel()
	select {
	case event := <-srv.hotreloadQueue():
		t.Fatalf("unexpected retry event after cancel: %q", event)
	case <-time.After(80 * time.Millisecond):
	}
	if got := srv.hotreload.nextLeaseRetry(file); got != 1 {
		t.Fatalf("after cancel abort, nextLeaseRetry = %d, want 1 (budget cleared)", got)
	}
	srv.hotreload.clearLeaseRetry(file)
}

func TestScheduleLeaseConflictRetryAbortsWhenCanceledAfterTimer(t *testing.T) {
	prevBase, prevMax := hotreloadLeaseRetryBase, hotreloadLeaseRetryMax
	hotreloadLeaseRetryBase = 5 * time.Millisecond
	hotreloadLeaseRetryMax = 3
	hotreloadForceRetryInactive.Store(true)
	t.Cleanup(func() {
		hotreloadLeaseRetryBase = prevBase
		hotreloadLeaseRetryMax = prevMax
		hotreloadForceRetryInactive.Store(false)
	})

	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{queue: make(chan string, 2)},
	}
	file := filepath.Join(t.TempDir(), "after-timer.ts")
	srv.scheduleLeaseConflictRetry(file)
	select {
	case event := <-srv.hotreloadQueue():
		t.Fatalf("unexpected retry event after post-timer inactive: %q", event)
	case <-time.After(80 * time.Millisecond):
	}
}

func TestScheduleLeaseConflictRetryNoopWhenDisabled(t *testing.T) {
	prevBase, prevMax := hotreloadLeaseRetryBase, hotreloadLeaseRetryMax
	hotreloadLeaseRetryBase = 0
	hotreloadLeaseRetryMax = 2
	t.Cleanup(func() {
		hotreloadLeaseRetryBase = prevBase
		hotreloadLeaseRetryMax = prevMax
	})
	srv := &GRPCWebServer{hotreload: hotreloadState{queue: make(chan string, 1)}}
	srv.scheduleLeaseConflictRetry("x.ts")
	srv.scheduleLeaseConflictRetry("")
	var nilSrv *GRPCWebServer
	nilSrv.scheduleLeaseConflictRetry("x.ts")
	select {
	case event := <-srv.hotreloadQueue():
		t.Fatalf("unexpected event: %q", event)
	default:
	}
}

func TestHandleWatchedFileChangeIgnoresGeneratedArtifact(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	generated := filepath.Join(root, ".choysum", "generated", "styles", "choy-tailwind.generated.css")
	if err := os.MkdirAll(filepath.Dir(generated), 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	if err := os.WriteFile(generated, []byte("css"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	tracked := &fakeWatchedService{
		name:      "web",
		watchDirs: []string{root},
		watchErr:  errors.New("should not run"),
	}
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{watcher: mustNewWatcher(t), queue: make(chan string, 1)},
	}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	if err := srv.handleWatchedFileChange(generated); err != nil {
		t.Fatalf("handleWatchedFileChange() error = %v, want nil for generated artifact", err)
	}
	if tracked.callCount() != 0 {
		t.Fatalf("watch handler calls = %d, want 0", tracked.callCount())
	}
}

func TestServerEnqueueWatchEventDropsWhenQueueFull(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{queue: make(chan string, 1)}}
	srv.hotreloadQueue() <- "existing.ts"

	if enqueued := srv.enqueueWatchEvent("dropped.ts"); enqueued {
		t.Fatal("expected enqueueWatchEvent to drop events when the queue is full")
	}
	assertHotreloadCounters(t, srv, 1, 0, "enqueueWatchEvent() drops when queue is full")

	select {
	case got := <-srv.hotreloadQueue():
		if got != "existing.ts" {
			t.Fatalf("watch queue retained %q, want %q", got, "existing.ts")
		}
	default:
		t.Fatal("expected existing watch event to remain queued")
	}

	select {
	case got := <-srv.hotreloadQueue():
		t.Fatalf("unexpected dropped watch event in queue: %q", got)
	default:
	}
}

func TestServerEnqueueWatchEventCoalescesWhileReloadPending(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{queue: make(chan string, 1)}}

	if enqueued := srv.enqueueWatchEvent("first.ts"); !enqueued {
		t.Fatal("expected first watch event to enqueue")
	}
	select {
	case got := <-srv.hotreloadQueue():
		resolvedFirst, err := resolveWatchPath("first.ts")
		if err != nil {
			t.Fatalf("resolveWatchPath(first) error = %v", err)
		}
		// Queue packs "file|module" to avoid enqueue/dequeue mismatch.
		want := resolvedFirst + "|"
		if got != want {
			t.Fatalf("queued watch event = %q, want %q", got, want)
		}
	default:
		t.Fatal("expected first watch event to remain queued")
	}

	// Same unresolved path coalesces while reload is pending.
	if enqueued := srv.enqueueWatchEvent("first.ts"); enqueued {
		t.Fatal("expected duplicate watch event for first.ts to be coalesced while reload is pending")
	}
	assertHotreloadCounters(t, srv, 0, 1, "enqueueWatchEvent() coalesces same file while reload is pending")

	// Without a resolved module, busy key falls back to file path so a
	// different unresolved file still enqueues independently.
	if enqueued := srv.enqueueWatchEvent("third.ts"); !enqueued {
		t.Fatal("expected third watch event (different unresolved file) to enqueue even while first is pending")
	}
	select {
	case <-srv.hotreloadQueue():
	default:
	}

	srv.finishWatchEvent()
}

func TestServerEnqueueWatchEventCoalescesByModule(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	moduleDir := filepath.Join(root, "modules", "demo")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	menus := filepath.Join(moduleDir, "menus.ts")
	routes := filepath.Join(moduleDir, "routes.ts")
	otherDir := filepath.Join(root, "modules", "other")
	if err := os.MkdirAll(otherDir, 0o755); err != nil {
		t.Fatalf("MkdirAll(other) error = %v", err)
	}
	otherFile := filepath.Join(otherDir, "index.ts")
	for _, path := range []string{menus, routes, otherFile} {
		if err := os.WriteFile(path, []byte("export {}"), 0o644); err != nil {
			t.Fatalf("WriteFile(%s) error = %v", path, err)
		}
	}

	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{queue: make(chan string, 4)}}
	demoTracked := &fakeWatchedService{name: "demo", watchDirs: []string{moduleDir}}
	otherTracked := &fakeWatchedService{name: "other", watchDirs: []string{otherDir}}
	targets := append(
		srv.buildRegisteredWatchTargets(demoTracked.watchPlans(), demoTracked.watchCallback),
		srv.buildRegisteredWatchTargets(otherTracked.watchPlans(), otherTracked.watchCallback)...,
	)
	srv.hotreload.storeWatchTargets(targets)

	if !srv.enqueueWatchEvent(menus) {
		t.Fatal("expected menus.ts to enqueue")
	}
	if srv.enqueueWatchEvent(routes) {
		t.Fatal("expected routes.ts in same module to coalesce while demo is pending")
	}
	assertHotreloadCounters(t, srv, 0, 1, "same-module files must coalesce")

	if !srv.enqueueWatchEvent(otherFile) {
		t.Fatal("expected other module file to enqueue while demo is pending")
	}

	select {
	case got := <-srv.hotreloadQueue():
		resolvedMenus, err := resolveWatchPath(menus)
		if err != nil {
			t.Fatalf("resolveWatchPath(menus) error = %v", err)
		}
		want := resolvedMenus + "|demo"
		if got != want {
			t.Fatalf("queued event = %q, want %q", got, want)
		}
	default:
		t.Fatal("expected demo event to remain queued")
	}
	select {
	case got := <-srv.hotreloadQueue():
		resolvedOther, err := resolveWatchPath(otherFile)
		if err != nil {
			t.Fatalf("resolveWatchPath(other) error = %v", err)
		}
		want := resolvedOther + "|other"
		if got != want {
			t.Fatalf("queued other event = %q, want %q", got, want)
		}
	default:
		t.Fatal("expected other module event to remain queued")
	}

	srv.hotreload.finishModuleEvent("demo")
	srv.hotreload.finishModuleEvent("other")
}

func TestServerEnqueueWatchEventDirtyRequeueAfterQueueFull(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	demoDir := filepath.Join(root, "modules", "demo")
	otherDir := filepath.Join(root, "modules", "other")
	for _, dir := range []string{demoDir, otherDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("MkdirAll(%s) error = %v", dir, err)
		}
	}
	demoFile := filepath.Join(demoDir, "a.ts")
	otherFile := filepath.Join(otherDir, "b.ts")
	for _, path := range []string{demoFile, otherFile} {
		if err := os.WriteFile(path, []byte("export {}"), 0o644); err != nil {
			t.Fatalf("WriteFile(%s) error = %v", path, err)
		}
	}

	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{queue: make(chan string, 1)}}
	demoTracked := &fakeWatchedService{name: "demo", watchDirs: []string{demoDir}}
	otherTracked := &fakeWatchedService{name: "other", watchDirs: []string{otherDir}}
	targets := append(
		srv.buildRegisteredWatchTargets(demoTracked.watchPlans(), demoTracked.watchCallback),
		srv.buildRegisteredWatchTargets(otherTracked.watchPlans(), otherTracked.watchCallback)...,
	)
	srv.hotreload.storeWatchTargets(targets)

	if !srv.enqueueWatchEvent(demoFile) {
		t.Fatal("expected demo file to enqueue")
	}
	if srv.enqueueWatchEvent(otherFile) {
		t.Fatal("expected other file to drop when queue is full")
	}
	assertHotreloadCounters(t, srv, 1, 0, "queue_full should drop the second module")

	// Simulate the serve loop finishing the in-flight demo event: finish busy
	// key then drain dirty modules into the queue.
	eventInfo := <-srv.hotreloadQueue()
	resolvedDemo, err := resolveWatchPath(demoFile)
	if err != nil {
		t.Fatalf("resolveWatchPath(demo) error = %v", err)
	}
	if eventInfo != resolvedDemo+"|demo" {
		t.Fatalf("queued event = %q, want demo", eventInfo)
	}
	srv.hotreload.finishModuleEvent("demo")
	srv.requeueDirtyWatchModules()

	select {
	case got := <-srv.hotreloadQueue():
		resolvedOther, err := resolveWatchPath(otherFile)
		if err != nil {
			t.Fatalf("resolveWatchPath(other) error = %v", err)
		}
		want := resolvedOther + "|other"
		if got != want {
			t.Fatalf("requeued event = %q, want %q", got, want)
		}
	default:
		t.Fatal("expected dirty other module to be requeued after demo finished")
	}
	srv.hotreload.finishModuleEvent("other")
}

func TestEnqueueWatchEventIgnoresEditorAtomicTemps(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{queue: make(chan string, 2)}}
	root := t.TempDir()
	routeDir := filepath.Join(root, "modules", "web", "web", "route")
	if err := os.MkdirAll(routeDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	temp := filepath.Join(routeDir, "XXMoksr9")
	source := filepath.Join(routeDir, "routes.ts")
	for _, path := range []string{temp, source} {
		if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
			t.Fatalf("WriteFile(%s) error = %v", path, err)
		}
	}

	if srv.enqueueWatchEvent(temp) {
		t.Fatal("expected editor atomic temp to be ignored")
	}
	if !srv.enqueueWatchEvent(source) {
		t.Fatal("expected real source file to enqueue")
	}
	select {
	case <-srv.hotreloadQueue():
	default:
		t.Fatal("expected source watch event to remain queued")
	}
	assertHotreloadCounters(t, srv, 0, 0, "ignored editor temps must not count as drops/coalesces")
}

func TestWaitForWatchDebounceHonorsContextCancel(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	ctx, cancel := context.WithCancel(context.Background())
	runtimeScope.ctx = ctx
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	oldWindow := watchDebounceWindow
	watchDebounceWindow = time.Second
	t.Cleanup(func() { watchDebounceWindow = oldWindow })

	cancel()
	if err := srv.waitForWatchDebounce("demo.ts"); !errors.Is(err, context.Canceled) {
		t.Fatalf("waitForWatchDebounce() error = %v, want %v", err, context.Canceled)
	}
}

func TestWatchOverlappingRoots(t *testing.T) {
	root := t.TempDir()
	moduleDir := filepath.Join(root, "modules", "demo")
	nestedDir := filepath.Join(moduleDir, "sub")
	siblingDir := filepath.Join(root, "modules", "other")
	registeredRoots := map[string]struct{}{moduleDir: {}, nestedDir: {}, siblingDir: {}}

	skip, coveredRoots, err := overlappingWatchRoots(nestedDir, registeredRoots)
	if err != nil {
		t.Fatalf("overlappingWatchRoots(child) error = %v", err)
	}
	if !skip {
		t.Fatal("expected child watch root to be skipped when a parent root already exists")
	}
	if len(coveredRoots) != 0 {
		t.Fatalf("coveredRoots for child = %#v, want empty", coveredRoots)
	}

	parentRoot := filepath.Join(root, "modules")
	skip, coveredRoots, err = overlappingWatchRoots(parentRoot, registeredRoots)
	if err != nil {
		t.Fatalf("overlappingWatchRoots(parent) error = %v", err)
	}
	if skip {
		t.Fatal("expected parent watch root not to be skipped")
	}
	coveredSet := map[string]bool{}
	for _, coveredRoot := range coveredRoots {
		coveredSet[coveredRoot] = true
	}
	if !coveredSet[moduleDir] || !coveredSet[nestedDir] || !coveredSet[siblingDir] {
		t.Fatalf("coveredRoots = %#v, want module+nested+sibling", coveredRoots)
	}
}

func TestServerServeRestartSuccessLogIncludesWatchCounters(t *testing.T) {
	buf := &bytes.Buffer{}
	baseScope := newRichServerTestScope(t)
	baseScope.logger = slog.New(slog.NewTextHandler(buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	runtimeScope := (&noSessionServerScope{serverTestScope: baseScope}).WithContext(context.Background()).(*noSessionServerScope)
	runtimeScope.cfg.Auth.Enabled = false
	assignEphemeralServerPort(t, runtimeScope.cfg)
	runtimeScope.cfg.Server.EnableGrpcWebProxy = false
	runtimeScope.cfg.Server.HotReload = false

	watchRoot := t.TempDir()
	changedFile := filepath.Join(watchRoot, "changed.ts")
	if err := os.WriteFile(changedFile, []byte("export {}"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{watchRoot}}
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{watcher: mustNewWatcher(t), queue: make(chan string, 1)},
	}
	t.Cleanup(func() {
		if watcher := srv.hotreloadWatcher(); watcher != nil {
			_ = watcher.Close()
		}
		if srv.httpServer != nil || srv.server != nil || srv.listener != nil || srv.grpcClientPool != nil {
			_ = srv.stop(false)
		}
	})

	if err := srv.start(false); err != nil {
		t.Fatalf("start(false) error = %v", err)
	}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))
	srv.hotreload.recordDropped()
	srv.hotreload.recordCoalesced()
	if err := srv.handleWatchedFileChange(changedFile); err != nil {
		t.Fatalf("handleWatchedFileChange() error = %v", err)
	}
	if tracked.callCount() != 1 {
		t.Fatalf("watch handler calls = %d, want 1", tracked.callCount())
	}

	logOutput := buf.String()
	if !strings.Contains(logOutput, "watch reload completed") || !strings.Contains(logOutput, "watch_dropped_count=1") || !strings.Contains(logOutput, "watch_coalesced_count=1") {
		t.Fatalf("unexpected restart success log output: %s", logOutput)
	}
}

func TestWatchEventLogsIncludeStructuredFields(t *testing.T) {
	buf := &bytes.Buffer{}
	runtimeScope := newRichServerTestScope(t)
	runtimeScope.logger = slog.New(slog.NewTextHandler(buf, &slog.HandlerOptions{Level: slog.LevelDebug}))

	dropSrv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{queue: make(chan string, 1)}}
	dropSrv.hotreloadQueue() <- "existing.ts"
	if enqueued := dropSrv.enqueueWatchEvent("dropped.ts"); enqueued {
		t.Fatal("expected dropped watch event")
	}

	// Per-file dedup: the same file saved twice is coalesced.
	coalesceSrv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{queue: make(chan string, 1)}}
	if enqueued := coalesceSrv.enqueueWatchEvent("first.ts"); !enqueued {
		t.Fatal("expected first watch event to enqueue")
	}
	if enqueued := coalesceSrv.enqueueWatchEvent("first.ts"); enqueued {
		t.Fatal("expected duplicate watch event for first.ts to be coalesced")
	}

	logOutput := buf.String()
	if !strings.Contains(logOutput, "watch event dropped") || !strings.Contains(logOutput, "reason=queue_full") || !strings.Contains(logOutput, "dropped_count=1") {
		t.Fatalf("unexpected dropped watch log output: %s", logOutput)
	}
	if !strings.Contains(logOutput, "watch event coalesced") || !strings.Contains(logOutput, "coalesced_count=1") {
		t.Fatalf("unexpected coalesced watch log output: %s", logOutput)
	}
}

func TestServerDispatchWatchHandlerResolvesSymlinkedRemovedFile(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	logicalModulesDir := filepath.Join(root, "modules")
	if err := os.MkdirAll(logicalModulesDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	realModuleDir := filepath.Join(root, "real", "demo")
	realNestedDir := filepath.Join(realModuleDir, "sub")
	if err := os.MkdirAll(realNestedDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	symlinkModuleDir := filepath.Join(logicalModulesDir, "demo")
	if err := os.Symlink(realModuleDir, symlinkModuleDir); err != nil {
		t.Skipf("Symlink not supported: %v", err)
	}

	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{symlinkModuleDir}}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	logicalRemovedFile := filepath.Join(symlinkModuleDir, "sub", "removed.ts")
	if err := os.WriteFile(logicalRemovedFile, []byte("export {}"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if err := os.Remove(logicalRemovedFile); err != nil {
		t.Fatalf("Remove() error = %v", err)
	}
	if _, err := srv.dispatchWatchHandler(logicalRemovedFile); err != nil {
		t.Fatalf("dispatchWatchHandler() error = %v", err)
	}
	firstCall, ok := tracked.firstCall()
	if !ok {
		t.Fatal("expected watch callback for symlinked removed file")
	}
	resolvedRemovedFile, err := resolveWatchPath(logicalRemovedFile)
	if err != nil {
		t.Fatalf("resolveWatchPath(removed file) error = %v", err)
	}
	if firstCall.module != "demo" || firstCall.file != resolvedRemovedFile {
		t.Fatalf("unexpected symlink remove callback: %#v", firstCall)
	}
}

func TestServerDispatchWatchHandlerResolvesSymlinkedRenamedOldFile(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	logicalModulesDir := filepath.Join(root, "modules")
	if err := os.MkdirAll(logicalModulesDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	realModuleDir := filepath.Join(root, "real", "demo")
	realNestedDir := filepath.Join(realModuleDir, "sub")
	if err := os.MkdirAll(realNestedDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	symlinkModuleDir := filepath.Join(logicalModulesDir, "demo")
	if err := os.Symlink(realModuleDir, symlinkModuleDir); err != nil {
		t.Skipf("Symlink not supported: %v", err)
	}

	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{symlinkModuleDir}}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	logicalOldFile := filepath.Join(symlinkModuleDir, "sub", "rename-old.ts")
	logicalNewFile := filepath.Join(symlinkModuleDir, "sub", "rename-new.ts")
	if err := os.WriteFile(logicalOldFile, []byte("export {}"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if err := os.Rename(logicalOldFile, logicalNewFile); err != nil {
		t.Fatalf("Rename() error = %v", err)
	}
	if _, err := srv.dispatchWatchHandler(logicalOldFile); err != nil {
		t.Fatalf("dispatchWatchHandler() error = %v", err)
	}
	firstCall, ok := tracked.firstCall()
	if !ok {
		t.Fatal("expected watch callback for symlinked renamed file")
	}
	resolvedOldFile, err := resolveWatchPath(logicalOldFile)
	if err != nil {
		t.Fatalf("resolveWatchPath(old file) error = %v", err)
	}
	if firstCall.module != "demo" || firstCall.file != resolvedOldFile {
		t.Fatalf("unexpected symlink rename callback: %#v", firstCall)
	}
}

func TestServerRegisterWatchDirSkipsWalkErrors(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	runtimeScope.cfg.Server.HotReload = true

	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		t.Fatalf("NewWatcher() error = %v", err)
	}
	if err := watcher.Close(); err != nil {
		t.Fatalf("watcher.Close() error = %v", err)
	}

	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "nested"), 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}

	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{watcher: watcher}}
	app := &fakeWatchedService{name: "demo", watchDirs: []string{root}}
	if err := srv.applyRegistrationWatchPlansWithHandler(app.watchPlans(), app.watchCallback); err != nil {
		t.Fatalf("applyRegistrationWatchPlansWithHandler() error = %v, want nil on walk/add failure", err)
	}
}

func TestServerWatchForwardsEventsAndStops(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		t.Fatalf("NewWatcher() error = %v", err)
	}
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{watcher: watcher, queue: make(chan string, 8)},
	}
	if err := srv.startHotreloadLifecycle(); err != nil {
		t.Fatalf("startHotreloadLifecycle() error = %v", err)
	}
	t.Cleanup(func() {
		srv.stopHotreloadLifecycle()
	})

	watchDir := t.TempDir()
	if err := watcher.Add(watchDir); err != nil {
		t.Fatalf("watcher.Add() error = %v", err)
	}
	created := filepath.Join(watchDir, "created.txt")
	if err := os.WriteFile(created, []byte("hello"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	select {
	case got := <-srv.hotreloadQueue():
		resolvedCreated, err := resolveWatchPath(created)
		if err != nil {
			t.Fatalf("resolveWatchPath() error = %v", err)
		}
		// Queue packs "file|module" to avoid enqueue/dequeue mismatch.
		want := resolvedCreated + "|"
		if got != want {
			t.Fatalf("watch forwarded path = %q, want %q", got, want)
		}
		srv.finishWatchEvent()
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for fsnotify event")
	}

	srv.stopHotreloadLifecycle()
}

func TestServerWatchForwardsSyntheticEvents(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		t.Fatalf("NewWatcher() error = %v", err)
	}
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{watcher: watcher, queue: make(chan string, 8)},
	}
	if err := srv.startHotreloadLifecycle(); err != nil {
		t.Fatalf("startHotreloadLifecycle() error = %v", err)
	}
	t.Cleanup(func() {
		srv.stopHotreloadLifecycle()
	})

	root := t.TempDir()
	removeFile := filepath.Join(root, "remove.ts")
	renameOld := filepath.Join(root, "rename.ts")
	renameNew := filepath.Join(root, "rename-next.ts")
	if err := os.WriteFile(removeFile, []byte("export const removeMe = true\n"), 0o644); err != nil {
		t.Fatalf("WriteFile(remove.ts) error = %v", err)
	}
	if err := os.WriteFile(renameOld, []byte("export const renameMe = true\n"), 0o644); err != nil {
		t.Fatalf("WriteFile(rename.ts) error = %v", err)
	}
	if err := watcher.Add(root); err != nil {
		t.Fatalf("watcher.Add() error = %v", err)
	}
	waitForExpectedEvent := func(expected ...string) string {
		t.Helper()
		deadline := time.After(3 * time.Second)
		for {
			select {
			case eventInfo := <-srv.hotreloadQueue():
				srv.finishWatchEvent()
				// Strip module suffix from packed "file|module" format.
				file, _, _ := strings.Cut(eventInfo, "|")
				base := filepath.Base(file)
				for _, want := range expected {
					if base == want {
						return base
					}
				}
			case <-deadline:
				t.Fatalf("timed out waiting for watch event, want one of %#v", expected)
			}
		}
	}
	waitForQueueIdle := func(idleFor time.Duration) {
		t.Helper()
		idle := time.NewTimer(idleFor)
		defer idle.Stop()
		for {
			select {
			case <-idle.C:
				return
			case <-srv.hotreloadQueue():
				srv.finishWatchEvent()
				if !idle.Stop() {
					select {
					case <-idle.C:
					default:
					}
				}
				idle.Reset(idleFor)
			}
		}
	}
	createFile := filepath.Join(root, "create.ts")
	if err := os.WriteFile(createFile, []byte("export const created = true\n"), 0o644); err != nil {
		t.Fatalf("WriteFile(create.ts) error = %v", err)
	}
	if got := waitForExpectedEvent("create.ts"); got != "create.ts" {
		t.Fatalf("watch forwarded create event = %q, want %q", got, "create.ts")
	}
	// Drain trailing create/write/chmod events so the next operation is not coalesced away.
	waitForQueueIdle(150 * time.Millisecond)
	if err := os.Remove(removeFile); err != nil {
		t.Fatalf("Remove(remove.ts) error = %v", err)
	}
	if got := waitForExpectedEvent("remove.ts"); got != "remove.ts" {
		t.Fatalf("watch forwarded remove event = %q, want %q", got, "remove.ts")
	}
	waitForQueueIdle(150 * time.Millisecond)
	if err := os.Rename(renameOld, renameNew); err != nil {
		t.Fatalf("Rename(rename.ts) error = %v", err)
	}
	gotRename := waitForExpectedEvent("rename.ts", "rename-next.ts")
	if gotRename != "rename.ts" && gotRename != "rename-next.ts" {
		t.Fatalf("watch forwarded rename event = %q, want %q or %q", gotRename, "rename.ts", "rename-next.ts")
	}

	srv.stopHotreloadLifecycle()
}

func TestContentChanged_SkipsNoOpWrite(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "unchanged.ts")
	content := []byte("export const v = 1;\n")

	if err := os.WriteFile(file, content, 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	hs := &hotreloadState{}
	if !hs.contentChanged(file) {
		t.Fatal("expected first write to be treated as changed (no cache entry)")
	}
	if hs.contentChanged(file) {
		t.Fatal("expected identical write to be skipped")
	}
}

func TestContentChanged_DetectsContentChange(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "changed.ts")

	if err := os.WriteFile(file, []byte("v1"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	hs := &hotreloadState{}
	if !hs.contentChanged(file) {
		t.Fatal("expected first write to be treated as changed")
	}
	if err := os.WriteFile(file, []byte("v2"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if !hs.contentChanged(file) {
		t.Fatal("expected second write with different content to be treated as changed")
	}
}

func TestContentChanged_LargeFileSkipsNoOpWrite(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "large.bin")
	content := bytes.Repeat([]byte("a"), 2<<20)

	if err := os.WriteFile(file, content, 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	hs := &hotreloadState{}
	if !hs.contentChanged(file) {
		t.Fatal("expected first write to be treated as changed")
	}
	if hs.contentChanged(file) {
		t.Fatal("expected identical large-file write to be skipped")
	}

	changed := append([]byte(nil), content...)
	changed[len(changed)/2] = 'b'
	if err := os.WriteFile(file, changed, 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if !hs.contentChanged(file) {
		t.Fatal("expected changed large-file write to be treated as changed")
	}
}

func TestContentChanged_MissingFileTreatedAsChanged(t *testing.T) {
	hs := &hotreloadState{}
	if !hs.contentChanged("/nonexistent/path.ts") {
		t.Fatal("expected missing file to be treated as changed")
	}
}

func TestContentChanged_DirectoryIgnored(t *testing.T) {
	root := t.TempDir()
	hs := &hotreloadState{}
	// Directory events should be ignored — they are not content changes.
	if hs.contentChanged(root) {
		t.Fatal("expected directory to be ignored (not a content change)")
	}
}

func TestContentChanged_ClearFingerprintsResetsState(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "reset.ts")

	if err := os.WriteFile(file, []byte("hello"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	hs := &hotreloadState{}
	hs.contentChanged(file) // prime cache
	if hs.contentChanged(file) {
		t.Fatal("expected identical write to be skipped after priming")
	}
	hs.clearFingerprints()
	if !hs.contentChanged(file) {
		t.Fatal("expected write after clearing fingerprints to be treated as changed")
	}
}

func TestApplyRegistrationWatchPlansNoWatcherFirstSaveTriggersReload(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	runtimeScope.cfg.Server.HotReload = true
	assignEphemeralServerPort(t, runtimeScope.cfg)

	root := t.TempDir()
	changedFile := filepath.Join(root, "OLayout.vue")
	content := []byte("<template><div /></template>\n")
	if err := os.WriteFile(changedFile, content, 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{root}}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	if err := srv.applyRegistrationWatchPlansWithHandler(tracked.watchPlans(), tracked.watchCallback); err != nil {
		t.Fatalf("applyRegistrationWatchPlansWithHandler() error = %v", err)
	}

	// No watcher is active → fingerprint priming is skipped. The first
	// save is therefore treated as a real change and triggers a reload.
	if err := os.WriteFile(changedFile, content, 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if err := srv.handleWatchedFileChange(changedFile); err != nil {
		t.Fatalf("handleWatchedFileChange() error = %v", err)
	}
	if tracked.callCount() != 1 {
		t.Fatalf("watch handler calls = %d, want 1 (no watcher → no priming → first save triggers reload)", tracked.callCount())
	}

	// A second real change should be detected.
	if err := os.WriteFile(changedFile, []byte("<template><section /></template>\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if !srv.hotreload.contentChanged(changedFile) {
		t.Fatal("expected contentChanged() to detect real content change")
	}
}

func TestHandleWatchedFileChangeSkipsNoOpWrite(t *testing.T) {
	// The content fingerprint check in handleWatchedFileChange returns nil
	// before dispatch when the file content hasn't changed.
	runtimeScope := newRichServerTestScope(t)

	root := t.TempDir()
	changedFile := filepath.Join(root, "handler.ts")

	if err := os.WriteFile(changedFile, []byte("export const v = 1;\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{root}}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	// Prime fingerprint.
	srv.hotreload.contentChanged(changedFile)

	// Identical content → handleWatchedFileChange returns nil early.
	if err := os.WriteFile(changedFile, []byte("export const v = 1;\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if err := srv.handleWatchedFileChange(changedFile); err != nil {
		t.Fatalf("handleWatchedFileChange() error = %v", err)
	}
	if tracked.callCount() != 0 {
		t.Fatalf("watch handler calls = %d, want 0 (no-op save)", tracked.callCount())
	}

	// Changed content → dispatchWatchHandler invokes callback.
	if err := os.WriteFile(changedFile, []byte("export const v = 2;\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if !srv.hotreload.contentChanged(changedFile) {
		t.Fatal("expected contentChanged to return true after content change")
	}
	if _, err := srv.dispatchWatchHandler(changedFile); err != nil {
		t.Fatalf("dispatchWatchHandler() error = %v", err)
	}
	if tracked.callCount() != 1 {
		t.Fatalf("watch handler calls = %d, want 1 (real change)", tracked.callCount())
	}
}

func TestHandleWatchedFileChangeSkipsNoOpAtomicSave(t *testing.T) {
	// VS Code atomic save (temp + rename → target). Content unchanged.
	runtimeScope := newRichServerTestScope(t)

	root := t.TempDir()
	changedFile := filepath.Join(root, "OLayout.vue")
	content := []byte("export default {};\n")

	if err := os.WriteFile(changedFile, content, 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{root}}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))
	srv.hotreload.contentChanged(changedFile)

	tmpFile := changedFile + ".tmp"
	if err := os.WriteFile(tmpFile, content, 0o644); err != nil {
		t.Fatalf("WriteFile(tmp) error = %v", err)
	}
	if err := os.Rename(tmpFile, changedFile); err != nil {
		t.Fatalf("Rename() error = %v", err)
	}

	if err := srv.handleWatchedFileChange(changedFile); err != nil {
		t.Fatalf("handleWatchedFileChange() error = %v", err)
	}
	if tracked.callCount() != 0 {
		t.Fatalf("watch handler calls = %d, want 0 (no-op atomic save)", tracked.callCount())
	}
}

func TestPrimeFingerprintsForTargetsDedupRoots(t *testing.T) {
	root := t.TempDir()
	shared := filepath.Join(root, "shared")
	if err := os.MkdirAll(shared, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	content := []byte("shared content\n")
	if err := os.WriteFile(filepath.Join(shared, "a.ts"), content, 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	hs := &hotreloadState{}
	// Two targets sharing the same root — second should be dedup'd.
	hs.primeFingerprintsForTargets(context.Background(), []registeredWatchTarget{
		{root: shared},
		{root: shared},
	})

	// Both files should have been fingerprinted exactly once.
	if !hs.hasFingerprint(filepath.Join(shared, "a.ts")) {
		t.Fatal("expected shared-root file to have fingerprint after primeFingerprintsForTargets")
	}
}

func TestPrimeFingerprintsForRoots(t *testing.T) {
	root := t.TempDir()
	dirA := filepath.Join(root, "a")
	dirB := filepath.Join(root, "b")
	if err := os.MkdirAll(dirA, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	if err := os.MkdirAll(dirB, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	if err := os.WriteFile(filepath.Join(dirA, "x.ts"), []byte("a\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if err := os.WriteFile(filepath.Join(dirB, "y.ts"), []byte("b\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	hs := &hotreloadState{}
	hs.primeFingerprintsForRoots(context.Background(), []string{dirA, dirB})

	if !hs.hasFingerprint(filepath.Join(dirA, "x.ts")) {
		t.Fatal("expected dirA file to have fingerprint")
	}
	if !hs.hasFingerprint(filepath.Join(dirB, "y.ts")) {
		t.Fatal("expected dirB file to have fingerprint")
	}

	// Duplicate roots should not cause issues.
	hs.primeFingerprintsForRoots(context.Background(), []string{dirA, dirA})
}

func TestPrimeFingerprintsForRootSkipsNoiseDirs(t *testing.T) {
	root := t.TempDir()
	for _, noiseDir := range []string{"node_modules", ".git", "dist", "build"} {
		deep := filepath.Join(root, noiseDir, "deep")
		if err := os.MkdirAll(deep, 0o755); err != nil {
			t.Fatalf("MkdirAll(%s) error = %v", noiseDir, err)
		}
		if err := os.WriteFile(filepath.Join(deep, "should-skip.ts"), []byte("skip\n"), 0o644); err != nil {
			t.Fatalf("WriteFile(%s) error = %v", noiseDir, err)
		}
	}
	legit := filepath.Join(root, "src", "real.ts")
	if err := os.MkdirAll(filepath.Dir(legit), 0o755); err != nil {
		t.Fatalf("MkdirAll(src) error = %v", err)
	}
	if err := os.WriteFile(legit, []byte("real\n"), 0o644); err != nil {
		t.Fatalf("WriteFile(real.ts) error = %v", err)
	}

	hs := &hotreloadState{}
	hs.primeFingerprintsForRoot(context.Background(), root)

	if !hs.hasFingerprint(legit) {
		t.Fatal("expected non-noise file to have fingerprint")
	}
	for _, noiseDir := range []string{"node_modules", ".git", "dist", "build"} {
		noiseFile := filepath.Join(root, noiseDir, "deep", "should-skip.ts")
		if hs.hasFingerprint(noiseFile) {
			t.Fatalf("expected noise-dir file %q to be skipped", noiseFile)
		}
	}
}

func TestHasFingerprintReturnsFalseForNilMap(t *testing.T) {
	hs := &hotreloadState{}
	if hs.hasFingerprint("any.ts") {
		t.Fatal("expected hasFingerprint to return false when fingerprints is nil")
	}
}

func TestContentChangedResolvedRemovesDeletedFingerprint(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "temp.ts")
	if err := os.WriteFile(file, []byte("temp\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	hs := &hotreloadState{}
	// Prime the cache. Use contentChanged (which canonicalizes) because
	// contentChangedResolved expects an already-resolved path.
	if !hs.contentChanged(file) {
		t.Fatal("expected first write to be treated as changed")
	}
	if !hs.hasFingerprint(file) {
		t.Fatal("expected fingerprint to be cached after first write")
	}

	// Delete the file — contentChangedResolved should return true and
	// clean up the stale fingerprint entry.
	if err := os.Remove(file); err != nil {
		t.Fatalf("Remove() error = %v", err)
	}
	if !hs.contentChanged(file) {
		t.Fatal("expected deleted file to be treated as changed")
	}
	if hs.hasFingerprint(file) {
		t.Fatal("expected deleted file fingerprint to be removed from cache")
	}
}

func TestResolveWatchModuleWithResolvedPath(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	moduleDir := filepath.Join(root, "modules", "demo")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}

	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{moduleDir}}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	resolvedFile, err := resolveWatchPath(filepath.Join(moduleDir, "a.ts"))
	if err != nil {
		t.Fatalf("resolveWatchPath() error = %v", err)
	}

	if got := srv.resolveWatchModule(resolvedFile); got != "demo" {
		t.Fatalf("resolveWatchModule() = %q, want %q", got, "demo")
	}

	// File outside any watch root.
	outside := filepath.Join(root, "other", "x.ts")
	if err := os.MkdirAll(filepath.Dir(outside), 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	resolvedOutside, err := resolveWatchPath(outside)
	if err != nil {
		t.Fatalf("resolveWatchPath(outside) error = %v", err)
	}
	if got := srv.resolveWatchModule(resolvedOutside); got != "" {
		t.Fatalf("resolveWatchModule(outside) = %q, want \"\"", got)
	}

	// Nil server.
	if got := (*GRPCWebServer)(nil).resolveWatchModule("any.ts"); got != "" {
		t.Fatalf("resolveWatchModule(nil server) = %q, want \"\"", got)
	}
}

func TestDispatchWatchHandlerResolvedFastPath(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	moduleDir := filepath.Join(root, "modules", "demo")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	changedFile := filepath.Join(moduleDir, "handler.ts")
	if err := os.WriteFile(changedFile, []byte("export {}"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{moduleDir}}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	// Use dispatchWatchHandlerResolved with already-resolved path.
	resolvedFile, err := resolveWatchPath(changedFile)
	if err != nil {
		t.Fatalf("resolveWatchPath() error = %v", err)
	}
	if dispatched, err := srv.dispatchWatchHandlerResolved(resolvedFile); err != nil {
		t.Fatalf("dispatchWatchHandlerResolved() error = %v", err)
	} else if dispatched != 1 {
		t.Fatalf("dispatchWatchHandlerResolved() dispatched = %d, want 1", dispatched)
	}
	if tracked.callCount() != 1 {
		t.Fatalf("watch handler calls = %d, want 1", tracked.callCount())
	}
}

func TestHandleWatchedFileChangeResolvedProgressLineNil(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	runtimeScope.cfg.Server.HotReload = false
	root := t.TempDir()
	changedFile := filepath.Join(root, "handler.ts")
	content := []byte("export const v = 1;\n")
	if err := os.WriteFile(changedFile, content, 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{root}}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))
	// Prime fingerprint so identical content does not reload.
	srv.hotreload.contentChanged(changedFile)
	if err := os.WriteFile(changedFile, content, 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	resolvedFile, err := resolveWatchPath(changedFile)
	if err != nil {
		t.Fatalf("resolveWatchPath() error = %v", err)
	}

	// No progressLine set — the nil branches in handleWatchedFileChangeResolved
	// should be exercised without panicking.
	if err := srv.handleWatchedFileChangeResolved(resolvedFile); err != nil {
		t.Fatalf("handleWatchedFileChangeResolved() error = %v", err)
	}
	// No-op save: content unchanged => should not dispatch.
	if tracked.callCount() != 0 {
		t.Fatalf("watch handler calls = %d, want 0 (no-op save with nil progressLine)", tracked.callCount())
	}
}

func TestHandleWatchedFileChangeResolvesPath(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	changedFile := filepath.Join(root, "handler.ts")
	if err := os.WriteFile(changedFile, []byte("export const v = 1;\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{root}}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))
	srv.hotreload.contentChanged(changedFile)

	// Unchanged content — handleWatchedFileChange should return nil.
	if err := os.WriteFile(changedFile, []byte("export const v = 1;\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	if err := srv.handleWatchedFileChange(changedFile); err != nil {
		t.Fatalf("handleWatchedFileChange() error = %v", err)
	}
	if tracked.callCount() != 0 {
		t.Fatalf("watch handler calls = %d, want 0", tracked.callCount())
	}
}

func TestBeginWatchEventWrapper(t *testing.T) {
	t.Run("wraps beginEvent", func(t *testing.T) {
		srv := &GRPCWebServer{hotreload: hotreloadState{}}
		if !srv.beginWatchEvent() {
			t.Fatal("expected first call to succeed")
		}
		if srv.beginWatchEvent() {
			t.Fatal("expected second call to fail")
		}
		srv.finishWatchEvent()
		if !srv.beginWatchEvent() {
			t.Fatal("expected call after finishWatchEvent to succeed")
		}
	})
}

func TestShouldRunHotreloadLifecycleNilReceiver(t *testing.T) {
	var srv *GRPCWebServer
	if srv.shouldRunHotreloadLifecycle() {
		t.Fatal("expected false for nil receiver")
	}
}

func TestResolvedQueueSizeNilReceiver(t *testing.T) {
	var srv *GRPCWebServer
	if srv.resolvedQueueSize() != defaultHotreloadQueueSize {
		t.Fatal("expected default queue size for nil receiver")
	}
}

func TestRemoveWatchRootsErrorPath(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		t.Fatalf("NewWatcher() error = %v", err)
	}
	defer watcher.Close()

	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{watcher: watcher}}
	// Removing a path that was never added should return an error.
	err = srv.removeWatchRoots([]string{"/nonexistent/path/not/watched"})
	if err == nil {
		t.Fatal("expected error removing unwatched path")
	}
}

func TestBeginWatchEvent(t *testing.T) {
	hs := &hotreloadState{}
	// First call succeeds.
	if !hs.beginEvent() {
		t.Fatal("expected first beginEvent to succeed")
	}
	// Second call fails because the global gate is busy.
	if hs.beginEvent() {
		t.Fatal("expected second beginEvent to fail while busy")
	}
	hs.finishEvent()
	// After finish, begin should succeed again.
	if !hs.beginEvent() {
		t.Fatal("expected beginEvent to succeed after finishEvent")
	}
	hs.finishEvent()
}

func TestBeginFinishModuleEvent(t *testing.T) {
	hs := &hotreloadState{}
	// Empty module falls back to global gate.
	if !hs.beginModuleEvent("") {
		t.Fatal("expected beginModuleEvent(\"\") to succeed")
	}
	if hs.beginModuleEvent("") {
		t.Fatal("expected second beginModuleEvent(\"\") to fail while global gate busy")
	}
	hs.finishModuleEvent("")
	if !hs.beginModuleEvent("") {
		t.Fatal("expected beginModuleEvent(\"\") after finish")
	}
	hs.finishModuleEvent("")

	// Non-empty module uses per-module tracking.
	if !hs.beginModuleEvent("web") {
		t.Fatal("expected beginModuleEvent(\"web\") to succeed")
	}
	// Same module should be blocked.
	if hs.beginModuleEvent("web") {
		t.Fatal("expected beginModuleEvent(\"web\") to fail while module busy")
	}
	// Different module should succeed concurrently.
	if !hs.beginModuleEvent("auth") {
		t.Fatal("expected beginModuleEvent(\"auth\") to succeed for different module")
	}
	hs.finishModuleEvent("web")
	// After finishing web but auth still busy, web should succeed again.
	if !hs.beginModuleEvent("web") {
		t.Fatal("expected beginModuleEvent(\"web\") to succeed — per-module tracking")
	}
	hs.finishModuleEvent("web")
	hs.finishModuleEvent("auth")
}

func TestSetFingerprintIfAbsent(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "f.ts")
	if err := os.WriteFile(file, []byte("data\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	hs := &hotreloadState{}
	hash, ok := fileFingerprint(file)
	if !ok {
		t.Fatal("fileFingerprint failed")
	}
	hs.setFingerprintIfAbsent(file, hash)
	if !hs.hasFingerprint(file) {
		t.Fatal("expected fingerprint after setFingerprintIfAbsent")
	}
	// Second write with same hash should be a no-op.
	hs.setFingerprintIfAbsent(file, hash)
	if !hs.hasFingerprint(file) {
		t.Fatal("expected fingerprint to still exist after duplicate set")
	}
}

func TestClearFingerprint(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "f.ts")
	if err := os.WriteFile(file, []byte("data\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	hs := &hotreloadState{}
	hash, ok := fileFingerprint(file)
	if !ok {
		t.Fatal("fileFingerprint failed")
	}
	hs.setFingerprintIfAbsentResolved(file, hash)
	if !hs.hasFingerprintResolved(file) {
		t.Fatal("expected fingerprint after set")
	}
	hs.clearFingerprint(file)
	if hs.hasFingerprintResolved(file) {
		t.Fatal("expected fingerprint to be gone after clearFingerprint")
	}
	// Clearing a non-existent path should be a no-op.
	hs.clearFingerprint(filepath.Join(root, "nonexistent.ts"))
}

func TestClearFingerprintsUnder(t *testing.T) {
	root := t.TempDir()
	inside := filepath.Join(root, "mod", "a.ts")
	sibling := filepath.Join(root, "mod", "b.ts")
	outside := filepath.Join(root, "other", "c.ts")
	for _, path := range []string{inside, sibling, outside} {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatalf("MkdirAll(%s) error = %v", path, err)
		}
		if err := os.WriteFile(path, []byte("export {}\n"), 0o644); err != nil {
			t.Fatalf("WriteFile(%s) error = %v", path, err)
		}
	}

	hs := &hotreloadState{}
	for _, path := range []string{inside, sibling, outside} {
		hash, ok := fileFingerprint(path)
		if !ok {
			t.Fatalf("fileFingerprint(%s) failed", path)
		}
		hs.setFingerprintIfAbsentResolved(canonicalWatchPath(path), hash)
	}

	hs.clearFingerprintsUnder(filepath.Join(root, "mod"))
	if hs.hasFingerprintResolved(canonicalWatchPath(inside)) {
		t.Fatal("expected module file fingerprint to be cleared")
	}
	if hs.hasFingerprintResolved(canonicalWatchPath(sibling)) {
		t.Fatal("expected sibling fingerprint to be cleared")
	}
	if !hs.hasFingerprintResolved(canonicalWatchPath(outside)) {
		t.Fatal("expected fingerprint outside the module root to remain")
	}

	hs.clearFingerprintsUnder("")
	(*hotreloadState)(nil).clearFingerprintsUnder(root)

	emptyMap := &hotreloadState{}
	emptyMap.clearFingerprintsUnder(filepath.Join(root, "mod"))

	spacedRoot := filepath.Join(root, "mod ")
	spacedFile := filepath.Join(spacedRoot, "d.ts")
	if err := os.MkdirAll(spacedRoot, 0o755); err != nil {
		t.Fatalf("MkdirAll(spaced root) error = %v", err)
	}
	if err := os.WriteFile(spacedFile, []byte("export {}\n"), 0o644); err != nil {
		t.Fatalf("WriteFile(spaced) error = %v", err)
	}
	spacedHash, ok := fileFingerprint(spacedFile)
	if !ok {
		t.Fatal("fileFingerprint(spaced) failed")
	}
	hs.setFingerprintIfAbsentResolved(canonicalWatchPath(spacedFile), spacedHash)
	hs.clearFingerprintsUnder(spacedRoot)
	if hs.hasFingerprintResolved(canonicalWatchPath(spacedFile)) {
		t.Fatal("expected fingerprint under a whitespace-ending root to be cleared")
	}
}

func TestClearWatchModuleFingerprintsUnmatchedFile(t *testing.T) {
	root := t.TempDir()
	path := filepath.Join(root, "orphan.ts")
	if err := os.WriteFile(path, []byte("export {}\n"), 0o644); err != nil {
		t.Fatalf("WriteFile error = %v", err)
	}
	resolved, err := resolveWatchPath(path)
	if err != nil {
		t.Fatalf("resolveWatchPath error = %v", err)
	}
	hash, ok := fileFingerprint(path)
	if !ok {
		t.Fatal("fileFingerprint failed")
	}

	srv := &GRPCWebServer{}
	srv.hotreload.setFingerprintIfAbsentResolved(resolved, hash)
	srv.clearWatchModuleFingerprints(resolved)
	if srv.hotreload.hasFingerprintResolved(resolved) {
		t.Fatal("unmatched watch file fingerprint should be cleared")
	}
}

func TestClearWatchModuleFingerprintsWaitsForPriming(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	changedFile := filepath.Join(root, "handler.ts")
	siblingFile := filepath.Join(root, "sibling.ts")
	if err := os.WriteFile(changedFile, []byte("export const v = 1;\n"), 0o644); err != nil {
		t.Fatalf("WriteFile(changed) error = %v", err)
	}
	if err := os.WriteFile(siblingFile, []byte("export const v = 1;\n"), 0o644); err != nil {
		t.Fatalf("WriteFile(sibling) error = %v", err)
	}

	tracked := &fakeWatchedService{
		name:      "demo",
		watchDirs: []string{root},
	}
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{watcher: mustNewWatcher(t), queue: make(chan string, 1)},
	}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	resolvedSibling, err := resolveWatchPath(siblingFile)
	if err != nil {
		t.Fatalf("resolveWatchPath(sibling) error = %v", err)
	}
	hash, ok := fileFingerprint(siblingFile)
	if !ok {
		t.Fatal("fileFingerprint(sibling) failed")
	}

	started := make(chan struct{})
	releasePrime := make(chan struct{})
	srv.hotreload.primeWg.Add(1)
	go func() {
		defer srv.hotreload.primeWg.Done()
		close(started)
		<-releasePrime
		srv.hotreload.setFingerprintIfAbsentResolved(resolvedSibling, hash)
	}()
	<-started

	resolvedChanged, err := resolveWatchPath(changedFile)
	if err != nil {
		t.Fatalf("resolveWatchPath(changed) error = %v", err)
	}

	cleared := make(chan struct{})
	go func() {
		srv.clearWatchModuleFingerprints(resolvedChanged)
		close(cleared)
	}()

	select {
	case <-cleared:
		t.Fatal("clearWatchModuleFingerprints returned before priming finished")
	case <-time.After(50 * time.Millisecond):
	}

	close(releasePrime)
	select {
	case <-cleared:
	case <-time.After(2 * time.Second):
		t.Fatal("clearWatchModuleFingerprints did not return after priming finished")
	}
	srv.hotreload.primeWg.Wait()
	if srv.hotreload.hasFingerprintResolved(resolvedSibling) {
		t.Fatal("priming must not restore a sibling fingerprint after module eviction")
	}
}

func TestClearWatchModuleFingerprintsLeavesOtherModules(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	modA := filepath.Join(root, "moda")
	modB := filepath.Join(root, "modb")
	fileA := filepath.Join(modA, "a.ts")
	fileB := filepath.Join(modB, "b.ts")
	for _, path := range []string{fileA, fileB} {
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatalf("MkdirAll(%s) error = %v", path, err)
		}
		if err := os.WriteFile(path, []byte("export {}\n"), 0o644); err != nil {
			t.Fatalf("WriteFile(%s) error = %v", path, err)
		}
	}

	tracked := &fakeWatchedService{
		name:      "demo",
		watchDirs: []string{modA, modB},
	}
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{watcher: mustNewWatcher(t), queue: make(chan string, 1)},
	}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	for _, path := range []string{fileA, fileB} {
		hash, ok := fileFingerprint(path)
		if !ok {
			t.Fatalf("fileFingerprint(%s) failed", path)
		}
		srv.hotreload.setFingerprintIfAbsentResolved(canonicalWatchPath(path), hash)
	}

	resolvedA, err := resolveWatchPath(fileA)
	if err != nil {
		t.Fatalf("resolveWatchPath(a) error = %v", err)
	}
	srv.clearWatchModuleFingerprints(resolvedA)
	if srv.hotreload.hasFingerprintResolved(canonicalWatchPath(fileA)) {
		t.Fatal("expected owning module fingerprint to be cleared")
	}
	if !srv.hotreload.hasFingerprintResolved(canonicalWatchPath(fileB)) {
		t.Fatal("expected other module fingerprint to remain")
	}
}

func TestHandleWatchedFileChangeFailureClearsModuleFingerprints(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	changedFile := filepath.Join(root, "handler.ts")
	siblingFile := filepath.Join(root, "sibling.ts")
	original := []byte("export const v = 1;\n")
	if err := os.WriteFile(changedFile, original, 0o644); err != nil {
		t.Fatalf("WriteFile(changed) error = %v", err)
	}
	if err := os.WriteFile(siblingFile, original, 0o644); err != nil {
		t.Fatalf("WriteFile(sibling) error = %v", err)
	}

	tracked := &fakeWatchedService{
		name:      "demo",
		watchDirs: []string{root},
		watchErr:  errors.New("watch boom"),
	}
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{watcher: mustNewWatcher(t), queue: make(chan string, 1)},
	}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	// Prime both files as if the process started on this content.
	if srv.hotreload.contentChanged(changedFile) != true {
		t.Fatal("expected first fingerprint prime for changed file")
	}
	if srv.hotreload.contentChanged(siblingFile) != true {
		t.Fatal("expected first fingerprint prime for sibling file")
	}

	if err := os.WriteFile(changedFile, []byte("export const v = 2;\n"), 0o644); err != nil {
		t.Fatalf("WriteFile(changed v2) error = %v", err)
	}
	if err := srv.handleWatchedFileChange(changedFile); err == nil {
		t.Fatal("expected handleWatchedFileChange to propagate watch handler error")
	}
	if tracked.callCount() != 1 {
		t.Fatalf("watch handler calls = %d, want 1", tracked.callCount())
	}

	resolvedSibling, err := resolveWatchPath(siblingFile)
	if err != nil {
		t.Fatalf("resolveWatchPath(sibling) error = %v", err)
	}
	if srv.hotreload.hasFingerprintResolved(resolvedSibling) {
		t.Fatal("failed upgrade must drop sibling fingerprints so a restored path still retriggers")
	}

	// Simulate git checkout restoring the sibling to the primed bytes.
	if err := os.WriteFile(siblingFile, original, 0o644); err != nil {
		t.Fatalf("WriteFile(sibling restore) error = %v", err)
	}
	if err := srv.handleWatchedFileChange(siblingFile); err == nil {
		t.Fatal("expected restored sibling to retrigger module upgrade after failed reload")
	}
	if tracked.callCount() != 2 {
		t.Fatalf("watch handler calls = %d, want 2 (sibling retry after failed upgrade)", tracked.callCount())
	}
}

func TestRemoveWatchRoots(t *testing.T) {
	srv := &GRPCWebServer{hotreload: hotreloadState{}}
	// No watcher: should return nil immediately.
	if err := srv.removeWatchRoots([]string{"/does/not/exist"}); err != nil {
		t.Fatalf("removeWatchRoots() without watcher should succeed, got %v", err)
	}
}

func TestHandleQueuedWatchEventParsesModuleDelimiter(t *testing.T) {
	t.Parallel()
	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{}}
	prevDebounce := watchDebounceWindow
	watchDebounceWindow = 0
	t.Cleanup(func() { watchDebounceWindow = prevDebounce })
	err := srv.handleQueuedWatchEvent("/tmp/routes.ts|web")
	if err != nil {
		t.Fatalf("handleQueuedWatchEvent() error = %v", err)
	}
}

func TestHandleQueuedWatchEventNoDelimiterFallback(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{}}
	// eventInfo without '|' should fall back to resolveWatchModule.
	err := srv.handleQueuedWatchEvent("/nonexistent/file.ts")
	if err != nil {
		t.Fatalf("handleQueuedWatchEvent() without delimiter should not error, got %v", err)
	}
}

func TestHandleWatchedModuleUpgradeNilScope(t *testing.T) {
	srv := &GRPCWebServer{hotreload: hotreloadState{}}
	// runtimeScope is nil — should return an error.
	err := srv.handleWatchedModuleUpgrade("web", "/some/file.ts")
	if err == nil {
		t.Fatal("expected error from handleWatchedModuleUpgrade with nil runtimeScope")
	}
}

func TestHandleWatchedFileChangeResolvedPoSkipsRestart(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	runtimeScope.cfg.Server.HotReload = true
	runtimeScope.cfg.Server.JsEngineFactory = "missing"

	moduleDir := t.TempDir()
	i18nDir := filepath.Join(moduleDir, "i18n")
	if err := os.MkdirAll(i18nDir, 0o755); err != nil {
		t.Fatal(err)
	}
	poFile := filepath.Join(i18nDir, "zh_CN.po")
	if err := os.WriteFile(poFile, []byte("msgid \"A\"\nmsgstr \"a\"\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{moduleDir}}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	prevReload := hotreloadTerminologyReload
	var reloadCalls int
	hotreloadTerminologyReload = func(_ *GRPCWebServer, moduleName string) (lifecycle.TerminologyReloadStats, error) {
		reloadCalls++
		if moduleName != filepath.Base(moduleDir) {
			t.Fatalf("moduleName = %q", moduleName)
		}
		return lifecycle.TerminologyReloadStats{Upserted: 2}, nil
	}
	t.Cleanup(func() { hotreloadTerminologyReload = prevReload })

	resolvedFile, err := resolveWatchPath(poFile)
	if err != nil {
		t.Fatal(err)
	}
	hash, ok := fileFingerprint(resolvedFile)
	if !ok {
		t.Fatal("fingerprint")
	}
	srv.hotreload.setFingerprintIfAbsentResolved(resolvedFile, hash)
	if err := os.WriteFile(poFile, []byte("msgid \"A\"\nmsgstr \"甲\"\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	// Broken JsEngineFactory would fail restart; po path must not restart.
	if err := srv.handleWatchedFileChangeResolved(resolvedFile); err != nil {
		t.Fatalf("po hotreload error = %v", err)
	}
	if reloadCalls != 1 {
		t.Fatalf("terminology reload calls = %d, want 1", reloadCalls)
	}
	if tracked.callCount() != 0 {
		t.Fatalf("upgrade callback calls = %d, want 0", tracked.callCount())
	}
}

func TestDispatchWatchTarget_nilReceiverAndNilHandle(t *testing.T) {
	var nilSrv *GRPCWebServer
	if err := nilSrv.dispatchWatchTarget(registeredWatchTarget{moduleName: "demo"}, "x.ts"); err == nil {
		t.Fatal("expected nil receiver error")
	}

	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	prevUpgrade := hotreloadModuleUpgrade
	var upgradeCalls int
	hotreloadModuleUpgrade = func(_ *GRPCWebServer, _ context.Context, moduleName string) error {
		upgradeCalls++
		if moduleName != "demo" {
			t.Fatalf("moduleName = %q", moduleName)
		}
		return nil
	}
	t.Cleanup(func() { hotreloadModuleUpgrade = prevUpgrade })

	if err := srv.dispatchWatchTarget(registeredWatchTarget{
		moduleName:  "demo",
		serviceName: "demo",
		handle:      nil,
	}, filepath.Join("modules", "demo", "handler.ts")); err != nil {
		t.Fatalf("dispatchWatchTarget: %v", err)
	}
	if upgradeCalls != 1 {
		t.Fatalf("upgradeCalls = %d, want 1", upgradeCalls)
	}
}

func TestHandleWatchedTerminologyReload_guardsAndDefaultLoader(t *testing.T) {
	var nilSrv *GRPCWebServer
	if err := nilSrv.handleWatchedTerminologyReload("demo", "zh_CN.po"); err == nil {
		t.Fatal("expected nil receiver error")
	}
	if err := (&GRPCWebServer{}).handleWatchedTerminologyReload("demo", "zh_CN.po"); err == nil {
		t.Fatal("expected nil runtimeScope error")
	}

	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	if err := srv.handleWatchedTerminologyReload("  ", "zh_CN.po"); err == nil {
		t.Fatal("expected empty module name error")
	}

	prevReload := hotreloadTerminologyReload
	hotreloadTerminologyReload = func(*GRPCWebServer, string) (lifecycle.TerminologyReloadStats, error) {
		return lifecycle.TerminologyReloadStats{}, errors.New("boom")
	}
	t.Cleanup(func() { hotreloadTerminologyReload = prevReload })
	if err := srv.handleWatchedTerminologyReload("demo", "zh_CN.po"); err == nil || !strings.Contains(err.Error(), "boom") {
		t.Fatalf("error = %v, want boom", err)
	}

	// Exercise the package-default loader body without a full DB import.
	hotreloadTerminologyReload = prevReload
	if _, err := hotreloadTerminologyReload(srv, "  "); err == nil {
		t.Fatal("expected default loader to reject empty module name")
	}
}

func TestShouldIgnoreWatchPathIgnoresPotKeepsPo(t *testing.T) {
	if !shouldIgnoreWatchPath(filepath.Join("modules", "auth", "i18n", "auth.pot")) {
		t.Fatal("expected auth.pot ignored")
	}
	if shouldIgnoreWatchPath(filepath.Join("modules", "auth", "i18n", "zh_CN.po")) {
		t.Fatal("expected zh_CN.po not ignored")
	}
	if !isModuleI18nPoWatchPath(filepath.Join("modules", "auth", "i18n", "zh_CN.po")) {
		t.Fatal("expected zh_CN.po classified as i18n po")
	}
}

func TestHotreloadSetProgressMessageViaProgressLine(t *testing.T) {
	line := logger.NewProgressLine(io.Discard)
	h := &hotreloadState{progressLine: line}
	h.setProgressMessage("Restarting runtime...")
}

func TestHandleWatchedFileChangeResolvedRestartFails(t *testing.T) {
	runtimeScope := &noSessionServerScope{serverTestScope: newRichServerTestScope(t)}
	runtimeScope.cfg.Auth.Enabled = false
	assignEphemeralServerPort(t, runtimeScope.cfg)
	runtimeScope.cfg.Server.EnableGrpcWebProxy = false
	runtimeScope.cfg.Server.HotReload = true

	root := t.TempDir()
	moduleDir := filepath.Join(root, "modules", "demo")
	if err := os.MkdirAll(moduleDir, 0o755); err != nil {
		t.Fatalf("MkdirAll() error = %v", err)
	}
	changedFile := filepath.Join(moduleDir, "handler.ts")
	if err := os.WriteFile(changedFile, []byte("export const v = 1;\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}

	tracked := &fakeWatchedService{name: "demo", watchDirs: []string{moduleDir}}
	srv := &GRPCWebServer{runtimeScope: runtimeScope}
	if err := srv.start(false); err != nil {
		t.Fatalf("start(false) error = %v", err)
	}
	t.Cleanup(func() {
		_ = srv.stop(false)
	})
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(tracked.watchPlans(), tracked.watchCallback))

	resolvedFile, err := resolveWatchPath(changedFile)
	if err != nil {
		t.Fatalf("resolveWatchPath() error = %v", err)
	}
	hash, ok := fileFingerprint(resolvedFile)
	if !ok {
		t.Fatal("fileFingerprint failed")
	}
	srv.hotreload.setFingerprintIfAbsentResolved(resolvedFile, hash)

	if err := os.WriteFile(changedFile, []byte("export const v = 2;\n"), 0o644); err != nil {
		t.Fatalf("WriteFile() error = %v", err)
	}
	runtimeScope.cfg.Server.JsEngineFactory = "missing"
	srv.jsExecutor = nil

	err = srv.handleWatchedFileChangeResolved(resolvedFile)
	if err == nil || !strings.Contains(err.Error(), "Failed to restart server") {
		t.Fatalf("handleWatchedFileChangeResolved() error = %v", err)
	}
	if tracked.callCount() != 1 {
		t.Fatalf("watch handler calls = %d, want 1", tracked.callCount())
	}
}

func TestHotreloadProgressSpinnerAnimatesViaTicker(t *testing.T) {
	buf := bytes.NewBuffer(nil)
	line := logger.NewProgressLine(buf)
	h := &hotreloadState{progressLine: line}

	if got := h.beginProgressSpinner(); got != line {
		t.Fatalf("beginProgressSpinner() = %v, want line", got)
	}
	if h.progressTicker == nil {
		t.Fatal("expected ProgressTicker so Restarting runtime frames advance")
	}
	h.setProgressMessage("Restarting runtime...")
	if got := h.progressTicker.Message(); got != "Restarting runtime..." {
		t.Fatalf("ticker message = %q", got)
	}
	// Success path clears without a permanent Done line.
	h.stopProgressSpinner()
	if h.progressTicker != nil {
		t.Fatal("expected stopProgressSpinner to clear ticker")
	}
	if strings.Contains(buf.String(), "Hotreload done") {
		t.Fatalf("success must not leave a Done line, got %q", buf.String())
	}

	// Failure / defer still leave a terminal marker.
	h.beginProgressSpinner()
	h.setProgressMessage("Restarting runtime...")
	h.finishProgress("✗", "Restart failed")
	if h.progressTicker != nil {
		t.Fatal("expected finishProgress to clear ticker")
	}
	if !strings.Contains(buf.String(), "Restart failed") {
		t.Fatalf("expected failure Done line, got %q", buf.String())
	}
}

func TestHotreloadUpgradeContextAppliesQuietProgress(t *testing.T) {
	t.Parallel()
	ctx := hotreloadUpgradeContext(nil, nil, nil)
	if ctx == nil || !logger.QuietProgressFromContext(ctx) {
		t.Fatal("expected QuietProgress on nil ctx fallback")
	}
	ctx = hotreloadUpgradeContext(context.Background(), nil, nil)
	if !logger.QuietProgressFromContext(ctx) {
		t.Fatal("expected QuietProgress on hotreload upgrade context")
	}
	line := logger.NewProgressLine(&bytes.Buffer{})
	ctx = hotreloadUpgradeContext(context.Background(), line, nil)
	if !logger.QuietProgressFromContext(ctx) {
		t.Fatal("expected QuietProgress with ProgressLine")
	}
	if logger.ProgressLineFromContext(ctx) != line {
		t.Fatal("expected ProgressLine attached")
	}
	ticker := logger.NewProgressTicker(line, logger.ProgressTickerOptions{})
	t.Cleanup(ticker.Stop)
	ctx = hotreloadUpgradeContext(context.Background(), line, ticker)
	if logger.ProgressTickerFromContext(ctx) != ticker {
		t.Fatal("expected ProgressTicker attached so nested Upgrade reuses watch spinner")
	}
}

func TestHandleWatchedModuleUpgradeEmptyModuleName(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{},
	}
	err := srv.handleWatchedModuleUpgrade("  ", "/tmp/x.ts")
	if err == nil {
		t.Fatal("expected upgrade error")
	}
}

func TestHandleWatchedModuleUpgradePropagatesQuietProgress(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	line := logger.NewProgressLine(&bytes.Buffer{})
	ticker := logger.NewProgressTicker(line, logger.ProgressTickerOptions{})
	t.Cleanup(ticker.Stop)
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{progressLine: line, progressTicker: ticker},
	}
	prev := hotreloadModuleUpgrade
	var gotCtx context.Context
	hotreloadModuleUpgrade = func(_ *GRPCWebServer, ctx context.Context, moduleName string) error {
		gotCtx = ctx
		if moduleName != "web" {
			t.Fatalf("moduleName = %q, want web", moduleName)
		}
		return errors.New("forced upgrade stop")
	}
	t.Cleanup(func() { hotreloadModuleUpgrade = prev })

	err := srv.handleWatchedModuleUpgrade("web", "/tmp/x.ts")
	if err == nil || !strings.Contains(err.Error(), "forced upgrade stop") {
		t.Fatalf("handleWatchedModuleUpgrade() error = %v", err)
	}
	if gotCtx == nil {
		t.Fatal("expected upgrade context to be captured")
	}
	if !logger.QuietProgressFromContext(gotCtx) {
		t.Fatal("expected QuietProgress on nested upgrade context")
	}
	if logger.ProgressLineFromContext(gotCtx) != line {
		t.Fatal("expected ProgressLine on nested upgrade context")
	}
	if logger.ProgressTickerFromContext(gotCtx) != ticker {
		t.Fatal("expected ProgressTicker on nested upgrade context")
	}
}

func TestDispatchWatchHandlerNilReceiver(t *testing.T) {
	var srv *GRPCWebServer
	if _, err := srv.dispatchWatchHandler("/some/file.ts"); err == nil {
		t.Fatal("expected error from dispatchWatchHandler with nil receiver")
	}
}

func TestDispatchWatchHandlerResolvedNoRuntimeScope(t *testing.T) {
	srv := &GRPCWebServer{hotreload: hotreloadState{}}
	_, err := srv.dispatchWatchHandlerResolved("/some/file.ts")
	if err == nil {
		t.Fatal("expected error from dispatchWatchHandlerResolved with nil runtimeScope")
	}
}

func TestHandleWatchedFileChangeResolvedNoRuntimeScope(t *testing.T) {
	srv := &GRPCWebServer{hotreload: hotreloadState{}}
	err := srv.handleWatchedFileChangeResolved("/some/file.ts")
	if err == nil {
		t.Fatal("expected error from handleWatchedFileChangeResolved with nil runtimeScope")
	}
}

func TestHandleQueuedWatchEventNoRuntimeScope(t *testing.T) {
	srv := &GRPCWebServer{hotreload: hotreloadState{}}
	err := srv.handleQueuedWatchEvent("/some/file.ts|web")
	if err == nil {
		t.Fatal("expected error from handleQueuedWatchEvent with nil runtimeScope")
	}
}

func TestHandleWatchedFileChangeErrorPath(t *testing.T) {
	srv := &GRPCWebServer{hotreload: hotreloadState{}}
	err := srv.handleWatchedFileChange("relative/path.ts")
	// resolveWatchPath should fail on relative paths without cwd context.
	// Either an error or a path resolution may succeed depending on cwd,
	// but if it resolves we just verify no panic.
	_ = err
}

func TestIsEditorAtomicTempBasename(t *testing.T) {
	t.Parallel()
	cases := []struct {
		base string
		want bool
	}{
		{"", false},
		{".", false},
		{"..", false},
		{"file.ts", false},
		{"XX", false},
		{"XXabc", true},
		{"xxAb12", true},
		{"XXMoksr9", true},
		{"XXwaytoolongnamexx", false},
		{"XXbad!", false},
	}
	for _, tc := range cases {
		if got := isEditorAtomicTempBasename(tc.base); got != tc.want {
			t.Fatalf("isEditorAtomicTempBasename(%q) = %v, want %v", tc.base, got, tc.want)
		}
	}
}

func TestMarkDirtyModuleIgnoresEmptyKeyOrFile(t *testing.T) {
	t.Parallel()
	h := hotreloadState{}
	h.markDirtyModule("", "file.ts")
	h.markDirtyModule("mod", "")
	if got := h.takeDirtyModules(); got != nil {
		t.Fatalf("expected no dirty modules, got %#v", got)
	}
}

func TestMarkDirtyModuleIfAbsentIgnoresEmptyKeyOrFile(t *testing.T) {
	t.Parallel()
	h := hotreloadState{}
	h.markDirtyModuleIfAbsent("", "file.ts")
	h.markDirtyModuleIfAbsent("mod", "")
	if got := h.takeDirtyModules(); got != nil {
		t.Fatalf("expected no dirty modules, got %#v", got)
	}
}

func TestRequeueDirtyWatchModulesNilServer(t *testing.T) {
	t.Parallel()
	(*GRPCWebServer)(nil).requeueDirtyWatchModules()
}

func TestRequeueDirtyWatchModulesBusyReMarksDirty(t *testing.T) {
	t.Parallel()
	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		hotreload:    hotreloadState{queue: make(chan string, 1), busyModules: map[string]struct{}{"demo": {}}},
	}
	srv.hotreload.markDirtyModule("demo", "/tmp/demo/routes.ts")
	srv.requeueDirtyWatchModules()
	if dirty := srv.hotreload.takeDirtyModules(); len(dirty) != 1 || dirty["demo"] != "/tmp/demo/routes.ts" {
		t.Fatalf("expected dirty re-mark when busy, got %#v", dirty)
	}
}

func TestRequeueDirtyWatchModulesIgnoredPathDropsDirty(t *testing.T) {
	t.Parallel()
	runtimeScope := newRichServerTestScope(t)
	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{queue: make(chan string, 1)}}
	ignored := filepath.Join(t.TempDir(), "XXMoksr9")
	srv.hotreload.markDirtyModule("demo", ignored)
	srv.requeueDirtyWatchModules()
	if dirty := srv.hotreload.takeDirtyModules(); len(dirty) != 0 {
		t.Fatalf("expected ignored dirty path dropped, got %#v", dirty)
	}
}

func TestRequeueDirtyWatchModulesPreservesNewerDirtyPath(t *testing.T) {
	t.Parallel()
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	demoDir := filepath.Join(root, "modules", "demo")
	if err := os.MkdirAll(demoDir, 0o755); err != nil {
		t.Fatal(err)
	}
	oldFile := filepath.Join(demoDir, "old.ts")
	newFile := filepath.Join(demoDir, "new.ts")
	if err := os.WriteFile(oldFile, []byte("old"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(newFile, []byte("new"), 0o644); err != nil {
		t.Fatal(err)
	}
	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{queue: make(chan string, 1)}}
	demoTracked := &fakeWatchedService{name: "demo", watchDirs: []string{demoDir}}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(demoTracked.watchPlans(), demoTracked.watchCallback))
	// Queue full so enqueueWatchEvent fails; a newer dirty lands after take.
	srv.hotreload.queue <- "filler"
	srv.hotreload.markDirtyModule("demo", oldFile)
	pending := srv.hotreload.takeDirtyModules()
	srv.hotreload.markDirtyModule("demo", newFile)
	for key, file := range pending {
		if !srv.enqueueWatchEvent(file) {
			srv.hotreload.markDirtyModuleIfAbsent(key, file)
		}
	}
	dirty := srv.hotreload.takeDirtyModules()
	if dirty["demo"] != newFile {
		t.Fatalf("expected newer dirty path preserved, got %#v", dirty)
	}
}

func TestRequeueDirtyWatchModulesEnqueueFailRemarksDirty(t *testing.T) {
	t.Parallel()
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	demoDir := filepath.Join(root, "modules", "demo")
	if err := os.MkdirAll(demoDir, 0o755); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(demoDir, "routes.ts")
	if err := os.WriteFile(file, []byte("export {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{queue: make(chan string, 1)}}
	demoTracked := &fakeWatchedService{name: "demo", watchDirs: []string{demoDir}}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(demoTracked.watchPlans(), demoTracked.watchCallback))
	srv.hotreload.queue <- "filler"
	srv.hotreload.markDirtyModule("demo", file)
	srv.requeueDirtyWatchModules()
	dirty := srv.hotreload.takeDirtyModules()
	resolved, err := resolveWatchPath(file)
	if err != nil {
		t.Fatalf("resolveWatchPath: %v", err)
	}
	// queue_full remaps inside enqueueWatchEvent; accept original or resolved path.
	if dirty["demo"] != file && dirty["demo"] != resolved {
		t.Fatalf("expected dirty re-mark after queue_full, got %#v", dirty)
	}
}

func TestEnqueueWatchEventQueueFullPreservesNewerDirty(t *testing.T) {
	t.Parallel()
	runtimeScope := newRichServerTestScope(t)
	root := t.TempDir()
	demoDir := filepath.Join(root, "modules", "demo")
	if err := os.MkdirAll(demoDir, 0o755); err != nil {
		t.Fatal(err)
	}
	oldFile := filepath.Join(demoDir, "old.ts")
	newFile := filepath.Join(demoDir, "new.ts")
	for _, path := range []string{oldFile, newFile} {
		if err := os.WriteFile(path, []byte("export {}"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	srv := &GRPCWebServer{runtimeScope: runtimeScope, hotreload: hotreloadState{queue: make(chan string, 1)}}
	demoTracked := &fakeWatchedService{name: "demo", watchDirs: []string{demoDir}}
	srv.hotreload.storeWatchTargets(srv.buildRegisteredWatchTargets(demoTracked.watchPlans(), demoTracked.watchCallback))
	srv.hotreload.queue <- "filler"
	srv.hotreload.markDirtyModule("demo", newFile)
	if srv.enqueueWatchEvent(oldFile) {
		t.Fatal("expected queue_full drop")
	}
	dirty := srv.hotreload.takeDirtyModules()
	if dirty["demo"] != newFile {
		t.Fatalf("queue_full must preserve newer dirty path, got %#v", dirty)
	}
}

type hotreloadTrapRuntimeExec struct {
	touched bool
}

func (e *hotreloadTrapRuntimeExec) Execute(context.Context, *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	e.touched = true
	return nil, errors.New("serve runtime must not run hotreload Upgrade")
}
func (e *hotreloadTrapRuntimeExec) GetJsScripts() []*jsengine.JsScript { return nil }
func (e *hotreloadTrapRuntimeExec) SetJsScripts([]*jsengine.JsScript)  { e.touched = true }
func (e *hotreloadTrapRuntimeExec) Reload(...*jsengine.JsScript) error {
	e.touched = true
	return errors.New("serve runtime must not Reload during hotreload Upgrade")
}
func (e *hotreloadTrapRuntimeExec) AppendJsScripts(...*jsengine.JsScript) { e.touched = true }
func (e *hotreloadTrapRuntimeExec) Start() error                          { return nil }
func (e *hotreloadTrapRuntimeExec) Stop() error                           { return nil }

type hotreloadStubCompilerExec struct {
	startErr error
}

func (e *hotreloadStubCompilerExec) Execute(context.Context, *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	return &jsengine.JsResponse{}, nil
}
func (e *hotreloadStubCompilerExec) GetJsScripts() []*jsengine.JsScript    { return nil }
func (e *hotreloadStubCompilerExec) SetJsScripts([]*jsengine.JsScript)     {}
func (e *hotreloadStubCompilerExec) Reload(...*jsengine.JsScript) error    { return nil }
func (e *hotreloadStubCompilerExec) AppendJsScripts(...*jsengine.JsScript) {}
func (e *hotreloadStubCompilerExec) Start() error {
	if e != nil && e.startErr != nil {
		return e.startErr
	}
	return nil
}
func (e *hotreloadStubCompilerExec) Stop() error { return nil }

func TestHotreloadModuleUpgrade_usesDedicatedCompilerNotServeRuntime(t *testing.T) {
	trap := &hotreloadTrapRuntimeExec{}
	stub := &hotreloadStubCompilerExec{}
	srv := &GRPCWebServer{
		runtimeScope: newRichServerTestScope(t),
		jsExecutor:   trap,
	}

	prevNew := newHotreloadCompilerExecutor
	prevUpgrade := hotreloadLifecycleUpgrade
	t.Cleanup(func() {
		newHotreloadCompilerExecutor = prevNew
		hotreloadLifecycleUpgrade = prevUpgrade
	})

	var gotExec jsexecutor.ScriptExecutor
	newHotreloadCompilerExecutor = func(scope.Scope, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
		return stub, nil
	}
	hotreloadLifecycleUpgrade = func(_ scope.Scope, compilerExecutor jsexecutor.ScriptExecutor, _ context.Context, moduleName string) error {
		gotExec = compilerExecutor
		if moduleName != "web" {
			t.Fatalf("moduleName = %q, want web", moduleName)
		}
		return nil
	}

	if err := hotreloadModuleUpgrade(srv, context.Background(), "web"); err != nil {
		t.Fatalf("hotreloadModuleUpgrade: %v", err)
	}
	if gotExec != stub {
		t.Fatalf("Upgrade got executor %T, want dedicated compiler stub", gotExec)
	}
	if trap.touched {
		t.Fatal("serve runtime jsExecutor was touched during hotreload Upgrade")
	}
}

func TestHotreloadModuleUpgrade_nilReceiver(t *testing.T) {
	if err := hotreloadModuleUpgrade(nil, context.Background(), "web"); err == nil || !strings.Contains(err.Error(), "nil receiver") {
		t.Fatalf("expected nil receiver error, got %v", err)
	}
}

func TestHotreloadModuleUpgrade_compilerExecutorErrors(t *testing.T) {
	srv := &GRPCWebServer{runtimeScope: newRichServerTestScope(t)}
	wantCreate := errors.New("create compiler failed")
	prevNew := newHotreloadCompilerExecutor
	t.Cleanup(func() { newHotreloadCompilerExecutor = prevNew })
	newHotreloadCompilerExecutor = func(scope.Scope, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
		return nil, wantCreate
	}
	if err := hotreloadModuleUpgrade(srv, context.Background(), "web"); err == nil || !errors.Is(err, wantCreate) {
		t.Fatalf("expected create error, got %v", err)
	}

	wantStart := errors.New("start compiler failed")
	startFail := &hotreloadStubCompilerExec{startErr: wantStart}
	newHotreloadCompilerExecutor = func(scope.Scope, ...jsexecutor.Option) (jsexecutor.JsExecutor, error) {
		return startFail, nil
	}
	if err := hotreloadModuleUpgrade(srv, context.Background(), "web"); err == nil || !errors.Is(err, wantStart) {
		t.Fatalf("expected start error, got %v", err)
	}
}

func TestIsWatchedPath(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	nested := filepath.Join(root, "pkg", "a.go")

	ok, err := isWatchedPath(root, nested)
	if err != nil || !ok {
		t.Fatalf("nested contained: ok=%v err=%v", ok, err)
	}
	ok, err = isWatchedPath(root, root)
	if err != nil || !ok {
		t.Fatalf("same path: ok=%v err=%v", ok, err)
	}
	outside := filepath.Join(filepath.Dir(root), "other", "x.go")
	ok, err = isWatchedPath(root, outside)
	if err != nil {
		t.Fatalf("outside err=%v", err)
	}
	if ok {
		t.Fatal("outside path should not be watched")
	}
}

func TestResolveAndCanonicalWatchPath(t *testing.T) {
	t.Parallel()

	root := t.TempDir()
	existing := filepath.Join(root, "mod")
	if err := os.MkdirAll(existing, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	wantExisting, err := filepath.EvalSymlinks(existing)
	if err != nil {
		t.Fatalf("eval existing: %v", err)
	}
	resolved, err := resolveWatchPath(existing)
	if err != nil {
		t.Fatalf("resolve existing: %v", err)
	}
	if resolved != wantExisting {
		t.Fatalf("resolve existing = %q, want %q", resolved, wantExisting)
	}
	if got := canonicalWatchPath(existing); got != wantExisting {
		t.Fatalf("canonical existing = %q, want %q", got, wantExisting)
	}

	missing := filepath.Join(existing, "missing", "file.go")
	wantMissing := filepath.Join(wantExisting, "missing", "file.go")
	resolvedMissing, err := resolveWatchPath(missing)
	if err != nil {
		t.Fatalf("resolve missing under existing parent: %v", err)
	}
	if resolvedMissing != wantMissing {
		t.Fatalf("resolve missing = %q, want %q", resolvedMissing, wantMissing)
	}
	if got := canonicalWatchPath(missing); got != wantMissing {
		t.Fatalf("canonical missing = %q, want %q", got, wantMissing)
	}

	// Empty input Abs-resolves to the process cwd (no panic).
	wantEmpty, err := filepath.Abs("")
	if err != nil {
		t.Fatalf("abs empty: %v", err)
	}
	if wantEmpty, err = filepath.EvalSymlinks(wantEmpty); err != nil {
		t.Fatalf("eval empty: %v", err)
	}
	if got := canonicalWatchPath(""); got != wantEmpty {
		t.Fatalf("canonical empty = %q, want %q", got, wantEmpty)
	}
}

func TestCanonicalWatchPathResolveErrorFallback(t *testing.T) {
	t.Parallel()

	// Component longer than NAME_MAX makes EvalSymlinks fail with a
	// non-IsNotExist error; canonicalWatchPath then returns the input path.
	input := "/" + strings.Repeat("a", 4096)
	if _, err := resolveWatchPath(input); err == nil {
		t.Skip("filesystem accepted overlong component; cannot exercise fallback")
	}
	if got := canonicalWatchPath(input); got != input {
		t.Fatalf("canonical fallback = %q, want %q", got, input)
	}
}

func TestResolvedQueueSizeDefaults(t *testing.T) {
	t.Parallel()

	var nilServer *GRPCWebServer
	if got := nilServer.resolvedQueueSize(); got != defaultHotreloadQueueSize {
		t.Fatalf("nil server queue = %d", got)
	}

	svc := &GRPCWebServer{}
	if got := svc.resolvedQueueSize(); got != defaultHotreloadQueueSize {
		t.Fatalf("zero options queue = %d", got)
	}
}

func TestResolveWatchModuleNilServer(t *testing.T) {
	t.Parallel()

	var nilServer *GRPCWebServer
	if got := nilServer.resolveWatchModule("/tmp/x"); got != "" {
		t.Fatalf("nil server module = %q", got)
	}
}
