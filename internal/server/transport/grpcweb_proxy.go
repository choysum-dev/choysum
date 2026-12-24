// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package transport

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"strings"

	"github.com/choysum-dev/choysum/internal/clientip"
	"github.com/choysum-dev/choysum/pkg/registry"
	"github.com/improbable-eng/grpc-web/go/grpcweb"
	"github.com/mwitkow/grpc-proxy/proxy"
	"go.opentelemetry.io/contrib/instrumentation/google.golang.org/grpc/otelgrpc"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

// Test seams (overridden in unit tests).
var (
	grpcWebExit              = os.Exit
	grpcWebNewClient         = grpc.NewClient
	grpcWebClientTLSFromFile = credentials.NewClientTLSFromFile
)

type GRPCWebProxyOptions struct {
	Registry       registry.Registry
	Address        string
	EnableTLS      bool
	TLSCaFile      string
	TLSServerName  string
	Logger         *slog.Logger
	MaxRecvMsgSize int
	MaxSendMsgSize int
}

func buildGRPCWebDirector(opts GRPCWebProxyOptions, logger *slog.Logger) func(context.Context, string) (context.Context, grpc.ClientConnInterface, error) {
	return func(ctx context.Context, fullMethodName string) (context.Context, grpc.ClientConnInterface, error) {
		if strings.Contains(fullMethodName, ".TaskWorker/") {
			return nil, nil, status.Error(codes.Unimplemented, "TaskWorker is not available via gRPC-Web")
		}
		md, _ := metadata.FromIncomingContext(ctx)
		outCtx := ctx
		mdCopy := md.Copy()
		delete(mdCopy, "user-agent")
		delete(mdCopy, "connection")
		stampGRPCWebClientIP(ctx, mdCopy)
		outCtx = metadata.NewOutgoingContext(outCtx, mdCopy)

		var backendCreds credentials.TransportCredentials
		var tlsErr error
		if opts.EnableTLS {
			backendCreds, tlsErr = grpcWebClientTLSFromFile(opts.TLSCaFile, opts.TLSServerName)
			if tlsErr != nil {
				logger.Error("grpc-web proxy tls credentials creation failed", "error", tlsErr)
				grpcWebExit(1)
				return nil, nil, status.Error(codes.Unavailable, "grpc-web tls init failed")
			}
		} else {
			backendCreds = insecure.NewCredentials()
		}

		var backendClientConn *grpc.ClientConn
		var dialErr error
		if opts.Registry != nil {
			target := strings.Split(fullMethodName, "/")[1]
			target = fmt.Sprintf("%s:///%s", opts.Registry.Scheme(), target)
			backendClientConn, dialErr = grpcWebNewClient(target,
				grpc.WithTransportCredentials(backendCreds),
				grpc.WithDefaultServiceConfig(`{"loadBalancingPolicy": "round_robin"}`),
				grpc.WithResolvers(opts.Registry.Resolver()),
				grpc.WithStatsHandler(otelgrpc.NewClientHandler()),
			)
		} else {
			backendClientConn, dialErr = grpcWebNewClient(opts.Address,
				grpc.WithTransportCredentials(backendCreds),
				grpc.WithStatsHandler(otelgrpc.NewClientHandler()),
			)
		}
		if dialErr != nil {
			logger.Error("grpc-web proxy backend dial failed", "error", dialErr)
			grpcWebExit(1)
			return nil, nil, status.Error(codes.Unavailable, "grpc-web backend dial failed")
		}

		return outCtx, backendClientConn, nil
	}
}

// stampGRPCWebClientIP replaces any caller-supplied client IP with the address
// observed on the browser HTTP hop.
func stampGRPCWebClientIP(ctx context.Context, md metadata.MD) {
	delete(md, clientip.Header)
	ip := clientip.FromContext(ctx)
	if ip == "" {
		ip = clientip.FromPeer(ctx)
	}
	if ip != "" {
		md.Set(clientip.Header, ip)
	}
	md.Set("x-grpc-web", "1")
}

func NewGRPCWebProxy(opts GRPCWebProxyOptions) *grpcweb.WrappedGrpcServer {
	logger := opts.Logger
	if logger == nil {
		logger = slog.Default()
	}

	grpc.EnableTracing = true

	director := buildGRPCWebDirector(opts, logger)

	grpcServer := grpc.NewServer(
		grpc.UnknownServiceHandler(proxy.TransparentHandler(director)),
		grpc.MaxRecvMsgSize(opts.MaxRecvMsgSize),
		grpc.MaxSendMsgSize(opts.MaxSendMsgSize),
	)

	return grpcweb.WrapServer(
		grpcServer,
		grpcweb.WithAllowedRequestHeaders([]string{
			"traceparent",
			"tracestate",
			"baggage",
			"authorization",
			"x-xsrf-token",
			"content-type",
		}),
	)
}
