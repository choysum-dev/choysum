// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package server

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/choysum-dev/choysum/internal/server/transport"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/improbable-eng/grpc-web/go/grpcweb"
	"golang.org/x/net/http2"
	"golang.org/x/net/http2/h2c"
)

func (s *GRPCWebServer) startHTTPServer(h http.Handler, suppressListeningLog bool) error {
	opts := s.resolvedRuntimeOptions()
	var baseCtx context.Context
	if s.runtimeScope != nil {
		baseCtx = s.runtimeScope.Context()
	}
	serverHandle, err := transport.StartHTTPServer(h, transport.HTTPServerOptions{
		Address:              s.address.Addr,
		ExistingListener:     s.listener,
		HasProxy:             s.proxy != nil,
		EnableTLS:            opts.enabledTLS,
		TLSCertFile:          opts.tlsCertFile,
		TLSKeyFile:           opts.tlsKeyFile,
		SuppressListeningLog: suppressListeningLog,
		Logger:               s.runtimeScope.Logger(),
		BaseContext:          baseCtx,
	})
	if err != nil {
		return err
	}
	s.listener = serverHandle.Listener
	s.httpServer = serverHandle.Server
	if !suppressListeningLog {
		s.warnProductionInternalKeyHostAuth()
	}
	return nil
}

func (s *GRPCWebServer) warnProductionInternalKeyHostAuth() {
	if s == nil || s.runtimeScope == nil || s.runtimeScope.Logger() == nil {
		return
	}
	serverOpts, hasServer := scope.ServerRuntimeOptionsFromScope(s.runtimeScope)
	authOpts, hasAuth := scope.AuthRuntimeOptionsFromScope(s.runtimeScope)
	if !hasServer || !isProductionEnvironmentName(serverOpts.Environment) {
		return
	}
	if !hasAuth || strings.TrimSpace(authOpts.InternalKey) == "" {
		return
	}
	s.internalKeyHostAuthWarnOnce.Do(func() {
		s.runtimeScope.Logger().Warn("production is using internal key host authentication")
	})
}

func isProductionEnvironmentName(environment string) bool {
	switch strings.ToLower(strings.TrimSpace(environment)) {
	case "production", "prod":
		return true
	default:
		return false
	}
}

func (s *GRPCWebServer) stopHTTPRuntime(reload bool) {
	if s.httpServer == nil {
		return
	}
	// Process stop: BaseContext cancel should already end long-lived streams, so keep a short
	// fallback. Hot reload keeps the process context live, so allow the prior longer drain.
	drain := 2 * time.Second
	if reload {
		drain = 10 * time.Second
	}
	ctx, cancel := context.WithTimeout(context.Background(), drain)
	defer cancel()
	if err := s.httpServer.Shutdown(ctx); err != nil {
		// Best-effort: on failure, force close.
		_ = s.httpServer.Close()
	}
	s.httpServer = nil
	// Listener is closed by Shutdown; ensure we re-bind on next start.
	s.listener = nil
}

func (s *GRPCWebServer) startTransportIngress(opts runtimeOptions, reload bool) error {
	s.syncGRPCWebProxy(opts)
	return s.startHTTPServer(h2c.NewHandler(s.newProtocolRouter(), &http2.Server{}), reload)
}

func (s *GRPCWebServer) newGRPCWebProxy() *grpcweb.WrappedGrpcServer {
	opts := s.resolvedRuntimeOptions()
	return transport.NewGRPCWebProxy(transport.GRPCWebProxyOptions{
		Registry:       s.registry,
		Address:        s.address.Addr,
		EnableTLS:      opts.enabledTLS,
		TLSCaFile:      opts.tlsCaFile,
		TLSServerName:  opts.tlsServerName,
		Logger:         s.runtimeScope.Logger(),
		MaxRecvMsgSize: flagMaxCallRecvMsgSize,
		MaxSendMsgSize: flagMaxCallSendMsgSize,
	})
}

func (s *GRPCWebServer) syncGRPCWebProxy(opts runtimeOptions) {
	s.proxy = nil
	if opts.enableGrpcWebProxy {
		s.proxy = s.newGRPCWebProxy()
	}
}

func (s *GRPCWebServer) newProtocolRouter() http.Handler {
	return transport.NewProtocolRouter(s.protocolRouterOptions())
}

func (s *GRPCWebServer) protocolRouterOptions() transport.ProtocolRouterOptions {
	opts := s.resolvedRuntimeOptions()
	accessOpts, _ := s.accessLogConfig()
	return transport.ProtocolRouterOptions{
		RuntimeScope:     s.runtimeScope,
		Mux:              s.mux,
		GRPCServer:       s.server,
		GRPCWebProxy:     s.proxy,
		GRPCClientPool:   s.grpcClientPool,
		Authenticator:    s.authenticator,
		CSPEnabled:       opts.cspEnabled,
		CSRFEnabled:      opts.csrfEnabled,
		AuthEnabled:      opts.authEnabled,
		HTTPAuthEnabled:  opts.httpAuthEnabled,
		EnableGzip:       opts.enableGzip,
		AccessLogEnabled: accessOpts.Access,
		AccessSlowMs:     accessOpts.SlowMs,
	}
}
