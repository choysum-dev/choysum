// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package backendtsparser

import (
	"errors"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/parser"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func newCoverageTsFileParser(path, content string) *tsFileParser {
	runtimeScope := newBackendParserTestScope()
	return &tsFileParser{
		runtimeScope: runtimeScope,
		ownerModule:  "demo",
		TsParser: &parser.TsParser{
			Path:    path,
			Content: content,
			Context: runtimeScope.Context(),
		},
	}
}

func TestTsFileParserParseModelClassFailure(t *testing.T) {
	p := newCoverageTsFileParser("/virtual/modules/demo/service/broken_class.ts", ``)
	prev := parseTSFileClassNode
	parseTSFileClassNode = func(*tsFileParser) (*parser.Class, error) {
		return nil, errors.New("class parse failed")
	}
	t.Cleanup(func() { parseTSFileClassNode = prev })

	_, _, _, err := p.parseModel()
	if err == nil || !strings.Contains(err.Error(), "failed to parse class") {
		t.Fatalf("parseModel err=%v", err)
	}
}

func TestTsFileParserParseImportFailure(t *testing.T) {
	p := newCoverageTsFileParser("/virtual/modules/demo/service/import_fail.ts", `export default class X {}`)
	prevImport := parseTSFileImports
	parseTSFileImports = func(*tsFileParser) error { return errors.New("import failed") }
	t.Cleanup(func() { parseTSFileImports = prevImport })
	if _, err := p.parse(); err == nil || !strings.Contains(err.Error(), "failed to parse import") {
		t.Fatalf("import error = %v", err)
	}
}

func TestTsFileParserParseExportFailure(t *testing.T) {
	p := newCoverageTsFileParser("/virtual/modules/demo/service/export_fail.ts", `export default class X {}`)
	prevExport := parseTSFileExports
	parseTSFileExports = func(*tsFileParser) error { return errors.New("export failed") }
	t.Cleanup(func() { parseTSFileExports = prevExport })
	if _, err := p.parse(); err == nil || !strings.Contains(err.Error(), "failed to parse export") {
		t.Fatalf("export error = %v", err)
	}
}

func TestTsFileParserParseModelFailure(t *testing.T) {
	p := newCoverageTsFileParser("/virtual/modules/demo/service/model_fail.ts", `export default class X {}`)
	prevModel := parseTSFileModel
	parseTSFileModel = func(*tsFileParser) (*meta.Model, *parser.Class, *parser.PropertyNode, error) {
		return nil, nil, nil, errors.New("model failed")
	}
	t.Cleanup(func() { parseTSFileModel = prevModel })
	if _, err := p.parse(); err == nil || !strings.Contains(err.Error(), "failed to parse model") {
		t.Fatalf("model error = %v", err)
	}
}

func TestScanModelDecoratorOptionsSkipsInvalidObjectLiteral(t *testing.T) {
	parent, company, order, softDelete := scanModelDecoratorOptions(&parser.Class{
		Decorators: []*parser.Decorator{{
			Name: "Model",
			Arguments: []*parser.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"parentField":"ParentId"`,
			}},
		}},
	})
	if parent != "" || company != nil || order != "" || softDelete != nil {
		t.Fatalf("invalid json should be ignored: parent=%q company=%v order=%q softDelete=%v", parent, company, order, softDelete)
	}
}

func TestApplyResolvedSpecsToModelFieldsNilModelOrClass(t *testing.T) {
	p := newCoverageTsFileParser("/virtual/modules/demo/service/nil_model.ts", "")
	if err := p.applyResolvedSpecsToModelFields(nil, &parser.Class{}); err != nil {
		t.Fatalf("nil model: %v", err)
	}
	if err := p.applyResolvedSpecsToModelFields(&meta.Model{}, nil); err != nil {
		t.Fatalf("nil class: %v", err)
	}
}

func TestApplyResolvedSpecsToModelFieldsNilAndPersistGuards(t *testing.T) {
	p := newCoverageTsFileParser("/virtual/modules/demo/service/nil_field.ts", "")
	field := &meta.Field{
		Name: "Name",
		Decorators: []*meta.Decorator{{
			Name: "Field",
			Arguments: []*meta.Argument{{
				Type:  "ObjectLiteral",
				Value: `{"type":"varchar","string":"Name"}`,
			}},
		}},
	}
	model := &meta.Model{Fields: []*meta.Field{nil, field}}
	if err := p.applyResolvedSpecsToModelFields(model, &parser.Class{}); err != nil {
		t.Fatalf("apply with nil field slot: %v", err)
	}

	prev := persistFieldResolvedSpec
	persistFieldResolvedSpec = func(*meta.Field, *meta.FieldResolvedSpec) error {
		return errors.New("persist failed")
	}
	t.Cleanup(func() { persistFieldResolvedSpec = prev })

	err := p.applyResolvedSpecsToModelFields(&meta.Model{Fields: []*meta.Field{field}}, &parser.Class{})
	if err == nil || !strings.Contains(err.Error(), "failed to persist resolved field Name") {
		t.Fatalf("persist hook err=%v", err)
	}
}

func TestTsFileParserParseModelDecoratorScanGuards(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	path := "/virtual/modules/demo/service/decorator_scan.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('ScanModel', { companyField: ' ', parentField: 'ParentId', orderBy: [{ field: 'Name', direction: 'asc' }] })
export default class ScanModel extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string
}
`
	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if r.Model.CompanyField != nil {
		t.Fatalf("blank companyField should be ignored, got %v", r.Model.CompanyField)
	}
}

func TestTsFileParserParseModelSkipsNonModelDecorators(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	path := "/virtual/modules/demo/service/non_model_decorator.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

function Injectable() { return () => {}; }

@Injectable()
@Model('DecoModel', { parentField: 'ParentId' })
export default class DecoModel extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string
}
`
	if _, err := p.Parse(map[string]string{}, path, content); err != nil {
		t.Fatalf("Parse: %v", err)
	}
}

func TestTsFileParserParseModelInvalidModelOptionsJSON(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)
	path := "/virtual/modules/demo/service/bad_model_opts.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('BadOpts', { parentField: 'ParentId', broken })
export default class BadOpts extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string
}
`
	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("Parse should tolerate invalid @Model options object: %v", err)
	}
	if r.Model == nil {
		t.Fatal("expected model despite invalid @Model options JSON")
	}
}

func TestTsFileParserParseModelOptionsAndNilFieldGuards(t *testing.T) {
	runtimeScope := newBackendParserTestScope()
	module := &meta.Module{Path: "/virtual/modules/demo", ApplicationStr: "demo"}
	p := NewTsParser(runtimeScope, module)

	path := "/virtual/modules/demo/service/model_options.ts"
	content := `import { Model, Field } from '../../core/service';
import BaseModel from './base';

@Model('OptionsModel', {
  parentField: 'ParentId',
  companyField: 'CompanyId',
  orderBy: [{ field: 'Name', direction: 'asc' }]
})
export default class OptionsModel extends BaseModel {
  @Field({ type: 'varchar' })
  public Name: string
}
`
	r, err := p.Parse(map[string]string{}, path, content)
	if err != nil {
		t.Fatalf("Parse: %v", err)
	}
	if r.Model.CompanyField == nil || *r.Model.CompanyField != "CompanyId" {
		t.Fatalf("companyField = %v", r.Model.CompanyField)
	}
	if strings.TrimSpace(r.Model.OrderBy) == "" {
		t.Fatal("expected encoded orderBy on model")
	}
	foundParentPath := false
	for _, field := range r.Model.Fields {
		if field != nil && field.Name == "ParentPath" {
			foundParentPath = true
			break
		}
	}
	if !foundParentPath {
		t.Fatal("expected synthesized ParentPath field")
	}
}

func TestFieldHasDecoratorGuards(t *testing.T) {
	if fieldHasDecorator(nil, "Field") {
		t.Fatal("nil field must not report a decorator")
	}
	if fieldHasDecorator(&meta.Field{}, "Field") {
		t.Fatal("undecorated field must not report @Field")
	}
	if fieldHasDecorator(&meta.Field{Decorators: []*meta.Decorator{nil, {Name: "Other"}}}, "Field") {
		t.Fatal("unrelated decorators must not match @Field")
	}
	if !fieldHasDecorator(&meta.Field{Decorators: []*meta.Decorator{{Name: "Field"}}}, "Field") {
		t.Fatal("expected @Field match")
	}
}
