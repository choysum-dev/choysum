// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendtsparser

import (
	"encoding/json"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/internal/protobuf/objectmessages"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	xfmt "golang.org/x/exp/errors/fmt"
)

var persistFieldResolvedSpec = func(field *meta.Field, spec *meta.FieldResolvedSpec) error {
	return field.SetResolvedSpec(spec)
}

var (
	parseTSFileImports   = func(p *tsFileParser) error { return p.ParseImport(nil) }
	parseTSFileExports   = func(p *tsFileParser) error { return p.ParseExport(nil) }
	parseTSFileClassNode = func(p *tsFileParser) (*parser.Class, error) { return p.ParseClassNode(nil, nil) }
	parseTSFileModel     = func(p *tsFileParser) (*meta.Model, *parser.Class, *parser.PropertyNode, error) {
		return p.parseModel()
	}
)

type tsFileParser struct {
	*parser.TsParser
	runtimeScope      scope.Scope
	ownerModule       string
	semantic          *semanticTypeResolver
	referenceOutput   bool
	referenceScope    string
	translateBindings map[string]parser.TranslateBinding
}

// modelOrderByFieldPattern restricts orderBy.field to identifiers so generated
// webapistore TS can emit field: 'Name' without escaping or quote breakage.
var modelOrderByFieldPattern = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// encodeModelOrderByOption normalizes @Model orderBy (object or array) to JSON
// [{"field":"Name","order":"asc"}]. Empty string means undeclared / invalid.
// Invalid entries (non-object, empty/non-identifier field, order not asc|desc) are dropped.
func encodeModelOrderByOption(raw any) string {
	if raw == nil {
		return ""
	}
	var items []any
	switch v := raw.(type) {
	case map[string]any:
		items = []any{v}
	case []any:
		items = v
	default:
		return ""
	}
	type orderSpec struct {
		Field string `json:"field"`
		Order string `json:"order"`
	}
	out := make([]orderSpec, 0, len(items))
	for _, item := range items {
		m, ok := item.(map[string]any)
		if !ok {
			continue
		}
		field := strings.TrimSpace(fmtString(m["field"]))
		if field == "" || !modelOrderByFieldPattern.MatchString(field) {
			continue
		}
		order := strings.ToLower(strings.TrimSpace(fmtString(m["order"])))
		if order == "" {
			order = "asc"
		}
		if order != "asc" && order != "desc" {
			continue
		}
		out = append(out, orderSpec{Field: field, Order: order})
	}
	if len(out) == 0 {
		return ""
	}
	// orderSpec is always JSON-safe (string field/order); ignore the unused error.
	b, _ := json.Marshal(out)
	return string(b)
}

func fmtString(v any) string {
	if v == nil {
		return ""
	}
	s, ok := v.(string)
	if !ok {
		return ""
	}
	return s
}

var (
	referenceScopePattern    = regexp.MustCompile(`\bscope\s*:\s*("(?:\\.|[^"])*"|'(?:\\.|[^'])*'|` + "`[^`]*`" + `)`)
	referencePathPattern     = regexp.MustCompile(`\bpath\s*:\s*("(?:\\.|[^"])*"|'(?:\\.|[^'])*'|` + "`[^`]*`" + `)`)
	referenceLocationPattern = regexp.MustCompile(`\blocation\s*:\s*("(?:\\.|[^"])*"|'(?:\\.|[^'])*'|` + "`[^`]*`" + `)`)
)

// ensureSynthesizedParentPathTitle attaches the core BaseModel.fields TermReference used by
// runtime MetadataStorage. Plain "Parent Path" in @Field options does not create stringText
// during resolve (owner module would also be wrong); OSearch reads static web store metadata
// only, so codegen must emit module=core stringText or the picker shows the raw prop name.
func ensureSynthesizedParentPathTitle(spec *meta.FieldResolvedSpec) {
	if spec == nil || spec.FieldName != "ParentPath" {
		return
	}
	title := strings.TrimSpace(spec.Structural.String)
	if title == "" {
		title = "Parent Path"
		spec.Structural.String = title
	}
	if spec.Structural.StringText != nil || title != "Parent Path" {
		return
	}
	ref := meta.NewTermReference("core", "core.model.BaseModel.fields", "Parent Path", "literal")
	spec.Structural.StringText = &ref
}

func parseFactoryStringOption(options string, pattern *regexp.Regexp) string {
	match := pattern.FindStringSubmatch(options)
	if len(match) != 2 {
		return ""
	}
	raw := strings.TrimSpace(match[1])
	if strings.HasPrefix(raw, "`") && strings.HasSuffix(raw, "`") {
		return strings.TrimSuffix(strings.TrimPrefix(raw, "`"), "`")
	}
	parsed, err := parser.ParseJSStringLiteral(raw)
	if err != nil {
		return ""
	}
	return parsed
}

func (p *tsFileParser) detectReferenceFactory() {
	// Reuse the shared destructuring parser so aliases and multi-property
	// bindings (e.g. const { _t: t, locale } = createTranslate(...)) work.
	p.translateBindings = parser.ParseTranslateBindings(p.Content)
	for _, binding := range p.translateBindings {
		if !binding.ReferenceOutput {
			continue
		}
		p.referenceOutput = true
		p.referenceScope = binding.DefaultScope
		return
	}
}

func getProtoTypeFromTsType(tsType string) string {
	tsType = strings.TrimSpace(tsType)
	if strings.HasPrefix(tsType, "Promise<") && strings.HasSuffix(tsType, ">") {
		tsType = strings.TrimSpace(tsType[8 : len(tsType)-1])
	}
	if protoName, ok := registeredObjectProtoFromAnnotation(tsType); ok {
		return protoName
	}
	switch tsType {
	case "string":
		return protoTypeString
	case "number":
		return protoTypeDouble
	case "boolean":
		return protoTypeBool
	case "void":
		return protoTypeEmpty
	case "bigint":
		return protoTypeInt64
	case "Date":
		return protoTypeTimestamp
	case "string[]", "Array<string>":
		return protoRepeatedPrefix + protoTypeString
	case "number[]", "Array<number>":
		return protoRepeatedPrefix + protoTypeDouble
	case "boolean[]", "Array<boolean>":
		return protoRepeatedPrefix + protoTypeBool
	case "bigint[]", "Array<bigint>":
		return protoRepeatedPrefix + protoTypeInt64
	default:
		return protoTypeValue
	}
}

// registeredObjectProtoFromAnnotation maps a registered object type annotation
// (optionally array-wrapped, optionally nullish-unioned) to a protobuf type.
// Mixed unions such as FieldRuleSpec | string are not mapped.
func registeredObjectProtoFromAnnotation(tsType string) (string, bool) {
	tsType = strings.TrimSpace(tsType)
	if tsType == "" {
		return "", false
	}

	isArray := false
	inner := tsType
	if strings.HasSuffix(inner, "[]") {
		isArray = true
		inner = strings.TrimSpace(inner[:len(inner)-2])
	} else if strings.HasPrefix(inner, "Array<") && strings.HasSuffix(inner, ">") {
		isArray = true
		inner = strings.TrimSpace(inner[6 : len(inner)-1])
	}

	name := leadingTypeIdentifier(inner)
	if name == "" {
		return "", false
	}
	rest := strings.TrimSpace(inner[len(name):])
	if !isNullishOnlyTypeSuffix(rest) {
		return "", false
	}
	protoName, ok := objectmessages.ProtoNameForTS(name)
	if !ok {
		return "", false
	}
	if isArray {
		return protoRepeatedPrefix + protoName, true
	}
	return protoName, true
}

// isNullishOnlyTypeSuffix reports whether rest is empty or only `| null` /
// `| undefined` constituents (spaces allowed).
func isNullishOnlyTypeSuffix(rest string) bool {
	rest = strings.TrimSpace(rest)
	if rest == "" {
		return true
	}
	for rest != "" {
		if !strings.HasPrefix(rest, "|") {
			return false
		}
		rest = strings.TrimSpace(rest[1:])
		part := leadingTypeIdentifier(rest)
		if part != "null" && part != "undefined" {
			return false
		}
		rest = strings.TrimSpace(rest[len(part):])
	}
	return true
}

// leadingTypeIdentifier returns the leading TypeScript identifier from a type
// annotation (e.g. FieldRuleSpec from "FieldRuleSpec | null").
func leadingTypeIdentifier(tsType string) string {
	tsType = strings.TrimSpace(tsType)
	if tsType == "" {
		return ""
	}
	end := 0
	for end < len(tsType) {
		c := tsType[end]
		if (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c == '_' || c == '$' || (end > 0 && c >= '0' && c <= '9') {
			end++
			continue
		}
		break
	}
	if end == 0 {
		return ""
	}
	return tsType[:end]
}

func (p *tsFileParser) resolveProtobufType(className, methodName, paramName string, isReturn bool, tsAnnotation string) string {
	if p != nil && p.semantic != nil {
		return p.semantic.resolveProtoType(p.Path, p.Content, className, methodName, paramName, isReturn, tsAnnotation)
	}
	return getProtoTypeFromTsType(tsAnnotation)
}

func scanModelDecoratorOptions(class *parser.Class) (parentFieldName string, companyFieldOpt *string, orderByJSON string, softDeleteOpt *bool) {
	for _, d := range class.Decorators {
		if d.Name != "Model" || len(d.Arguments) == 0 {
			continue
		}
		// Find any ObjectLiteral argument, usually the second one.
		for _, arg := range d.Arguments {
			if arg.Type != "ObjectLiteral" || arg.Value == "" {
				continue
			}
			var opts map[string]any
			if err := json.Unmarshal([]byte(arg.Value), &opts); err != nil {
				continue
			}
			if companyFieldOpt == nil {
				if cf, ok := opts["companyField"].(string); ok {
					trimmed := strings.TrimSpace(cf)
					if trimmed != "" {
						v := trimmed
						companyFieldOpt = &v
					}
				}
			}
			if pf, ok := opts["parentField"].(string); ok && pf != "" {
				parentFieldName = pf
				// don't break here; continue scanning to also capture companyField if present
			}
			if orderByJSON == "" {
				if encoded := encodeModelOrderByOption(opts["orderBy"]); encoded != "" {
					orderByJSON = encoded
				}
			}
			if softDeleteOpt == nil {
				if sd, ok := opts["softDelete"].(bool); ok {
					v := sd
					softDeleteOpt = &v
				}
			}
		}
		if parentFieldName != "" && companyFieldOpt != nil && orderByJSON != "" && softDeleteOpt != nil {
			break
		}
	}
	return parentFieldName, companyFieldOpt, orderByJSON, softDeleteOpt
}

func fieldHasDecorator(field *meta.Field, name string) bool {
	if field == nil {
		return false
	}
	for _, decorator := range field.Decorators {
		if decorator != nil && decorator.Name == name {
			return true
		}
	}
	return false
}

// synthesizedParentPathField builds the stored ParentPath column implied by parentField.
func (p *tsFileParser) synthesizedParentPathField() *meta.Field {
	// Equivalent to runtime MetadataStorage ParentPath injection:
	// @Field({ type:'varchar', size:1000, indexed:true, string: _lt('Parent Path', { scope: 'core.model.BaseModel.fields' }) })
	argObj := map[string]any{
		"type":    "varchar",
		"size":    1000,
		"indexed": true,
		"string":  "Parent Path",
	}
	argBytes, _ := json.Marshal(argObj)

	// Fill decorator module metadata so build plugins do not filter it out.
	fieldDecoratorModuleSpec, fieldDecoratorIdent := meta.FieldDecoratorModuleSpec(p.runtimeScope)

	return &meta.Field{
		Name: "ParentPath",
		Decorators: []*meta.Decorator{
			{
				Name:           "Field",
				ModuleSpecPath: fieldDecoratorModuleSpec, // Key: module path.
				ReferenceIdent: fieldDecoratorIdent,      // Key: exported identifier.
				Arguments: []*meta.Argument{
					{
						Type:  "ObjectLiteral",
						Value: string(argBytes),
					},
				},
			},
		},
	}
}

func (p *tsFileParser) applyResolvedSpecsToModelFields(model *meta.Model, class *parser.Class) error {
	if model == nil || class == nil {
		return nil
	}
	behaviorBindings, behaviorDiagnostics, err := collectFieldBehaviorBindings(class.MemberMethods)
	if err != nil {
		return xfmt.Errorf("failed to collect field behavior decorators: %w", err)
	}
	fieldNames := make(map[string]struct{}, len(model.Fields))
	for _, field := range model.Fields {
		if field == nil {
			continue
		}
		fieldNames[field.Name] = struct{}{}
	}
	for bindingField := range behaviorBindings {
		if _, ok := fieldNames[bindingField]; ok {
			continue
		}
		return xfmt.Errorf("orphan behavior decorator binding for unknown field: %s", bindingField)
	}
	for _, field := range model.Fields {
		if field == nil {
			continue
		}
		binding := behaviorBindings[field.Name]
		diagnostics := behaviorDiagnostics[field.Name]
		resolvedSpec, err := buildFieldResolvedSpec(field, binding, diagnostics, p.ownerModule, p.referenceScope, p.translateBindings)
		if err != nil {
			return xfmt.Errorf("failed to resolve field %s: %w", field.Name, err)
		}
		if resolvedSpec == nil {
			continue
		}
		ensureSynthesizedParentPathTitle(resolvedSpec)
		if err := persistFieldResolvedSpec(field, resolvedSpec); err != nil {
			return xfmt.Errorf("failed to persist resolved field %s spec: %w", field.Name, err)
		}
		applyResolvedSpecToLegacyField(field, resolvedSpec)
	}
	return nil
}

func (p *tsFileParser) parseModel() (*meta.Model, *parser.Class, *parser.PropertyNode, error) {
	class, err := parseTSFileClassNode(p)
	if err != nil {
		return nil, nil, nil, xfmt.Errorf("failed to parse class: %w", err)
	}

	if class == nil {
		return nil, nil, nil, nil
	}

	model := &meta.Model{
		ClassName: class.Name,
		Name:      class.Name,
		Abstract:  class.Abstract,
		Path:      p.Path,
	}

	if len(class.Decorators) > 0 {
		model.Decorators = make([]*meta.Decorator, 0)
		for _, d := range class.Decorators {
			decorator := &meta.Decorator{
				Name:           d.Name,
				ModuleSpecPath: d.ModuleSpecPath,
				ReferenceIdent: d.ReferenceIdent,
			}
			if len(d.Arguments) > 0 {
				decorator.Arguments = make([]*meta.Argument, 0)
				for _, arg := range d.Arguments {
					choysumArgument := &meta.Argument{
						Type:           arg.Type,
						Value:          arg.Value,
						ReferenceIdent: arg.ReferenceIdent,
						ModuleSpecPath: arg.ModuleSpecPath,
					}
					decorator.Arguments = append(decorator.Arguments, choysumArgument)
				}
			}
			model.Decorators = append(model.Decorators, decorator)
		}
	}

	// extends
	var modelExtendsProperty *parser.PropertyNode
	if class.Extends != nil {
		model.RawExtends = class.Extends.ModuleSpecPath + ".ts"
		modelExtendsProperty = &parser.PropertyNode{
			ReferenceIdent: class.Extends.ReferenceIdent,
			ModuleSpecPath: class.Extends.ModuleSpecPath,
			Text:           class.Extends.Text,
			Start:          class.Extends.Start,
			End:            class.Extends.End,
			Line:           class.Extends.Line,
			Column:         class.Extends.Column,
		}
	}

	// fields
	if len(class.MemberVars) > 0 {
		model.Fields = make([]*meta.Field, 0)
		for _, memberVar := range class.MemberVars {
			if memberVar.AccessibilityModifier != "public" && memberVar.IsStatic {
				continue
			}
			field := &meta.Field{
				Name:                  memberVar.Name,
				TsTypeAnnotation:      strings.Replace(memberVar.TypeAnnotation, "'", "\"", -1), // Normalize to double quotes for later JSON parsing.
				TsTypeReference:       memberVar.TsTypeReference,
				ReferenceIdent:        memberVar.ReferenceIdent,
				ModuleSpecPath:        memberVar.ModuleSpecPath,
				AccessibilityModifier: memberVar.AccessibilityModifier,
				IsStatic:              memberVar.IsStatic,
				IsReadonly:            memberVar.IsReadonly,
			}
			if len(memberVar.Decorators) > 0 {
				field.Decorators = make([]*meta.Decorator, 0)
				for _, d := range memberVar.Decorators {
					decorator := &meta.Decorator{
						Name:           d.Name,
						ModuleSpecPath: d.ModuleSpecPath,
						ReferenceIdent: d.ReferenceIdent,
					}
					if len(d.Arguments) > 0 {
						decorator.Arguments = make([]*meta.Argument, 0)
						for _, arg := range d.Arguments {
							choysumArgument := &meta.Argument{
								Type:           arg.Type,
								Value:          arg.Value,
								ReferenceIdent: arg.ReferenceIdent,
								ModuleSpecPath: arg.ModuleSpecPath,
							}
							decorator.Arguments = append(decorator.Arguments, choysumArgument)
						}
					}
					field.Decorators = append(field.Decorators, decorator)
				}
			}
			model.Fields = append(model.Fields, field)
		}
	}

	// Parse-stage support for @Model('Name', { ...options }) object-literal arguments.
	parentFieldName, companyFieldOpt, orderByJSON, softDeleteOpt := scanModelDecoratorOptions(class)
	if companyFieldOpt != nil {
		model.CompanyField = companyFieldOpt
	}
	if orderByJSON != "" {
		model.OrderBy = orderByJSON
	}
	if softDeleteOpt != nil {
		model.SoftDelete = softDeleteOpt
	}

	// Synthesize ParentPath when parentField is declared and no @Field ParentPath exists.
	// Runtime MetadataStorage injects from @Field metadata only, so a typing-only
	// ParentPath member must not block the stored column.
	if parentFieldName != "" {
		existingIdx := -1
		hasPersistedParentPath := false
		for i, f := range model.Fields {
			if f == nil || f.Name != "ParentPath" {
				continue
			}
			existingIdx = i
			hasPersistedParentPath = fieldHasDecorator(f, "Field")
			break
		}
		if !hasPersistedParentPath {
			field := p.synthesizedParentPathField()
			if existingIdx >= 0 {
				model.Fields[existingIdx] = field
			} else {
				model.Fields = append(model.Fields, field)
			}
		}
	}

	if err := p.applyResolvedSpecsToModelFields(model, class); err != nil {
		return nil, nil, nil, err
	}

	// services
	if len(class.MemberMethods) > 0 {
		model.Services = make([]*meta.Service, 0)
		for _, memberMethod := range class.MemberMethods {
			if !memberMethod.IsAsync {
				continue
			}
			if !meta.IsConventionalModelService(memberMethod.AccessibilityModifier, memberMethod.IsStatic, memberMethod.Name) {
				continue
			}

			service := &meta.Service{
				Name:                  memberMethod.Name,
				TsTypeAnnotation:      memberMethod.TypeAnnotation,
				ProtobufType:          p.resolveProtobufType(model.ClassName, memberMethod.Name, "", true, memberMethod.TypeAnnotation),
				AccessibilityModifier: memberMethod.AccessibilityModifier,
				IsStatic:              memberMethod.IsStatic,
			}

			if len(memberMethod.Decorators) > 0 {
				service.Decorators = make([]*meta.Decorator, 0)
				for _, d := range memberMethod.Decorators {
					decorator := &meta.Decorator{
						Name:           d.Name,
						ReferenceIdent: d.ReferenceIdent,
						ModuleSpecPath: d.ModuleSpecPath,
					}
					if len(d.Arguments) > 0 {
						decorator.Arguments = make([]*meta.Argument, 0)
						for _, arg := range d.Arguments {
							choysumArgument := &meta.Argument{
								Type:           arg.Type,
								Value:          arg.Value,
								ReferenceIdent: arg.ReferenceIdent,
								ModuleSpecPath: arg.ModuleSpecPath,
							}
							decorator.Arguments = append(decorator.Arguments, choysumArgument)
						}
					}
					service.Decorators = append(service.Decorators, decorator)
				}
			}

			if len(memberMethod.TypeParameters) > 0 {
				service.TypeParameters = make([]*meta.TypeParameter, 0)
				for _, typeParam := range memberMethod.TypeParameters {
					typeParameter := &meta.TypeParameter{
						Name:           typeParam.Name,
						ModuleSpecPath: typeParam.ModuleSpecPath,
						ReferenceIdent: typeParam.ReferenceIdent,
					}
					service.TypeParameters = append(service.TypeParameters, typeParameter)
				}
			}

			if len(memberMethod.Parameters) > 0 {
				service.Parameters = make([]*meta.Parameter, 0)
				for _, param := range memberMethod.Parameters {
					parameter := &meta.Parameter{
						Name:             param.Name,
						TsTypeAnnotation: param.TypeAnnotation,
						ProtobufType:     p.resolveProtobufType(model.ClassName, memberMethod.Name, param.Name, false, param.TypeAnnotation),
					}
					service.Parameters = append(service.Parameters, parameter)
				}
			}

			model.Services = append(model.Services, service)
		}
	}

	return model, class, modelExtendsProperty, nil
}

func (p *tsFileParser) parse() (*parser.ParserResult, error) {
	p.detectReferenceFactory()
	modules_path := runtimeOptionsFromScope(p.runtimeScope).modulesPath
	// Keep historical skip behavior for the metadata and onchange type entrypoints.
	// modules/core/service/orm/metadata/field.ts
	// modules/core/service/runtime/onchange/types.ts
	if p.Path == filepath.Join(modules_path, "core", "service", "orm", "metadata", "field.ts") || p.Path == filepath.Join(modules_path, "core", "service", "runtime", "onchange", "types.ts") {
		return &parser.ParserResult{
			Path:       p.Path,
			RawContent: p.Content,
		}, nil
	}

	parserResult := &parser.ParserResult{
		Path:       p.Path,
		RawContent: p.Content,
	}

	if err := parseTSFileImports(p); err != nil {
		return nil, xfmt.Errorf("failed to parse import: %w", err)
	}
	parserResult.Imports = p.ImportsMap
	parserResult.DynamicImports = p.DynamicImports

	if err := parseTSFileExports(p); err != nil {
		return nil, xfmt.Errorf("failed to parse export: %w", err)
	}
	parserResult.Exports = p.ExportsMap

	model, class, modelExtendsProperty, err := parseTSFileModel(p)
	if err != nil {
		return nil, xfmt.Errorf("failed to parse model: %w", err)
	}
	parserResult.Model = model
	parserResult.ModelClassNode = class
	parserResult.ModelExtendsProperty = modelExtendsProperty

	return parserResult, nil
}
