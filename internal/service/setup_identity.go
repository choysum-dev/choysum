// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"strings"

	"github.com/choysum-dev/choysum/internal/module/evolution/systemidentity"
	"github.com/choysum-dev/choysum/pkg/scope"
)

// Anonymous first-run setup writes (and the setup probe/options that share that entry)
// stamp auth.user_choybot. Login, Register, and other anonymous RPCs stay identity-free.
func isAnonymousSetupMethod(fullMethod string) bool {
	switch strings.TrimPrefix(strings.TrimSpace(fullMethod), "/") {
	case "auth.User/CompleteInitialSetup",
		"auth.User/GetInitialSetupState",
		"base.Company/GetInitialSetupOptions":
		return true
	default:
		return false
	}
}

func jsIdentityUserID(jsCtx map[string]any) string {
	if jsCtx == nil {
		return ""
	}
	identity, _ := jsCtx["identity"].(map[string]any)
	if identity == nil {
		return ""
	}
	if v, ok := identity["userId"].(string); ok {
		return strings.TrimSpace(v)
	}
	return ""
}

// injectAnonymousSetupIdentity stamps choybot onto anonymous setup RPCs when the
// request has no session user. Existing identity is left unchanged.
func injectAnonymousSetupIdentity(ctx context.Context, runtimeScope scope.Scope, jsCtx map[string]any, fullMethod string) {
	if jsCtx == nil || !isAnonymousSetupMethod(fullMethod) {
		return
	}
	if jsIdentityUserID(jsCtx) != "" {
		return
	}
	sys, ok, err := systemidentity.ResolveSystemUser(ctx, runtimeScope)
	if err != nil || !ok || strings.TrimSpace(sys.UserID) == "" {
		return
	}
	identity, _ := jsCtx["identity"].(map[string]any)
	if identity == nil {
		identity = map[string]any{}
		jsCtx["identity"] = identity
	}
	identity["userId"] = sys.UserID
	if companyID := strings.TrimSpace(sys.CompanyID); companyID != "" {
		ctxMap, _ := jsCtx["ctx"].(map[string]any)
		if ctxMap == nil {
			ctxMap = map[string]any{}
			jsCtx["ctx"] = ctxMap
		}
		if _, has := ctxMap["activeCompanyId"]; !has {
			for k, v := range systemidentity.CompanyContextPayload(companyID) {
				ctxMap[k] = v
			}
		}
	}
}
