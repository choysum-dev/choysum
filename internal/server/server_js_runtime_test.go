// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"bytes"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/defaultengine/quickjsruntime"
	"github.com/choysum-dev/choysum/internal/testing/jsexecutortest"
)

func TestStopJSExecutorLogsProcessHostStopError(t *testing.T) {
	quickjsruntime.ResetProcessModuleManagementHostForTest()
	t.Cleanup(quickjsruntime.ResetProcessModuleManagementHostForTest)

	quickjsruntime.SetProcessModuleManagementHostForTest(func() error {
		return errors.New("process stop boom")
	})

	var buf bytes.Buffer
	runtimeScope := newRichServerTestScope(t)
	runtimeScope.logger = slog.New(slog.NewTextHandler(&buf, &slog.HandlerOptions{Level: slog.LevelWarn}))

	srv := &GRPCWebServer{
		runtimeScope: runtimeScope,
		jsExecutor:   jsexecutortest.NewUninitializedExecutor(),
	}
	if err := srv.stopJSExecutor(true); err != nil {
		t.Fatalf("reload stop: %v", err)
	}
	if !strings.Contains(buf.String(), "stop process module management host") {
		t.Fatalf("expected stop warn log, got %q", buf.String())
	}
	if !strings.Contains(buf.String(), "process stop boom") {
		t.Fatalf("expected stop error in log, got %q", buf.String())
	}

	// Nil runtimeScope falls back to slog.Default and must not panic.
	var defaultBuf bytes.Buffer
	prevDefault := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&defaultBuf, &slog.HandlerOptions{Level: slog.LevelWarn})))
	t.Cleanup(func() { slog.SetDefault(prevDefault) })
	quickjsruntime.SetProcessModuleManagementHostForTest(func() error {
		return errors.New("process stop boom again")
	})
	nilScopeSrv := &GRPCWebServer{runtimeScope: nil}
	if err := nilScopeSrv.stopJSExecutor(true); err != nil {
		t.Fatalf("nil-scope stop: %v", err)
	}
	if !strings.Contains(defaultBuf.String(), "process stop boom again") {
		t.Fatalf("expected default-logger warn, got %q", defaultBuf.String())
	}

	// Non-reload path surfaces jsExecutor.Stop errors.
	srv.jsExecutor = jsexecutortest.NewUninitializedExecutor()
	if err := srv.stopJSExecutor(false); err == nil || !strings.Contains(err.Error(), "Failed to stop js executor") {
		t.Fatalf("expected js stop error, got %v", err)
	}
}

type authRuntimeReloadExecutor struct {
	readyHooksMockExec
	stopped int
}

func (e *authRuntimeReloadExecutor) Stop() error {
	e.stopped++
	return nil
}

func TestEnsureJsExecutorRebuildsWhenAuthenticatorChanges(t *testing.T) {
	runtimeScope := newRichServerTestScope(t)
	runtimeScope.cfg.Server.JsEngineFactory = "missing"
	oldExec := &authRuntimeReloadExecutor{}
	srv := &GRPCWebServer{
		runtimeScope:            runtimeScope,
		jsExecutor:              oldExec,
		jsExecutorAuthenticator: nil,
		authenticator:           &fakeAuthenticator{},
	}

	if err := srv.ensureJsExecutor(true); err == nil {
		t.Fatal("expected rebuild to fail when js engine factory is missing")
	}
	if oldExec.stopped != 1 {
		t.Fatalf("expected previous executor to stop before rebuild, stopped=%d", oldExec.stopped)
	}
	if srv.jsExecutor != nil {
		t.Fatal("expected failed rebuild to leave js executor unset")
	}
}
