// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"encoding/json"
	"strings"

	"github.com/choysum-dev/choysum/pkg/scope"
)

const authUserTable = "auth_user"

// LookupUserCompanyScope returns the scheduler user's active and enabled companies.
// Missing session, table, or user yields empty values.
func LookupUserCompanyScope(runtimeScope scope.Scope, userID string) (active string, enabled []string) {
	snap := LookupUserIdentitySnapshot(runtimeScope, userID)
	return snap.ActiveCompanyID, append([]string(nil), snap.EnabledCompanyIDs...)
}

// AttachUserCompanyMetadata copies company scope onto job-token metadata when present.
func AttachUserCompanyMetadata(runtimeScope scope.Scope, userID string, metadata map[string]interface{}) {
	_ = AttachUserIdentityMetadata(runtimeScope, userID, metadata)
}

func parseCompanyIDs(raw []byte) []string {
	raw = bytesTrimSpace(raw)
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	var ids []string
	if err := json.Unmarshal(raw, &ids); err != nil {
		var anyIDs []any
		if err := json.Unmarshal(raw, &anyIDs); err != nil {
			return nil
		}
		ids = make([]string, 0, len(anyIDs))
		for _, item := range anyIDs {
			if s, ok := item.(string); ok {
				ids = append(ids, s)
			}
		}
	}
	out := make([]string, 0, len(ids))
	seen := map[string]struct{}{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id == "" {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}
	return out
}

func containsCompanyID(ids []string, want string) bool {
	for _, id := range ids {
		if id == want {
			return true
		}
	}
	return false
}

func bytesTrimSpace(raw []byte) []byte {
	return []byte(strings.TrimSpace(string(raw)))
}
