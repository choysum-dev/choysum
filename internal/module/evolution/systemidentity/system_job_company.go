// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package systemidentity

import (
	"context"
	"strings"

	"github.com/choysum-dev/choysum/pkg/scope"
	xfmt "golang.org/x/exp/errors/fmt"
)

const baseCompanyTable = "base_company"

// ListActiveCompanyIDs returns active, non-deleted company ids for system jobs.
// A missing company table yields an empty list. A missing session is an error
// so the caller can distinguish lookup failure from an empty company set.
func ListActiveCompanyIDs(ctx context.Context, runtimeScope scope.Scope) ([]string, error) {
	session := sessionForSystemJob(ctx, runtimeScope)
	if session == nil || session.DB == nil {
		return nil, xfmt.Errorf("list active companies for system job: no session available")
	}
	if !session.Migrator().HasTable(baseCompanyTable) {
		return nil, nil
	}
	q := session.Table(baseCompanyTable).Select("id")
	if session.Migrator().HasColumn(baseCompanyTable, "deleted_at") {
		q = q.Where("deleted_at IS NULL")
	}
	if session.Migrator().HasColumn(baseCompanyTable, "is_active") {
		q = q.Where("is_active = ?", true)
	}
	var companyIDs []string
	if err := q.Pluck("id", &companyIDs).Error; err != nil {
		return nil, xfmt.Errorf("list active companies for system job: %w", err)
	}
	return uniqueCompanyIDs(companyIDs), nil
}

// StampSystemJobCompanyContext writes the company working set for a system job.
// homeCompanyID becomes activeCompanyId when it is in companyIDs; otherwise the
// first listed company is used. Empty companyIDs leaves jsCtx unchanged.
func StampSystemJobCompanyContext(jsCtx map[string]any, companyIDs []string, homeCompanyID string) {
	if jsCtx == nil {
		return
	}
	ids := uniqueCompanyIDs(companyIDs)
	if len(ids) == 0 {
		return
	}
	ctxMap, _ := jsCtx["ctx"].(map[string]any)
	if ctxMap == nil {
		ctxMap = map[string]any{}
		jsCtx["ctx"] = ctxMap
	}
	active := strings.TrimSpace(homeCompanyID)
	if active == "" || !containsCompanyID(ids, active) {
		active = ids[0]
	}
	ctxMap["activeCompanyId"] = active
	ctxMap["enabledCompanyIds"] = append([]string(nil), ids...)
}

func sessionForSystemJob(ctx context.Context, runtimeScope scope.Scope) *scope.Session {
	if runtimeScope != nil {
		if session := runtimeScope.Session(); session != nil {
			return session
		}
	}
	if ctx != nil {
		if session, ok := scope.SessionFromContext(ctx); ok {
			return session
		}
	}
	return nil
}

func uniqueCompanyIDs(ids []string) []string {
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
	want = strings.TrimSpace(want)
	if want == "" {
		return false
	}
	for _, id := range ids {
		if id == want {
			return true
		}
	}
	return false
}
