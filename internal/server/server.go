// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"context"
	"net"
	"net/http"
	"sync"
	"sync/atomic"

	"github.com/choysum-dev/choysum/internal/provision"
	"github.com/choysum-dev/choysum/internal/server/transport"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/registry"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/choysum-dev/choysum/pkg/trace"
	"github.com/improbable-eng/grpc-web/go/grpcweb"
	"google.golang.org/grpc"
	"google.golang.org/grpc/resolver"
)

var (
	flagMaxCallRecvMsgSize int = 1024 * 1024 * 32 // 32MB,  https://github.com/grpc/grpc-go/blob/v1.8.2/server.go#L54
	flagMaxCallSendMsgSize int = 1024 * 1024 * 32 // 32MB,
)

type GRPCWebServer struct {
	runtimeScope   scope.Scope
	runtimeOptions runtimeOptions
	address        *resolver.Address
	listener       net.Listener
	httpServer     *http.Server
	registry       registry.Registry     // Grpc Service registry
	authenticator  auth.Authenticator    // Server authenticator.
	jsExecutor     jsexecutor.JsExecutor // Runtime JS executor.
	// jsExecutorAuthenticator records whether jsExecutor was built with auth.
	jsExecutorAuthenticator auth.Authenticator
	proxy                   *grpcweb.WrappedGrpcServer // gRPC-Web proxy
	server                  *grpc.Server               // gRPC server
	mux                     *http.ServeMux             // HTTP server

	telemetry trace.Telemetry

	grpcClientPool *transport.GRPCClientPool

	hotreload       hotreloadState
	runState        runState
	taskRuntime     taskRuntimeState
	registration    registrationState
	runtimeRecovery runtimeRecoveryState

	// provisionMinimalFn overrides provision.ProvisionMinimal in tests.
	provisionMinimalFn func(ctx context.Context) (provision.Result, error)

	// setupSplashUI drives the Provisioning splash / status JSON while install runs.
	setupSplashUI setupSplashUIState

	// startDeferredProvisionMinimal asks serve() to run ProvisionMinimal after
	// the bootstrap listener is up (avoids racing restart with initial start).
	startDeferredProvisionMinimal bool
	// deferredRestartFn overrides restart inside deferredProvisionMinimal (tests).
	deferredRestartFn func() error

	ready atomic.Bool

	// internalKeyHostAuthWarnOnce logs the production internal-key host auth warning once.
	internalKeyHostAuthWarnOnce sync.Once
}

func (s *GRPCWebServer) Serve(ctx context.Context, serviceNames ...string) error {
	if ctx != nil && s.runtimeScope != nil {
		s.runtimeScope = s.runtimeScope.WithContext(ctx)
	}

	s.runState.setServeRequestArgs(serviceNames)

	deferred, err := s.prepareProvisionMinimalForServe(ctx)
	if err != nil {
		return err
	}
	// Empty deferred start must reach bootstrap even when callers named explicit
	// targets (explicit ValidateDistForTargets would fail before splash listens).
	// Original serviceNames stay in runState for the post-install replan/restart.
	if err := s.planServe(planNamesForDeferredProvision(deferred, serviceNames)); err != nil {
		return err
	}
	s.armDeferredProvisionMinimal(deferred)

	return s.serve()
}

func planNamesForDeferredProvision(deferred bool, serviceNames []string) []string {
	if deferred {
		return nil
	}
	return serviceNames
}

func (s *GRPCWebServer) armDeferredProvisionMinimal(deferred bool) {
	if s == nil {
		return
	}
	s.startDeferredProvisionMinimal = deferred
}
