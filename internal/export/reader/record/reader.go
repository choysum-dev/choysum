// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

import (
	"context"
	"fmt"
	"strings"

	exportplan "github.com/choysum-dev/choysum/internal/export/plan"
	"github.com/choysum-dev/choysum/internal/export/registry"
	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	importwriter "github.com/choysum-dev/choysum/internal/import/writer/record"
	exportpkg "github.com/choysum-dev/choysum/pkg/export"
	"github.com/choysum-dev/choysum/pkg/scope"
)

// Reader exports record-profile units through ORM Search (no raw SQL).
type Reader struct{}

// Read implements registry.Reader.
func (Reader) Read(ctx context.Context, runtimeScope scope.Scope, p exportplan.Plan) (registry.Result, error) {
	fields, err := exportplan.ResolveExportFields(p)
	if err != nil {
		return registry.Result{}, err
	}
	if p.ImportCompatible {
		fields = prependExternalIDPath(fields)
	}

	if p.Mode == exportpkg.ModeTemplate {
		return registry.Result{Headers: fields}, nil
	}

	caller, ok := importcaller.CallerFromContext(ctx)
	if !ok {
		return registry.Result{}, exportpkg.Errorf(exportpkg.CodeInvalidSpec, "ORM caller is required for record export")
	}

	cond, err := exportplan.SearchCondition(p)
	if err != nil {
		return registry.Result{}, err
	}

	searchFields := searchFieldsForExport(fields, p.ImportCompatible)
	opts := map[string]any{"fields": searchSelectionFields(searchFields)}
	if p.Limit > 0 {
		opts["limit"] = p.Limit
	}
	if p.Offset > 0 {
		opts["offset"] = p.Offset
	}

	raw, err := caller.Call(ctx, importcaller.CallRequest{
		Model:  p.Model,
		Method: "Search",
		Args:   []any{cond, opts},
	})
	if err != nil {
		return registry.Result{}, exportpkg.ErrorfWrap(exportpkg.CodeInvalidSpec, "record search failed", err)
	}

	records, err := parseSearchRecords(raw)
	if err != nil {
		return registry.Result{}, err
	}

	if p.ImportCompatible {
		if err := fillExternalIDColumn(ctx, caller, p.Model, records); err != nil {
			return registry.Result{}, err
		}
		relModels, relErr := relationModelsForExternalIDFields(ctx, runtimeScope, p.Model, fields)
		if relErr != nil {
			return registry.Result{}, relErr
		}
		if err := fillRelatedExternalIDCells(ctx, caller, records, fields, relModels); err != nil {
			return registry.Result{}, err
		}
	}

	rows := recordRows(records, fields)
	count := len(rows)
	return registry.Result{
		UnitCount: count,
		Headers:   fields,
		Rows:      rows,
		Outcomes: registry.Outcomes{
			Total: count,
			Ok:    count,
		},
	}, nil
}

func fillExternalIDColumn(ctx context.Context, caller importcaller.Caller, model string, records []map[string]any) error {
	for i, rec := range records {
		if rec == nil {
			return exportpkg.Errorf(exportpkg.CodeInvalidSpec, fmt.Sprintf("record at index %d is nil", i))
		}
		resID := strings.TrimSpace(scalarString(rec["Id"]))
		if resID == "" {
			return exportpkg.Errorf(exportpkg.CodeInvalidSpec, fmt.Sprintf("record at index %d missing Id for ExternalId", i))
		}
		ext, err := ensureExportExternalID(ctx, caller, model, resID)
		if err != nil {
			return err
		}
		rec[ExternalIDPath] = ext
	}
	return nil
}

func relationModelsForExternalIDFields(
	ctx context.Context,
	runtimeScope scope.Scope,
	model string,
	fields []string,
) (map[string]string, error) {
	needed := map[string]bool{}
	for _, field := range fields {
		rel, ok := strings.CutSuffix(strings.TrimSpace(field), "/"+ExternalIDPath)
		if ok && rel != "" && !strings.Contains(rel, "/") {
			needed[rel] = true
		}
	}
	if len(needed) == 0 {
		return nil, nil
	}
	session, ok := scope.SessionForScope(ctx, runtimeScope)
	if !ok || session == nil || session.DB == nil {
		return nil, exportpkg.Errorf(exportpkg.CodeInvalidSpec, "database session unavailable for ExternalId relations")
	}
	root, err := importwriter.LookupModel(session.DB, model)
	if err != nil {
		return nil, exportpkg.ErrorfWrap(exportpkg.CodeInvalidSpec, "model lookup failed", err)
	}
	out := make(map[string]string, len(needed))
	for rel := range needed {
		field, err := importwriter.LookupField(session.DB, root, rel)
		if err != nil {
			return nil, exportpkg.Errorf(exportpkg.CodeInvalidSpec, fmt.Sprintf("unknown relation %s", rel))
		}
		if !importwriter.FieldIsManyToOne(field) {
			return nil, exportpkg.Errorf(exportpkg.CodeInvalidSpec, fmt.Sprintf("field %s is not ManyToOne", rel))
		}
		target, err := importwriter.FieldRelationTarget(field)
		if err != nil {
			return nil, exportpkg.ErrorfWrap(exportpkg.CodeInvalidSpec, rel, err)
		}
		out[rel] = target
	}
	return out, nil
}

func parseSearchRecords(raw any) ([]map[string]any, error) {
	if raw == nil {
		return nil, nil
	}
	items, ok := raw.([]any)
	if !ok {
		return nil, exportpkg.Errorf(exportpkg.CodeInvalidSpec, "unexpected search result type")
	}
	out := make([]map[string]any, 0, len(items))
	for i, item := range items {
		rec, ok := item.(map[string]any)
		if !ok {
			return nil, exportpkg.Errorf(exportpkg.CodeInvalidSpec, fmt.Sprintf("unexpected record at index %d", i))
		}
		out = append(out, rec)
	}
	return out, nil
}
