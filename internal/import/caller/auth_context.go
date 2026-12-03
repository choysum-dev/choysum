// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package caller

import (
	"context"
	"strings"

	"github.com/choysum-dev/choysum/pkg/auth"
)

// AuthRPCContext builds a trusted JsRequest.Context snapshot from the Go auth
// identity (userId + activeCompanyId). Used by Import/Export hubs so nested
// ORM Search/Create calls run under the same user as the outer gRPC request.
//
// Always includes a mutable req map: RecordRule/FieldRule bypass depth is stored
// on req.__choysumServiceState. Without it, withRecordRuleBypass is a no-op and
// GetRecordRuleCondition can recurse until QuickJS blows the C stack.
func AuthRPCContext(ctx context.Context, companyID string) map[string]any {
	identitySnap := map[string]any{}
	baseCtx := map[string]any{}
	// Explicit company scopes ORM reads to that company only (export/import target).
	explicitCompany := strings.TrimSpace(companyID) != ""

	identity := auth.IdentityFromContext(ctx)
	if identity != nil {
		if userID := strings.TrimSpace(identity.GetUserID()); userID != "" {
			identitySnap["userId"] = userID
		}
		if tokenID := strings.TrimSpace(identity.GetTokenID()); tokenID != "" {
			identitySnap["tokenId"] = tokenID
		}
		meta := identity.GetMetadata()
		if meta != nil {
			if companyID == "" {
				if value, ok := meta["activeCompanyId"].(string); ok {
					companyID = strings.TrimSpace(value)
				}
			}
			if companyID == "" {
				if value, ok := meta["companyId"].(string); ok {
					companyID = strings.TrimSpace(value)
				}
			}
			// Keep the caller's enabled set only when not forcing a target company;
			// otherwise enabledCompanyIds would override activeCompanyId in ORM scope.
			if !explicitCompany {
				if value, ok := meta["enabledCompanyIds"]; ok {
					if ids := stringSliceFromAny(value); len(ids) > 0 {
						baseCtx["enabledCompanyIds"] = ids
					}
				}
			}
			if value, ok := meta["allowedCompanyIds"]; ok {
				if ids := stringSliceFromAny(value); len(ids) > 0 {
					identitySnap["allowedCompanyIds"] = ids
				}
			}
		}
	}

	companyID = strings.TrimSpace(companyID)
	if companyID != "" {
		baseCtx["activeCompanyId"] = companyID
		if explicitCompany {
			baseCtx["enabledCompanyIds"] = []string{companyID}
		} else if _, ok := baseCtx["enabledCompanyIds"]; !ok {
			baseCtx["enabledCompanyIds"] = []string{companyID}
		}
	}

	out := map[string]any{
		"ctx":      baseCtx,
		"identity": identitySnap,
		// kind is not grpc/grpc-web so isTopLevelGrpcCall stays false for hub ORM
		// calls; depth 0 still allows RecordRule evaluation under the user identity.
		"req": map[string]any{
			"kind":  "hub",
			"depth": 0,
		},
	}
	return out
}

func stringSliceFromAny(value any) []string {
	out := []string{}
	switch typed := value.(type) {
	case []string:
		for _, item := range typed {
			item = strings.TrimSpace(item)
			if item != "" {
				out = append(out, item)
			}
		}
	case []any:
		for _, item := range typed {
			if str, ok := item.(string); ok {
				str = strings.TrimSpace(str)
				if str != "" {
					out = append(out, str)
				}
			}
		}
	}
	return out
}
