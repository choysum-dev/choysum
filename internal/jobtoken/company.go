// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package jobtoken

import (
	"encoding/json"
	"strings"

	"github.com/choysum-dev/choysum/pkg/scope"
)

const authUserTable = "auth_user"

type userCompanyRow struct {
	CompanyID         string `gorm:"column:company_id"`
	ActiveCompanyID   string `gorm:"column:active_company_id"`
	EnabledCompanyIDs []byte `gorm:"column:enabled_company_ids"`
}

// LookupUserCompanyScope returns the scheduler user's active and enabled companies.
// Missing session, table, or user yields empty values.
func LookupUserCompanyScope(runtimeScope scope.Scope, userID string) (active string, enabled []string) {
	userID = strings.TrimSpace(userID)
	if runtimeScope == nil || userID == "" {
		return "", nil
	}
	session, ok := scope.SessionForScope(runtimeScope.Context(), runtimeScope)
	if !ok || session == nil || session.DB == nil {
		return "", nil
	}
	if !session.Migrator().HasTable(authUserTable) {
		return "", nil
	}

	var row userCompanyRow
	if err := session.Table(authUserTable).
		Select("company_id", "active_company_id", "enabled_company_ids").
		Where("id = ?", userID).
		Take(&row).Error; err != nil {
		return "", nil
	}

	active = strings.TrimSpace(row.ActiveCompanyID)
	if active == "" {
		active = strings.TrimSpace(row.CompanyID)
	}
	enabled = parseCompanyIDs(row.EnabledCompanyIDs)
	if active != "" && !containsCompanyID(enabled, active) {
		enabled = append([]string{active}, enabled...)
	}
	if active == "" && len(enabled) > 0 {
		active = enabled[0]
	}
	return active, enabled
}

// AttachUserCompanyMetadata copies company scope onto job-token metadata when present.
func AttachUserCompanyMetadata(runtimeScope scope.Scope, userID string, metadata map[string]interface{}) {
	if metadata == nil {
		return
	}
	active, enabled := LookupUserCompanyScope(runtimeScope, userID)
	if active == "" {
		return
	}
	metadata["activeCompanyId"] = active
	if len(enabled) > 0 {
		metadata["enabledCompanyIds"] = append([]string(nil), enabled...)
		metadata["allowedCompanyIds"] = append([]string(nil), enabled...)
	}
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
