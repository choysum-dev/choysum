// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendtsparser

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"

	"github.com/choysum-dev/choysum/internal/parser"
)

type backendParserTestScope struct {
	ctx context.Context
	cfg *config.Config
}

func (e *backendParserTestScope) Run(fn func(runtimeScope scope.Scope) error) error { return fn(e) }
func (e *backendParserTestScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(e)
}
func (e *backendParserTestScope) Session() *scope.Session { return nil }
func (e *backendParserTestScope) WithContext(ctx context.Context) scope.Scope {
	return &backendParserTestScope{ctx: ctx, cfg: e.cfg}
}
func (e *backendParserTestScope) Context() context.Context { return e.ctx }
func (e *backendParserTestScope) Logger() *slog.Logger     { return slog.Default() }
func (e *backendParserTestScope) Config() *config.Config   { return e.cfg }
func (e *backendParserTestScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.Config())
}

func newBackendParserTestScope() scope.Scope {
	return &backendParserTestScope{
		ctx: context.Background(),
		cfg: &config.Config{ModulesPath: "/virtual/modules"},
	}
}

func TestTsParser_ParseModelExtendsProperty_IgnoresNonDefaultExportClass(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/core", ApplicationStr: "core"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/core/service/database/driver/compiler.ts"
	content := `import { PostgresQueryCompiler } from "kysely";

export class ChoysumPostgresQueryCompiler extends PostgresQueryCompiler {}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if r.ModelExtendsProperty != nil {
		t.Fatalf("expected no model extends property for non-default export class, got %+v", r.ModelExtendsProperty)
	}
}

func TestTsParser_ParseModelExtendsProperty_DefaultExportAssignmentUsesDefaultReference(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/user.ts"
	content := `import BaseModel from './base';

class User extends BaseModel {}

export default User;
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if r.ModelExtendsProperty == nil {
		t.Fatalf("expected model extends property")
	}
	if r.ModelExtendsProperty.ReferenceIdent != "default" {
		t.Fatalf("expected extends reference ident default, got %s", r.ModelExtendsProperty.ReferenceIdent)
	}
	if r.ModelExtendsProperty.ModuleSpecPath != "/virtual/modules/test/service/base" {
		t.Fatalf("unexpected extends module spec path: %s", r.ModelExtendsProperty.ModuleSpecPath)
	}
	if r.Model == nil || r.Model.RawExtends != "/virtual/modules/test/service/base.ts" {
		t.Fatalf("unexpected model raw extends: %+v", r.Model)
	}
}

func TestGetProtoTypeFromTsType(t *testing.T) {
	tests := map[string]string{
		"string":                                 "string",
		"number":                                 "double",
		"boolean":                                "bool",
		"void":                                   "google.protobuf.Empty",
		"Promise<number>":                        "double",
		"CustomType":                             "google.protobuf.Value",
		"bigint":                                 "int64",
		"Date":                                   "google.protobuf.Timestamp",
		"string[]":                               "repeated string",
		"Array<number>":                          "repeated double",
		"boolean[]":                              "repeated bool",
		"bigint[]":                               "repeated int64",
		"FieldRuleSpec":                          "FieldRuleSpec",
		"Promise<FieldRuleSpec>":                 "FieldRuleSpec",
		"ConditionEnvelope":                      "ConditionEnvelope",
		"Promise<ConditionEnvelope>":             "ConditionEnvelope",
		"MethodAccessDecision":                   "MethodAccessDecision",
		"Promise<MethodAccessDecision>":          "MethodAccessDecision",
		"FieldRuleSpec | null":                   "FieldRuleSpec",
		"Promise<ConditionEnvelope | undefined>": "ConditionEnvelope",
		"MethodAccessDecision | null":            "MethodAccessDecision",
		"FieldRuleSpec[]":                        "repeated FieldRuleSpec",
		"Array<ConditionEnvelope>":               "repeated ConditionEnvelope",
		"Promise<ConditionEnvelope[]>":           "repeated ConditionEnvelope",
		"FieldRuleSpec | string":                 "google.protobuf.Value",
		"Promise<FieldRuleSpec | string>":        "google.protobuf.Value",
		"FieldRuleSpec | null | undefined":       "FieldRuleSpec",
		"FieldRuleSpec|null":                     "FieldRuleSpec",
		"|bogus":                                 "google.protobuf.Value",
	}

	for input, want := range tests {
		if got := getProtoTypeFromTsType(input); got != want {
			t.Fatalf("getProtoTypeFromTsType(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestTsParser_ParseModelAddsParentPathAndServices(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/department.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('Department', { companyField: 'CompanyId', parentField: 'ParentId' })
export default class Department extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string

  private static InternalCode: string

	  public static async FindOne(name: string, enabled: boolean): Promise<number> {
    return 1
  }

	  public static async remove(): Promise<void> {}

	  private static async Hidden(): Promise<void> {}

	  public async Remove(): Promise<void> {}
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if r.Model == nil {
		t.Fatal("expected parsed model")
	}
	if r.Model.Name != "Department" || r.Model.ClassName != "Department" {
		t.Fatalf("unexpected model identity: %+v", r.Model)
	}
	if r.Model.CompanyField == nil || *r.Model.CompanyField != "CompanyId" {
		t.Fatalf("expected companyField=CompanyId, got %+v", r.Model.CompanyField)
	}
	if r.Model.RawExtends != "/virtual/modules/test/service/base.ts" {
		t.Fatalf("unexpected raw extends: %s", r.Model.RawExtends)
	}
	if r.ModelExtendsProperty == nil || r.ModelExtendsProperty.ReferenceIdent != "default" {
		t.Fatalf("unexpected model extends property: %+v", r.ModelExtendsProperty)
	}

	fieldByName := map[string]*meta.Field{}
	for _, field := range r.Model.Fields {
		fieldByName[field.Name] = field
	}
	if got := fieldByName["Name"]; got == nil || got.TsTypeAnnotation != "string" || len(got.Decorators) != 1 || got.Decorators[0].Name != "Field" {
		t.Fatalf("unexpected Name field: %+v", got)
	}
	parentPath := fieldByName["ParentPath"]
	if parentPath == nil || len(parentPath.Decorators) != 1 {
		t.Fatalf("expected synthesized ParentPath field, got %+v", parentPath)
	}
	if parentPath.Decorators[0].ModuleSpecPath != filepath.Join(runtimeOptionsFromScope(runtimeScope).modulesPath, "core", "service", "orm", "decorator", "field") {
		t.Fatalf("unexpected ParentPath decorator module: %+v", parentPath.Decorators[0])
	}
	if parentPath.FieldString != "Parent Path" {
		t.Fatalf("expected ParentPath FieldString %q, got %q", "Parent Path", parentPath.FieldString)
	}
	if !strings.Contains(parentPath.StringText, `"module":"core"`) ||
		!strings.Contains(parentPath.StringText, `"scope":"core.model.BaseModel.fields"`) ||
		!strings.Contains(parentPath.StringText, `"src":"Parent Path"`) {
		t.Fatalf("expected ParentPath StringText core BaseModel.fields TermReference, got %s", parentPath.StringText)
	}
	if _, exists := fieldByName["InternalCode"]; exists {
		t.Fatalf("expected private static field to be filtered out, got %+v", r.Model.Fields)
	}

	if len(r.Model.Services) != 1 {
		t.Fatalf("expected one convention service, got %+v", r.Model.Services)
	}
	findOne := r.Model.Services[0]
	if findOne.Name != "FindOne" || findOne.ProtobufType != "double" || len(findOne.Parameters) != 2 {
		t.Fatalf("unexpected FindOne service: %+v", findOne)
	}
	if findOne.Parameters[0].ProtobufType != "string" || findOne.Parameters[1].ProtobufType != "bool" {
		t.Fatalf("unexpected FindOne parameters: %+v", findOne.Parameters)
	}
}

func TestTsParser_ParseModelOrderByObjectAndArray(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/ordered.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('Ordered', { orderBy: { field: 'Name', order: 'ASC' } })
export default class Ordered extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string
}
`
	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if r.Model == nil {
		t.Fatal("expected parsed model")
	}
	if r.Model.OrderBy != `[{"field":"Name","order":"asc"}]` {
		t.Fatalf("unexpected orderBy JSON: %q", r.Model.OrderBy)
	}

	path2 := "/virtual/modules/test/service/ordered_multi.ts"
	content2 := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('OrderedMulti', { orderBy: [{ field: 'Seq', order: 'desc' }, { field: 'Name', order: 'asc' }] })
export default class OrderedMulti extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string
}
`
	r2, err := p.Parse(map[string]string{}, path2, content2)
	if err != nil {
		t.Fatalf("parse multi failed: %v", err)
	}
	if r2.Model.OrderBy != `[{"field":"Seq","order":"desc"},{"field":"Name","order":"asc"}]` {
		t.Fatalf("unexpected multi orderBy JSON: %q", r2.Model.OrderBy)
	}

	path3 := "/virtual/modules/test/service/plain.ts"
	content3 := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('Plain')
export default class Plain extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string
}
`
	r3, err := p.Parse(map[string]string{}, path3, content3)
	if err != nil {
		t.Fatalf("parse plain failed: %v", err)
	}
	if r3.Model.OrderBy != "" {
		t.Fatalf("expected empty orderBy when undeclared, got %q", r3.Model.OrderBy)
	}
}

func TestTsParser_ParseModelSoftDeleteOption(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/hard.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('HardDelete', { softDelete: false })
export default class HardDelete extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string
}
`
	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if r.Model == nil || r.Model.SoftDelete == nil || *r.Model.SoftDelete {
		t.Fatalf("expected softDelete false, got %+v", r.Model)
	}

	pathOn := "/virtual/modules/test/service/soft.ts"
	contentOn := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('SoftDeleteOn', { softDelete: true })
export default class SoftDeleteOn extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string
}
`
	rOn, err := p.Parse(map[string]string{}, pathOn, contentOn)
	if err != nil {
		t.Fatalf("parse true failed: %v", err)
	}
	if rOn.Model == nil || rOn.Model.SoftDelete == nil || !*rOn.Model.SoftDelete {
		t.Fatalf("expected softDelete true, got %+v", rOn.Model)
	}

	pathPlain := "/virtual/modules/test/service/plain_soft.ts"
	contentPlain := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('PlainSoft')
export default class PlainSoft extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string
}
`
	rPlain, err := p.Parse(map[string]string{}, pathPlain, contentPlain)
	if err != nil {
		t.Fatalf("parse plain failed: %v", err)
	}
	if rPlain.Model == nil || rPlain.Model.SoftDelete != nil {
		t.Fatalf("expected undeclared softDelete, got %+v", rPlain.Model)
	}
}

func TestTsParser_ParseSkipsCompatibilityPath(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/core", ApplicationStr: "core"}
	p := NewTsParser(runtimeScope, module)

	path := filepath.Join(runtimeOptionsFromScope(runtimeScope).modulesPath, "core", "service", "orm", "metadata", "field.ts")
	r, err := p.Parse(nil, path, "export default class Ignored {}")
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if r.Path != path || r.RawContent == "" {
		t.Fatalf("unexpected skipped parser result: %+v", r)
	}
	if r.Model != nil || r.Imports != nil || r.Exports != nil {
		t.Fatalf("expected compatibility skip to bypass deeper parsing, got %+v", r)
	}
}

func TestTsParser_ParseModelBuildsResolvedFieldSpecFromNewDecorators(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/demo.ts"
	content := `import { Model, Field, Compute, Search } from '../../core/service';
import BaseModel from './base';

@Model('Demo')
export default class Demo extends BaseModel {
	@Field({ type: 'varchar', size: 64, required: true, indexed: true })
  public Name: string

  @Field({ type: 'varchar', related: { path: 'PartnerId.Name', store: true, deps: ['PartnerId', 'PartnerId.Name'] } })
  public PartnerName: string

  @Compute<Demo>('PartnerName', { deps: ['Name'], store: false, searchable: true })
  computePartnerName() {
    return this.Name
  }

  @Search<Demo>('PartnerName')
  searchPartnerName() {
    return ['Name', '=', 'A']
  }
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if r.Model == nil {
		t.Fatal("expected parsed model")
	}

	fieldByName := map[string]*meta.Field{}
	for _, field := range r.Model.Fields {
		fieldByName[field.Name] = field
	}

	nameSpec, err := fieldByName["Name"].GetResolvedSpec()
	if err != nil {
		t.Fatalf("parse Name resolved spec failed: %v", err)
	}
	if nameSpec == nil {
		t.Fatal("expected Name resolved spec")
	}
	if nameSpec.Structural.FieldType != "varchar" || nameSpec.Structural.StorageHints == nil || nameSpec.Structural.StorageHints.Size == nil || *nameSpec.Structural.StorageHints.Size != 64 {
		t.Fatalf("unexpected Name resolved structural spec: %+v", nameSpec.Structural)
	}
	if nameSpec.Migration.ShouldCreateColumn != true || nameSpec.Migration.ReasonCode != "FIELD_DEFAULT" {
		t.Fatalf("unexpected Name migration decision: %+v", nameSpec.Migration)
	}

	partnerSpec, err := fieldByName["PartnerName"].GetResolvedSpec()
	if err != nil {
		t.Fatalf("parse PartnerName resolved spec failed: %v", err)
	}
	if partnerSpec == nil {
		t.Fatal("expected PartnerName resolved spec")
	}
	if partnerSpec.Behavior.Compute == nil || partnerSpec.Behavior.Compute.Method != "computePartnerName" || partnerSpec.Behavior.Compute.Store != false {
		t.Fatalf("unexpected PartnerName compute behavior: %+v", partnerSpec.Behavior)
	}
	if partnerSpec.Behavior.Search == nil || partnerSpec.Behavior.Search.Method != "searchPartnerName" {
		t.Fatalf("unexpected PartnerName search behavior: %+v", partnerSpec.Behavior)
	}
	if partnerSpec.Migration.ShouldCreateColumn != false || partnerSpec.Migration.ReasonCode != "COMPUTE_STORE_FALSE" {
		t.Fatalf("unexpected PartnerName migration decision: %+v", partnerSpec.Migration)
	}
}

func TestTsParser_ParseModelOmitsLegacyComputeRunAs(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/demo_runas.ts"
	content := `import { Model, Field, Compute } from '../../core/service';
import BaseModel from './base';

@Model('DemoRunAs')
export default class DemoRunAs extends BaseModel {
  @Field({ type: 'varchar', size: 64 })
  public Name: string

  @Compute<DemoRunAs>('Name', { deps: ['Id'], store: false, runAs: 'sudo' })
  computeName() {
    return this.Name
  }
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if r.Model == nil {
		t.Fatal("expected parsed model")
	}

	var nameField *meta.Field
	for _, field := range r.Model.Fields {
		if field.Name == "Name" {
			nameField = field
			break
		}
	}
	if nameField == nil {
		t.Fatal("expected Name field")
	}

	spec, err := nameField.GetResolvedSpec()
	if err != nil || spec == nil {
		t.Fatalf("parse Name resolved spec failed: %v spec=%v", err, spec)
	}
	if spec.Behavior.Compute == nil || spec.Behavior.Compute.Method != "computeName" {
		t.Fatalf("unexpected compute behavior: %+v", spec.Behavior)
	}
	if strings.Contains(nameField.ResolvedSpec, `"runAs"`) {
		t.Fatalf("resolved metadata must omit removed runAs contract, got %s", nameField.ResolvedSpec)
	}
}

func TestTsParser_ParseModelRejectsLegacyFieldSyntax(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/legacy.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('Legacy')
export default class Legacy extends BaseModel {
  @Field({ type: 'varchar', column: { size: 64 } })
  public Name: string
}
`

	_, err := p.Parse(map[string]string{}, path, content)
	if err == nil {
		t.Fatal("expected parser to reject legacy field syntax")
	}
	if got := err.Error(); got == "" || !strings.Contains(got, "FIELD_LEGACY_SYNTAX_FORBIDDEN") {
		t.Fatalf("unexpected parser error: %v", err)
	}
}

func TestTsParser_ParseModelRejectsBehaviorBindingsWithoutFieldDecorator(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/missing_field_decorator.ts"
	content := `import { Model, Compute } from '../../core/service';
import BaseModel from './base';

@Model('MissingFieldDecorator')
export default class MissingFieldDecorator extends BaseModel {
  public DisplayName: string

  @Compute<MissingFieldDecorator>('DisplayName', { deps: ['DisplayName'], store: false })
  computeDisplayName() {
    return this.DisplayName
  }
}
`

	_, err := p.Parse(map[string]string{}, path, content)
	if err == nil {
		t.Fatal("expected parser to reject behavior binding without @Field decorator")
	}
	if got := err.Error(); !strings.Contains(got, "missing @Field decorator") {
		t.Fatalf("unexpected parser error: %v", err)
	}
}

func TestTsParser_ParseModelEmitsConflictDiagnosticsInResolvedSpec(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/conflict.ts"
	content := `import { Model, Field, Compute, SqlCompute } from '../../core/service';
import BaseModel from './base';

@Model('ConflictModel')
export default class ConflictModel extends BaseModel {
	@Field({ type: 'varchar', size: 64 })
  public DisplayName: string

  @Compute<ConflictModel>('DisplayName', { deps: ['DisplayName'], store: true })
  computeDisplayName() {
    return this.DisplayName
  }

  @SqlCompute<ConflictModel>('DisplayName')
  sqlDisplayName() {
    return this.$sql.field(ConflictModel, 'DisplayName')
  }
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, field := range r.Model.Fields {
		fieldByName[field.Name] = field
	}
	spec, err := fieldByName["DisplayName"].GetResolvedSpec()
	if err != nil {
		t.Fatalf("parse DisplayName resolved spec failed: %v", err)
	}
	if spec == nil {
		t.Fatal("expected resolved spec for DisplayName")
	}
	seen := false
	for _, d := range spec.Diagnostics {
		if d.Code == "COMPUTE_OVERRIDES_SQLCOMPUTE" && d.Severity == "info" {
			seen = true
			break
		}
	}
	if !seen {
		t.Fatalf("expected COMPUTE_OVERRIDES_SQLCOMPUTE diagnostic, got %+v", spec.Diagnostics)
	}
	if spec.Resolved.Store.Value != true || spec.Resolved.Store.Source != "@Compute" {
		t.Fatalf("expected stored @Compute to win conflict, got %+v", spec.Resolved.Store)
	}
	if !spec.Migration.ShouldCreateColumn || spec.Migration.ReasonCode != "COMPUTE_STORE_TRUE" {
		t.Fatalf("expected physical COMPUTE_STORE_TRUE migration, got %+v", spec.Migration)
	}
}

func TestTsParser_ParseModelEmitsConflictWhenVirtualComputeAndSqlCompute(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/conflict_virtual.ts"
	content := `import { Model, Field, Compute, SqlCompute } from '../../core/service';
import BaseModel from './base';

@Model('ConflictVirtualModel')
export default class ConflictVirtualModel extends BaseModel {
	@Field({ type: 'varchar', size: 64 })
  public Label: string

  @Compute<ConflictVirtualModel>('Label', { deps: ['Label'], store: false })
  computeLabel() {
    return this.Label
  }

  @SqlCompute<ConflictVirtualModel>('Label')
  sqlLabel() {
    return this.$sql.field(ConflictVirtualModel, 'Label')
  }
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, field := range r.Model.Fields {
		fieldByName[field.Name] = field
	}
	spec, err := fieldByName["Label"].GetResolvedSpec()
	if err != nil {
		t.Fatalf("parse Label resolved spec failed: %v", err)
	}
	seen := false
	for _, d := range spec.Diagnostics {
		if d.Code == "CONFLICT_COMPUTE_SQLCOMPUTE" && d.Severity == "error" {
			seen = true
			break
		}
	}
	if !seen {
		t.Fatalf("expected CONFLICT_COMPUTE_SQLCOMPUTE diagnostic, got %+v", spec.Diagnostics)
	}
}

func TestTsParser_ParseModelResolvedSpecSkipsNilSelectionAndRelatedPath(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/nil_fields.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('NilFieldsModel')
export default class NilFieldsModel extends BaseModel {
  @Field({
    type: 'selection',
    selection: [
      { value: null, label: 'IgnoredNilValue' },
      { value: 'active', label: null },
      { value: 'active', label: 'Active' }
    ]
  })
  public Status: string

  @Field({ type: 'varchar', related: { path: null, store: true, deps: ['PartnerId'] } })
  public DisplayName: string
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, field := range r.Model.Fields {
		fieldByName[field.Name] = field
	}

	statusSpec, err := fieldByName["Status"].GetResolvedSpec()
	if err != nil {
		t.Fatalf("parse Status resolved spec failed: %v", err)
	}
	if statusSpec == nil {
		t.Fatal("expected Status resolved spec")
	}
	if len(statusSpec.Structural.Selection) != 1 || statusSpec.Structural.Selection[0].Value != "active" || statusSpec.Structural.Selection[0].Label != "Active" {
		t.Fatalf("unexpected selection entries: %+v", statusSpec.Structural.Selection)
	}

	displaySpec, err := fieldByName["DisplayName"].GetResolvedSpec()
	if err != nil {
		t.Fatalf("parse DisplayName resolved spec failed: %v", err)
	}
	if displaySpec == nil {
		t.Fatal("expected DisplayName resolved spec")
	}
	if displaySpec.Structural.Related != nil {
		t.Fatalf("expected related spec to be skipped when path is nil, got %+v", displaySpec.Structural.Related)
	}
}

func TestTsParser_PreservesFieldStringTermReference(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';
const { _lt } = createTranslate('demo', {
  scope: 'demo.model.Widget.fields',
});

@Model('FieldStringModel')
export default class FieldStringModel extends BaseModel {
  @Field({
    type: 'varchar',
    size: 100,
    string: _lt('Name')
  })
  public Name: string

  @Field({
    type: 'varchar',
    size: 40,
    string: 'Code'
  })
  public Code: string
}
`
	r, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	byName := map[string]*meta.Field{}
	for _, field := range r.Model.Fields {
		byName[field.Name] = field
	}
	nameField := byName["Name"]
	if nameField == nil {
		t.Fatal("expected Name field")
	}
	spec, err := nameField.GetResolvedSpec()
	if err != nil || spec == nil {
		t.Fatalf("get resolved spec: %v, %#v", err, spec)
	}
	if spec.Structural.String != "Name" || spec.Structural.StringText == nil {
		t.Fatalf("unexpected string metadata: %+v", spec.Structural)
	}
	if spec.Structural.StringText.Module != "demo" || spec.Structural.StringText.Scope != "demo.model.Widget.fields" || spec.Structural.StringText.Src != "Name" {
		t.Fatalf("unexpected stringText: %+v", spec.Structural.StringText)
	}
	if nameField.FieldString != "Name" || !strings.Contains(nameField.StringText, `"src":"Name"`) {
		t.Fatalf("Field did not persist string/stringText: string=%q stringText=%s", nameField.FieldString, nameField.StringText)
	}
	codeField := byName["Code"]
	if codeField == nil || codeField.FieldString != "Code" || strings.TrimSpace(codeField.StringText) != "" {
		t.Fatalf("unexpected Code field string metadata: %#v", codeField)
	}
}

func TestTsParser_PreservesFieldHelpTermReference(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';
const { _lt } = createTranslate('demo', {
  scope: 'demo.model.Widget.fields',
});

@Model('FieldHelpModel')
export default class FieldHelpModel extends BaseModel {
  @Field({
    type: 'varchar',
    size: 100,
    string: _lt('Code'),
    help: _lt('Short unique code used in references')
  })
  public Code: string

  @Field({
    type: 'varchar',
    size: 40,
    string: 'Name',
    help: 'Plain help text'
  })
  public Name: string
}
`
	r, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	byName := map[string]*meta.Field{}
	for _, field := range r.Model.Fields {
		byName[field.Name] = field
	}
	codeField := byName["Code"]
	if codeField == nil {
		t.Fatal("expected Code field")
	}
	spec, err := codeField.GetResolvedSpec()
	if err != nil || spec == nil {
		t.Fatalf("get resolved spec: %v, %#v", err, spec)
	}
	if spec.Structural.Help != "Short unique code used in references" || spec.Structural.HelpText == nil {
		t.Fatalf("unexpected help metadata: %+v", spec.Structural)
	}
	if spec.Structural.HelpText.Module != "demo" || spec.Structural.HelpText.Scope != "demo.model.Widget.fields" || spec.Structural.HelpText.Src != "Short unique code used in references" {
		t.Fatalf("unexpected helpText: %+v", spec.Structural.HelpText)
	}
	if codeField.FieldHelp != "Short unique code used in references" || !strings.Contains(codeField.HelpText, `"src":"Short unique code used in references"`) {
		t.Fatalf("Field did not persist help/helpText: help=%q helpText=%s", codeField.FieldHelp, codeField.HelpText)
	}
	nameField := byName["Name"]
	if nameField == nil || nameField.FieldHelp != "Plain help text" || strings.TrimSpace(nameField.HelpText) != "" {
		t.Fatalf("unexpected Name field help metadata: %#v", nameField)
	}
}

func TestTsParser_RejectsSelectionTextTranslateLabels(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';
const { _t, _lt } = createTranslate('demo');

@Model('SelectionReferenceModel')
export default class SelectionReferenceModel extends BaseModel {
  @Field({
    type: 'selection',
    selection: [
      { value: 'active', label: _lt('Active', { scope: 'demo.model.status.active' }) },
      { value: 'archived', label: _t('Archived', { scope: 'demo.model.status.archived' }) }
    ]
  })
  public Status: string
}
`
	_, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err == nil || !strings.Contains(err.Error(), "FIELD_SELECTION_LABELTEXT_FORBIDDEN") {
		t.Fatalf("expected selection text _t label rejection, got: %v", err)
	}
}

func TestTsParser_AcceptsAliasedSelectionReferenceLabel(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';
const { _lt: translate } = createTranslate('demo', { scope: 'demo.model.status',
});

@Model('AliasedReferenceModel')
export default class AliasedReferenceModel extends BaseModel {
  @Field({
    type: 'selection',
    selection: [
      { value: 'active', label: translate('Active') }
    ]
  })
  public Status: string
}
`
	r, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err != nil {
		t.Fatalf("Parse() error = %v", err)
	}
	if len(r.Model.Fields) != 1 {
		t.Fatalf("expected 1 field, got %d", len(r.Model.Fields))
	}
	var items []meta.FieldSelectionItem
	if err := json.Unmarshal([]byte(r.Model.Fields[0].Selection), &items); err != nil {
		t.Fatalf("unmarshal selection: %v", err)
	}
	if len(items) != 1 || items[0].Label != "Active" || items[0].LabelText == nil || items[0].LabelText.Src != "Active" {
		t.Fatalf("unexpected selection items: %#v", items)
	}
}

func TestTsParser_AcceptsSelectionLtCallLabels(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "base", Path: "/virtual/modules/base", ApplicationStr: "base"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';
const { _lt } = createTranslate('base');

@Model('Language')
export default class Language extends BaseModel {
  @Field({
    type: 'selection',
    selection: [
      {
        value: 'ltr',
        label: _lt('Left to right', {
          scope: 'base.Language.Direction.ltr'
        })
      }
    ]
  })
  public Direction: string
}
`
	r, err := p.Parse(map[string]string{}, "/virtual/modules/base/service/language.ts", content)
	if err != nil {
		t.Fatalf("Parse() error = %v", err)
	}
	var items []meta.FieldSelectionItem
	if err := json.Unmarshal([]byte(r.Model.Fields[0].Selection), &items); err != nil {
		t.Fatalf("unmarshal selection: %v", err)
	}
	if len(items) != 1 || items[0].Label != "Left to right" {
		t.Fatalf("unexpected label: %#v", items)
	}
	if items[0].LabelText == nil || items[0].LabelText.Src != "Left to right" {
		t.Fatalf("expected LabelText TermReference, got %#v", items[0].LabelText)
	}
	if items[0].LabelText.Scope != "base.Language.Direction.ltr" {
		t.Fatalf("unexpected LabelText scope: %#v", items[0].LabelText)
	}
}

func TestTsParser_ParsesSelectionAdd(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('SelectionAddModel')
export default class SelectionAddModel extends BaseModel {
  @Field({
    type: 'selection',
    selectionAdd: [
      { value: 'vip', label: 'VIP' },
      { value: 'gold', label: 'Gold' }
    ]
  })
  public Kind: string
}
`
	r, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	spec, err := r.Model.Fields[0].GetResolvedSpec()
	if err != nil || spec == nil {
		t.Fatalf("get resolved spec: %v", err)
	}
	if !spec.Structural.HasSelectionAdd {
		t.Fatalf("expected HasSelectionAdd, got %#v", spec.Structural)
	}
	if len(spec.Structural.SelectionAdd) != 2 || spec.Structural.SelectionAdd[0].Value != "vip" {
		t.Fatalf("unexpected selectionAdd: %#v", spec.Structural.SelectionAdd)
	}
	if len(spec.Structural.Selection) != 0 {
		t.Fatalf("selectionAdd-only must not set selection: %#v", spec.Structural.Selection)
	}
}

func TestTsParser_RejectsSelectionAddOnNonSelectionField(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('BadSelectionAddType')
export default class BadSelectionAddType extends BaseModel {
  @Field({
    type: 'varchar',
    selectionAdd: [{ value: 'vip', label: 'VIP' }]
  })
  public Kind: string
}
`
	_, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err == nil || !strings.Contains(err.Error(), "selectionAdd is only supported on selection fields") {
		t.Fatalf("expected non-selection selectionAdd rejection, got %v", err)
	}
}

func TestTsParser_RejectsNonArraySelectionAdd(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('BadSelectionAddShape')
export default class BadSelectionAddShape extends BaseModel {
  @Field({
    type: 'selection',
    selectionAdd: 'vip'
  })
  public Kind: string
}
`
	_, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err == nil || !strings.Contains(err.Error(), "selectionAdd must be an array") {
		t.Fatalf("expected non-array selectionAdd rejection, got %v", err)
	}
}

func TestTsParser_AcceptsNullSelectionAdd(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('NullSelectionAddModel')
export default class NullSelectionAddModel extends BaseModel {
  @Field({
    type: 'selection',
    selectionAdd: null
  })
  public Kind: string
}
`
	r, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	spec, err := r.Model.Fields[0].GetResolvedSpec()
	if err != nil || spec == nil || !spec.Structural.HasSelectionAdd || spec.Structural.SelectionAdd != nil {
		t.Fatalf("expected HasSelectionAdd with nil addends, got %#v err=%v", spec, err)
	}
}

func TestTsParser_RejectsDuplicateSelectionAddLtLabels(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field, createTranslate } from '../../core/service';
import BaseModel from './base';

const { _lt } = createTranslate('demo', { scope: 'demo.model.fields' });

@Model('DupLtSelectionAddModel')
export default class DupLtSelectionAddModel extends BaseModel {
  @Field({
    type: 'selection',
    selectionAdd: [
      { value: 'vip', label: _lt('VIP') },
      { value: 'vip', label: _lt('VIP2') }
    ]
  })
  public Kind: string
}
`
	_, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err == nil || !strings.Contains(err.Error(), "duplicate selectionAdd value") {
		t.Fatalf("expected duplicate _lt selectionAdd rejection, got %v", err)
	}
}

func TestTsParser_RejectsDuplicateSelectionAddValues(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('DupSelectionAddModel')
export default class DupSelectionAddModel extends BaseModel {
  @Field({
    type: 'selection',
    selectionAdd: [
      { value: 'vip', label: 'VIP' },
      { value: 'vip', label: 'VIP2' }
    ]
  })
  public Kind: string
}
`
	_, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err == nil || !strings.Contains(err.Error(), "duplicate selectionAdd value") {
		t.Fatalf("expected duplicate selectionAdd rejection, got %v", err)
	}
}

func TestTsParser_RejectsSelectionCombinedWithSelectionAdd(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('BothSelectionModel')
export default class BothSelectionModel extends BaseModel {
  @Field({
    type: 'selection',
    selection: [{ value: 'a', label: 'A' }],
    selectionAdd: [{ value: 'b', label: 'B' }]
  })
  public Kind: string
}
`
	_, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err == nil || !strings.Contains(err.Error(), "cannot combine selection and selectionAdd") {
		t.Fatalf("expected combine rejection, got %v", err)
	}
}

func TestTsParser_AcceptsPlainStringSelectionLabels(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('PlainSelectionModel')
export default class PlainSelectionModel extends BaseModel {
  @Field({
    type: 'selection',
    selection: [
      { value: 'active', label: 'Active' },
      { value: 'archived', label: 'Archived' }
    ]
  })
  public Status: string
}
`
	r, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	spec, err := r.Model.Fields[0].GetResolvedSpec()
	if err != nil || spec == nil || len(spec.Structural.Selection) != 2 {
		t.Fatalf("get resolved spec: %v, %#v", err, spec)
	}
	if spec.Structural.Selection[0].Label != "Active" || spec.Structural.Selection[0].LabelText != nil {
		t.Fatalf("unexpected selection item: %+v", spec.Structural.Selection[0])
	}
	if spec.Structural.SelectionKind != "static" {
		t.Fatalf("expected static selectionKind, got %q", spec.Structural.SelectionKind)
	}
	if strings.Contains(r.Model.Fields[0].Selection, "labelText") {
		t.Fatalf("selection JSON must not contain labelText: %s", r.Model.Fields[0].Selection)
	}
}

func TestTsParser_DynamicSelectionMethodNameAndCallable(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('DynamicSelectionModel')
export default class DynamicSelectionModel extends BaseModel {
  @Field({
    type: 'selection',
    selection: 'StatusOptions'
  })
  public Status: string

  @Field({
    type: 'selection',
    selection: () => [{ value: 'a', label: 'A' }]
  })
  public Mode: string
}
`
	r, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	byName := map[string]*meta.Field{}
	for _, field := range r.Model.Fields {
		byName[field.Name] = field
	}
	status := byName["Status"]
	if status == nil {
		t.Fatal("expected Status field")
	}
	statusSpec, err := status.GetResolvedSpec()
	if err != nil || statusSpec == nil {
		t.Fatalf("status spec: %v %#v", err, statusSpec)
	}
	if statusSpec.Structural.SelectionKind != "dynamic" || statusSpec.Structural.SelectionMethod != "StatusOptions" {
		t.Fatalf("unexpected Status dynamic meta: %+v", statusSpec.Structural)
	}
	if len(statusSpec.Structural.Selection) != 0 || strings.TrimSpace(status.Selection) != "" {
		t.Fatalf("dynamic Status must not inline selection: spec=%+v field=%q", statusSpec.Structural.Selection, status.Selection)
	}
	if status.SelectionKind != "dynamic" || status.SelectionMethod != "StatusOptions" {
		t.Fatalf("legacy field columns: kind=%q method=%q", status.SelectionKind, status.SelectionMethod)
	}

	mode := byName["Mode"]
	if mode == nil {
		t.Fatal("expected Mode field")
	}
	modeSpec, err := mode.GetResolvedSpec()
	if err != nil || modeSpec == nil {
		t.Fatalf("mode spec: %v %#v", err, modeSpec)
	}
	if modeSpec.Structural.SelectionKind != "dynamic" || modeSpec.Structural.SelectionMethod != "" {
		t.Fatalf("unexpected Mode dynamic meta: %+v", modeSpec.Structural)
	}
	if len(modeSpec.Structural.Selection) != 0 {
		t.Fatalf("callable Mode must not inline selection: %+v", modeSpec.Structural.Selection)
	}
}

func TestTsParser_FactoryModeIsNotRecognized(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';
const { _t } = createTranslate('demo', { mode: 'reference' });

@Model('LegacyModeSelectionModel')
export default class LegacyModeSelectionModel extends BaseModel {
  @Field({
    type: 'selection',
    selection: [
      { value: 'active', label: _t('Active', { scope: 'demo.model.status.active' }) }
    ]
  })
  public Status: string
}
`
	_, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err == nil || !strings.Contains(err.Error(), "FIELD_SELECTION_LABELTEXT_FORBIDDEN") {
		t.Fatalf("expected translate-call selection label rejection, got: %v", err)
	}
}

func TestParseTermReferenceCall_BindingDefaultScopeWhenParserScopeEmpty(t *testing.T) {
	ref, ok := parseTermReferenceCall(`translate('Active')`, "demo", "", map[string]parser.TranslateBinding{
		"translate": {
			Module:          "other",
			DefaultScope:    "demo.model.from_binding",
			ReferenceOutput: true,
		},
	})
	if !ok || ref == nil {
		t.Fatalf("expected binding default scope: ok=%v ref=%#v", ok, ref)
	}
	if ref.Scope != "demo.model.from_binding" || ref.Module != "other" || ref.Src != "Active" {
		t.Fatalf("unexpected reference: %+v", ref)
	}

	// Known `_t` binding must not produce a term reference.
	if _, ok := parseTermReferenceCall(`_t('Archived', { scope: 'demo.x' })`, "demo", "demo.x", map[string]parser.TranslateBinding{
		"_t": {Module: "demo", ReferenceOutput: false},
	}); ok {
		t.Fatal("text _t should not parse as term reference")
	}
}

func TestTsParser_BareLtAndPathLocationSelectionLabels(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('BareLtSelectionModel')
export default class BareLtSelectionModel extends BaseModel {
  @Field({
    type: 'selection',
    selection: [
      { value: 'a', label: _lt('Alpha', { scope: 'demo.model.alpha' }) },
      { value: 'b', label: _lt('Beta', { path: 'demo/model', location: 'beta' }) },
      { value: 'c', label: 'Gamma' }
    ]
  })
  public Status: string
}
`
	r, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err != nil {
		t.Fatalf("Parse() error = %v", err)
	}
	var items []meta.FieldSelectionItem
	if err := json.Unmarshal([]byte(r.Model.Fields[0].Selection), &items); err != nil {
		t.Fatalf("unmarshal selection: %v", err)
	}
	if len(items) != 3 {
		t.Fatalf("expected 3 items, got %#v", items)
	}
	if items[0].LabelText == nil || items[0].Label != "Alpha" {
		t.Fatalf("item0: %#v", items[0])
	}
	if items[1].LabelText == nil || items[1].Label != "Beta" {
		t.Fatalf("item1: %#v", items[1])
	}
	if items[2].LabelText != nil || items[2].Label != "Gamma" {
		t.Fatalf("bare string must not get LabelText: %#v", items[2])
	}
}

func TestTsParser_SkipsSelectionLtLabelWithEmptySrc(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';
const { _lt } = createTranslate('demo', { scope: 'demo.model.status' });

@Model('EmptyLtSrcModel')
export default class EmptyLtSrcModel extends BaseModel {
  @Field({
    type: 'selection',
    selection: [
      { value: 'skip', label: _lt('') },
      { value: 'keep', label: 'OK' }
    ]
  })
  public Status: string
}
`
	r, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err != nil {
		t.Fatalf("Parse() error = %v", err)
	}
	spec, err := r.Model.Fields[0].GetResolvedSpec()
	if err != nil || spec == nil || len(spec.Structural.Selection) != 1 {
		t.Fatalf("resolved spec: err=%v spec=%#v", err, spec)
	}
	if spec.Structural.Selection[0].Value != "keep" || spec.Structural.Selection[0].Label != "OK" {
		t.Fatalf("unexpected selection: %+v", spec.Structural.Selection)
	}
}

func TestTsParser_RejectsEmptySelectionMethodName(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('EmptyMethodModel')
export default class EmptyMethodModel extends BaseModel {
  @Field({ type: 'selection', selection: '   ' })
  public Status: string
}
`
	_, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err == nil || !strings.Contains(err.Error(), "selection method name must be a non-empty string") {
		t.Fatalf("expected empty method error, got: %v", err)
	}
}

func TestBuildFieldResolvedSpec_RejectsInvalidSelectionType(t *testing.T) {
	field := &meta.Field{
		Name: "Status",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"selection","selection":123}`,
			}},
		}},
	}
	_, err := buildFieldResolvedSpec(field, nil, nil, "demo", "demo.scope", nil)
	if err == nil || !strings.Contains(err.Error(), "selection must be an array, method name string, or callable") {
		t.Fatalf("expected invalid selection type error, got: %v", err)
	}
}

func TestParseTermReferenceCall_EmptyOwnerModuleAndBacktickLiteral(t *testing.T) {
	if ref, ok := parseTermReferenceCall(`_lt('X', { scope: 's' })`, "", "s", nil); ok || ref != nil {
		t.Fatalf("empty ownerModule must fail: ok=%v ref=%#v", ok, ref)
	}
	ref, ok := parseTermReferenceCall("_lt(`Back tick`, { scope: 'demo.scope' })", "demo", "demo.scope", nil)
	if !ok || ref == nil || ref.Src != "Back tick" {
		t.Fatalf("backtick literal: ok=%v ref=%#v", ok, ref)
	}
}

func TestParseTermReferenceCall_InlineScopeOverridesDefault(t *testing.T) {
	ref, ok := parseTermReferenceCall(
		`_lt('Active', { scope: 'inline.scope' })`,
		"demo",
		"default.scope",
		nil,
	)
	if !ok || ref == nil || ref.Scope != "inline.scope" {
		t.Fatalf("expected inline scope override, got %+v ok=%v", ref, ok)
	}
}

func TestTsParser_StringTextTranslateFallsBackToMsgid(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';
const { _t } = createTranslate('demo', { scope: 'demo.model.Widget.fields' });

@Model('TextStringFallbackModel')
export default class TextStringFallbackModel extends BaseModel {
  @Field({ type: 'varchar', string: _t('Display Name') })
  public Name: string

  @Field({ type: 'varchar', string: "Quoted Title" })
  public Title: string
}
`
	r, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err != nil {
		t.Fatalf("Parse() error = %v", err)
	}
	byName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		byName[f.Name] = f
	}
	if byName["Name"].FieldString != "Display Name" || strings.TrimSpace(byName["Name"].StringText) != "" {
		t.Fatalf("text _t string should fallback to msgid without StringText: %#v", byName["Name"])
	}
	if byName["Title"].FieldString != "Quoted Title" {
		t.Fatalf("quoted string literal: %#v", byName["Title"])
	}
}

func TestTsParser_HelpTextTranslateFallsBackToMsgid(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Name: "demo", Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	content := `
import { Model, Field } from '../../core/service';
import BaseModel from './base';
const { _t } = createTranslate('demo', { scope: 'demo.model.Widget.fields' });

@Model('TextHelpFallbackModel')
export default class TextHelpFallbackModel extends BaseModel {
  @Field({ type: 'varchar', string: 'Code', help: _t('Short unique code used in references') })
  public Code: string

  @Field({ type: 'varchar', string: 'Name', help: '' })
  public Name: string
}
`
	r, err := p.Parse(map[string]string{}, "/virtual/modules/demo/service/model.ts", content)
	if err != nil {
		t.Fatalf("Parse() error = %v", err)
	}
	byName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		byName[f.Name] = f
	}
	if byName["Code"].FieldHelp != "Short unique code used in references" || strings.TrimSpace(byName["Code"].HelpText) != "" {
		t.Fatalf("text _t help should fallback to msgid without HelpText: %#v", byName["Code"])
	}
	if strings.TrimSpace(byName["Name"].FieldHelp) != "" || strings.TrimSpace(byName["Name"].HelpText) != "" {
		t.Fatalf("blank help should clear FieldHelp/HelpText: %#v", byName["Name"])
	}
}

func TestBuildFieldResolvedSpec_HelpEdgeCases(t *testing.T) {
	bindings := map[string]parser.TranslateBinding{
		"_t":  {Module: "demo", DefaultScope: "demo.fields", ReferenceOutput: false},
		"_lt": {Module: "demo", DefaultScope: "demo.fields", ReferenceOutput: true},
	}
	field := &meta.Field{
		Name: "Code",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type: "ObjectLiteral",
				Value: `{
					"type":"varchar",
					"help":"_t('Units per base currency')"
				}`,
			}},
		}},
	}
	spec, err := buildFieldResolvedSpec(field, nil, nil, "demo", "demo.fields", bindings)
	if err != nil || spec == nil {
		t.Fatalf("buildFieldResolvedSpec _t help: %v %#v", err, spec)
	}
	if spec.Structural.Help != "Units per base currency" || spec.Structural.HelpText != nil {
		t.Fatalf("expected _t help msgid fallback: %+v", spec.Structural)
	}

	unquoted := &meta.Field{
		Name: "Note",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","help":"AlreadyDecodedHelp"}`,
			}},
		}},
	}
	spec, err = buildFieldResolvedSpec(unquoted, nil, nil, "demo", "demo.fields", nil)
	if err != nil || spec == nil || spec.Structural.Help != "AlreadyDecodedHelp" {
		t.Fatalf("expected unquoted help: err=%v %#v", err, spec)
	}

	quoted := &meta.Field{
		Name: "Quoted",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","help":"\"Quoted help text\""}`,
			}},
		}},
	}
	spec, err = buildFieldResolvedSpec(quoted, nil, nil, "demo", "demo.fields", nil)
	if err != nil || spec == nil || spec.Structural.Help != "Quoted help text" {
		t.Fatalf("expected quoted JS string help: err=%v %#v", err, spec)
	}

	ignored := &meta.Field{
		Name: "Skip",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","help":"unknownFn('Nope')"}`,
			}},
		}},
	}
	spec, err = buildFieldResolvedSpec(ignored, nil, nil, "demo", "demo.fields", bindings)
	if err != nil || spec == nil || strings.TrimSpace(spec.Structural.Help) != "" {
		t.Fatalf("unknown call help should be ignored: err=%v %#v", err, spec)
	}

	badLiteral := &meta.Field{
		Name: "BadLit",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","help":"_t(notAString)"}`,
			}},
		}},
	}
	spec, err = buildFieldResolvedSpec(badLiteral, nil, nil, "demo", "demo.fields", bindings)
	if err != nil || spec == nil || strings.TrimSpace(spec.Structural.Help) != "" {
		t.Fatalf("non-literal _t help should be ignored: err=%v %#v", err, spec)
	}

	nullHelp := &meta.Field{
		Name: "NullHelp",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","help":null}`,
			}},
		}},
	}
	spec, err = buildFieldResolvedSpec(nullHelp, nil, nil, "demo", "demo.fields", nil)
	if err != nil || spec == nil || strings.TrimSpace(spec.Structural.Help) != "" {
		t.Fatalf("null help should be ignored: err=%v %#v", err, spec)
	}

	cleared := &meta.Field{
		Name:      "Legacy",
		FieldHelp: "stale",
		HelpText:  `{"src":"stale"}`,
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar"}`,
			}},
		}},
	}
	spec, err = buildFieldResolvedSpec(cleared, nil, nil, "demo", "demo.fields", nil)
	if err != nil || spec == nil {
		t.Fatalf("build cleared help field: %v", err)
	}
	applyResolvedSpecToLegacyField(cleared, spec)
	if strings.TrimSpace(cleared.FieldHelp) != "" || strings.TrimSpace(cleared.HelpText) != "" {
		t.Fatalf("expected stale help cleared: %#v", cleared)
	}
}

func TestBuildFieldResolvedSpec_SelectionEdgeCases(t *testing.T) {
	field := &meta.Field{
		Name: "Status",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type: "ObjectLiteral",
				Value: `{
					"type":"selection",
					"selection":[
						"skip-me",
						{"value":"","label":"_lt('Empty Value', { scope: 'demo.s' })"},
						{"value":"ok","label":"\"Quoted Label\""},
						{"value":"blank","label":""},
						{"value":"keep","label":"Keep"}
					]
				}`,
			}},
		}},
	}
	bindings := map[string]parser.TranslateBinding{
		"_lt": {Module: "demo", ReferenceOutput: true, DefaultScope: "demo.s"},
	}
	spec, err := buildFieldResolvedSpec(field, nil, nil, "demo", "demo.s", bindings)
	if err != nil {
		t.Fatalf("buildFieldResolvedSpec: %v", err)
	}
	if spec == nil || len(spec.Structural.Selection) != 2 {
		t.Fatalf("expected 2 kept items, got %#v", spec)
	}
	if spec.Structural.Selection[0].Value != "ok" || spec.Structural.Selection[0].Label != "Quoted Label" {
		t.Fatalf("quoted label item: %#v", spec.Structural.Selection[0])
	}
	if spec.Structural.Selection[1].Value != "keep" || spec.Structural.Selection[1].Label != "Keep" {
		t.Fatalf("bare label item: %#v", spec.Structural.Selection[1])
	}
}

func TestBuildFieldResolvedSpec_QuotedSelectionMethodAndEmptyLiteral(t *testing.T) {
	okField := &meta.Field{
		Name: "Status",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"selection","selection":"\"StatusOptions\""}`,
			}},
		}},
	}
	spec, err := buildFieldResolvedSpec(okField, nil, nil, "demo", "demo.s", nil)
	if err != nil {
		t.Fatalf("quoted method: %v", err)
	}
	if spec.Structural.SelectionKind != "dynamic" || spec.Structural.SelectionMethod != "StatusOptions" {
		t.Fatalf("unexpected method meta: %+v", spec.Structural)
	}

	emptyField := &meta.Field{
		Name: "Status",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"selection","selection":"\"\""}`,
			}},
		}},
	}
	_, err = buildFieldResolvedSpec(emptyField, nil, nil, "demo", "demo.s", nil)
	if err == nil || !strings.Contains(err.Error(), "selection method name must be a non-empty string") {
		t.Fatalf("expected empty quoted method error, got: %v", err)
	}
}

func TestTsParser_ParseModelResolvedSpecCoversRelationTypesAndMigrationDecisions(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/migration.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('MigrationModel')
export default class MigrationModel extends BaseModel {
  @Field({ type: 'ManyToOne', relation: { targetModel: () => BaseModel, inverseField: 'ParentId' } })
  public PartnerId: string

  @Field({ type: 'OneToMany', relation: { targetModel: () => BaseModel, inverseField: 'ParentId' } })
  public Lines: any

  @Field({ type: 'ManyToMany', relation: { targetModel: () => BaseModel, inverseField: 'Tags' } })
  public Tags: any

  @Field({ type: 'ManyToManyIds', relation: { targetModel: () => BaseModel } })
  public TagIds: any
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		fieldByName[f.Name] = f
	}

	partnerSpec, err := fieldByName["PartnerId"].GetResolvedSpec()
	if err != nil || partnerSpec == nil {
		t.Fatalf("PartnerId resolved spec: err=%v spec=%v", err, partnerSpec)
	}
	if partnerSpec.Migration.ShouldCreateColumn != true || partnerSpec.Migration.ReasonCode != "FIELD_DEFAULT" || partnerSpec.Structural.ColumnType != "char" {
		t.Fatalf("unexpected PartnerId migration: %+v", partnerSpec.Migration)
	}

	linesSpec, err := fieldByName["Lines"].GetResolvedSpec()
	if err != nil || linesSpec == nil {
		t.Fatalf("Lines resolved spec: err=%v spec=%v", err, linesSpec)
	}
	if linesSpec.Migration.ShouldCreateColumn != false || linesSpec.Migration.ReasonCode != "RELATION_NON_COLUMN" {
		t.Fatalf("expected OneToMany non-column, got %+v", linesSpec.Migration)
	}

	tagsSpec, err := fieldByName["Tags"].GetResolvedSpec()
	if err != nil || tagsSpec == nil {
		t.Fatalf("Tags resolved spec: err=%v spec=%v", err, tagsSpec)
	}
	if tagsSpec.Migration.ShouldCreateColumn != false || tagsSpec.Migration.ReasonCode != "RELATION_NON_COLUMN" {
		t.Fatalf("expected ManyToMany non-column, got %+v", tagsSpec.Migration)
	}

	tagIdsSpec, err := fieldByName["TagIds"].GetResolvedSpec()
	if err != nil || tagIdsSpec == nil {
		t.Fatalf("TagIds resolved spec: err=%v spec=%v", err, tagIdsSpec)
	}
	if tagIdsSpec.Structural.ColumnType != "jsonobject" {
		t.Fatalf("expected ManyToManyIds columnType jsonobject, got %s", tagIdsSpec.Structural.ColumnType)
	}
}

func TestTsParser_ParseModelResolvedSpecCoversDiagnosticBranches(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/diag.ts"
	content := `import { Model, Field, Compute, Search, SqlCompute, Inverse } from '../../core/service';
import BaseModel from './base';

@Model('DiagModel')
export default class DiagModel extends BaseModel {
  @Field({ type: 'varchar', size: 64 })
  public PhysicalSearch: string

  @Search<DiagModel>('PhysicalSearch')
  searchPhysical() {
    return ['Name', '=', 'A']
  }

  @Field({ type: 'varchar' })
  public InverseOnly: string

  @Inverse<DiagModel>('InverseOnly')
  inverseOnly() {
    this.$inverse.value()
  }

  @Field({ type: 'varchar', related: { path: 'PartnerId.Name', store: true } })
  public SqlRelated: string

  @SqlCompute<DiagModel>('SqlRelated')
  sqlComputeRelated() {
    return this.$sql.field(DiagModel, 'SqlRelated')
  }

  @Field({ type: 'varchar', related: { path: 'PartnerId.Name', store: false } })
  public NonStoredWithInverse: string

  @Inverse<DiagModel>('NonStoredWithInverse')
  inverseNonStored() {
    this.$inverse.value()
  }

  @Field({ type: 'varchar', size: 64 })
  public StoreCompute: string

  @Compute<DiagModel>('StoreCompute', { deps: ['StoreCompute'], store: true })
  computeStore() {
    return this.StoreCompute
  }

  @Field({ type: 'varchar', size: 64, required: true })
  public RequiredVirtual: string

  @Compute<DiagModel>('RequiredVirtual', { deps: ['RequiredVirtual'], store: false })
  computeRequiredVirtual() {
    return this.RequiredVirtual
  }

  @Field({ type: 'varchar', size: 64, related: { path: 'PartnerId.Name', store: false } })
  public NonStoredRelated: string

  @Compute<DiagModel>('NonStoredRelated', { deps: ['NonStoredRelated'], store: false })
  computeNonStoredRelated() {
    return this.NonStoredRelated
  }

	@Field({ type: 'varchar', size: 64 })
	public AsyncVirtual: string

	@Compute<DiagModel>('AsyncVirtual', { deps: ['AsyncVirtual'], store: false })
	async computeAsyncVirtual() {
		return this.AsyncVirtual
	}
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		fieldByName[f.Name] = f
	}

	// WARN_SEARCH_ON_PHYSICAL_FIELD
	physicalSearchSpec, _ := fieldByName["PhysicalSearch"].GetResolvedSpec()
	foundSearchWarn := false
	for _, d := range physicalSearchSpec.Diagnostics {
		if d.Code == "WARN_SEARCH_ON_PHYSICAL_FIELD" && d.Severity == "warning" {
			foundSearchWarn = true
		}
	}
	if !foundSearchWarn {
		t.Fatalf("expected WARN_SEARCH_ON_PHYSICAL_FIELD diagnostic, got %+v", physicalSearchSpec.Diagnostics)
	}

	// CONFLICT_INVERSE_WITHOUT_SOURCE
	inverseOnlySpec, _ := fieldByName["InverseOnly"].GetResolvedSpec()
	foundInvSrc := false
	for _, d := range inverseOnlySpec.Diagnostics {
		if d.Code == "CONFLICT_INVERSE_WITHOUT_SOURCE" {
			foundInvSrc = true
		}
	}
	if !foundInvSrc {
		t.Fatalf("expected CONFLICT_INVERSE_WITHOUT_SOURCE diagnostic, got %+v", inverseOnlySpec.Diagnostics)
	}

	// CONFLICT_SQLCOMPUTE_RELATED_STORE
	sqlRelatedSpec, _ := fieldByName["SqlRelated"].GetResolvedSpec()
	foundSqlRelStore := false
	for _, d := range sqlRelatedSpec.Diagnostics {
		if d.Code == "CONFLICT_SQLCOMPUTE_RELATED_STORE" {
			foundSqlRelStore = true
		}
	}
	if !foundSqlRelStore {
		t.Fatalf("expected CONFLICT_SQLCOMPUTE_RELATED_STORE diagnostic, got %+v", sqlRelatedSpec.Diagnostics)
	}

	// CONFLICT_INVERSE_ON_NON_STORED_RELATED
	nonStoredSpec, _ := fieldByName["NonStoredWithInverse"].GetResolvedSpec()
	if nonStoredSpec.Migration.ShouldCreateColumn != false || nonStoredSpec.Migration.ReasonCode != "RELATED_STORE_FALSE" {
		t.Fatalf("expected RELATED_STORE_FALSE migration, got %+v", nonStoredSpec.Migration)
	}
	foundNonStoredInv := false
	for _, d := range nonStoredSpec.Diagnostics {
		if d.Code == "CONFLICT_INVERSE_ON_NON_STORED_RELATED" {
			foundNonStoredInv = true
		}
	}
	if !foundNonStoredInv {
		t.Fatalf("expected CONFLICT_INVERSE_ON_NON_STORED_RELATED diagnostic, got %+v", nonStoredSpec.Diagnostics)
	}

	// COMPUTE_STORE_TRUE
	storeComputeSpec, _ := fieldByName["StoreCompute"].GetResolvedSpec()
	if storeComputeSpec.Migration.ReasonCode != "COMPUTE_STORE_TRUE" || storeComputeSpec.Migration.ShouldCreateColumn != true {
		t.Fatalf("expected COMPUTE_STORE_TRUE migration, got %+v", storeComputeSpec.Migration)
	}

	// CONFLICT_REQUIRED_VIRTUAL_COMPUTE
	requiredVirtualSpec, _ := fieldByName["RequiredVirtual"].GetResolvedSpec()
	foundReqVirtual := false
	for _, d := range requiredVirtualSpec.Diagnostics {
		if d.Code == "CONFLICT_REQUIRED_VIRTUAL_COMPUTE" {
			foundReqVirtual = true
		}
	}
	if !foundReqVirtual {
		t.Fatalf("expected CONFLICT_REQUIRED_VIRTUAL_COMPUTE diagnostic, got %+v", requiredVirtualSpec.Diagnostics)
	}

	// non-stored related with compute → related store propagation
	nonStoredRelatedSpec, _ := fieldByName["NonStoredRelated"].GetResolvedSpec()
	if nonStoredRelatedSpec.Resolved.Store.Value != false {
		t.Fatalf("expected non-stored related store=false, got %+v", nonStoredRelatedSpec.Resolved.Store)
	}
	if nonStoredRelatedSpec.Resolved.Store.Source != "@Compute" {
		t.Fatalf("expected Compute store source, got %s", nonStoredRelatedSpec.Resolved.Store.Source)
	}

	// ASYNC_VIRTUAL_COMPUTE
	asyncVirtualSpec, _ := fieldByName["AsyncVirtual"].GetResolvedSpec()
	foundAsyncVirtual := false
	for _, d := range asyncVirtualSpec.Diagnostics {
		if d.Code == "ASYNC_VIRTUAL_COMPUTE" {
			foundAsyncVirtual = true
		}
	}
	if !foundAsyncVirtual {
		t.Fatalf("expected ASYNC_VIRTUAL_COMPUTE diagnostic, got %+v", asyncVirtualSpec.Diagnostics)
	}
}

func TestTsParser_ParseModelResolvedSpecCoversStorageHintVariants(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/hints.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('HintsModel')
export default class HintsModel extends BaseModel {
  @Field({ type: 'varchar', size: 64, required: true, primaryKey: true, unique: true, uniqueIndex: 'uq_hints_name', index: 'idx_hints_name', default: 'default_value' })
  public Name: string

  @Field({ type: 'varchar', indexed: true })
  public IndexedName: string

  @Field({ type: 'decimal', precision: 12, scale: 4, default: 0 })
  public Amount: string

  @Field({ type: 'varchar', notNull: true })
  public NotNullName: string

  @Field({ type: 'varchar', index: 'idx_custom' })
  public CustomIndex: string

  @Field({ type: 'varchar', index: true })
  public BoolIndex: string

  @Field({ type: 'varchar', default: 42 })
  public NumDefault: string

  @Field({ type: 'varchar', checkConstraint: 'status in (draft,done)' })
  public CheckedStatus: string
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		fieldByName[f.Name] = f
	}

	nameSpec, err := fieldByName["Name"].GetResolvedSpec()
	if err != nil || nameSpec == nil {
		t.Fatalf("Name resolved spec: err=%v", err)
	}
	h := nameSpec.Structural.StorageHints
	if h == nil {
		t.Fatal("expected storage hints")
	}
	if h.PrimaryKey == nil || !*h.PrimaryKey {
		t.Fatal("expected primaryKey=true")
	}
	if h.Unique == nil || !*h.Unique {
		t.Fatal("expected unique=true")
	}
	if h.UniqueIndex == nil || *h.UniqueIndex != "uq_hints_name" {
		t.Fatalf("expected uniqueIndex string, got %v", h.UniqueIndex)
	}
	if h.Index == nil || *h.Index != "idx_hints_name" {
		t.Fatalf("expected named index, got %v", h.Index)
	}
	if h.Indexed == nil || !*h.Indexed {
		t.Fatal("expected Indexed to be true when index string is set")
	}
	if h.Required == nil || !*h.Required {
		t.Fatal("expected required=true")
	}
	if h.Default == nil || *h.Default != "default_value" {
		t.Fatalf("expected default='default_value', got %v", h.Default)
	}

	amountSpec, _ := fieldByName["Amount"].GetResolvedSpec()
	ah := amountSpec.Structural.StorageHints
	if ah == nil || ah.Precision == nil || *ah.Precision != 12 || ah.Scale == nil || *ah.Scale != 4 {
		t.Fatalf("expected precision=12 scale=4, got %+v", ah)
	}
	if ah.Default == nil || *ah.Default != "0" {
		t.Fatalf("expected numeric default '0', got %v", ah.Default)
	}

	notNullSpec, _ := fieldByName["NotNullName"].GetResolvedSpec()
	nh := notNullSpec.Structural.StorageHints
	if nh == nil || nh.Required == nil || !*nh.Required {
		t.Fatal("expected required=true from notNull")
	}

	customIdxSpec, _ := fieldByName["CustomIndex"].GetResolvedSpec()
	ch := customIdxSpec.Structural.StorageHints
	if ch == nil || ch.Index == nil || *ch.Index != "idx_custom" || ch.Indexed == nil || !*ch.Indexed {
		t.Fatalf("expected named index hint, got %+v", ch)
	}

	boolIdxSpec, _ := fieldByName["BoolIndex"].GetResolvedSpec()
	bh := boolIdxSpec.Structural.StorageHints
	if bh == nil || bh.Indexed == nil || !*bh.Indexed {
		t.Fatalf("expected boolean index hint, got %+v", bh)
	}

	numDefaultSpec, _ := fieldByName["NumDefault"].GetResolvedSpec()
	ndh := numDefaultSpec.Structural.StorageHints
	if ndh == nil || ndh.Default == nil || *ndh.Default != "42" {
		t.Fatalf("expected numeric default '42', got %v", ndh)
	}

	checkedSpec, _ := fieldByName["CheckedStatus"].GetResolvedSpec()
	if checkedSpec.Structural.CheckConstraint != "status in (draft,done)" {
		t.Fatalf("expected checkConstraint, got %q", checkedSpec.Structural.CheckConstraint)
	}
}

// Identifier defaults are stored as the identifier text (not resolved const values).
// TranslationTerm Kind/Source must use string literals so MetaModel SQL defaults match Go GORM.
func TestTsParser_FieldDefaultIdentifierIsNotResolved(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/default_ident.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

const KIND_LITERAL = 'literal';

@Model('DefaultIdentModel')
export default class DefaultIdentModel extends BaseModel {
  @Field({ type: 'varchar', size: 64, default: KIND_LITERAL })
  public Kind: string

  @Field({ type: 'varchar', size: 32, default: 'packaged' })
  public Source: string
}
`
	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		fieldByName[f.Name] = f
	}
	kindSpec, err := fieldByName["Kind"].GetResolvedSpec()
	if err != nil || kindSpec == nil || kindSpec.Structural.StorageHints == nil || kindSpec.Structural.StorageHints.Default == nil {
		t.Fatalf("Kind resolved default: err=%v spec=%+v", err, kindSpec)
	}
	if got := *kindSpec.Structural.StorageHints.Default; got != "KIND_LITERAL" {
		t.Fatalf("identifier default = %q, want KIND_LITERAL (unresolved)", got)
	}
	srcSpec, err := fieldByName["Source"].GetResolvedSpec()
	if err != nil || srcSpec == nil || srcSpec.Structural.StorageHints == nil || srcSpec.Structural.StorageHints.Default == nil {
		t.Fatalf("Source resolved default: err=%v spec=%+v", err, srcSpec)
	}
	if got := *srcSpec.Structural.StorageHints.Default; got != "packaged" {
		t.Fatalf("string literal default = %q, want packaged", got)
	}
}

func TestTsParser_TranslateFieldResolvesToJsonobject(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/translate_field.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('TranslatePilot')
export default class TranslatePilot extends BaseModel {
  @Field({ type: 'varchar', size: 100, translate: true, indexed: true })
  public Name: string

  @Field({ type: 'text', translate: true })
  public Description: string

  @Field({ type: 'varchar', translate: true, unique: true })
  public BadUnique: string

  @Field({ type: 'integer', translate: true })
  public BadType: number
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		fieldByName[f.Name] = f
	}

	nameSpec, err := fieldByName["Name"].GetResolvedSpec()
	if err != nil || nameSpec == nil {
		t.Fatalf("Name resolved spec: err=%v", err)
	}
	if nameSpec.Structural.Translate == nil || !*nameSpec.Structural.Translate {
		t.Fatal("expected Translate=true on Name")
	}
	if nameSpec.Structural.FieldType != "varchar" {
		t.Fatalf("expected logical FieldType=varchar, got %q", nameSpec.Structural.FieldType)
	}
	if nameSpec.Migration.ResolvedColumnType != "jsonobject" {
		t.Fatalf("expected ResolvedColumnType=jsonobject, got %q", nameSpec.Migration.ResolvedColumnType)
	}
	if nameSpec.Migration.ReasonCode != "TRANSLATE_LANG_MAP" {
		t.Fatalf("expected ReasonCode=TRANSLATE_LANG_MAP, got %q", nameSpec.Migration.ReasonCode)
	}
	if nameSpec.Structural.StorageHints == nil || nameSpec.Structural.StorageHints.Size == nil || *nameSpec.Structural.StorageHints.Size != 100 {
		t.Fatalf("expected size hint preserved for logical validation, got %#v", nameSpec.Structural.StorageHints)
	}

	descSpec, err := fieldByName["Description"].GetResolvedSpec()
	if err != nil || descSpec == nil {
		t.Fatalf("Description resolved spec: err=%v", err)
	}
	if descSpec.Migration.ResolvedColumnType != "jsonobject" {
		t.Fatalf("expected text+translate → jsonobject, got %q", descSpec.Migration.ResolvedColumnType)
	}

	badUnique, err := fieldByName["BadUnique"].GetResolvedSpec()
	if err != nil || badUnique == nil {
		t.Fatalf("BadUnique resolved spec: err=%v", err)
	}
	foundUniqueConflict := false
	for _, d := range badUnique.Diagnostics {
		if d.Code == "CONFLICT_TRANSLATE_UNIQUE" {
			foundUniqueConflict = true
			break
		}
	}
	if !foundUniqueConflict {
		t.Fatalf("expected CONFLICT_TRANSLATE_UNIQUE, got %+v", badUnique.Diagnostics)
	}

	badType, err := fieldByName["BadType"].GetResolvedSpec()
	if err != nil || badType == nil {
		t.Fatalf("BadType resolved spec: err=%v", err)
	}
	foundTypeConflict := false
	for _, d := range badType.Diagnostics {
		if d.Code == "CONFLICT_TRANSLATE_FIELD_TYPE" {
			foundTypeConflict = true
			break
		}
	}
	if !foundTypeConflict {
		t.Fatalf("expected CONFLICT_TRANSLATE_FIELD_TYPE, got %+v", badType.Diagnostics)
	}
}

func TestTsParser_CompanyDependentFieldResolvesToJsonobject(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/company_dependent_field.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('CompanyDepPilot')
export default class CompanyDepPilot extends BaseModel {
  @Field({ type: 'number', companyDependent: true })
  public Cost: number

  @Field({ type: 'html', companyDependent: true })
  public Note: string

  @Field({ type: 'ManyToOne', companyDependent: true, copy: true })
  public PartnerId: any

  @Field({ type: 'char', translate: true, companyDependent: true })
  public Both: string

  @Field({ type: 'float', companyDependent: true })
  public BadType: number

  @Field({ type: 'number', companyDependent: true, unique: true })
  public BadUnique: number

  @Field({ type: 'number', companyDependent: true, uniqueIndex: 'uq_cost' })
  public BadUniqueIndex: number

  @Field({ type: 'number', companyDependent: true, indexed: true })
  public BadIndexed: number

  @Field({ type: 'number', companyDependent: true, index: 'idx_cost' })
  public BadNamedIndex: number
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		fieldByName[f.Name] = f
	}

	costSpec, err := fieldByName["Cost"].GetResolvedSpec()
	if err != nil || costSpec == nil {
		t.Fatalf("Cost resolved spec: err=%v", err)
	}
	if costSpec.Structural.CompanyDependent == nil || !*costSpec.Structural.CompanyDependent {
		t.Fatal("expected CompanyDependent=true on Cost")
	}
	if costSpec.Structural.Copy == nil || *costSpec.Structural.Copy {
		t.Fatalf("expected default Copy=false for companyDependent, got %#v", costSpec.Structural.Copy)
	}
	if costSpec.Migration.ResolvedColumnType != "jsonobject" {
		t.Fatalf("expected ResolvedColumnType=jsonobject, got %q", costSpec.Migration.ResolvedColumnType)
	}
	if costSpec.Migration.ReasonCode != "COMPANY_DEPENDENT_MAP" {
		t.Fatalf("expected ReasonCode=COMPANY_DEPENDENT_MAP, got %q", costSpec.Migration.ReasonCode)
	}

	noteSpec, err := fieldByName["Note"].GetResolvedSpec()
	if err != nil || noteSpec == nil {
		t.Fatalf("Note resolved spec: err=%v", err)
	}
	if noteSpec.Structural.CompanyDependent == nil || !*noteSpec.Structural.CompanyDependent {
		t.Fatal("expected CompanyDependent=true on html Note")
	}
	if noteSpec.Migration.ResolvedColumnType != "jsonobject" {
		t.Fatalf("expected html companyDependent → jsonobject, got %q", noteSpec.Migration.ResolvedColumnType)
	}
	if noteSpec.Migration.ReasonCode != "COMPANY_DEPENDENT_MAP" {
		t.Fatalf("expected html companyDependent reason code, got %q", noteSpec.Migration.ReasonCode)
	}
	for _, d := range noteSpec.Diagnostics {
		if d.Code == "CONFLICT_COMPANY_DEPENDENT_FIELD_TYPE" {
			t.Fatalf("html companyDependent should be allowed, got %+v", noteSpec.Diagnostics)
		}
	}

	partnerSpec, err := fieldByName["PartnerId"].GetResolvedSpec()
	if err != nil || partnerSpec == nil {
		t.Fatalf("PartnerId resolved spec: err=%v", err)
	}
	if partnerSpec.Migration.ResolvedColumnType != "jsonobject" {
		t.Fatalf("expected ManyToOne companyDependent → jsonobject, got %q", partnerSpec.Migration.ResolvedColumnType)
	}
	// Explicit copy:true must not force the companyDependent default Copy=false.
	if partnerSpec.Structural.Copy == nil || !*partnerSpec.Structural.Copy {
		t.Fatalf("expected explicit copy:true to be retained, got %#v", partnerSpec.Structural.Copy)
	}

	assertDiag := func(fieldName, code string) {
		t.Helper()
		spec, err := fieldByName[fieldName].GetResolvedSpec()
		if err != nil || spec == nil {
			t.Fatalf("%s resolved spec: err=%v", fieldName, err)
		}
		for _, d := range spec.Diagnostics {
			if d.Code == code {
				return
			}
		}
		t.Fatalf("expected %s on %s, got %+v", code, fieldName, spec.Diagnostics)
	}

	assertDiag("Both", "CONFLICT_TRANSLATE_COMPANY_DEPENDENT")
	assertDiag("BadType", "CONFLICT_COMPANY_DEPENDENT_FIELD_TYPE")
	assertDiag("BadUnique", "CONFLICT_COMPANY_DEPENDENT_UNIQUE")
	assertDiag("BadUniqueIndex", "CONFLICT_COMPANY_DEPENDENT_UNIQUE")
	assertDiag("BadIndexed", "CONFLICT_COMPANY_DEPENDENT_INDEX")
	assertDiag("BadNamedIndex", "CONFLICT_COMPANY_DEPENDENT_INDEX")
}

func TestTsParser_ParseModelResolvedSpecCoversCollectBehaviorBindingsBranches(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/behaviors.ts"
	content := `import { Model, Field, Inverse, Compute } from '../../core/service';
import BaseModel from './base';

@Model('BehaviorsModel')
export default class BehaviorsModel extends BaseModel {
  @Field({ type: 'varchar', related: { path: 'PartnerId.Name', store: true } })
  public DisplayName: string

  @Compute<BehaviorsModel>('DisplayName', { deps: ['PartnerId'], store: false })
  computeDn() {
    return this.DisplayName
  }

  @Inverse<BehaviorsModel>('DisplayName')
  inverseDn() {
    this.$inverse.value()
  }
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		fieldByName[f.Name] = f
	}

	spec, err := fieldByName["DisplayName"].GetResolvedSpec()
	if err != nil || spec == nil {
		t.Fatalf("DisplayName resolved spec: err=%v", err)
	}
	if spec.Behavior.Compute == nil || spec.Behavior.Inverse == nil {
		t.Fatalf("expected both Compute and Inverse, got %+v", spec.Behavior)
	}
}

func TestGetProtoTypeFromTsType_EdgeCases(t *testing.T) {
	tests := map[string]string{
		"":                      "google.protobuf.Value",
		"   ":                   "google.protobuf.Value",
		"  string  ":            "string",
		"Promise<void>":         "google.protobuf.Empty",
		"Promise<boolean>":      "bool",
		"Promise<string>":       "string",
		"Promise<Custom>":       "google.protobuf.Value",
		"[]":                    "google.protobuf.Value",
		"{ name: string }":      "google.protobuf.Value",
		"123":                   "google.protobuf.Value",
		"FieldRuleSpec & Other": "google.protobuf.Value",
		"FieldRuleSpec |":       "google.protobuf.Value",
	}
	for input, want := range tests {
		if got := getProtoTypeFromTsType(input); got != want {
			t.Fatalf("getProtoTypeFromTsType(%q) = %q, want %q", input, got, want)
		}
	}
	if got := leadingTypeIdentifier(""); got != "" {
		t.Fatalf("leadingTypeIdentifier empty = %q", got)
	}
	if got := leadingTypeIdentifier("[]"); got != "" {
		t.Fatalf("leadingTypeIdentifier [] = %q", got)
	}
}

func TestTsParser_ParseSkipsOnchangeTypesCompatibilityPath(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/core", ApplicationStr: "core"}
	p := NewTsParser(runtimeScope, module)

	path := filepath.Join(runtimeOptionsFromScope(runtimeScope).modulesPath, "core", "service", "runtime", "onchange", "types.ts")
	r, err := p.Parse(nil, path, "export default class Ignored {}")
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if r.Path != path || r.RawContent == "" {
		t.Fatalf("unexpected skipped parser result: %+v", r)
	}
	if r.Model != nil || r.Imports != nil || r.Exports != nil {
		t.Fatalf("expected compatibility skip to bypass deeper parsing, got %+v", r)
	}
}

func TestTsParser_ParseModelRejectsOrphanBehaviorBinding(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/orphan.ts"
	content := `import { Model, Compute } from '../../core/service';
import BaseModel from './base';

@Model('OrphanModel')
export default class OrphanModel extends BaseModel {
  @Compute<OrphanModel>('NonExistentField', { deps: ['Name'], store: false })
  computeOrphan() {
    return ''
  }
}
`

	_, err := p.Parse(map[string]string{}, path, content)
	if err == nil || !strings.Contains(err.Error(), "orphan behavior decorator binding for unknown field") {
		t.Fatalf("expected orphan binding error, got %v", err)
	}
}

func TestTsParser_ParseModelRejectsOrphanBehaviorBindingWithPrivateStaticMember(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/private_static_orphan.ts"
	content := `import { Model, Compute } from '../../core/service';
import BaseModel from './base';

@Model('PrivateStaticOrphan')
export default class PrivateStaticOrphan extends BaseModel {
  private static InternalCode: string

  @Compute<PrivateStaticOrphan>('InternalCode', { deps: ['Name'], store: false })
  computeInternal() {
    return ''
  }
}
`

	_, err := p.Parse(map[string]string{}, path, content)
	if err == nil || !strings.Contains(err.Error(), "orphan behavior decorator binding for unknown field") {
		t.Fatalf("expected orphan binding error for private static member, got %v", err)
	}
}

func TestTsParser_ParseAllowsProtectedStaticMemberToPassFilter(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/protected_static.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('ProtectedStaticModel')
export default class ProtectedStaticModel extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string

  protected static Secret: string
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	// The filtered-out protected static member should not appear in fields.
	for _, f := range r.Model.Fields {
		if f.Name == "Secret" {
			t.Fatalf("expected protected static field to be filtered out")
		}
	}
}

func TestTsParser_ParseAllowsPrivateInstanceMember(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/private_instance.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('PrivateInstanceModel')
export default class PrivateInstanceModel extends BaseModel {
  private InternalNote: string
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	found := false
	for _, f := range r.Model.Fields {
		if f.Name == "InternalNote" {
			found = true
			break
		}
	}
	if !found {
		t.Fatal("expected private instance field to be kept")
	}
}

func TestTsParser_ParseModelRejectsBehaviorDecoratorWithParameters(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/behavior_params.ts"
	content := `import { Model, Field, Compute } from '../../core/service';
import BaseModel from './base';

@Model('BehaviorParamsModel')
export default class BehaviorParamsModel extends BaseModel {
  @Field({ type: 'varchar', size: 64 })
  public Name: string

  @Compute<BehaviorParamsModel>('Name', { deps: ['Name'], store: false })
  computeName(extraParam: string) {
    return this.Name
  }
}
`

	_, err := p.Parse(map[string]string{}, path, content)
	if err == nil || !strings.Contains(err.Error(), "must be parameterless") {
		t.Fatalf("expected parameterless error, got %v", err)
	}
}

func TestTsParser_ParseModelRejectsBehaviorDecoratorWithEmptyFieldName(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/empty_field_name.ts"
	content := `import { Model, Compute } from '../../core/service';
import BaseModel from './base';

@Model('EmptyFieldNameModel')
export default class EmptyFieldNameModel extends BaseModel {
  @Compute<EmptyFieldNameModel>('', { deps: ['Name'], store: false })
  computeEmpty() {
    return ''
  }
}
`

	_, err := p.Parse(map[string]string{}, path, content)
	if err == nil || !strings.Contains(err.Error(), "requires a field name") {
		t.Fatalf("expected empty field name error, got %v", err)
	}
}

func TestTsParser_ParseModelNoExtendsClass(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/no_extends.ts"
	content := `import { Model, Field } from '../../core/service';

@Model('NoExtendsModel')
export default class NoExtendsModel {
  @Field({ type: 'varchar', size: 64 })
  public Name: string
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if r.Model == nil || r.Model.Name != "NoExtendsModel" {
		t.Fatalf("unexpected model: %+v", r.Model)
	}
	// Without extends, RawExtends should be empty and no extends property synthesized.
	if r.Model.RawExtends != "" {
		t.Fatalf("expected empty RawExtends, got %q", r.Model.RawExtends)
	}
	if r.ModelExtendsProperty != nil {
		t.Fatalf("expected nil ModelExtendsProperty, got %+v", r.ModelExtendsProperty)
	}
}

func TestTsParser_ParseModelServiceWithDecorators(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/decorated_svc.ts"
	content := `import { Model, Field, Api, Guard } from '../../core/service';
import BaseModel from './base';

@Model('DecoratedSvcModel')
export default class DecoratedSvcModel extends BaseModel {
  @Field({ type: 'varchar', size: 64 })
  public Name: string

  @Api
  @Guard
  public static async FindByName(name: string): Promise<void> {}
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.Model.Services) != 1 {
		t.Fatalf("expected one service, got %+v", r.Model.Services)
	}
	svc := r.Model.Services[0]
	if len(svc.Decorators) != 2 {
		t.Fatalf("expected two service decorators, got %d", len(svc.Decorators))
	}
}

func TestTsParser_ParseModelServiceDecoratorsWithArguments(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/decorated_args_svc.ts"
	content := `import { Model, Field, Api } from '../../core/service';
import BaseModel from './base';

@Model('DecoratedArgsSvcModel')
export default class DecoratedArgsSvcModel extends BaseModel {
  @Field({ type: 'varchar', size: 64 })
  public Name: string

  @Api({ route: '/find', method: 'GET' })
  public static async FindByName(name: string): Promise<void> {}
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.Model.Services) != 1 {
		t.Fatalf("expected one service, got %+v", r.Model.Services)
	}
	svc := r.Model.Services[0]
	if len(svc.Decorators) != 1 {
		t.Fatalf("expected one service decorator, got %d", len(svc.Decorators))
	}
	dec := svc.Decorators[0]
	if dec.Name != "Api" || len(dec.Arguments) != 1 {
		t.Fatalf("unexpected service decorator: %#v", dec)
	}
	if dec.Arguments[0].Type != "ObjectLiteral" || dec.Arguments[0].Value == "" {
		t.Fatalf("unexpected service decorator argument: %#v", dec.Arguments[0])
	}
}

func TestBuildFieldResolvedSpec_UsesComputeSearchableWhenSearchMissing(t *testing.T) {
	searchable := true
	field := &meta.Field{
		Name: "DisplayName",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","size":64}`,
			}},
		}},
	}
	spec, err := buildFieldResolvedSpec(field, &resolvedFieldBehaviorBinding{
		compute: &meta.FieldBehaviorComputeSpec{Store: false, Searchable: &searchable},
	}, nil, "auth", "model", nil)
	if err != nil {
		t.Fatalf("buildFieldResolvedSpec() error = %v", err)
	}
	if spec.Resolved.Searchable.Source != "@Compute.searchable" || spec.Resolved.Searchable.Value == nil || !*spec.Resolved.Searchable.Value {
		t.Fatalf("unexpected searchable resolution: %#v", spec.Resolved.Searchable)
	}
}

func TestAppendRelationToManyColumnConflict(t *testing.T) {
	appendRelationToManyColumnConflict(nil, "OneToMany")

	spec := &meta.FieldResolvedSpec{Migration: meta.FieldMigrationDecision{ShouldCreateColumn: true}}
	appendRelationToManyColumnConflict(spec, "OneToMany")
	if len(spec.Diagnostics) != 1 || spec.Diagnostics[0].Code != "CONFLICT_RELATION_TO_MANY_COLUMN" {
		t.Fatalf("expected conflict diagnostic, got %#v", spec.Diagnostics)
	}

	spec = &meta.FieldResolvedSpec{Migration: meta.FieldMigrationDecision{ShouldCreateColumn: true}}
	appendRelationToManyColumnConflict(spec, "ManyToMany")
	if len(spec.Diagnostics) != 1 {
		t.Fatalf("expected ManyToMany conflict, got %#v", spec.Diagnostics)
	}

	spec = &meta.FieldResolvedSpec{Migration: meta.FieldMigrationDecision{ShouldCreateColumn: false}}
	appendRelationToManyColumnConflict(spec, "OneToMany")
	if len(spec.Diagnostics) != 0 {
		t.Fatalf("did not expect diagnostic when ShouldCreateColumn=false: %#v", spec.Diagnostics)
	}
}

func TestTsParser_ParseModelServiceWithTypeParameters(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/generic_svc.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('GenericSvcModel')
export default class GenericSvcModel extends BaseModel {
  @Field({ type: 'varchar', size: 64 })
  public Name: string

  public static async FindOne<T>(id: string): Promise<T> {
    return {} as T
  }
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	if len(r.Model.Services) != 1 {
		t.Fatalf("expected one service, got %+v", r.Model.Services)
	}
	svc := r.Model.Services[0]
	if len(svc.TypeParameters) != 1 || svc.TypeParameters[0].Name != "T" {
		t.Fatalf("expected one type parameter T, got %+v", svc.TypeParameters)
	}
}

func TestTsParser_ParseModelWithExistingParentPathField(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/existing_parent.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('ExistingParentModel', { parentField: 'ParentId' })
export default class ExistingParentModel extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string

  @Field({ type: 'ManyToOne' })
  public ParentPath: string
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	// Only one ParentPath field should exist (the explicit one, not synthesized).
	count := 0
	var parentPath *meta.Field
	for _, f := range r.Model.Fields {
		if f.Name == "ParentPath" {
			count++
			parentPath = f
		}
	}
	if count != 1 {
		t.Fatalf("expected exactly one ParentPath field, got %d", count)
	}
	spec, err := parentPath.GetResolvedSpec()
	if err != nil {
		t.Fatalf("parse ParentPath resolved spec failed: %v", err)
	}
	if spec == nil || spec.Structural.FieldType != "ManyToOne" {
		t.Fatalf("expected explicit ParentPath field to be kept, got %+v", spec)
	}
}

func TestTsParser_ParseModelSynthesizesParentPathForTypingOnlyMember(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/typing_parent.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('TypingParentModel', { parentField: 'ParentId' })
export default class TypingParentModel extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string

  public ParentPath?: string
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	count := 0
	var parentPath *meta.Field
	for _, f := range r.Model.Fields {
		if f.Name == "ParentPath" {
			count++
			parentPath = f
		}
	}
	if count != 1 {
		t.Fatalf("expected exactly one ParentPath field, got %d", count)
	}
	if parentPath == nil || len(parentPath.Decorators) != 1 || parentPath.Decorators[0].Name != "Field" {
		t.Fatalf("expected synthesized @Field ParentPath, got %+v", parentPath)
	}
	spec, err := parentPath.GetResolvedSpec()
	if err != nil {
		t.Fatalf("parse ParentPath resolved spec failed: %v", err)
	}
	if spec == nil || spec.Structural.FieldType != "varchar" || !spec.Migration.ShouldCreateColumn {
		t.Fatalf("expected synthesized ParentPath column spec, got %+v", spec)
	}
}

func TestTsParser_ParseSkipsModelWithPublicStaticField(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/public_static.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('PublicStaticModel')
export default class PublicStaticModel extends BaseModel {
  @Field({ type: 'varchar', size: 64 })
  public Name: string

  public static DefaultName: string
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	found := false
	for _, f := range r.Model.Fields {
		if f.Name == "DefaultName" {
			found = true
			break
		}
	}
	if !found {
		t.Fatal("expected public static field to be kept")
	}
}

func TestAsInt_AllTypes(t *testing.T) {
	tests := []struct {
		name  string
		input any
		want  int
		ok    bool
	}{
		{name: "float64", input: float64(42), want: 42, ok: true},
		{name: "float32", input: float32(3.14), want: 3, ok: true},
		{name: "int", input: int(100), want: 100, ok: true},
		{name: "int32", input: int32(200), want: 200, ok: true},
		{name: "int64", input: int64(300), want: 300, ok: true},
		{name: "uint", input: uint(400), want: 400, ok: true},
		{name: "uint32", input: uint32(500), want: 500, ok: true},
		{name: "uint64", input: uint64(600), want: 600, ok: true},
		{name: "string", input: "not int", want: 0, ok: false},
		{name: "bool", input: true, want: 0, ok: false},
		{name: "nil", input: nil, want: 0, ok: false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			got, ok := asInt(tc.input)
			if ok != tc.ok || got != tc.want {
				t.Fatalf("asInt(%v) = (%d, %v), want (%d, %v)", tc.input, got, ok, tc.want, tc.ok)
			}
		})
	}
}

func TestParseDecoratorObjectArg_InvalidJSON(t *testing.T) {
	args := []*parser.Argument{
		{Type: "ObjectLiteral", Value: `{invalid}`},
	}
	_, err := parseDecoratorObjectArg(args, 0)
	if err == nil {
		t.Fatal("expected JSON parse error, got nil")
	}
}

func TestParseDecoratorObjectArg_NilAndNonObject(t *testing.T) {
	// nil when index out of range
	got, err := parseDecoratorObjectArg([]*parser.Argument{}, 0)
	if err != nil || got != nil {
		t.Fatalf("expected (nil, nil), got (%v, %v)", got, err)
	}

	// nil for non-ObjectLiteral type
	got, err = parseDecoratorObjectArg([]*parser.Argument{{Type: "StringLiteral", Value: `"hello"`}}, 0)
	if err != nil || got != nil {
		t.Fatalf("expected (nil, nil) for non-object, got (%v, %v)", got, err)
	}

	// nil for empty string value
	got, err = parseDecoratorObjectArg([]*parser.Argument{{Type: "ObjectLiteral", Value: "   "}}, 0)
	if err != nil || got != nil {
		t.Fatalf("expected (nil, nil) for empty value, got (%v, %v)", got, err)
	}
}

func TestParseDecoratorStringArg_EdgeCases(t *testing.T) {
	// empty args
	if got := parseDecoratorStringArg([]*parser.Argument{}, 0); got != "" {
		t.Fatalf("expected empty string, got %q", got)
	}
	// nil element
	if got := parseDecoratorStringArg([]*parser.Argument{nil}, 0); got != "" {
		t.Fatalf("expected empty string for nil, got %q", got)
	}
	// quoted value
	if got := parseDecoratorStringArg([]*parser.Argument{{Value: "  `quoted`  "}}, 0); got != "quoted" {
		t.Fatalf("expected 'quoted', got %q", got)
	}
	// double-quoted value
	if got := parseDecoratorStringArg([]*parser.Argument{{Value: `  "double"  `}}, 0); got != "double" {
		t.Fatalf("expected 'double', got %q", got)
	}
	// single-quoted value
	if got := parseDecoratorStringArg([]*parser.Argument{{Value: `  'single'  `}}, 0); got != "single" {
		t.Fatalf("expected 'single', got %q", got)
	}
}

func TestTsParser_CopyFalseField(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/copy_field.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('CopyPilot')
export default class CopyPilot extends BaseModel {
  @Field({ type: 'varchar', size: 64, copy: false })
  public Code: string

  @Field({ type: 'varchar', size: 64 })
  public Name: string
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		fieldByName[f.Name] = f
	}

	codeSpec, err := fieldByName["Code"].GetResolvedSpec()
	if err != nil || codeSpec == nil {
		t.Fatalf("Code resolved spec: err=%v", err)
	}
	if codeSpec.Structural.Copy == nil || *codeSpec.Structural.Copy {
		t.Fatalf("expected Copy=false on Code, got %#v", codeSpec.Structural.Copy)
	}

	nameSpec, err := fieldByName["Name"].GetResolvedSpec()
	if err != nil || nameSpec == nil {
		t.Fatalf("Name resolved spec: err=%v", err)
	}
	if nameSpec.Structural.Copy != nil {
		t.Fatalf("omitted copy must leave Structural.Copy nil, got %#v", nameSpec.Structural.Copy)
	}
}

func TestTsParser_ReadonlyTrueField(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/readonly_field.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('ReadonlyPilot')
export default class ReadonlyPilot extends BaseModel {
  @Field({ type: 'varchar', size: 64, readonly: true })
  public ExternalId: string

  @Field({ type: 'varchar', size: 64, readonly: false })
  public Code: string

  @Field({ type: 'varchar', size: 64 })
  public Name: string
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		fieldByName[f.Name] = f
	}

	ext := fieldByName["ExternalId"]
	if ext == nil || !ext.IsReadonly {
		t.Fatalf("expected ExternalId IsReadonly=true, got %#v", ext)
	}
	extSpec, err := ext.GetResolvedSpec()
	if err != nil || extSpec == nil || extSpec.Structural.Readonly == nil || !*extSpec.Structural.Readonly {
		t.Fatalf("expected Structural.Readonly=true: err=%v %#v", err, extSpec)
	}

	code := fieldByName["Code"]
	if code == nil || code.IsReadonly {
		t.Fatalf("readonly:false must not set IsReadonly, got %#v", code)
	}
	codeSpec, err := code.GetResolvedSpec()
	if err != nil || codeSpec == nil || codeSpec.Structural.Readonly != nil {
		t.Fatalf("readonly:false must leave Structural.Readonly nil: err=%v %#v", err, codeSpec)
	}

	name := fieldByName["Name"]
	if name == nil || name.IsReadonly {
		t.Fatalf("omitted readonly must leave IsReadonly false, got %#v", name)
	}
}

func TestTsParser_SecretTrueField(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/secret_field.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('SecretPilot')
export default class SecretPilot extends BaseModel {
  @Field({ type: 'varchar', size: 64, secret: true })
  public TokenHash: string

  @Field({ type: 'varchar', size: 64 })
  public Name: string
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		fieldByName[f.Name] = f
	}

	hash := fieldByName["TokenHash"]
	if hash == nil || !hash.IsSecret() {
		t.Fatalf("expected TokenHash IsSecret=true, got %#v", hash)
	}
	hashSpec, err := hash.GetResolvedSpec()
	if err != nil || hashSpec == nil || hashSpec.Structural.Secret == nil || !*hashSpec.Structural.Secret {
		t.Fatalf("expected Structural.Secret=true: err=%v %#v", err, hashSpec)
	}
	if hashSpec.Structural.Copy == nil || *hashSpec.Structural.Copy {
		t.Fatalf("secret default Copy=false, got %#v", hashSpec.Structural.Copy)
	}

	name := fieldByName["Name"]
	if name == nil || name.IsSecret() {
		t.Fatalf("omitted secret must leave IsSecret false, got %#v", name)
	}
}

func TestTsParser_RenameFromDropAfter(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/rename_field.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('RenamePilot')
export default class RenamePilot extends BaseModel {
  @Field({ type: 'varchar', size: 64, renameFrom: 'OldCode', dropAfter: '2.0.0' })
  public Code: string
}
`
	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		fieldByName[f.Name] = f
	}
	code := fieldByName["Code"]
	if code == nil {
		t.Fatal("missing Code")
	}
	spec, err := code.GetResolvedSpec()
	if err != nil || spec == nil {
		t.Fatalf("GetResolvedSpec: %v %#v", err, spec)
	}
	if spec.Structural.RenameFrom != "OldCode" || spec.Structural.DropAfter != "2.0.0" {
		t.Fatalf("structural = %#v", spec.Structural)
	}
}

func TestIsFieldIdentifier(t *testing.T) {
	if isFieldIdentifier("") || isFieldIdentifier("1a") || isFieldIdentifier("a-b") || isFieldIdentifier("a b") {
		t.Fatal("expected rejects")
	}
	if !isFieldIdentifier("_x") || !isFieldIdentifier("OldCode") || !isFieldIdentifier("a1") {
		t.Fatal("expected accepts")
	}
}

func TestIsVersionHintShape(t *testing.T) {
	if isVersionHintShape("") || isVersionHintShape(">=2.0.0") || isVersionHintShape("vault") {
		t.Fatal("expected rejects")
	}
	if !isVersionHintShape("2.0.0") || !isVersionHintShape("v2.0.0") || !isVersionHintShape("V1") {
		t.Fatal("expected accepts")
	}
}

func TestTsParser_RenameFromDropAfterRejectInvalid(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	cases := []struct {
		name    string
		options string
		want    string
	}{
		{name: "blank renameFrom", options: "renameFrom: '  '", want: "renameFrom must be a non-empty string"},
		{name: "self renameFrom", options: "renameFrom: 'Code'", want: "renameFrom must differ from the field name"},
		{name: "bad renameFrom ident", options: "renameFrom: 'old-code'", want: "renameFrom must be a valid field identifier"},
		{name: "digit renameFrom", options: "renameFrom: '1Old'", want: "renameFrom must be a valid field identifier"},
		{name: "non-string dropAfter", options: "dropAfter: 1", want: "dropAfter must be a non-empty string"},
		{name: "bad dropAfter shape", options: "dropAfter: '>=2.0.0'", want: "dropAfter must be a version like 2.0.0"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			path := "/virtual/modules/test/service/rename_bad.ts"
			content := fmt.Sprintf(`import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('RenameBad')
export default class RenameBad extends BaseModel {
  @Field({ type: 'varchar', size: 64, %s })
  public Code: string
}
`, tc.options)
			_, err := p.Parse(map[string]string{}, path, content)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("got %v, want %q", err, tc.want)
			}
		})
	}
}

func TestTsParser_ImageFieldUploadLimits(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/test", ApplicationStr: "test"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/test/service/image_limit_field.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('ImageLimitPilot')
export default class ImageLimitPilot extends BaseModel {
  @Field({
    type: 'image',
    maxUploadBytes: 2097152,
    maxWidth: 1024,
    maxHeight: 768,
  })
  public Avatar: string
}
`

	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("parse failed: %v", err)
	}
	fieldByName := map[string]*meta.Field{}
	for _, f := range r.Model.Fields {
		fieldByName[f.Name] = f
	}

	avatar := fieldByName["Avatar"]
	if avatar == nil {
		t.Fatalf("expected Avatar field")
	}
	if avatar.MaxUploadBytes != 2097152 {
		t.Fatalf("MaxUploadBytes = %d, want 2097152", avatar.MaxUploadBytes)
	}
	if avatar.MaxWidth != 1024 {
		t.Fatalf("MaxWidth = %d, want 1024", avatar.MaxWidth)
	}
	if avatar.MaxHeight != 768 {
		t.Fatalf("MaxHeight = %d, want 768", avatar.MaxHeight)
	}

	spec, err := avatar.GetResolvedSpec()
	if err != nil || spec == nil {
		t.Fatalf("Avatar resolved spec: err=%v", err)
	}
	if spec.Structural.MaxUploadBytes == nil || *spec.Structural.MaxUploadBytes != 2097152 {
		t.Fatalf("Structural.MaxUploadBytes = %#v", spec.Structural.MaxUploadBytes)
	}
	if spec.Structural.MaxWidth == nil || *spec.Structural.MaxWidth != 1024 {
		t.Fatalf("Structural.MaxWidth = %#v", spec.Structural.MaxWidth)
	}
	if spec.Structural.MaxHeight == nil || *spec.Structural.MaxHeight != 768 {
		t.Fatalf("Structural.MaxHeight = %#v", spec.Structural.MaxHeight)
	}
}

func TestApplyResolvedSpecToLegacyField_ClearsStaleImageUploadLimits(t *testing.T) {
	field := &meta.Field{
		Name:           "Avatar",
		FieldType:      "image",
		MaxUploadBytes: 2097152,
		MaxWidth:       1024,
		MaxHeight:      768,
	}
	spec := &meta.FieldResolvedSpec{
		FieldName: "Avatar",
		Structural: meta.FieldStructuralSpec{
			FieldType: "image",
		},
	}
	applyResolvedSpecToLegacyField(field, spec)
	if field.MaxUploadBytes != 0 || field.MaxWidth != 0 || field.MaxHeight != 0 {
		t.Fatalf("removed upload limits must clear to 0, got bytes=%d width=%d height=%d", field.MaxUploadBytes, field.MaxWidth, field.MaxHeight)
	}

	twoMiB := 2 * 1024 * 1024
	width := 800
	height := 600
	spec.Structural.MaxUploadBytes = &twoMiB
	spec.Structural.MaxWidth = &width
	spec.Structural.MaxHeight = &height
	applyResolvedSpecToLegacyField(field, spec)
	if field.MaxUploadBytes != twoMiB || field.MaxWidth != width || field.MaxHeight != height {
		t.Fatalf("reapplied limits: bytes=%d width=%d height=%d", field.MaxUploadBytes, field.MaxWidth, field.MaxHeight)
	}
}
