// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package record

import (
	"fmt"
	"strings"

	"github.com/choysum-dev/choysum/pkg/meta"
)

// ExternalIDPath is the reserved CSV / mapping path for MetaModelData external identity.
// It is not an ORM writable field; row-level and {Rel}/ExternalId lookups use this name.
const ExternalIDPath = "ExternalId"

// FieldIsManyToOne reports whether field is ManyToOne or ManyToOneId.
func FieldIsManyToOne(field *meta.Field) bool {
	if field == nil {
		return false
	}
	ft := strings.TrimSpace(field.FieldType)
	return strings.EqualFold(ft, "ManyToOne") ||
		strings.EqualFold(ft, "ManyToOneId") ||
		strings.EqualFold(field.Relation, "ManyToOne")
}

// FieldRelationTarget returns the comodel full name (app.Model) for a M2O field.
func FieldRelationTarget(field *meta.Field) (string, error) {
	if field == nil {
		return "", fmt.Errorf("field is required")
	}
	target := strings.TrimSpace(field.RelationModel)
	if target == "" {
		if spec, err := field.GetResolvedSpec(); err == nil && spec != nil && spec.Structural.Relation != nil {
			if v, ok := spec.Structural.Relation["targetModel"].(string); ok {
				target = strings.TrimSpace(v)
			}
		}
	}
	if target == "" {
		return "", fmt.Errorf("ManyToOne field %s has no RelationModel", field.Name)
	}
	if !strings.Contains(target, ".") {
		return "", fmt.Errorf("ManyToOne target %q must be app.Model", target)
	}
	return target, nil
}

// FieldLabel returns FieldString or falls back to Name.
func FieldLabel(field *meta.Field) string {
	if field == nil {
		return ""
	}
	if label := strings.TrimSpace(field.FieldString); label != "" {
		return label
	}
	return field.Name
}

// SkipUnsupportedRelationOrBlob skips O2M/M2M, binary, json, and empty names.
// Used for Export catalog (still allows Id and readonly).
func SkipUnsupportedRelationOrBlob(field *meta.Field) bool {
	if field == nil {
		return true
	}
	name := strings.TrimSpace(field.Name)
	if name == "" {
		return true
	}
	ft := strings.ToLower(strings.TrimSpace(field.FieldType))
	switch ft {
	case "one2many", "one2manyref", "many2many", "many2manyref", "binary", "json", "jsonb":
		return true
	}
	if strings.EqualFold(strings.TrimSpace(field.Relation), "One2Many") ||
		strings.EqualFold(strings.TrimSpace(field.Relation), "Many2Many") {
		return true
	}
	if field.IsSecret() {
		return true
	}
	return false
}

// SkipImportWritable skips fields that must not appear in the import writable catalog:
// unsupported types, root Id, and readonly fields.
func SkipImportWritable(field *meta.Field) bool {
	if SkipUnsupportedRelationOrBlob(field) {
		return true
	}
	if strings.TrimSpace(field.Name) == "Id" {
		return true
	}
	if field.IsReadonly {
		return true
	}
	return false
}

// Unexported aliases kept for existing writer call sites in this package.
func fieldIsManyToOne(field *meta.Field) bool { return FieldIsManyToOne(field) }

func fieldRelationTarget(field *meta.Field) (string, error) { return FieldRelationTarget(field) }
