// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package grpcauth

import (
	"context"
	"crypto/tls"
	"strconv"
	"strings"

	"github.com/choysum-dev/choysum/internal/server/middleware/accesslog"
	middleware "github.com/choysum-dev/choysum/internal/server/middleware/auth"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

// AuthInterceptor is a gRPC authentication interceptor.
type AuthInterceptor struct {
	authenticator auth.Authenticator
	runtimeScope  scope.Scope
	runtimeOpts   runtimeOptions
	// entryAuthSkipMethods are methods allowed to skip authentication (anonymous entry)
	// but only for depth=0 inbound requests.
	entryAuthSkipMethods []string
	headerName           string // Defaults to "authorization".
}

var systemAuthSkipMethods = []string{
	// Standard gRPC health service.
	"grpc.health.v1.Health/*",
	// Compatibility aliases (non-standard service naming).
	"Health/*",

	// gRPC server reflection.
	"grpc.reflection.v1alpha.ServerReflection/*",
	"grpc.reflection.v1.ServerReflection/*",

	// gRPC channelz (debugging / observability).
	"grpc.channelz.v1.Channelz/*",

	// Internal job token issuance (authenticated via mTLS/internal key).
	"auth.JobTokenService/*",
}

var metaCatalogReadMethods = []string{
	"Search",
	"Browse",
	"BrowseMany",
	"Count",
	"NameSearch",
	"DefaultGet",
	"FieldsGet",
	"GetFieldTranslations",
	"ReadGroup",
	"ReadGroupCount",
}

var internalAuthPreferredMethods = buildInternalAuthPreferredMethods()

func buildInternalAuthPreferredMethods() []string {
	methods := []string{
		// Lifecycle ready/ensure may Dial task.Schedule when the local JS pool misses
		// (separate deploy or cold miss). Host InternalKey / mTLS only — not interactive clients.
		"task.Schedule/Search",
		"task.Schedule/Create",
		"task.Schedule/UpdateById",
		"*.TranslationTerm/GetTranslations",
	}
	for _, service := range []string{"meta.MetaApplication", "meta.MetaField", "meta.MetaModel", "meta.MetaService"} {
		for _, method := range metaCatalogReadMethods {
			methods = append(methods, service+"/"+method)
		}
	}
	return append(methods, "meta.MetaModel/GetEffectiveConstraints", "meta.MetaModel/GetEffectiveOnchange")
}

// IsInternalAuthPreferredMethod reports whether fullMethod may authenticate with
// the host internal key or mTLS when no Bearer token is presented.
func IsInternalAuthPreferredMethod(fullMethod string) bool {
	return middleware.IsMethodExcluded(fullMethod, internalAuthPreferredMethods)
}

const internalKeyHeader = middleware.InternalKeyHeader

// NewAuthInterceptor creates a gRPC authentication interceptor.
func NewAuthInterceptor(runtimeScope scope.Scope, authenticator auth.Authenticator, opts ...Option) *AuthInterceptor {
	interceptor := &AuthInterceptor{
		authenticator:        authenticator,
		runtimeScope:         runtimeScope,
		runtimeOpts:          runtimeOptionsFromScope(runtimeScope),
		entryAuthSkipMethods: []string{},
		headerName:           "authorization",
	}

	for _, opt := range opts {
		opt(interceptor)
	}

	return interceptor
}

func getDepthFromIncomingMetadata(ctx context.Context) int {
	md, ok := metadata.FromIncomingContext(ctx)
	if !ok {
		return 0
	}
	vals := md.Get("x-choysum-depth")
	if len(vals) == 0 {
		return 0
	}
	v := strings.TrimSpace(vals[0])
	if v == "" {
		return 0
	}
	if n, err := strconv.Atoi(v); err == nil && n >= 0 {
		return n
	}
	return 0
}

func tlsInfoFromContext(ctx context.Context) *tls.ConnectionState {
	return middleware.TLSInfoFromContext(ctx)
}

func extractClientSANs(ctxTLS *tls.ConnectionState) []string {
	return middleware.ExtractClientSANs(ctxTLS)
}

func hasAllowedSAN(ctxTLS *tls.ConnectionState, allowed []string) bool {
	return middleware.HasAllowedSAN(ctxTLS, allowed)
}

func authorizeInternalCaller(ctx context.Context, runtimeScope scope.Scope) bool {
	return authorizeInternalCallerWithOptions(ctx, runtimeOptionsFromScope(runtimeScope))
}

func authorizeInternalCallerWithOptions(ctx context.Context, opts runtimeOptions) bool {
	return middleware.AuthorizeInternalCaller(ctx, opts.internalKey, opts.jobTokenAllowedSANs)
}

func isTaskWorkerMethod(fullMethod string) bool {
	normalized := strings.TrimPrefix(strings.TrimSpace(fullMethod), "/")
	service, method, ok := strings.Cut(normalized, "/")
	if !ok || method == "" || strings.Contains(method, "/") {
		return false
	}
	return strings.HasSuffix(service, ".TaskWorker")
}

func hasAuthorizationHeader(ctx context.Context, headerName string) bool {
	md, ok := metadata.FromIncomingContext(ctx)
	if !ok {
		return false
	}
	if strings.TrimSpace(headerName) == "" {
		headerName = "authorization"
	}
	for _, value := range md.Get(headerName) {
		if strings.TrimSpace(value) != "" {
			return true
		}
	}
	return false
}

func firstNonBlankMetadataValue(values []string) string {
	return middleware.FirstNonBlankMetadataValue(values)
}

func unavailableAuthStatus() error {
	return status.Error(codes.Unauthenticated, "authentication is unavailable")
}

func (i *AuthInterceptor) skipUnaryAuth(ctx context.Context, fullMethod string) bool {
	if middleware.IsMethodExcluded(fullMethod, systemAuthSkipMethods) {
		return true
	}
	// Internal service identity (mTLS/internal key) for selected methods.
	// A Bearer token still wins so host key presence cannot rewrite a user session.
	if middleware.IsMethodExcluded(fullMethod, internalAuthPreferredMethods) {
		if authorizeInternalCallerWithOptions(ctx, i.runtimeOpts) && !hasAuthorizationHeader(ctx, i.headerName) {
			return true
		}
	}
	// Entry-derived anonymous methods apply to inbound (depth=0) requests only.
	if getDepthFromIncomingMetadata(ctx) == 0 {
		return middleware.IsMethodExcluded(fullMethod, i.entryAuthSkipMethods)
	}
	return false
}

func (i *AuthInterceptor) skipStreamAuth(ctx context.Context, fullMethod string) bool {
	if middleware.IsMethodExcluded(fullMethod, systemAuthSkipMethods) {
		return true
	}
	if getDepthFromIncomingMetadata(ctx) == 0 {
		return middleware.IsMethodExcluded(fullMethod, i.entryAuthSkipMethods)
	}
	return false
}

func (i *AuthInterceptor) unavailableUnaryInterceptor() grpc.UnaryServerInterceptor {
	return func(ctx context.Context, req interface{}, info *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (interface{}, error) {
		if i.skipUnaryAuth(ctx, info.FullMethod) {
			return handler(ctx, req)
		}
		return nil, unavailableAuthStatus()
	}
}

func (i *AuthInterceptor) unavailableStreamInterceptor() grpc.StreamServerInterceptor {
	return func(srv interface{}, ss grpc.ServerStream, info *grpc.StreamServerInfo, handler grpc.StreamHandler) error {
		if i.skipStreamAuth(ss.Context(), info.FullMethod) {
			return handler(srv, ss)
		}
		return unavailableAuthStatus()
	}
}

// UnaryInterceptor creates a unary RPC interceptor.
func (i *AuthInterceptor) UnaryInterceptor() grpc.UnaryServerInterceptor {
	return func(ctx context.Context, req interface{}, info *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (interface{}, error) {
		// Handle the request directly when authentication is disabled.
		if i.authenticator == nil {
			return handler(ctx, req)
		}

		if i.skipUnaryAuth(ctx, info.FullMethod) {
			return handler(ctx, req)
		}

		// Read metadata.
		md, ok := metadata.FromIncomingContext(ctx)
		if !ok {
			return nil, status.Errorf(codes.Unauthenticated, "missing metadata")
		}

		// Read the token from the Authorization header.
		tokens := md.Get(i.headerName)
		rawToken := firstNonBlankMetadataValue(tokens)
		if rawToken == "" {
			return nil, status.Errorf(codes.Unauthenticated, "missing authentication token")
		}

		// Validate the token and always check revocation.
		token := middleware.ExtractBearerToken(rawToken)
		identity, err := i.authenticator.ValidateToken(ctx, token, auth.AccessToken, true)
		if err != nil {
			// Convert auth errors to gRPC status errors.
			return nil, middleware.AuthErrorToGRPCStatus(err)
		}

		// Write identity and request access token into trusted context (Go-only).
		newCtx := auth.ContextWithIdentity(ctx, identity)
		newCtx = auth.ContextWithAccessToken(newCtx, token)
		accesslog.ObserveIdentity(newCtx, identity)

		// Call the next handler.
		return handler(newCtx, req)
	}
}

// StreamInterceptor creates a streaming RPC interceptor.
func (i *AuthInterceptor) StreamInterceptor() grpc.StreamServerInterceptor {
	return func(srv interface{}, ss grpc.ServerStream, info *grpc.StreamServerInfo, handler grpc.StreamHandler) error {
		// Handle the request directly when authentication is disabled.
		if i.authenticator == nil {
			return handler(srv, ss)
		}

		if i.skipStreamAuth(ss.Context(), info.FullMethod) {
			return handler(srv, ss)
		}

		// Read metadata from context.
		ctx := ss.Context()
		md, ok := metadata.FromIncomingContext(ctx)
		if !ok {
			return status.Errorf(codes.Unauthenticated, "missing metadata")
		}

		// Read the token from the Authorization header.
		tokens := md.Get(i.headerName)
		rawToken := firstNonBlankMetadataValue(tokens)
		if rawToken == "" {
			return status.Errorf(codes.Unauthenticated, "missing authentication token")
		}

		// Validate the token and always check revocation.
		token := middleware.ExtractBearerToken(rawToken)
		identity, err := i.authenticator.ValidateToken(ctx, token, auth.AccessToken, true)
		if err != nil {
			// Convert auth errors to gRPC status errors.
			return middleware.AuthErrorToGRPCStatus(err)
		}

		// Create a new context carrying identity and the request access token (Go-only).
		newCtx := auth.ContextWithIdentity(ctx, identity)
		newCtx = auth.ContextWithAccessToken(newCtx, token)
		accesslog.ObserveIdentity(newCtx, identity)

		// Wrap the stream with the new context.
		wrappedStream := WrapServerStream(ss, newCtx)

		// Call the next handler.
		return handler(srv, wrappedStream)
	}
}

// WrappedServerStream wraps grpc.ServerStream with a custom context.
type WrappedServerStream struct {
	grpc.ServerStream
	ctx context.Context
}

// Context returns the wrapped context.
func (w *WrappedServerStream) Context() context.Context {
	return w.ctx
}

// WrapServerStream wraps a ServerStream with a new context.
func WrapServerStream(ss grpc.ServerStream, ctx context.Context) grpc.ServerStream {
	return &WrappedServerStream{
		ServerStream: ss,
		ctx:          ctx,
	}
}

// AuthInterceptorFunc creates a convenience gRPC auth interceptor.
func AuthInterceptorFunc(runtimeScope scope.Scope, authenticator auth.Authenticator) grpc.UnaryServerInterceptor {
	return NewAuthInterceptor(runtimeScope, authenticator).UnaryInterceptor()
}

// StreamInterceptorFunc creates a convenience gRPC streaming auth interceptor.
func StreamInterceptorFunc(runtimeScope scope.Scope, authenticator auth.Authenticator) grpc.StreamServerInterceptor {
	return NewAuthInterceptor(runtimeScope, authenticator).StreamInterceptor()
}

// AuthInterceptorFromConfig creates a gRPC auth interceptor from config.
func AuthInterceptorFromConfig(runtimeScope scope.Scope, authenticator auth.Authenticator) grpc.UnaryServerInterceptor {
	runtimeOpts := runtimeOptionsFromScope(runtimeScope)
	if authenticator == nil || !runtimeOpts.authEnabled || !runtimeOpts.grpcAuthentication {
		// Return a no-op interceptor.
		return func(ctx context.Context, req interface{}, info *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (interface{}, error) {
			return handler(ctx, req)
		}
	}

	opts := []Option{}

	// Entry-derived anonymous methods (depth=0 only)
	if len(runtimeOpts.entryAuthSkipMethods) > 0 {
		opts = append(opts, WithEntryAuthSkipMethods(runtimeOpts.entryAuthSkipMethods...))
	}

	// Configure the header name.
	opts = append(opts, WithHeaderName("authorization"))

	return NewAuthInterceptor(runtimeScope, authenticator, opts...).UnaryInterceptor()
}

// StreamInterceptorFromConfig creates a gRPC streaming auth interceptor from config.
func StreamInterceptorFromConfig(runtimeScope scope.Scope, authenticator auth.Authenticator) grpc.StreamServerInterceptor {
	runtimeOpts := runtimeOptionsFromScope(runtimeScope)
	if authenticator == nil || !runtimeOpts.authEnabled || !runtimeOpts.grpcAuthentication {
		// Return a no-op interceptor.
		return func(srv interface{}, ss grpc.ServerStream, info *grpc.StreamServerInfo, handler grpc.StreamHandler) error {
			return handler(srv, ss)
		}
	}

	opts := []Option{}

	// Entry-derived anonymous methods (depth=0 only)
	if len(runtimeOpts.entryAuthSkipMethods) > 0 {
		opts = append(opts, WithEntryAuthSkipMethods(runtimeOpts.entryAuthSkipMethods...))
	}

	// Configure the header name.
	opts = append(opts, WithHeaderName("authorization"))

	return NewAuthInterceptor(runtimeScope, authenticator, opts...).StreamInterceptor()
}

func authInterceptorOptionsFromConfig(runtimeOpts runtimeOptions) []Option {
	opts := []Option{}
	if len(runtimeOpts.entryAuthSkipMethods) > 0 {
		opts = append(opts, WithEntryAuthSkipMethods(runtimeOpts.entryAuthSkipMethods...))
	}
	opts = append(opts, WithHeaderName("authorization"))
	return opts
}

func grpcAuthEnabled(runtimeOpts runtimeOptions) bool {
	return runtimeOpts.authEnabled && runtimeOpts.grpcAuthentication
}

// UnavailableUnaryInterceptorFromConfig rejects non-public unary RPCs when auth
// is enabled and the authenticator cannot be created.
func UnavailableUnaryInterceptorFromConfig(runtimeScope scope.Scope) grpc.UnaryServerInterceptor {
	runtimeOpts := runtimeOptionsFromScope(runtimeScope)
	if !grpcAuthEnabled(runtimeOpts) {
		return func(ctx context.Context, req interface{}, info *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (interface{}, error) {
			return handler(ctx, req)
		}
	}
	return NewAuthInterceptor(runtimeScope, nil, authInterceptorOptionsFromConfig(runtimeOpts)...).unavailableUnaryInterceptor()
}

// UnavailableStreamInterceptorFromConfig rejects non-public streaming RPCs when
// auth is enabled and the authenticator cannot be created.
func UnavailableStreamInterceptorFromConfig(runtimeScope scope.Scope) grpc.StreamServerInterceptor {
	runtimeOpts := runtimeOptionsFromScope(runtimeScope)
	if !grpcAuthEnabled(runtimeOpts) {
		return func(srv interface{}, ss grpc.ServerStream, info *grpc.StreamServerInfo, handler grpc.StreamHandler) error {
			return handler(srv, ss)
		}
	}
	return NewAuthInterceptor(runtimeScope, nil, authInterceptorOptionsFromConfig(runtimeOpts)...).unavailableStreamInterceptor()
}
