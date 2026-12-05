// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package hub

import (
	"context"
	"fmt"
	"strings"

	"github.com/choysum-dev/choysum/internal/import/proto/importpb"
	recordwriter "github.com/choysum-dev/choysum/internal/import/writer/record"
	importpkg "github.com/choysum-dev/choysum/pkg/import"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"gorm.io/gorm"
)

func describeImportFields(ctx context.Context, runtimeScope scope.Scope, req *importpb.DescribeImportFieldsRequest) (*importpb.DescribeImportFieldsResponse, error) {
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

	model, err := recordwriter.LookupModel(session.DB, modelName)
	if err != nil {
		return nil, status.Errorf(codes.InvalidArgument, "model lookup failed: %v", err)
	}

	// Curated defaults are optional. Models without an approved default set still
	// expose their importable field tree so round-trip CSV headers can auto-map.
	defaults, err := describeDefaultImportFields(modelName)
	if err != nil {
		if impErr, ok := importpkg.AsError(err); ok && impErr.Code == importpkg.CodeModelNotFound {
			defaults = nil
		} else {
			return nil, status.Errorf(codes.Internal, "default import fields: %v", err)
		}
	}

	if parentPath != "" {
		nodes, expandErr := describeImportLookupChildren(session.DB, model, parentPath)
		if expandErr != nil {
			return nil, status.Errorf(codes.InvalidArgument, "parent_path: %v", expandErr)
		}
		return &importpb.DescribeImportFieldsResponse{
			Fields:        nodes,
			DefaultFields: append([]string(nil), defaults...),
		}, nil
	}

	fields, err := listDescribeImportModelFields(session.DB, model)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "list fields: %v", err)
	}

	nodes := make([]*importpb.ImportFieldNode, 0, len(fields))
	for _, field := range fields {
		node, err := importFieldNode(session.DB, field)
		if err != nil || node == nil {
			continue
		}
		nodes = append(nodes, node)
	}

	return &importpb.DescribeImportFieldsResponse{
		Fields:        nodes,
		DefaultFields: append([]string(nil), defaults...),
	}, nil
}

var describeDefaultImportFields = recordwriter.DefaultImportFields

var listDescribeImportModelFields = recordwriter.ListFields

// importFieldNode builds one catalog node. Many2One fields are marked expandable
// without prefilled children; callers load lookup keys via parent_path.
func importFieldNode(db *gorm.DB, field meta.Field) (*importpb.ImportFieldNode, error) {
	if shouldSkipImportField(&field) {
		return nil, nil
	}

	label := recordwriter.FieldLabel(&field)
	node := &importpb.ImportFieldNode{
		Path:  field.Name,
		Label: label,
	}

	if !recordwriter.FieldIsManyToOne(&field) {
		return node, nil
	}

	target, err := recordwriter.FieldRelationTarget(&field)
	if err != nil {
		return node, nil
	}
	if _, err := recordwriter.LookupModel(db, target); err != nil {
		return node, nil
	}
	node.Expandable = true
	return node, nil
}

// describeImportLookupChildren returns one-hop M2O lookup keys for parentPath.
// Import expands only one hop; multi-segment parent_path is rejected.
func describeImportLookupChildren(db *gorm.DB, rootModel *meta.Model, parentPath string) ([]*importpb.ImportFieldNode, error) {
	seg, err := singleImportExpandSegment(parentPath)
	if err != nil {
		return nil, err
	}

	fields, err := listDescribeImportModelFields(db, rootModel)
	if err != nil {
		return nil, err
	}
	var match *meta.Field
	for i := range fields {
		if strings.TrimSpace(fields[i].Name) == seg {
			match = &fields[i]
			break
		}
	}
	if match == nil {
		return nil, fmt.Errorf("unknown field %q", seg)
	}
	if shouldSkipImportField(match) || !recordwriter.FieldIsManyToOne(match) {
		return nil, fmt.Errorf("field %q is not an expandable relation", seg)
	}
	target, err := recordwriter.FieldRelationTarget(match)
	if err != nil {
		return nil, err
	}
	relModel, err := recordwriter.LookupModel(db, target)
	if err != nil {
		return nil, err
	}
	relFields, err := recordwriter.ListFields(db, relModel)
	if err != nil {
		return nil, err
	}

	parentLabel := recordwriter.FieldLabel(match)
	nodes := make([]*importpb.ImportFieldNode, 0, 5)
	for _, relField := range m2oLookupChildFields(relFields) {
		nodes = append(nodes, &importpb.ImportFieldNode{
			Path:  match.Name + "/" + relField.Name,
			Label: fmt.Sprintf("%s / %s", parentLabel, recordwriter.FieldLabel(&relField)),
		})
	}
	// Synthetic External ID lookup (not an ORM field on the comodel).
	nodes = append(nodes, &importpb.ImportFieldNode{
		Path:  match.Name + "/" + recordwriter.ExternalIDPath,
		Label: fmt.Sprintf("%s / External ID", parentLabel),
	})
	return nodes, nil
}

func singleImportExpandSegment(parentPath string) (string, error) {
	parts := strings.Split(parentPath, "/")
	if len(parts) != 1 {
		return "", fmt.Errorf("import expands only one hop")
	}
	seg := strings.TrimSpace(parts[0])
	if seg == "" {
		return "", fmt.Errorf("empty path segment")
	}
	return seg, nil
}

func shouldSkipImportField(field *meta.Field) bool {
	return recordwriter.SkipImportWritable(field)
}

// m2oLookupChildFields picks one-hop lookup keys: BaseModel Id/DisplayName, plus
// Name/Code when present on the comodel (not "global" BaseModel fields).
func m2oLookupChildFields(relFields []meta.Field) []meta.Field {
	byName := make(map[string]meta.Field, len(relFields))
	for _, f := range relFields {
		name := strings.TrimSpace(f.Name)
		if name == "" {
			continue
		}
		byName[name] = f
	}
	out := make([]meta.Field, 0, 4)
	seen := map[string]bool{}
	appendNamed := func(name string, allowReadonly bool) {
		f, ok := byName[name]
		if !ok || seen[name] {
			return
		}
		if recordwriter.SkipUnsupportedRelationOrBlob(&f) {
			return
		}
		if !allowReadonly && f.IsReadonly {
			return
		}
		seen[name] = true
		out = append(out, f)
	}
	// BaseModel-aligned public lookup keys (Id/DisplayName may be readonly/compute).
	appendNamed("Id", true)
	appendNamed("DisplayName", true)
	appendNamed("Name", false)
	appendNamed("Code", false)
	return out
}
