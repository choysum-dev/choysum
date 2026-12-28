// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/fsnotify/fsnotify"
)

func TestNilHotreloadMethodsReturnErrors(t *testing.T) {
	var nilServer *GRPCWebServer
	if _, err := nilServer.dispatchWatchHandler("a.ts"); err == nil {
		t.Fatal("nil dispatchWatchHandler")
	}
	if _, err := nilServer.dispatchWatchHandlerResolved("a.ts"); err == nil {
		t.Fatal("nil dispatchWatchHandlerResolved")
	}
	if err := nilServer.handleWatchedFileChange("a.ts"); err == nil {
		t.Fatal("nil handleWatchedFileChange")
	}
	if err := nilServer.handleWatchedFileChangeResolved("a.ts"); err == nil {
		t.Fatal("nil handleWatchedFileChangeResolved")
	}
	if err := nilServer.handleQueuedWatchEvent("a.ts|web"); err == nil {
		t.Fatal("nil handleQueuedWatchEvent")
	}
	if err := nilServer.handleWatchedModuleUpgrade("web", "a.ts"); err == nil {
		t.Fatal("nil handleWatchedModuleUpgrade")
	}
	if err := nilServer.applyRegistrationWatchPlans(nil); err == nil {
		t.Fatal("nil applyRegistrationWatchPlans")
	}
	if err := nilServer.applyRegistrationWatchPlansWithHandler(nil, nil); err == nil {
		t.Fatal("nil applyRegistrationWatchPlansWithHandler")
	}
	if err := nilServer.registerWatchTarget(registeredWatchTarget{}); err == nil {
		t.Fatal("nil registerWatchTarget")
	}
	if err := nilServer.removeWatchRoots(nil); err == nil {
		t.Fatal("nil removeWatchRoots")
	}
	if err := nilServer.clearWatchRegistrations(); err == nil {
		t.Fatal("nil clearWatchRegistrations")
	}
	if err := nilServer.waitForWatchDebounce("a.ts"); err == nil {
		t.Fatal("nil waitForWatchDebounce")
	}
	if nilServer.enqueueWatchEvent("a.ts") {
		t.Fatal("nil enqueueWatchEvent")
	}
	if nilServer.resolveWatchModule("a.ts") != "" {
		t.Fatal("nil resolveWatchModule")
	}
	nilServer.clearWatchModuleFingerprints("a.ts")
	nilServer.watch()
	if nilServer.buildRegisteredWatchTargets(nil, nil) != nil {
		t.Fatal("nil buildRegisteredWatchTargets")
	}
	if nilServer.registeredWatchRoots() != nil {
		t.Fatal("nil registeredWatchRoots")
	}

	noScope := &GRPCWebServer{}
	if _, err := noScope.dispatchWatchHandlerResolved(t.TempDir()); err == nil || !strings.Contains(err.Error(), "runtime scope is nil") {
		t.Fatalf("dispatch nil scope: %v", err)
	}
	if err := noScope.handleWatchedFileChangeResolved(t.TempDir()); err == nil || !strings.Contains(err.Error(), "runtime scope is nil") {
		t.Fatalf("file change nil scope: %v", err)
	}
	if err := noScope.handleQueuedWatchEvent("a.ts|web"); err == nil || !strings.Contains(err.Error(), "runtime scope is nil") {
		t.Fatalf("queued nil scope: %v", err)
	}
	if err := noScope.handleWatchedModuleUpgrade("web", "a.ts"); err == nil || !strings.Contains(err.Error(), "runtime scope is nil") {
		t.Fatalf("upgrade nil scope: %v", err)
	}
	if err := noScope.applyRegistrationWatchPlansWithHandler(nil, nil); err == nil || !strings.Contains(err.Error(), "runtime scope is nil") {
		t.Fatalf("plans nil scope: %v", err)
	}
	if err := noScope.registerWatchTarget(registeredWatchTarget{root: t.TempDir()}); err == nil || !strings.Contains(err.Error(), "runtime scope is nil") {
		t.Fatalf("register nil scope: %v", err)
	}
	if err := noScope.waitForWatchDebounce("a.ts"); err == nil || !strings.Contains(err.Error(), "runtime scope is nil") {
		t.Fatalf("debounce nil scope: %v", err)
	}
	noScope.recordDroppedWatchEvent("path_unresolved", "a.ts", errors.New("boom"))
	noScope.recordCoalescedWatchEvent("a.ts")
}

func TestHandleWatchedModuleUpgradeReplacesNilContext(t *testing.T) {
	prev := hotreloadModuleUpgrade
	hotreloadModuleUpgrade = func(_ *GRPCWebServer, ctx context.Context, moduleName string) error {
		if ctx == nil {
			t.Fatal("nil context should be replaced")
		}
		if moduleName != "web" {
			t.Fatalf("module = %q", moduleName)
		}
		return errors.New("upgrade failed")
	}
	t.Cleanup(func() { hotreloadModuleUpgrade = prev })

	runtimeScope := newServerTestScope()
	runtimeScope.ctx = nil
	err := (&GRPCWebServer{runtimeScope: runtimeScope}).handleWatchedModuleUpgrade("web", "a.ts")
	if err == nil || !strings.Contains(err.Error(), "upgrade failed") {
		t.Fatalf("upgrade: %v", err)
	}
}

func TestHotreloadDispatchSkipsDuplicateModule(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	file := filepath.Join(root, "note.ts")
	if err := os.WriteFile(file, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	resolved, err := resolveWatchPath(file)
	if err != nil {
		t.Fatal(err)
	}
	resolvedRoot, err := resolveWatchPath(root)
	if err != nil {
		t.Fatal(err)
	}
	resolvedOutside, err := resolveWatchPath(outside)
	if err != nil {
		t.Fatal(err)
	}
	var calls int
	handle := func(string, string) error {
		calls++
		return nil
	}
	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	srv.hotreload.storeWatchTargets([]registeredWatchTarget{
		{serviceName: "web", moduleName: "web", root: resolvedOutside, handle: handle},
		{serviceName: "web", moduleName: "web", root: resolvedRoot, handle: handle},
		{serviceName: "web", moduleName: "web", root: resolvedRoot, handle: handle},
	})
	dispatched, err := srv.dispatchWatchHandlerResolved(resolved)
	if err != nil {
		t.Fatal(err)
	}
	if dispatched != 1 || calls != 1 {
		t.Fatalf("dispatched=%d calls=%d, want 1", dispatched, calls)
	}
}

func TestEnqueueWatchEventDropsUnresolvedPathAndMissingQueue(t *testing.T) {
	root := t.TempDir()
	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	blocked := filepath.Join(root, "secret")
	if err := os.Mkdir(blocked, 0o755); err != nil {
		t.Fatal(err)
	}
	if chmodDeniesRead(t, blocked) {
		missing := filepath.Join(blocked, "missing.ts")
		if srv.enqueueWatchEvent(missing) {
			t.Fatal("unreadable path should be dropped")
		}
		if err := srv.handleWatchedFileChange(missing); err == nil {
			t.Fatal("expected resolve error from handleWatchedFileChange")
		}
		if _, err := srv.dispatchWatchHandler(missing); err == nil {
			t.Fatal("expected resolve error from dispatchWatchHandler")
		}
	}

	note := filepath.Join(root, "note.ts")
	if err := os.WriteFile(note, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if srv.enqueueWatchEvent(note) {
		t.Fatal("nil queue should drop the event")
	}
	srv.recordDroppedWatchEvent("queue_unavailable", note, errors.New("boom"))
	srv.recordCoalescedWatchEvent(note)
}

func TestWatchRegistrationNilAndDuplicateGuards(t *testing.T) {
	root := t.TempDir()
	fileRoot := filepath.Join(root, "not-a-dir.ts")
	if err := os.WriteFile(fileRoot, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	plans := []registrationWatchPlan{
		{ServiceName: "web", ModuleName: "web", Root: root},
		{ServiceName: "web", ModuleName: "web", Root: root},
		{ServiceName: "web", ModuleName: "file", Root: fileRoot},
	}
	blocked := filepath.Join(root, "secret")
	if err := os.Mkdir(blocked, 0o755); err != nil {
		t.Fatal(err)
	}
	if chmodDeniesRead(t, blocked) {
		plans = append(plans, registrationWatchPlan{
			ServiceName: "web", ModuleName: "blocked", Root: filepath.Join(blocked, "missing.ts"),
		})
	}
	targets := srv.buildRegisteredWatchTargets(plans, nil)
	if len(targets) < 2 {
		t.Fatalf("targets = %#v, want resolved root and file root", targets)
	}

	if err := srv.hotreload.ensureWatcher(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = srv.hotreload.closeWatcher() })
	target := registeredWatchTarget{serviceName: "web", moduleName: "web", root: root}
	if err := srv.registerWatchTarget(target); err != nil {
		t.Fatal(err)
	}
	if err := srv.registerWatchTarget(target); err != nil {
		t.Fatal(err)
	}
	if err := srv.registerWatchTarget(registeredWatchTarget{serviceName: "web", moduleName: "file", root: fileRoot}); err != nil {
		t.Fatal(err)
	}
	walkSecret := filepath.Join(root, "walk-secret")
	if err := os.Mkdir(walkSecret, 0o755); err != nil {
		t.Fatal(err)
	}
	if chmodDeniesRead(t, walkSecret) {
		if err := srv.registerWatchTarget(registeredWatchTarget{serviceName: "web", moduleName: "walk", root: root}); err != nil {
			t.Fatal(err)
		}
	}
}

func chmodDeniesRead(t *testing.T, path string) bool {
	t.Helper()
	if os.Geteuid() == 0 {
		return false
	}
	if err := os.Chmod(path, 0); err != nil {
		t.Fatalf("chmod: %v", err)
	}
	t.Cleanup(func() { _ = os.Chmod(path, 0o755) })
	if _, err := os.ReadDir(path); err == nil {
		return false
	}
	return true
}

func TestHotreloadLifecycleAndFingerprintGuards(t *testing.T) {
	state := &hotreloadState{queueSize: -1}
	t.Cleanup(func() { _ = state.closeWatcher() })
	if err := state.addWatch(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	if err := state.removeWatch(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	if state.watchList() != nil || state.watchEvents() != nil || state.watchErrors() != nil {
		t.Fatal("nil watcher should report empty watch surfaces")
	}
	state.ensureQueue()
	if cap(state.queue) != defaultHotreloadQueueSize {
		t.Fatalf("queue cap = %d, want %d", cap(state.queue), defaultHotreloadQueueSize)
	}

	dir := t.TempDir()
	if hash, ok := fileFingerprint(dir); ok || hash != "" {
		t.Fatalf("directory fingerprint = %q ok=%v", hash, ok)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	state.primeFingerprintsForRoots(ctx, []string{dir})
	state.primeFingerprintsForRoot(ctx, "")
	state.primeFingerprintsForRoot(ctx, dir)

	primeCtx, primeCancel := context.WithCancel(context.Background())
	state.fingerprintsMu.Lock()
	state.primeCancel = primeCancel
	state.fingerprintsMu.Unlock()
	state.clearFingerprints()
	primeCancel()
	_ = primeCtx

	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	srv.hotreload.queue = make(chan string, 1)
	srv.hotreload.loopRunning = true
	if err := srv.startHotreloadLifecycle(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = srv.hotreload.closeWatcher() })
	if srv.hotreload.watcher == nil {
		t.Fatal("expected watcher before the running-loop short circuit")
	}

	loopSrv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = watcher.Close() })
	loopSrv.hotreload.watcher = watcher
	if err := watcher.Close(); err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() {
		loopSrv.watch()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("watch loop did not return after the watcher closed")
	}
}
