// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package term

import (
	"context"
	"fmt"
	"strings"

	i18nimport "github.com/choysum-dev/choysum/internal/i18n/import"
	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
)

// importPackagedViaORM calls TranslationTerm.ImportPackaged once for the PO body.
// The TS method forwards to $choysum.i18n.upsertPackagedTerms (Go CreateInBatches).
func importPackagedViaORM(
	ctx context.Context,
	caller importcaller.Caller,
	application, module, lang string,
	poText []byte,
) (*i18nimport.ImportStats, error) {
	application = strings.TrimSpace(application)
	module = strings.TrimSpace(module)
	lang = strings.TrimSpace(lang)
	stats := &i18nimport.ImportStats{Lang: lang}
	if application == "" || module == "" || lang == "" {
		return stats, nil
	}
	if caller == nil {
		return stats, fmt.Errorf("term import packaged: caller is required")
	}

	model := application + ".TranslationTerm"
	result, err := caller.Call(ctx, importcaller.CallRequest{
		Model:  model,
		Method: "ImportPackaged",
		Args: []any{
			map[string]any{
				"module": module,
				"lang":   lang,
				"poText": string(poText),
			},
		},
	})
	if err != nil {
		return stats, err
	}
	return importStatsFromPackagedResult(result, lang), nil
}

func importStatsFromPackagedResult(result any, lang string) *i18nimport.ImportStats {
	stats := &i18nimport.ImportStats{Lang: lang}
	m, ok := result.(map[string]any)
	if !ok || m == nil {
		return stats
	}
	stats.Upserted = intFromAny(m["upserted"])
	stats.SkippedOverride = intFromAny(m["skippedOverride"])
	stats.RejectedNoCtxt = intFromAny(m["rejectedNoCtxt"])
	stats.SkippedObsolete = intFromAny(m["skippedObsolete"])
	stats.PurgedRetired = intFromAny(m["purgedRetired"])
	if s, ok := m["lang"].(string); ok && strings.TrimSpace(s) != "" {
		stats.Lang = strings.TrimSpace(s)
	}
	return stats
}

func intFromAny(v any) int {
	switch n := v.(type) {
	case int:
		return n
	case int32:
		return int(n)
	case int64:
		return int(n)
	case float64:
		return int(n)
	case float32:
		return int(n)
	default:
		return 0
	}
}
