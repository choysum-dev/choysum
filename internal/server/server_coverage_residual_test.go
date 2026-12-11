// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/distmanifest"
	"github.com/choysum-dev/choysum/internal/i18n/store"
	"github.com/choysum-dev/choysum/internal/jobtoken"
	"github.com/choysum-dev/choysum/internal/testing/jsexecutortest"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/fsnotify/fsnotify"
	"google.golang.org/grpc"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestResolveWatchPathAbsFailure(t *testing.T) {
	prevAbs := watchPathAbsFn
	prevEval := watchPathEvalSymlinksFn
	watchPathAbsFn = func(string) (string, error) { return "", errors.New("abs failed") }
	watchPathEvalSymlinksFn = prevEval
	t.Cleanup(func() {
		watchPathAbsFn = prevAbs
		watchPathEvalSymlinksFn = prevEval
	})
	if _, err := resolveWatchPath("/tmp/x"); err == nil || !strings.Contains(err.Error(), "abs failed") {
		t.Fatalf("err=%v", err)
	}
}

func TestResolveWatchPathExhaustedParents(t *testing.T) {
	prevAbs := watchPathAbsFn
	prevEval := watchPathEvalSymlinksFn
	watchPathAbsFn = func(path string) (string, error) { return path, nil }
	watchPathEvalSymlinksFn = func(string) (string, error) { return "", os.ErrNotExist }
	t.Cleanup(func() {
		watchPathAbsFn = prevAbs
		watchPathEvalSymlinksFn = prevEval
	})
	if _, err := resolveWatchPath("missing/leaf.ts"); err == nil {
		t.Fatal("expected error when parents never resolve")
	}
}

func TestResolveWatchPathNonNotExistEvalError(t *testing.T) {
	prevEval := watchPathEvalSymlinksFn
	call := 0
	watchPathEvalSymlinksFn = func(path string) (string, error) {
		call++
		if call == 1 {
			return "", os.ErrNotExist
		}
		if path == string(filepath.Separator) {
			return "", errors.New("eval boom")
		}
		return "", os.ErrNotExist
	}
	t.Cleanup(func() { watchPathEvalSymlinksFn = prevEval })
	_, err := resolveWatchPath(filepath.Join(string(filepath.Separator), "missing", "file.ts"))
	if err == nil || !strings.Contains(err.Error(), "eval boom") {
		t.Fatalf("err=%v", err)
	}
}

func TestOverlappingWatchRootsContainmentErrors(t *testing.T) {
	bad := string([]byte{0})
	if _, _, err := overlappingWatchRoots("/tmp/a", map[string]struct{}{bad: {}}); err == nil {
		t.Fatal("expected containment error for invalid registered root")
	}
	prev := watchPathContainmentFn
	watchPathContainmentFn = func(moduleDir, file string) (bool, error) {
		if file == "/tmp/a" {
			return false, errors.New("contain failed")
		}
		return isWatchedPath(moduleDir, file)
	}
	t.Cleanup(func() { watchPathContainmentFn = prev })
	if _, _, err := overlappingWatchRoots("/tmp/a", map[string]struct{}{"/tmp/b": {}}); err == nil {
		t.Fatal("expected containment error for invalid candidate containment check")
	}
	watchPathContainmentFn = func(moduleDir, file string) (bool, error) {
		if moduleDir == "/tmp/parent" && file == "/tmp/parent/child" {
			return false, errors.New("contains existing failed")
		}
		return isWatchedPath(moduleDir, file)
	}
	if _, _, err := overlappingWatchRoots("/tmp/parent", map[string]struct{}{"/tmp/parent/child": {}}); err == nil {
		t.Fatal("expected contains-existing evaluation error")
	}
	watchPathContainmentFn = func(moduleDir, file string) (bool, error) {
		if moduleDir == bad {
			return false, errors.New("contain failed")
		}
		return isWatchedPath(moduleDir, file)
	}
	if _, _, err := overlappingWatchRoots(bad, map[string]struct{}{"/tmp/a": {}}); err == nil {
		t.Fatal("expected containment error for invalid candidate root")
	}
}

func TestRegisterWatchTargetOverlapAndPrunePaths(t *testing.T) {
	root := t.TempDir()
	parent := filepath.Join(root, "modules")
	child := filepath.Join(parent, "demo")
	if err := os.MkdirAll(child, 0o755); err != nil {
		t.Fatal(err)
	}
	watcher, err := fsnotify.NewWatcher()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = watcher.Close() })
	srv := &GRPCWebServer{runtimeScope: newServerTestScope(), hotreload: hotreloadState{watcher: watcher}}
	if err := watcher.Add(child); err != nil {
		t.Fatal(err)
	}
	if err := srv.registerWatchTarget(registeredWatchTarget{
		serviceName: "web", moduleName: "demo", root: child,
	}); err != nil {
		t.Fatalf("child register: %v", err)
	}

	prevEval := evaluateOverlappingWatchRoots
	evaluateOverlappingWatchRoots = func(string, map[string]struct{}) (bool, []string, error) {
		return false, nil, errors.New("overlap failed")
	}
	t.Cleanup(func() { evaluateOverlappingWatchRoots = prevEval })
	if err := srv.registerWatchTarget(registeredWatchTarget{
		serviceName: "web", moduleName: "demo2", root: parent,
	}); err != nil {
		t.Fatalf("overlap warn path: %v", err)
	}

	prevRemove := hotreloadRemoveWatchFn
	hotreloadRemoveWatchFn = func(*hotreloadState, string) error { return errors.New("remove failed") }
	t.Cleanup(func() { hotreloadRemoveWatchFn = prevRemove })
	evaluateOverlappingWatchRoots = func(candidate string, registered map[string]struct{}) (bool, []string, error) {
		return false, []string{child}, nil
	}
	if err := srv.registerWatchTarget(registeredWatchTarget{
		serviceName: "web", moduleName: "demo3", root: parent,
	}); err == nil || !strings.Contains(err.Error(), "Failed to prune covered watch roots") {
		t.Fatalf("err=%v", err)
	}

	hotreloadRemoveWatchFn = prevRemove
	evaluateOverlappingWatchRoots = prevEval
	if err := srv.registerWatchTarget(registeredWatchTarget{
		serviceName: "web", moduleName: "demo4", root: parent,
	}); err != nil {
		t.Fatalf("parent register after prune: %v", err)
	}
}

func TestApplyRegistrationWatchPlansRegisterFailure(t *testing.T) {
	prev := registerWatchTargetForPlans
	registerWatchTargetForPlans = func(*GRPCWebServer, registeredWatchTarget) error {
		return errors.New("register failed")
	}
	t.Cleanup(func() { registerWatchTargetForPlans = prev })

	rs := newRichServerTestScope(t)
	rs.cfg.Server.HotReload = true
	srv := &GRPCWebServer{runtimeScope: rs}
	if err := srv.hotreload.ensureWatcher(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = srv.hotreload.closeWatcher() })
	root := t.TempDir()
	err := srv.applyRegistrationWatchPlansWithHandler([]registrationWatchPlan{{
		ServiceName: "web", ModuleName: "a", Root: root,
	}}, func(string, string) error { return nil })
	if err == nil || !strings.Contains(err.Error(), "Failed to register watch dir") {
		t.Fatalf("err=%v", err)
	}
}

func TestHotreloadWatchChannelSourceNilGuards(t *testing.T) {
	if hotreloadWatchErrorsSource(nil) != nil {
		t.Fatal("nil state should yield nil error channel")
	}
	if hotreloadWatchEventsSource(nil) != nil {
		t.Fatal("nil state should yield nil event channel")
	}
}

func TestWatchLoopExitsOnClosedEventChannel(t *testing.T) {
	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	events := make(chan fsnotify.Event)
	close(events)
	prevEvents := hotreloadWatchEventsSource
	prevErrors := hotreloadWatchErrorsSource
	hotreloadWatchEventsSource = func(*hotreloadState) <-chan fsnotify.Event { return events }
	hotreloadWatchErrorsSource = func(*hotreloadState) <-chan error { return nil }
	t.Cleanup(func() {
		hotreloadWatchEventsSource = prevEvents
		hotreloadWatchErrorsSource = prevErrors
	})
	done := make(chan struct{})
	go func() {
		srv.watch()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("watch loop did not exit on closed events channel")
	}
}

func TestWatchLoopHandlesErrorChannel(t *testing.T) {
	var buf bytes.Buffer
	rs := newServerTestScope()
	rs.logger = slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelError}))
	srv := &GRPCWebServer{runtimeScope: rs}
	errCh := make(chan error, 1)
	errCh <- errors.New("watch backend failed")
	close(errCh)
	prev := hotreloadWatchErrorsSource
	hotreloadWatchErrorsSource = func(*hotreloadState) <-chan error { return errCh }
	t.Cleanup(func() { hotreloadWatchErrorsSource = prev })
	done := make(chan struct{})
	go func() {
		srv.watch()
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("watch loop did not exit")
	}
	if !strings.Contains(buf.String(), "watch backend failed") {
		t.Fatalf("log=%q", buf.String())
	}
}

func TestHandleQueuedWatchEventDebounceFailure(t *testing.T) {
	ctx, cancel := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
	defer cancel()
	rs := newServerTestScope()
	rs.ctx = ctx
	srv := &GRPCWebServer{runtimeScope: rs}
	prev := watchDebounceWindow
	watchDebounceWindow = time.Second
	t.Cleanup(func() { watchDebounceWindow = prev })
	err := srv.handleQueuedWatchEvent(filepath.Join(t.TempDir(), "a.ts") + "|web")
	if err == nil || strings.Contains(err.Error(), "context canceled") {
		t.Fatalf("err=%v", err)
	}
}

func TestHandleWatchedFileChangeResolvedCanceledWithTarget(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "handler.ts")
	if err := os.WriteFile(file, []byte("export {}"), 0o644); err != nil {
		t.Fatal(err)
	}
	resolved, err := resolveWatchPath(file)
	if err != nil {
		t.Fatal(err)
	}
	prev := hotreloadModuleUpgrade
	hotreloadModuleUpgrade = func(*GRPCWebServer, context.Context, string) error { return context.Canceled }
	t.Cleanup(func() { hotreloadModuleUpgrade = prev })

	resolvedRoot, err := resolveWatchPath(root)
	if err != nil {
		t.Fatal(err)
	}
	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	srv.hotreload.storeWatchTargets([]registeredWatchTarget{{
		serviceName: "web", moduleName: "web", root: resolvedRoot,
		handle: srv.handleWatchedModuleUpgrade,
	}})
	if err := srv.handleWatchedFileChangeResolved(resolved); err != nil {
		t.Fatalf("canceled dispatch should be ignored: %v", err)
	}
}

func TestPrimeFingerprintsSkipsUnhashableFiles(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can read chmod 000 files")
	}
	root := t.TempDir()
	skipFile := filepath.Join(root, "skip.ts")
	if err := os.WriteFile(skipFile, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(skipFile, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(skipFile, 0o644) })

	hs := &hotreloadState{}
	hs.primeFingerprintsForRoot(context.Background(), root)
	if hs.hasFingerprintResolved(skipFile) {
		t.Fatal("expected no fingerprint when file is unreadable")
	}
}

func TestHashWatchFileContentCopyFailure(t *testing.T) {
	prev := watchFileHashCopy
	watchFileHashCopy = func(io.Writer, io.Reader) (int64, error) { return 0, io.ErrUnexpectedEOF }
	t.Cleanup(func() { watchFileHashCopy = prev })
	path := filepath.Join(t.TempDir(), "f.ts")
	if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, ok := fileFingerprint(path); ok {
		t.Fatal("expected fingerprint failure")
	}
}

func TestRegisterInternalJobTokenServiceDescFailure(t *testing.T) {
	var buf bytes.Buffer
	rs := newServerTestScope()
	rs.logger = slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelWarn}))
	srv := &GRPCWebServer{
		runtimeScope:  rs,
		authenticator: &fakeAuthenticator{},
	}
	prev := buildInternalJobTokenServiceDesc
	buildInternalJobTokenServiceDesc = func(*jobtoken.Service) (*grpc.ServiceDesc, error) {
		return nil, errors.New("desc failed")
	}
	t.Cleanup(func() { buildInternalJobTokenServiceDesc = prev })
	srv.registerInternalJobTokenService(runtimeOptions{authEnabled: true})
	if !strings.Contains(buf.String(), "job token service descriptor build failed") {
		t.Fatalf("log=%q", buf.String())
	}
}

func TestRegisterApplicationServicesBindingFailure(t *testing.T) {
	prev := registerApplicationServiceBinding
	registerApplicationServiceBinding = func(*GRPCWebServer, *registrationBatch, registrationBinding) error {
		return errors.New("binding failed")
	}
	t.Cleanup(func() { registerApplicationServiceBinding = prev })

	runtimeScope := newRichServerTestScope(t)
	distDir := t.TempDir()
	modulesDir := t.TempDir()
	runtimeScope.cfg.DistPath = distDir
	runtimeScope.cfg.ModulesPath = modulesDir
	webDistDir := filepath.Join(distDir, "web")
	if err := os.MkdirAll(webDistDir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(modulesDir, "web"), 0o755); err != nil {
		t.Fatal(err)
	}
	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		server:       grpc.NewServer(),
		mux:          http.NewServeMux(),
		jsExecutor:   &readyHooksMockExec{},
		runState: runState{
			applicationNames: []string{"web"},
			distManifest: &distmanifest.DistManifestV2{
				HasWeb: true,
				Apps:   map[string]distmanifest.DistManifestApp{},
			},
		},
	}
	if _, err := srv.registerApplicationServices(); err == nil || !strings.Contains(err.Error(), "binding failed") {
		t.Fatalf("err=%v", err)
	}
}

func TestStopPropagatesJSExecutorStopError(t *testing.T) {
	srv := &GRPCWebServer{
		runtimeScope: newServerTestScope(),
		registry:     fakeRegistry{},
		jsExecutor:   jsexecutortest.NewUninitializedExecutor(),
	}
	if err := srv.stop(false); err == nil || !strings.Contains(err.Error(), "Failed to stop js executor") {
		t.Fatalf("err=%v", err)
	}
}

func TestFinishApplicationModeStartupReloadFallbackStartFailure(t *testing.T) {
	store.ResetSharedRegistryForTests()
	t.Cleanup(store.ResetSharedRegistryForTests)

	rs := &nilContextWarmScope{
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
	exec := &reloadFallbackExec{startErr: errors.New("start failed")}
	srv := &GRPCWebServer{runtimeScope: rs, jsExecutor: exec}
	_, err := srv.finishApplicationModeStartup(applicationModeStartupResult{
		Reload:      true,
		InitScripts: []*jsengine.JsScript{{FileName: "a.js"}},
	})
	if err == nil || !strings.Contains(err.Error(), "Failed to start js executor") {
		t.Fatalf("err=%v", err)
	}
}

func TestFinishApplicationModeStartupReloadNotStartedFallback(t *testing.T) {
	store.ResetSharedRegistryForTests()
	t.Cleanup(store.ResetSharedRegistryForTests)

	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "reload-fallback.db")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	rs := &warmFailScope{
		ctx:     context.Background(),
		logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		session: &scope.Session{DB: db},
	}
	exec := &reloadFallbackExec{}
	srv := &GRPCWebServer{runtimeScope: rs, jsExecutor: exec}
	_, err = srv.finishApplicationModeStartup(applicationModeStartupResult{
		Reload:      true,
		InitScripts: []*jsengine.JsScript{{FileName: "a.js"}},
	})
	if err != nil {
		t.Fatalf("finishApplicationModeStartup: %v", err)
	}
	if exec.starts != 1 || exec.reloads != 1 {
		t.Fatalf("starts=%d reloads=%d", exec.starts, exec.reloads)
	}
}

type reloadFallbackExec struct {
	readyHooksMockExec
	starts   int
	reloads  int
	startErr error
}

func (e *reloadFallbackExec) Reload(...*jsengine.JsScript) error {
	e.reloads++
	return errors.New("executor not started")
}
func (e *reloadFallbackExec) Start() error {
	e.starts++
	if e.startErr != nil {
		return e.startErr
	}
	return nil
}

func TestStopHTTPRuntimeReloadShutdownFallback(t *testing.T) {
	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	requestStarted := make(chan struct{})
	holder := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(requestStarted)
		time.Sleep(15 * time.Second)
		_, _ = w.Write([]byte("ok"))
	}))
	holder.Start()
	t.Cleanup(func() { holder.Close() })
	srv.httpServer = holder.Config
	go func() {
		resp, err := http.Get(holder.URL)
		if err == nil {
			_ = resp.Body.Close()
		}
	}()
	select {
	case <-requestStarted:
	case <-time.After(2 * time.Second):
		t.Fatal("handler did not start")
	}
	srv.stopHTTPRuntime(true)
	if srv.httpServer != nil {
		t.Fatal("expected httpServer cleared")
	}
}

func TestWaitForWatchDebounceDrainsExpiredTimer(t *testing.T) {
	rs := newServerTestScope()
	srv := &GRPCWebServer{runtimeScope: rs}
	prev := watchDebounceWindow
	watchDebounceWindow = time.Nanosecond
	t.Cleanup(func() { watchDebounceWindow = prev })
	time.Sleep(2 * time.Millisecond)
	if err := srv.waitForWatchDebounce("a.ts"); err != nil {
		t.Fatalf("waitForWatchDebounce: %v", err)
	}
}

func TestDrainWatchDebounceTimerNilAndFired(t *testing.T) {
	drainWatchDebounceTimer(nil)
	timer := time.NewTimer(0)
	time.Sleep(10 * time.Millisecond)
	drainWatchDebounceTimer(timer)
}

func TestWaitForWatchDebounceDrainsTimerAfterCancel(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	rs := newServerTestScope()
	rs.ctx = ctx
	srv := &GRPCWebServer{runtimeScope: rs}
	prev := watchDebounceWindow
	watchDebounceWindow = 5 * time.Millisecond
	t.Cleanup(func() { watchDebounceWindow = prev })
	time.Sleep(12 * time.Millisecond)
	cancel()
	if err := srv.waitForWatchDebounce("a.ts"); !errors.Is(err, context.Canceled) {
		t.Fatalf("waitForWatchDebounce: %v", err)
	}
}
