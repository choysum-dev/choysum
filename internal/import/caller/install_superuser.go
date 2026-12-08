// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package caller

import (
	"context"
	"strings"
	"sync/atomic"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

// auth.user_admin is the SUPERUSER xml_id for lifecycle ORM seeds (install / upgrade /
// initdata). When present, InstallModeCaller stamps it into JsRequest identity so
// CreatedUid / UpdatedUid / audit.RecordEvent.ActorId attribute seed writes to admin.
const authUserAdminXMLModule = "auth"
const authUserAdminXMLName = "user_admin"

// Positive lookup cache only: miss must re-query so auth.user_admin created mid-install is seen.
var cachedAuthUserAdminID atomic.Value // stores non-empty string

// ResetCachedInstallSuperuserForTest clears the auth.user_admin ResID cache (tests only).
func ResetCachedInstallSuperuserForTest() {
	cachedAuthUserAdminID.Store("")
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

func lookupAuthUserAdminResID(ctx context.Context) string {
	if v := cachedAuthUserAdminID.Load(); v != nil {
		if s, ok := v.(string); ok {
			if id := strings.TrimSpace(s); id != "" {
				return id
			}
		}
	}
	sess, ok := scope.SessionFromContext(ctx)
	if !ok || sess == nil || sess.DB == nil {
		return ""
	}
	var row modmeta.ModelData
	err := sess.DB.Select("res_id").
		Where("module = ? AND name = ?", authUserAdminXMLModule, authUserAdminXMLName).
		Limit(1).
		Take(&row).Error
	if err != nil {
		return ""
	}
	id := strings.TrimSpace(row.ResID)
	if id == "" {
		return ""
	}
	// Only cache outside a transaction so a rolled-back install cannot leave a
	// stale ResID that later seed writes would attribute to a missing user.
	if _, inTx := scope.TransactionFromContext(ctx); !inTx {
		cachedAuthUserAdminID.Store(id)
	}
	return id
}

// injectInstallSuperuserIdentity sets identity.userId to auth.user_admin when missing.
// No-op before auth is installed or when the caller already supplied an identity.
func injectInstallSuperuserIdentity(ctx context.Context, rpcCtx map[string]any) map[string]any {
	if peekContextUserID(rpcCtx) != "" {
		return rpcCtx
	}
	adminID := lookupAuthUserAdminResID(ctx)
	if adminID == "" {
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
	identity["userId"] = adminID
	out["identity"] = identity
	return out
}
