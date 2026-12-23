// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package caller

import (
	"context"
	"strings"
	"sync/atomic"

	"github.com/choysum-dev/choysum/internal/module/evolution/systemidentity"
	"github.com/choysum-dev/choysum/pkg/scope"
)

// Positive lookup cache only: miss must re-query so auth.user_choybot created mid-install is seen.
var cachedAuthUserChoybotID atomic.Value // stores non-empty string

// ResetCachedInstallSuperuserForTest clears the auth.user_choybot ResID cache (tests only).
func ResetCachedInstallSuperuserForTest() {
	cachedAuthUserChoybotID.Store("")
}

func peekContextUserID(rpcCtx map[string]any) string {
	if rpcCtx == nil {
		return ""
	}
	identity, _ := rpcCtx["identity"].(map[string]any)
	if identity == nil {
		return ""
	}
	return strings.TrimSpace(stringifyContextScalar(identity["userId"]))
}

func stringifyContextScalar(v any) string {
	switch t := v.(type) {
	case string:
		return t
	default:
		return ""
	}
}

func lookupAuthUserChoybotResID(ctx context.Context) string {
	if v := cachedAuthUserChoybotID.Load(); v != nil {
		if s, ok := v.(string); ok {
			if id := strings.TrimSpace(s); id != "" {
				return id
			}
		}
	}
	id := systemidentity.LookupSystemUserID(ctx, nil)
	if id == "" {
		if runtimeScope, ok := scope.ScopeFromContext(ctx); ok {
			id = systemidentity.LookupSystemUserID(ctx, runtimeScope)
		}
	}
	if id == "" {
		return ""
	}
	if _, inTx := scope.TransactionFromContext(ctx); !inTx {
		cachedAuthUserChoybotID.Store(id)
	}
	return id
}

// injectInstallSuperuserIdentity sets identity.userId to auth.user_choybot when missing.
// No-op before the system user exists or when the caller already supplied an identity.
func injectInstallSuperuserIdentity(ctx context.Context, rpcCtx map[string]any) map[string]any {
	if peekContextUserID(rpcCtx) != "" {
		return rpcCtx
	}
	systemID := lookupAuthUserChoybotResID(ctx)
	if systemID == "" {
		return rpcCtx
	}
	out := map[string]any{}
	for k, v := range rpcCtx {
		out[k] = v
	}
	identity := map[string]any{}
	if existing, ok := rpcCtx["identity"].(map[string]any); ok && existing != nil {
		for k, v := range existing {
			identity[k] = v
		}
	}
	identity["userId"] = systemID
	out["identity"] = identity
	return out
}
