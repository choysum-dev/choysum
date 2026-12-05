// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

import (
	"context"
	"fmt"
	"strings"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	importwriter "github.com/choysum-dev/choysum/internal/import/writer/record"
	exportpkg "github.com/choysum-dev/choysum/pkg/export"
)

// ExternalIDPath aliases the shared reserved path used by Import CSV / mapping.
const ExternalIDPath = importwriter.ExternalIDPath

// prependExternalIDPath ensures ExternalId is the first header for import-compatible export.
func prependExternalIDPath(fields []string) []string {
	out := make([]string, 0, len(fields)+1)
	out = append(out, ExternalIDPath)
	for _, f := range fields {
		path := strings.TrimSpace(f)
		if path == "" || path == ExternalIDPath {
			continue
		}
		out = append(out, path)
	}
	return out
}

// searchFieldsForExport drops reserved ExternalId (filled via dial), rewrites
// {Rel}/ExternalId → {Rel}/Id for Search, and ensures root Id is loaded when
// import-compatible so EnsureImportExternalId can key off the row.
func searchFieldsForExport(fields []string, importCompatible bool) []string {
	out := make([]string, 0, len(fields)+1)
	seen := map[string]bool{}
	hasID := false
	push := func(path string) {
		if path == "" || seen[path] {
			return
		}
		seen[path] = true
		if path == "Id" {
			hasID = true
		}
		out = append(out, path)
	}
	for _, f := range fields {
		path := strings.TrimSpace(f)
		if path == "" || path == ExternalIDPath {
			continue
		}
		if rel, ok := strings.CutSuffix(path, "/"+ExternalIDPath); ok {
			push(rel + "/Id")
			continue
		}
		push(path)
	}
	if importCompatible && !hasID {
		push("Id")
	}
	return out
}

func ensureExportExternalID(ctx context.Context, caller importcaller.Caller, model, resID string) (string, error) {
	resID = strings.TrimSpace(resID)
	model = strings.TrimSpace(model)
	if resID == "" {
		return "", exportpkg.Errorf(exportpkg.CodeInvalidSpec, "record id is required for ExternalId")
	}
	if caller == nil {
		return "", exportpkg.Errorf(exportpkg.CodeInvalidSpec, "import caller is required for ExternalId")
	}
	raw, err := caller.Call(ctx, importcaller.CallRequest{
		Model:  "meta.MetaModelData",
		Method: "EnsureImportExternalId",
		Args: []any{
			map[string]any{
				"Model": model,
				"ResId": resID,
			},
		},
	})
	if err != nil {
		return "", exportpkg.ErrorfWrap(exportpkg.CodeInvalidSpec, "ensure ExternalId failed", err)
	}
	switch v := raw.(type) {
	case string:
		if s := strings.TrimSpace(v); s != "" {
			return s, nil
		}
	case map[string]any:
		if s := strings.TrimSpace(fmt.Sprint(v["ExternalId"])); s != "" && s != "<nil>" {
			return s, nil
		}
	}
	return "", exportpkg.Errorf(exportpkg.CodeInvalidSpec, "ensure ExternalId returned empty key")
}

// fillRelatedExternalIDCells writes {Rel}/ExternalId values onto nested relation maps.
func fillRelatedExternalIDCells(
	ctx context.Context,
	caller importcaller.Caller,
	records []map[string]any,
	fields []string,
	relationModelByRel map[string]string,
) error {
	for _, field := range fields {
		rel, ok := strings.CutSuffix(strings.TrimSpace(field), "/"+ExternalIDPath)
		if !ok || rel == "" || strings.Contains(rel, "/") {
			continue
		}
		targetModel := strings.TrimSpace(relationModelByRel[rel])
		if targetModel == "" {
			return exportpkg.Errorf(exportpkg.CodeInvalidSpec, fmt.Sprintf("unknown relation model for %s", field))
		}
		for i, rec := range records {
			if rec == nil {
				continue
			}
			relID := strings.TrimSpace(formatCell(rec, rel+"/Id"))
			if relID == "" {
				// Empty FK: leave ExternalId blank.
				continue
			}
			ext, err := ensureExportExternalID(ctx, caller, targetModel, relID)
			if err != nil {
				return exportpkg.ErrorfWrap(exportpkg.CodeInvalidSpec, fmt.Sprintf("row %d %s", i, field), err)
			}
			setNestedScalar(rec, rel, ExternalIDPath, ext)
		}
	}
	return nil
}

func setNestedScalar(rec map[string]any, rel, leaf, value string) {
	raw, ok := rec[rel]
	if !ok || raw == nil {
		rec[rel] = map[string]any{leaf: value}
		return
	}
	switch m := raw.(type) {
	case map[string]any:
		m[leaf] = value
		rec[rel] = m
	default:
		rec[rel] = map[string]any{"Id": raw, leaf: value}
	}
}
