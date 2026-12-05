// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

import (
	"context"
	"fmt"
	"strings"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	recordplan "github.com/choysum-dev/choysum/internal/import/plan/record"
	importpkg "github.com/choysum-dev/choysum/pkg/import"
	"gorm.io/gorm"
)

// ResolveM2O resolves a Many2One CSV field path such as DefaultCurrencyId/Code via ORM Search.
// The comodel comes from meta.Field.RelationModel on unit.Model; lookup fields are validated
// against the target model's field metadata (Id is always allowed).
func ResolveM2O(ctx context.Context, db *gorm.DB, modelCaller importcaller.Caller, unit recordplan.Unit, fieldPath, raw string) (string, error) {
	parts := strings.Split(fieldPath, "/")
	if len(parts) != 2 {
		return "", rowError(unit, fieldPath, importpkg.CodeInvalidFormat, "invalid M2O field path")
	}
	fieldName := strings.TrimSpace(parts[0])
	lookupField := strings.TrimSpace(parts[1])
	if fieldName == "" || lookupField == "" {
		return "", rowError(unit, fieldPath, importpkg.CodeInvalidFormat, "invalid M2O field path")
	}
	// Reject lowercase "id": database PK uses Id; ExternalId is the reserved external key (S6).
	if lookupField == "id" {
		return "", rowError(unit, fieldPath, importpkg.CodeInvalidFormat, "use Id for database id or ExternalId for external id")
	}

	srcModel, err := LookupModel(db, unit.Model)
	if err != nil {
		return "", rowError(unit, fieldPath, importpkg.CodeModelNotFound, fmt.Sprintf("model %s not found", unit.Model))
	}
	srcField, err := LookupField(db, srcModel, fieldName)
	if err != nil {
		return "", rowError(unit, fieldPath, importpkg.CodeInvalidFormat, fmt.Sprintf("unknown field %s", fieldName))
	}
	if !fieldIsManyToOne(srcField) {
		return "", rowError(unit, fieldPath, importpkg.CodeInvalidFormat, fmt.Sprintf("field %s is not ManyToOne", fieldName))
	}
	targetModel, err := fieldRelationTarget(srcField)
	if err != nil {
		return "", rowError(unit, fieldPath, importpkg.CodeInvalidFormat, err.Error())
	}

	if lookupField == ExternalIDPath {
		return resolveM2OByExternalID(ctx, modelCaller, unit, fieldPath, targetModel, raw)
	}

	if lookupField != "Id" {
		targetMeta, err := LookupModel(db, targetModel)
		if err != nil {
			return "", rowError(unit, fieldPath, importpkg.CodeModelNotFound, fmt.Sprintf("related model %s not found", targetModel))
		}
		if _, err := LookupField(db, targetMeta, lookupField); err != nil {
			return "", rowError(unit, fieldPath, importpkg.CodeInvalidFormat,
				fmt.Sprintf("lookup field %s not found on %s", lookupField, targetModel))
		}
	}

	// limit 2: detect ambiguous matches instead of silently taking the first row.
	result, err := modelCaller.Call(ctx, importcaller.CallRequest{
		Model:  targetModel,
		Method: "Search",
		Args: []any{
			map[string]any{"And": []any{[]any{lookupField, "=", raw}}},
			map[string]any{"fields": []string{"Id"}, "limit": 2},
		},
	})
	if err != nil {
		return "", mapORMError(unit, fieldPath, err)
	}
	ids := recordIDsFromSearch(result)
	if len(ids) == 0 {
		return "", rowError(unit, fieldPath, importpkg.CodeExternalIDNotFound, fmt.Sprintf("related record not found for %s=%q", lookupField, raw))
	}
	if len(ids) > 1 {
		return "", rowError(unit, fieldPath, importpkg.CodeConstraint, fmt.Sprintf("ambiguous related record for %s=%q", lookupField, raw))
	}
	return ids[0], nil
}

// resolveM2OByExternalID maps {Rel}/ExternalId cell values through MetaModelData (dial/RPC).
func resolveM2OByExternalID(
	ctx context.Context,
	modelCaller importcaller.Caller,
	unit recordplan.Unit,
	fieldPath, targetModel, raw string,
) (string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return "", rowError(unit, fieldPath, importpkg.CodeInvalidFormat, "ExternalId value is required")
	}
	key, err := ParseMetaModelDataKey(raw)
	if err != nil {
		return "", rowError(unit, fieldPath, importpkg.CodeInvalidFormat, err.Error())
	}

	// External ids are unique on (Module, Name). Application and ModelName are
	// not part of that key; they are read back and checked against targetModel
	// so a hit that points at a different comodel is rejected.
	result, err := modelCaller.Call(ctx, importcaller.CallRequest{
		Model:  "meta.MetaModelData",
		Method: "Search",
		Args: []any{
			map[string]any{"And": []any{
				[]any{"Module", "=", key.Module},
				[]any{"Name", "=", key.Name},
			}},
			map[string]any{"fields": []string{"ResId", "Application", "ModelName"}, "limit": 2},
		},
	})
	if err != nil {
		return "", mapORMError(unit, fieldPath, err)
	}
	rows := searchMaps(result)
	if len(rows) == 0 {
		return "", rowError(unit, fieldPath, importpkg.CodeExternalIDNotFound, fmt.Sprintf("external id %q not found", raw))
	}
	if len(rows) > 1 {
		return "", rowError(unit, fieldPath, importpkg.CodeConstraint, fmt.Sprintf("ambiguous external id %q", raw))
	}
	row := rows[0]
	app := strings.TrimSpace(fmt.Sprint(row["Application"]))
	modelName := strings.TrimSpace(fmt.Sprint(row["ModelName"]))
	if app == "" || app == "<nil>" || modelName == "" || modelName == "<nil>" {
		return "", rowError(unit, fieldPath, importpkg.CodeExternalIDNotFound,
			fmt.Sprintf("external id %q has no Application/ModelName", raw))
	}
	mappedModel := app + "." + modelName
	if mappedModel != targetModel {
		return "", rowError(unit, fieldPath, importpkg.CodeInvalidFormat,
			fmt.Sprintf("external id %q targets %s, want %s", raw, mappedModel, targetModel))
	}
	resID := strings.TrimSpace(fmt.Sprint(row["ResId"]))
	if resID == "" || resID == "<nil>" {
		return "", rowError(unit, fieldPath, importpkg.CodeExternalIDNotFound, fmt.Sprintf("external id %q has empty ResId", raw))
	}
	return resID, nil
}

func searchMaps(result any) []map[string]any {
	switch v := result.(type) {
	case []any:
		out := make([]map[string]any, 0, len(v))
		for _, item := range v {
			if m, ok := item.(map[string]any); ok {
				out = append(out, m)
			}
		}
		return out
	case []map[string]any:
		return v
	default:
		return nil
	}
}

func recordIDsFromSearch(result any) []string {
	var rows []any
	switch v := result.(type) {
	case []any:
		rows = v
	case []map[string]any:
		rows = make([]any, len(v))
		for i := range v {
			rows[i] = v[i]
		}
	default:
		return nil
	}
	out := make([]string, 0, len(rows))
	for _, row := range rows {
		id, ok := recordIDFromResult(row)
		if ok && id != "" {
			out = append(out, id)
		}
	}
	return out
}
