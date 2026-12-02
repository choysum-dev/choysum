// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

// Package ormupsert shares Create / UpdateById / Search helpers for import writers.
package ormupsert

import (
	"context"
	"fmt"
	"strings"

	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
)

// Create inserts one row and returns the new Id.
func Create(ctx context.Context, caller importcaller.Caller, model string, vals map[string]any) (string, error) {
	if caller == nil {
		return "", fmt.Errorf("ormupsert: caller is required")
	}
	model = strings.TrimSpace(model)
	if model == "" {
		return "", fmt.Errorf("ormupsert: model is required")
	}
	created, err := caller.Call(ctx, importcaller.CallRequest{
		Model:  model,
		Method: "Create",
		Args:   []any{vals, []string{"Id"}},
	})
	if err != nil {
		return "", err
	}
	id, ok := RecordID(created)
	if !ok || id == "" {
		return "", fmt.Errorf("ormupsert: Create did not return Id for %s", model)
	}
	return id, nil
}

// CreateMany inserts multiple rows and returns new Ids in the same order as vals.
func CreateMany(ctx context.Context, caller importcaller.Caller, model string, vals []map[string]any) ([]string, error) {
	if caller == nil {
		return nil, fmt.Errorf("ormupsert: caller is required")
	}
	model = strings.TrimSpace(model)
	if model == "" {
		return nil, fmt.Errorf("ormupsert: model is required")
	}
	if len(vals) == 0 {
		return nil, nil
	}
	created, err := caller.Call(ctx, importcaller.CallRequest{
		Model:  model,
		Method: "CreateMany",
		Args:   []any{vals, []string{"Id"}},
	})
	if err != nil {
		return nil, err
	}
	ids, err := RecordIDs(created, len(vals))
	if err != nil {
		return nil, fmt.Errorf("ormupsert: CreateMany for %s: %w", model, err)
	}
	return ids, nil
}

// UpdateById updates one row by Id.
func UpdateById(ctx context.Context, caller importcaller.Caller, model, id string, vals map[string]any) error {
	if caller == nil {
		return fmt.Errorf("ormupsert: caller is required")
	}
	model = strings.TrimSpace(model)
	id = strings.TrimSpace(id)
	if model == "" || id == "" {
		return fmt.Errorf("ormupsert: model and id are required")
	}
	_, err := caller.Call(ctx, importcaller.CallRequest{
		Model:  model,
		Method: "UpdateById",
		Args:   []any{id, vals, []string{"Id"}},
	})
	return err
}

// ExistsByID reports whether a row with Id exists.
func ExistsByID(ctx context.Context, caller importcaller.Caller, model, id string) (bool, error) {
	id = strings.TrimSpace(id)
	if id == "" {
		return false, nil
	}
	found, err := SearchID(ctx, caller, model, map[string]any{
		"And": []any{[]any{"Id", "=", id}},
	})
	if err != nil {
		return false, err
	}
	return found != "", nil
}

// SearchID runs Search with fields=[Id] limit=1 and returns the first Id.
func SearchID(ctx context.Context, caller importcaller.Caller, model string, domain map[string]any) (string, error) {
	if caller == nil {
		return "", fmt.Errorf("ormupsert: caller is required")
	}
	model = strings.TrimSpace(model)
	if model == "" {
		return "", fmt.Errorf("ormupsert: model is required")
	}
	result, err := caller.Call(ctx, importcaller.CallRequest{
		Model:  model,
		Method: "Search",
		Args: []any{
			domain,
			map[string]any{"fields": []string{"Id"}, "limit": 1},
		},
	})
	if err != nil {
		return "", err
	}
	id, _ := RecordID(result)
	return id, nil
}

// RecordID extracts Id from a Create/Search ORM result envelope.
func RecordID(result any) (string, bool) {
	switch v := result.(type) {
	case map[string]any:
		if id, ok := stringID(v["Id"]); ok {
			return id, true
		}
		if id, ok := stringID(v["id"]); ok {
			return id, true
		}
		// Search often returns { records: [ { Id } ] } or a bare array.
		if records, ok := v["records"].([]any); ok && len(records) > 0 {
			return RecordID(records[0])
		}
		if records, ok := v["Records"].([]any); ok && len(records) > 0 {
			return RecordID(records[0])
		}
	case []any:
		if len(v) == 0 {
			return "", false
		}
		return RecordID(v[0])
	}
	return "", false
}

// RecordIDs extracts wantLen Ids from a CreateMany result in result order.
func RecordIDs(result any, wantLen int) ([]string, error) {
	if wantLen <= 0 {
		return nil, nil
	}
	rows := recordRows(result)
	if len(rows) != wantLen {
		return nil, fmt.Errorf("got %d rows, want %d", len(rows), wantLen)
	}
	ids := make([]string, 0, wantLen)
	for i, row := range rows {
		id, ok := RecordID(row)
		if !ok || id == "" {
			return nil, fmt.Errorf("row %d missing Id", i)
		}
		ids = append(ids, id)
	}
	return ids, nil
}

func recordRows(result any) []any {
	switch v := result.(type) {
	case []any:
		return v
	case map[string]any:
		if records, ok := v["records"].([]any); ok {
			return records
		}
		if records, ok := v["Records"].([]any); ok {
			return records
		}
		// Single-row map — treat as one element for Create compatibility.
		if _, ok := stringID(v["Id"]); ok {
			return []any{v}
		}
		if _, ok := stringID(v["id"]); ok {
			return []any{v}
		}
	}
	return nil
}

func stringID(v any) (string, bool) {
	switch t := v.(type) {
	case string:
		t = strings.TrimSpace(t)
		return t, t != ""
	default:
		return "", false
	}
}
