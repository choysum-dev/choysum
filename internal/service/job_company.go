// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"strings"

	"github.com/choysum-dev/choysum/internal/jobtoken"
	"github.com/choysum-dev/choysum/internal/module/evolution/systemidentity"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/scope"
)

// stampSystemJobCompanyContext writes the active-company working set for a
// system-scheduled job. Job-token identity stays grant-based; this path
// overwrites the execution ctx so company-isolated jobs can see every active
// company even when the system user has no grants.
func stampSystemJobCompanyContext(ctx context.Context, runtimeScope scope.Scope, jsCtx map[string]interface{}) error {
	if jsCtx == nil {
		return nil
	}
	companyIDs, err := systemidentity.ListActiveCompanyIDs(ctx, runtimeScope)
	if err != nil {
		return err
	}
	homeCompanyID := ""
	if sys, ok, resolveErr := systemidentity.ResolveSystemUser(ctx, runtimeScope); resolveErr == nil && ok {
		homeCompanyID = sys.CompanyID
	}
	systemidentity.StampSystemJobCompanyContext(jsCtx, companyIDs, homeCompanyID)
	return nil
}

// hydrateJobCompanyContext fills missing identity fields on a task-worker JS
// context from the scheduler user. Newly issued job tokens already carry the
// login snapshot; this path only backfills older tokens.
func hydrateJobCompanyContext(runtimeScope scope.Scope, jsCtx map[string]interface{}, schedulerUserID string) {
	if jsCtx == nil {
		return
	}
	ctxMap, _ := jsCtx["ctx"].(map[string]any)
	if ctxMap == nil {
		ctxMap = map[string]any{}
		jsCtx["ctx"] = ctxMap
	}
	identitySnap, _ := jsCtx["identity"].(map[string]any)
	if identitySnap == nil {
		identitySnap = map[string]any{}
		jsCtx["identity"] = identitySnap
	}

	needCompany := strings.TrimSpace(stringFromAny(ctxMap["activeCompanyId"])) == ""
	needLang := strings.TrimSpace(stringFromAny(ctxMap["lang"])) == ""
	currentTz := strings.TrimSpace(stringFromAny(ctxMap["tz"]))
	needTz := currentTz == "" || (currentTz == "UTC" && !jobTokenHasTimezone(runtimeScope))
	needAllowed := len(stringSliceFromAny(identitySnap["allowedCompanyIds"])) == 0
	if !needCompany && !needLang && !needTz && !needAllowed {
		return
	}

	snap := jobtoken.LookupUserIdentitySnapshot(runtimeScope, schedulerUserID)
	if !snap.Found {
		return
	}
	if needCompany && snap.ActiveCompanyID != "" {
		ctxMap["activeCompanyId"] = snap.ActiveCompanyID
		if len(snap.EnabledCompanyIDs) > 0 {
			ctxMap["enabledCompanyIds"] = append([]string(nil), snap.EnabledCompanyIDs...)
		}
	}
	if needAllowed && len(snap.AllowedCompanyIDs) > 0 {
		identitySnap["allowedCompanyIds"] = append([]string(nil), snap.AllowedCompanyIDs...)
	}
	if needLang && snap.Language != "" {
		ctxMap["lang"] = snap.Language
	}
	if snap.CompanyTimezone != "" && strings.TrimSpace(stringFromAny(ctxMap["companyTz"])) == "" {
		ctxMap["companyTz"] = snap.CompanyTimezone
	}
	currentTz = strings.TrimSpace(stringFromAny(ctxMap["tz"]))
	if needTz && (currentTz == "" || currentTz == "UTC") && snap.Timezone != "" {
		ctxMap["tz"] = snap.Timezone
	} else if needTz && (currentTz == "" || currentTz == "UTC") && snap.CompanyTimezone != "" {
		ctxMap["tz"] = snap.CompanyTimezone
	}
}

func jobTokenHasTimezone(runtimeScope scope.Scope) bool {
	if runtimeScope == nil {
		return false
	}
	identity := auth.IdentityFromContext(runtimeScope.Context())
	if identity == nil {
		return false
	}
	meta := identity.GetMetadata()
	if meta == nil {
		return false
	}
	for _, key := range []string{"tz", "timezone"} {
		if strings.TrimSpace(stringFromAny(meta[key])) != "" {
			return true
		}
	}
	return false
}

func stringFromAny(value any) string {
	s, _ := value.(string)
	return s
}

func stringSliceFromAny(value any) []string {
	switch typed := value.(type) {
	case []string:
		return typed
	case []any:
		out := make([]string, 0, len(typed))
		for _, item := range typed {
			if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
				out = append(out, s)
			}
		}
		return out
	default:
		return nil
	}
}
