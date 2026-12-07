// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/registry"
	"github.com/choysum-dev/choysum/pkg/scope"
	taskcontract "github.com/choysum-dev/choysum/pkg/task"
	"google.golang.org/grpc"
	"google.golang.org/grpc/resolver"
)

type errorRegistry struct{ fakeRegistry }

func (errorRegistry) Register(string, *resolver.Address) (*registry.Endpoint, error) {
	return nil, errors.New("register failed")
}

type registerFailBinding struct{ fakeWatchedService }

func (registerFailBinding) RegisterGRPC(*grpc.Server) error { return errors.New("register grpc") }

type endpointFailBinding struct{ fakeWatchedService }

func (endpointFailBinding) RegisterGRPC(*grpc.Server) error { return nil }

type closingAuthenticator struct{ err error }

func (closingAuthenticator) ValidateToken(context.Context, string, auth.TokenType, bool) (auth.Identity, error) {
	return nil, errors.New("unused")
}
func (closingAuthenticator) CreateTokens(context.Context, string, map[string]interface{}) (*auth.TokenPair, error) {
	return nil, errors.New("unused")
}
func (closingAuthenticator) RefreshTokens(context.Context, string, map[string]interface{}) (*auth.TokenPair, error) {
	return nil, errors.New("unused")
}
func (closingAuthenticator) RevokeToken(context.Context, string, string) error {
	return errors.New("unused")
}
func (closingAuthenticator) RevokeAllUserTokens(context.Context, string, string, string) (int, error) {
	return 0, errors.New("unused")
}
func (a closingAuthenticator) Close() error { return a.err }

func TestConstructorAndRunStateGuards(t *testing.T) {
	var nilOption constructorOptionFunc
	nilOption.apply(&GRPCWebServer{})

	host := &GRPCWebServer{}
	WithTaskHostRuntimeProvider(nil).apply(host)
	WithTaskRuntimeFactory(func(scope.Scope) taskcontract.Runtime {
		return taskcontract.Runtime{}
	}).apply(host)
	if host.taskRuntime.hostRuntimeProvider == nil {
		t.Fatal("expected task runtime factory")
	}

	if NewServer(newServerTestScope(), nil) == nil {
		t.Fatal("expected server when a constructor option is nil")
	}

	state := runState{
		runMode:           "bootstrap",
		runModeReason:     "assets missing",
		compileBundleMode: "bundle",
		applicationNames:  []string{"web"},
		serveRequestArgs:  []string{"web"},
		servePlanned:      true,
	}
	snap := state.snapshot()
	if snap.runModeReason != "assets missing" || !snap.servePlanned || len(snap.applicationNames) != 1 {
		t.Fatalf("snapshot = %#v", snap)
	}

	if fields := (modeRuntimeStartupSummary{}).logFields(); fields != nil {
		t.Fatalf("empty mode fields = %#v", fields)
	}
	if fields := (taskRuntimeStartupSummary{Requested: true}).logFields(); len(fields) == 0 {
		t.Fatal("expected task runtime log fields")
	}
	names := (applicationModeStartupResult{Registration: registrationBatchResult{Bindings: []registrationBinding{
		nil,
		&fakeWatchedService{name: "  "},
		&fakeWatchedService{name: "auth"},
	}}}).registeredServiceNames()
	if len(names) != 1 || names[0] != "auth" {
		t.Fatalf("names = %#v", names)
	}
}

func TestRecoveryReportAndCustomExecutorGuards(t *testing.T) {
	(&GRPCWebServer{}).logRecoveryFailure("restart", recoveryExecutionReport{})

	startErr := errors.New("start")
	report := recoveryExecutionReport{
		Action:        recoveryActionStartupCleanup,
		StartErr:      startErr,
		StopErr:       errors.New("stop"),
		RollbackCount: 2,
		StartupCleanup: startupRecoveryReport{
			PlannedJSRuntimeRecovery: true,
			JSRuntimeCleared:         true,
		},
	}
	if !errors.Is(report.errorValue(), startErr) {
		t.Fatalf("errorValue = %v", report.errorValue())
	}
	stopOnly := recoveryExecutionReport{StopErr: errors.New("stop-only")}
	if !errors.Is(stopOnly.errorValue(), stopOnly.StopErr) {
		t.Fatalf("stop-only errorValue = %v", stopOnly.errorValue())
	}
	fields := report.logFields()
	if len(fields) == 0 {
		t.Fatal("expected recovery log fields")
	}
	logged := &GRPCWebServer{runtimeScope: newServerTestScope()}
	logged.logRecoveryFailure("restart", report)

	if got := (recoveryDiagnosticsSnapshot{}).action(recoveryAction("other")); got != (recoveryActionDiagnostics{}) {
		t.Fatalf("unknown action = %#v", got)
	}
	recovery := &runtimeRecoveryState{}
	if recovery.recordAttempt(recoveryAction("other")) != 0 || recovery.recordFailure(recoveryAction("other")) != 0 {
		t.Fatal("unknown recovery action should not count")
	}

	srv := &GRPCWebServer{}
	result := srv.executeRestartPlan(recoveryExecutionPlan{
		action: recoveryActionRestart,
		executor: func() error {
			return errors.New("executor failed")
		},
	})
	if !result.usedCustomExecutor || result.err == nil {
		t.Fatalf("result = %#v", result)
	}
	if got := recoveryDiagnosticsForTest(srv).Restart.Failures; got != 1 {
		t.Fatalf("failures = %d", got)
	}
}

func TestRegistrationNilAndEndpointFailureGuards(t *testing.T) {
	if ((*registrationBatch)(nil)).snapshot().Bindings != nil {
		t.Fatal("nil snapshot")
	}
	if ((*registrationBatch)(nil)).commit().InitScripts != nil {
		t.Fatal("nil commit")
	}
	if cloneRegistrationMethods(nil) != nil {
		t.Fatal("nil method clone")
	}
	if (&registrationState{}).grpcMethodsSnapshot() != nil {
		t.Fatal("nil grpc method snapshot")
	}

	srv := &GRPCWebServer{}
	err := srv.registerApplicationBinding(&registrationBatch{}, &registerFailBinding{})
	if err == nil || !strings.Contains(err.Error(), "Failed to register service") {
		t.Fatalf("register application: %v", err)
	}

	batch := &registrationBatch{}
	endpointSrv := &GRPCWebServer{registry: errorRegistry{}}
	err = batch.registerGRPC(endpointSrv, &endpointFailBinding{fakeWatchedService: fakeWatchedService{
		descs: []*grpc.ServiceDesc{{
			ServiceName: "demo.Svc",
			Methods:     []grpc.MethodDesc{{MethodName: "Ping"}},
			Streams:     []grpc.StreamDesc{{StreamName: "Watch"}},
		}},
	}})
	if err == nil || !strings.Contains(err.Error(), "Failed to register service endpoint") {
		t.Fatalf("endpoint: %v", err)
	}
	if _, ok := batch.result.GRPCMethods["/demo.Svc/Ping"]; !ok {
		t.Fatalf("methods = %#v", batch.result.GRPCMethods)
	}
	if _, ok := batch.result.GRPCMethods["/demo.Svc/Watch"]; !ok {
		t.Fatalf("streams = %#v", batch.result.GRPCMethods)
	}

	plainServer := grpc.NewServer()
	t.Cleanup(plainServer.Stop)
	plain := &GRPCWebServer{server: plainServer, registry: errorRegistry{}}
	err = (&registrationBatch{}).registerGRPC(plain, &fakeWatchedService{descs: []*grpc.ServiceDesc{{
		ServiceName: "demo.Plain",
		Methods:     []grpc.MethodDesc{{MethodName: "Ping"}},
	}}})
	if err == nil || !strings.Contains(err.Error(), "Failed to register service endpoint") {
		t.Fatalf("plain register: %v", err)
	}
}

func TestBaseHealthRoutesAndAuthCloseGuard(t *testing.T) {
	srv := &GRPCWebServer{runtimeScope: newServerTestScope()}
	srv.initBaseRoutes()
	for _, path := range []string{"/health", "/healthz"} {
		rr := httptest.NewRecorder()
		srv.mux.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, path, nil))
		if rr.Code != http.StatusOK || !strings.Contains(rr.Body.String(), "ok") {
			t.Fatalf("%s = %d %q", path, rr.Code, rr.Body.String())
		}
	}
	rr := httptest.NewRecorder()
	srv.mux.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, "/readyz", nil))
	if rr.Code != http.StatusServiceUnavailable || !strings.Contains(rr.Body.String(), "not ready") {
		t.Fatalf("readyz = %d %q", rr.Code, rr.Body.String())
	}

	closeErr := errors.New("close authenticator")
	authSrv := &GRPCWebServer{runtimeScope: newServerTestScope(), authenticator: closingAuthenticator{err: closeErr}}
	if err := authSrv.stopAuthRuntime(); !errors.Is(err, closeErr) {
		t.Fatalf("stopAuthRuntime = %v", err)
	}
	if err := authSrv.stop(false); !errors.Is(err, closeErr) {
		t.Fatalf("stop = %v", err)
	}
}
