// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/scope"
	taskcontract "github.com/choysum-dev/choysum/pkg/task"
	"github.com/choysum-dev/choysum/pkg/trace"
	"github.com/fsnotify/fsnotify"
	"google.golang.org/grpc"
)

func TestResolveWatchPathResidualErrors(t *testing.T) {
	if _, err := resolveWatchPath(string([]byte{0})); err == nil {
		t.Fatal("expected Abs error for path with NUL")
	}
}

func TestDispatchWatchHandlerResolvedContainmentError(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "a.ts")
	if err := os.WriteFile(file, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	resolvedFile, err := resolveWatchPath(file)
	if err != nil {
		t.Fatal(err)
	}
	badRoot := string([]byte{0})
	if badRoot == "" {
		t.Skip("cannot synthesize invalid watch root")
	}
	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	srv.hotreload.storeWatchTargets([]registeredWatchTarget{
		{serviceName: "web", moduleName: "web", root: badRoot, handle: func(string, string) error { return nil }},
	})
	if _, err := srv.dispatchWatchHandlerResolved(resolvedFile); err == nil {
		t.Fatal("expected containment evaluation error")
	}
}

func TestResolveWatchModuleSkipsContainmentErrors(t *testing.T) {
	badRoot := string([]byte{0})
	if badRoot == "" {
		t.Skip("cannot synthesize invalid watch root")
	}
	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	srv.hotreload.storeWatchTargets([]registeredWatchTarget{
		{serviceName: "web", moduleName: "web", root: badRoot},
	})
	if got := srv.resolveWatchModule("/tmp/x.ts"); got != "" {
		t.Fatalf("module = %q", got)
	}
}

func TestHandleQueuedWatchEventReturnsNilOnDebounceCancel(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "note.ts")
	if err := os.WriteFile(file, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	rs := newServerTestScope()
	rs.ctx = ctx
	srv := &GRPCWebServer{runtimeScope: rs}
	srv.hotreload.queueSize = 8
	if err := srv.hotreload.ensureLifecycle(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = srv.hotreload.closeWatcher() })
	if err := srv.handleQueuedWatchEvent(file + "|web"); err != nil {
		t.Fatalf("canceled debounce should be ignored: %v", err)
	}
}

func TestHandleWatchedFileChangeResolvedCanceledDispatch(t *testing.T) {
	root := t.TempDir()
	file := filepath.Join(root, "note.ts")
	if err := os.WriteFile(file, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	resolved, err := resolveWatchPath(file)
	if err != nil {
		t.Fatal(err)
	}
	prev := hotreloadModuleUpgrade
	hotreloadModuleUpgrade = func(*GRPCWebServer, context.Context, string) error { return context.Canceled }
	t.Cleanup(func() { hotreloadModuleUpgrade = prev })

	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	if err := srv.handleWatchedFileChangeResolved(resolved); err != nil {
		t.Fatalf("canceled dispatch should be swallowed: %v", err)
	}
}

func TestPrepareApplicationModeStartupDedupeError(t *testing.T) {
	prev := dedupeInitScriptsForStartup
	dedupeInitScriptsForStartup = func([]*jsengine.JsScript) ([]*jsengine.JsScript, error) {
		return nil, errors.New("dedupe failed")
	}
	t.Cleanup(func() { dedupeInitScriptsForStartup = prev })

	srv := &GRPCWebServer{runtimeScope: newServerTestScope(), jsExecutor: &readyHooksMockExec{}}
	_, err := srv.prepareApplicationModeStartup(false)
	if err == nil || !strings.Contains(err.Error(), "dedupe failed") {
		t.Fatalf("err=%v", err)
	}
}

func TestStartHotreloadLifecycleWatcherInitFailure(t *testing.T) {
	prev := newFSNotifyWatcher
	newFSNotifyWatcher = func() (*fsnotify.Watcher, error) { return nil, errors.New("watcher failed") }
	t.Cleanup(func() { newFSNotifyWatcher = prev })

	rs := newRichServerTestScope(t)
	rs.cfg.Server.HotReload = true
	srv := &GRPCWebServer{runtimeScope: rs}
	if err := srv.startHotreloadLifecycle(); err == nil || !strings.Contains(err.Error(), "Failed to create file watcher") {
		t.Fatalf("err=%v", err)
	}
}

func TestServePropagatesHotreloadStartError(t *testing.T) {
	prev := startServerHotreloadLifecycle
	startServerHotreloadLifecycle = func(*GRPCWebServer) error { return errors.New("hotreload failed") }
	t.Cleanup(func() { startServerHotreloadLifecycle = prev })

	rs := newServerTestScope()
	ctx, cancel := context.WithCancel(rs.Context())
	cancel()
	rs.ctx = ctx
	srv := &GRPCWebServer{runtimeScope: rs}
	if err := srv.serve(); err == nil || !strings.Contains(err.Error(), "failed to start hotreload lifecycle") {
		t.Fatalf("err=%v", err)
	}
}

func TestStopHTTPRuntimeShutdownFallbackClose(t *testing.T) {
	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	holder := httptest.NewUnstartedServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		time.Sleep(2 * time.Second)
	}))
	holder.Start()
	t.Cleanup(func() { holder.Close() })
	srv.httpServer = holder.Config
	srv.stopHTTPRuntime(false)
	if srv.httpServer != nil {
		t.Fatal("expected httpServer cleared")
	}
}

func TestTaskRuntimeStartIsIdempotent(t *testing.T) {
	state := &taskRuntimeState{
		hostRuntimeProvider: func(scope.Scope) taskcontract.Runtime {
			return taskcontract.Runtime{}
		},
	}
	rs := newServerTestScope()
	first := state.start(rs, nil)
	second := state.start(rs, nil)
	if !first.DispatcherStarted || second.DispatcherStarted {
		t.Fatalf("start results = %#v %#v", first, second)
	}
}

func TestFileFingerprintMissingFile(t *testing.T) {
	if _, ok := fileFingerprint(filepath.Join(t.TempDir(), "missing.ts")); ok {
		t.Fatal("missing file should not fingerprint")
	}
}

func TestFileFingerprintSkipsFIFO(t *testing.T) {
	path := filepath.Join(t.TempDir(), "pipe")
	if err := syscall.Mkfifo(path, 0o644); err != nil {
		t.Fatalf("Mkfifo error = %v", err)
	}

	done := make(chan struct{})
	var ok bool
	go func() {
		_, ok = fileFingerprint(path)
		close(done)
	}()

	select {
	case <-done:
		if ok {
			t.Fatal("FIFO should not fingerprint")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("fileFingerprint blocked on FIFO")
	}
}

func TestFileFingerprintOpenedStatGuards(t *testing.T) {
	path := filepath.Join(t.TempDir(), "ok.ts")
	if err := os.WriteFile(path, []byte("export {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	prev := statOpenedWatchFile
	t.Cleanup(func() { statOpenedWatchFile = prev })

	statOpenedWatchFile = func(*os.File) (os.FileInfo, error) {
		return nil, os.ErrPermission
	}
	if _, ok := fileFingerprint(path); ok {
		t.Fatal("opened-file stat error should not fingerprint")
	}

	dirInfo, err := os.Stat(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	statOpenedWatchFile = func(*os.File) (os.FileInfo, error) {
		return dirInfo, nil
	}
	if _, ok := fileFingerprint(path); ok {
		t.Fatal("non-regular opened file should not fingerprint")
	}
}

func TestFileFingerprintCopyFailure(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "blocked.ts")
	if err := os.WriteFile(path, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if os.Geteuid() == 0 {
		t.Skip("root can read chmod 000 files")
	}
	if err := os.Chmod(path, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(path, 0o644) })
	if _, ok := fileFingerprint(path); ok {
		t.Fatal("unreadable file should not fingerprint")
	}
}

func TestStopUnregisterAllServicesError(t *testing.T) {
	srv := &GRPCWebServer{
		runtimeScope: newServerTestScope(),
		registry:     failUnregistry{},
	}
	if err := srv.stop(false); err == nil || !strings.Contains(err.Error(), "Failed to unregister all services") {
		t.Fatalf("stop err=%v", err)
	}
}

type failUnregistry struct{ fakeRegistry }

func (failUnregistry) UnRegisterAll() error { return errors.New("unregister failed") }

func TestRegisterApplicationServicesWatchPlanError(t *testing.T) {
	prev := applyRegistrationWatchPlansForStartup
	applyRegistrationWatchPlansForStartup = func(*GRPCWebServer, []registrationWatchPlan) error {
		return errors.New("watch plans failed")
	}
	t.Cleanup(func() { applyRegistrationWatchPlansForStartup = prev })

	srv := &GRPCWebServer{
		runtimeScope: newServerTestScope(),
		jsExecutor:   &readyHooksMockExec{},
	}
	if _, err := srv.registerApplicationServices(); err == nil || !strings.Contains(err.Error(), "watch plans failed") {
		t.Fatalf("err=%v", err)
	}
}

func TestStopClearWatchRegistrationError(t *testing.T) {
	prev := hotreloadRemoveWatchFn
	hotreloadRemoveWatchFn = func(*hotreloadState, string) error { return errors.New("remove failed") }
	t.Cleanup(func() { hotreloadRemoveWatchFn = prev })

	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	if err := srv.hotreload.ensureWatcher(); err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	if err := srv.hotreload.addWatch(root); err != nil {
		t.Fatal(err)
	}
	if err := srv.stop(false); err == nil || !strings.Contains(err.Error(), "Failed to remove watch") {
		t.Fatalf("stop err=%v", err)
	}
}

func TestEnsureTelemetryAppliesServerOptions(t *testing.T) {
	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	var opts []grpc.ServerOption
	srv.ensureTelemetry(&opts)
}

func TestStartBootstrapModeRuntimePropagatesPrepareError(t *testing.T) {
	prev := prepareBootstrapModeStartupFn
	prepareBootstrapModeStartupFn = func(*GRPCWebServer) (bootstrapModeStartupResult, error) {
		return bootstrapModeStartupResult{}, errors.New("bootstrap failed")
	}
	t.Cleanup(func() { prepareBootstrapModeStartupFn = prev })

	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	if _, err := srv.startBootstrapModeRuntime(); err == nil || !strings.Contains(err.Error(), "bootstrap failed") {
		t.Fatalf("err=%v", err)
	}
}

func TestEnsureTelemetryInitFailureIsIgnored(t *testing.T) {
	prev := newServerTelemetry
	newServerTelemetry = func(string, bool) (trace.Telemetry, error) {
		return nil, errors.New("telemetry failed")
	}
	t.Cleanup(func() { newServerTelemetry = prev })

	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	var opts []grpc.ServerOption
	srv.ensureTelemetry(&opts)
	if srv.telemetry != nil {
		t.Fatal("telemetry init failure should leave telemetry nil")
	}
}
