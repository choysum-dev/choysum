// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package hub

import (
	"context"
	"fmt"
	"strings"

	"github.com/choysum-dev/choysum/internal/export/proto/exportpb"
	importwriter "github.com/choysum-dev/choysum/internal/import/writer/record"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"gorm.io/gorm"
)

func describeFields(ctx context.Context, runtimeScope scope.Scope, req *exportpb.DescribeFieldsRequest) (*exportpb.DescribeFieldsResponse, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "request is required")
	}
	modelName := strings.TrimSpace(req.GetModel())
	if modelName == "" {
		return nil, status.Error(codes.InvalidArgument, "model is required")
	}
	parentPath := strings.TrimSpace(req.GetParentPath())

	session, ok := scope.SessionForScope(ctx, runtimeScope)
	if !ok || session == nil || session.DB == nil {
		return nil, status.Error(codes.Unavailable, "database session unavailable")
	}

	rootModel, err := importwriter.LookupModel(session.DB, modelName)
	if err != nil {
		return nil, status.Errorf(codes.InvalidArgument, "model lookup failed: %v", err)
	}

	pathPrefix := ""
	labelPrefix := ""
	listModel := rootModel
	if parentPath != "" {
		target, parentLabel, resolveErr := resolveExportPathTarget(session.DB, rootModel, parentPath)
		if resolveErr != nil {
			return nil, status.Errorf(codes.InvalidArgument, "parent_path: %v", resolveErr)
		}
		listModel = target
		pathPrefix = parentPath
		labelPrefix = parentLabel
	}

	fields, err := listDescribeModelFields(session.DB, listModel)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "list fields: %v", err)
	}

	nodes := make([]*exportpb.ExportFieldNode, 0, len(fields))
	for _, field := range fields {
		node, nodeErr := exportFieldNode(session.DB, field, pathPrefix, labelPrefix)
		if nodeErr != nil || node == nil {
			continue
		}
		nodes = append(nodes, node)
	}

	// Catalog only. Wizard defaults come from the list-view column registry on the client
	// (same paths as one-click export).
	return &exportpb.DescribeFieldsResponse{
		Fields: nodes,
	}, nil
}

var listDescribeModelFields = importwriter.ListFields

// exportFieldNode builds one catalog node. Many2One fields are marked expandable
// without prefilled children; callers load children via parent_path.
func exportFieldNode(db *gorm.DB, field meta.Field, pathPrefix, labelPrefix string) (*exportpb.ExportFieldNode, error) {
	if shouldSkipExportField(&field) {
		return nil, nil
	}

	name := strings.TrimSpace(field.Name)
	label := fieldLabel(&field)
	path := name
	if pathPrefix != "" {
		path = pathPrefix + "/" + name
		if labelPrefix != "" {
			label = labelPrefix + " / " + label
		}
	}

	node := &exportpb.ExportFieldNode{
		Path:  path,
		Label: label,
	}

	if !importwriterFieldIsManyToOne(&field) {
		return node, nil
	}

	target, err := importwriterFieldRelationTarget(&field)
	if err != nil {
		return node, nil
	}
	if _, err := importwriter.LookupModel(db, target); err != nil {
		return node, nil
	}
	node.Expandable = true
	return node, nil
}

// resolveExportPathTarget walks parentPath M2O segments from rootModel and returns
// the target model plus a " / "-joined label for the path.
func resolveExportPathTarget(db *gorm.DB, rootModel *meta.Model, parentPath string) (*meta.Model, string, error) {
	segments := strings.Split(parentPath, "/")
	current := rootModel
	labelParts := make([]string, 0, len(segments))
	for _, raw := range segments {
		seg := strings.TrimSpace(raw)
		if seg == "" {
			return nil, "", fmt.Errorf("empty path segment")
		}
		fields, err := listDescribeModelFields(db, current)
		if err != nil {
			return nil, "", err
		}
		var match *meta.Field
		for i := range fields {
			if strings.TrimSpace(fields[i].Name) == seg {
				match = &fields[i]
				break
			}
		}
		if match == nil {
			return nil, "", fmt.Errorf("unknown field %q", seg)
		}
		if shouldSkipExportField(match) || !importwriterFieldIsManyToOne(match) {
			return nil, "", fmt.Errorf("field %q is not an expandable relation", seg)
		}
		target, err := importwriterFieldRelationTarget(match)
		if err != nil {
			return nil, "", err
		}
		next, err := importwriter.LookupModel(db, target)
		if err != nil {
			return nil, "", err
		}
		labelParts = append(labelParts, fieldLabel(match))
		current = next
	}
	return current, strings.Join(labelParts, " / "), nil
}

func shouldSkipExportField(field *meta.Field) bool {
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
	return false
}

func fieldLabel(field *meta.Field) string {
	if field == nil {
		return ""
	}
	if label := strings.TrimSpace(field.FieldString); label != "" {
		return label
	}
	return field.Name
}

func importwriterFieldIsManyToOne(field *meta.Field) bool {
	if field == nil {
		return false
	}
	ft := strings.TrimSpace(field.FieldType)
	return ft == "ManyToOne" || ft == "ManyToOneRef" || strings.EqualFold(field.Relation, "ManyToOne")
}

func importwriterFieldRelationTarget(field *meta.Field) (string, error) {
	target := strings.TrimSpace(field.RelationModel)
	if target == "" {
		if spec, err := field.GetResolvedSpec(); err == nil && spec != nil && spec.Structural.Relation != nil {
			if v, ok := spec.Structural.Relation["targetModel"].(string); ok {
				target = strings.TrimSpace(v)
			}
		}
	}
	if target == "" {
		return "", fmt.Errorf("relation target missing")
	}
	if !strings.Contains(target, ".") {
		return "", fmt.Errorf("relation target must be app.Model")
	}
	return target, nil
}
