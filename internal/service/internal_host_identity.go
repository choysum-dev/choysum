// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"strings"
	"time"

	"github.com/choysum-dev/choysum/internal/jwtauth"
	"github.com/choysum-dev/choysum/internal/module/evolution/systemidentity"
	"github.com/choysum-dev/choysum/internal/server/middleware/auth/grpcauth"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
)

type internalHostIdentityKey struct{}

func stampedInternalHostIdentity(ctx context.Context) bool {
	if ctx == nil {
		return false
	}
	stamped, _ := ctx.Value(internalHostIdentityKey{}).(bool)
	return stamped
}

func hasUserIdentity(ctx context.Context) bool {
	identity := auth.IdentityFromContext(ctx)
	return identity != nil && strings.TrimSpace(identity.GetUserID()) != ""
}

func isTaskWorkerFullMethod(fullMethod string) bool {
	normalized := strings.TrimPrefix(strings.TrimSpace(fullMethod), "/")
	service, method, ok := strings.Cut(normalized, "/")
	if !ok || method == "" || strings.Contains(method, "/") {
		return false
	}
	return strings.HasSuffix(service, ".TaskWorker")
}

// isInternalHostIdentityMethod reports allowlisted host RPCs that may run as
// choybot. TaskWorker stays on ExecuteJob's SchedulerUserId path.
func isInternalHostIdentityMethod(fullMethod string) bool {
	if isTaskWorkerFullMethod(fullMethod) {
		return false
	}
	return grpcauth.IsInternalAuthPreferredMethod(fullMethod)
}

// injectInternalHostIdentity stamps choybot onto allowlisted host RPCs when the
// caller authenticated with the internal key or mTLS and presented no user
// identity. Existing Bearer identity is left unchanged.
func injectInternalHostIdentity(ctx context.Context, runtimeScope scope.Scope, opts runtimeOptions, fullMethod string) (context.Context, bool, error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if hasUserIdentity(ctx) || !isInternalHostIdentityMethod(fullMethod) {
		return ctx, false, nil
	}
	if !authorizeInternalCallerWithOptions(ctx, opts) {
		return ctx, false, nil
	}
	sys, ok, err := systemidentity.ResolveSystemUser(ctx, runtimeScope)
	if err != nil {
		return ctx, false, err
	}
	if !ok || strings.TrimSpace(sys.UserID) == "" {
		return ctx, false, nil
	}
	meta := map[string]any{"purpose": "host_internal"}
	if companyID := strings.TrimSpace(sys.CompanyID); companyID != "" {
		for k, v := range systemidentity.CompanyContextPayload(companyID) {
			meta[k] = v
		}
	}
	now := time.Now()
	identity := jwtauth.NewIdentity(sys.UserID, xid.New().String(), meta, now.Add(5*time.Minute), now, auth.AccessToken, "choysum-internal")
	ctx = auth.ContextWithIdentity(ctx, identity)
	ctx = context.WithValue(ctx, internalHostIdentityKey{}, true)
	return ctx, true, nil
}
