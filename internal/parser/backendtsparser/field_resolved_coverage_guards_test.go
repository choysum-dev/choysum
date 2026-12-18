// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendtsparser

import (
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func computeDecorator(field string) *parser.Decorator {
	return &parser.Decorator{
		Name: "Compute",
		Arguments: []*parser.Argument{
			{Type: "StringLiteral", Value: field},
			{Type: "ObjectLiteral", Value: `{"deps":["A","A","","B"],"store":false}`},
		},
	}
}

func TestParseStringSliceAndBehaviorBindingGuards(t *testing.T) {
	t.Parallel()

	if got := parseStringSlice([]any{" a", "", "a", "b"}); len(got) != 2 || got[0] != "a" || got[1] != "b" {
		t.Fatalf("parseStringSlice = %#v", got)
	}
	if parseStringSlice("not-a-slice") != nil {
		t.Fatal("expected nil for non-slice")
	}

	methods := []*parser.MemberMethod{
		{
			Name: "first",
			Decorators: []*parser.Decorator{
				nil,
				computeDecorator("Amount"),
			},
		},
		{
			Name:       "dupCompute",
			Decorators: []*parser.Decorator{computeDecorator("Amount")},
		},
		{
			Name:       "sqlDupA",
			Decorators: []*parser.Decorator{{Name: "SqlCompute", Arguments: []*parser.Argument{{Type: "StringLiteral", Value: "Amount"}}}},
		},
		{
			Name:       "sqlDupB",
			Decorators: []*parser.Decorator{{Name: "SqlCompute", Arguments: []*parser.Argument{{Type: "StringLiteral", Value: "Amount"}}}},
		},
		{
			Name:       "searchDupA",
			Decorators: []*parser.Decorator{{Name: "Search", Arguments: []*parser.Argument{{Type: "StringLiteral", Value: "Label"}}}},
		},
		{
			Name:       "searchDupB",
			Decorators: []*parser.Decorator{{Name: "Search", Arguments: []*parser.Argument{{Type: "StringLiteral", Value: "Label"}}}},
		},
		{
			Name:       "inverseDupA",
			Decorators: []*parser.Decorator{{Name: "Inverse", Arguments: []*parser.Argument{{Type: "StringLiteral", Value: "PartnerId"}}}},
		},
		{
			Name:       "inverseDupB",
			Decorators: []*parser.Decorator{{Name: "Inverse", Arguments: []*parser.Argument{{Type: "StringLiteral", Value: "PartnerId"}}}},
		},
	}
	_, diags, err := collectFieldBehaviorBindings(methods)
	if err != nil {
		t.Fatalf("collectFieldBehaviorBindings: %v", err)
	}
	expectDiag := func(field, code string) {
		t.Helper()
		for _, d := range diags[field] {
			if d.Code == code {
				return
			}
		}
		t.Fatalf("missing %s for field %s in %#v", code, field, diags)
	}
	expectDiag("Amount", "DUPLICATE_COMPUTE")
	expectDiag("Amount", "DUPLICATE_SQL_COMPUTE")
	expectDiag("Label", "DUPLICATE_SEARCH")
	expectDiag("PartnerId", "DUPLICATE_INVERSE")

	_, _, err = collectFieldBehaviorBindings([]*parser.MemberMethod{{
		Name:       "badOpts",
		Decorators: []*parser.Decorator{{Name: "Compute", Arguments: []*parser.Argument{{Type: "StringLiteral", Value: "X"}, {Type: "ObjectLiteral", Value: `{broken`}}}},
	}})
	if err == nil || !strings.Contains(err.Error(), "parse @Compute") {
		t.Fatalf("invalid compute options err=%v", err)
	}

	_, _, err = collectFieldBehaviorBindings([]*parser.MemberMethod{{
		Name:       "emptyDeps",
		Decorators: []*parser.Decorator{{Name: "Compute", Arguments: []*parser.Argument{{Type: "StringLiteral", Value: "X"}, {Type: "ObjectLiteral", Value: `{"deps":[]}`}}}},
	}})
	if err == nil || !strings.Contains(err.Error(), "deps must be a non-empty array") {
		t.Fatalf("empty deps err=%v", err)
	}
}

func TestBuildFieldResolvedSpecCommentsNonColumn(t *testing.T) {
	t.Parallel()
	field := &meta.Field{
		Name: "Comments",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"comments","readonly":true,"copy":false}`,
			}},
		}},
	}
	spec, err := buildFieldResolvedSpec(field, nil, nil, "core", "core.model.MessageThreadModel.fields", nil)
	if err != nil || spec == nil {
		t.Fatalf("comments field: err=%v spec=%v", err, spec)
	}
	if spec.Migration.StorageKind != "virtualRuntime" ||
		spec.Migration.ShouldCreateColumn ||
		spec.Migration.ReasonCode != "COMMENTS_NON_COLUMN" ||
		spec.Migration.ResolvedColumnType != "" {
		t.Fatalf("unexpected comments migration: %+v", spec.Migration)
	}
}

func TestBuildFieldResolvedSpecResidualGuards(t *testing.T) {
	t.Parallel()

	if spec, err := buildFieldResolvedSpec(nil, nil, nil, "demo", "demo.scope", nil); spec != nil || err != nil {
		t.Fatalf("nil field => (%#v, %v)", spec, err)
	}

	legacyColumn := &meta.Field{
		Name: "X",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","column":"legacy"}`,
			}},
		}},
	}
	if _, err := buildFieldResolvedSpec(legacyColumn, nil, nil, "demo", "demo.scope", nil); err == nil || !strings.Contains(err.Error(), "legacy option column") {
		t.Fatalf("legacy column err=%v", err)
	}

	legacySelect := &meta.Field{
		Name: "X",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","select":["A"]}`,
			}},
		}},
	}
	if _, err := buildFieldResolvedSpec(legacySelect, nil, nil, "demo", "demo.scope", nil); err == nil || !strings.Contains(err.Error(), "legacy option select") {
		t.Fatalf("legacy select err=%v", err)
	}

	missingType := &meta.Field{
		Name: "X",
		Decorators: []*meta.Decorator{{
			Name:      "Field",
			Arguments: []*meta.Argument{{Type: "ObjectLiteral", Value: `{"string":"Title"}`}},
		}},
	}
	if _, err := buildFieldResolvedSpec(missingType, nil, nil, "demo", "demo.scope", nil); err == nil || !strings.Contains(err.Error(), "missing required type") {
		t.Fatalf("missing type err=%v", err)
	}

	withNilDecorator := &meta.Field{
		Name: "X",
		Decorators: []*meta.Decorator{
			nil,
			{
				Name:      "Field",
				Arguments: []*meta.Argument{{Type: "ObjectLiteral", Value: `{"type":"varchar","string":"Plain"}`}},
			},
		},
	}
	spec, err := buildFieldResolvedSpec(withNilDecorator, nil, nil, "demo", "demo.scope", nil)
	if err != nil || spec == nil || spec.Structural.String != "Plain" {
		t.Fatalf("nil decorator skip: err=%v spec=%#v", err, spec)
	}

	emptyFieldObject := &meta.Field{
		Name: "BlankOpts",
		Decorators: []*meta.Decorator{{
			Name:      "Field",
			Arguments: []*meta.Argument{{Type: "ObjectLiteral", Value: "   "}},
		}},
	}
	if spec, err := buildFieldResolvedSpec(emptyFieldObject, nil, nil, "demo", "demo.scope", nil); spec != nil || err != nil {
		t.Fatalf("blank object literal should be ignored: spec=%#v err=%v", spec, err)
	}

	invalidFieldJSON := &meta.Field{
		Name: "BadJSON",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","string":`,
			}},
		}},
	}
	if _, err := buildFieldResolvedSpec(invalidFieldJSON, nil, nil, "demo", "demo.scope", nil); err == nil || !strings.Contains(err.Error(), "parse @Field(BadJSON) options") {
		t.Fatalf("invalid field json err=%v", err)
	}

	quotedLiteralField := &meta.Field{
		Name: "QuotedLiteral",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","string":"\"Quoted Title\""}`,
			}},
		}},
	}
	spec, err = buildFieldResolvedSpec(quotedLiteralField, nil, nil, "demo", "demo.scope", nil)
	if err != nil || spec == nil || spec.Structural.String != "Quoted Title" {
		t.Fatalf("quoted JS string label: err=%v spec=%#v", err, spec)
	}

	plainStringField := &meta.Field{
		Name: "Plain",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","string":"1..2"}`,
			}},
		}},
	}
	spec, err = buildFieldResolvedSpec(plainStringField, nil, nil, "demo", "demo.scope", nil)
	if err != nil || spec == nil || spec.Structural.String != "1..2" {
		t.Fatalf("plain string label: err=%v spec=%#v", err, spec)
	}

	uniqueIndexBool := &meta.Field{
		Name: "Flag",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","uniqueIndex":true}`,
			}},
		}},
	}
	spec, err = buildFieldResolvedSpec(uniqueIndexBool, nil, nil, "demo", "demo.scope", nil)
	if err != nil || spec == nil || spec.Structural.StorageHints.UniqueIndexEnabled == nil || !*spec.Structural.StorageHints.UniqueIndexEnabled {
		t.Fatalf("uniqueIndex bool: err=%v spec=%#v", err, spec)
	}

	uniqueIndexName := &meta.Field{
		Name: "Code",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","uniqueIndex":"by_code"}`,
			}},
		}},
	}
	spec, err = buildFieldResolvedSpec(uniqueIndexName, nil, nil, "demo", "demo.scope", nil)
	if err != nil || spec == nil || spec.Structural.StorageHints.UniqueIndex == nil || *spec.Structural.StorageHints.UniqueIndex != "by_code" {
		t.Fatalf("uniqueIndex string: err=%v spec=%#v", err, spec)
	}

	applyResolvedSpecToLegacyField(nil, spec)
	applyResolvedSpecToLegacyField(&meta.Field{Name: "Code"}, nil)
}

func TestEnsureSynthesizedParentPathTitleGuards(t *testing.T) {
	t.Parallel()

	ensureSynthesizedParentPathTitle(nil)
	ensureSynthesizedParentPathTitle(&meta.FieldResolvedSpec{FieldName: "Other"})

	customTitle := &meta.FieldResolvedSpec{
		FieldName:  "ParentPath",
		Structural: meta.FieldStructuralSpec{String: "Custom Title"},
	}
	ensureSynthesizedParentPathTitle(customTitle)
	if customTitle.Structural.StringText != nil {
		t.Fatalf("custom title should skip synthesis: %#v", customTitle.Structural.StringText)
	}

	defaultTitle := &meta.FieldResolvedSpec{
		FieldName:  "ParentPath",
		Structural: meta.FieldStructuralSpec{String: "Parent Path"},
	}
	ensureSynthesizedParentPathTitle(defaultTitle)
	if defaultTitle.Structural.StringText == nil || defaultTitle.Structural.StringText.Module != "core" {
		t.Fatalf("expected core term reference, got %#v", defaultTitle.Structural.StringText)
	}
}

func TestParseFactoryStringOptionGuards(t *testing.T) {
	t.Parallel()

	if got := parseFactoryStringOption("scope: `backtick`", referenceScopePattern); got != "backtick" {
		t.Fatalf("backtick scope = %q", got)
	}
	if got := parseFactoryStringOption(`scope: "unclosed`, referenceScopePattern); got != "" {
		t.Fatalf("broken literal = %q", got)
	}
	if got := parseFactoryStringOption(`scope: 'bad\'`, referenceScopePattern); got != "" {
		t.Fatalf("invalid escape literal = %q", got)
	}
	if got := parseFactoryStringOption("path: `p`", referencePathPattern); got != "p" {
		t.Fatalf("backtick path = %q", got)
	}
}