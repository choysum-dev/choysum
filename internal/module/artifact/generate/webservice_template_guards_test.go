// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package generator

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestWebServiceGenerate_TypeParametersAndEmptyReturn(t *testing.T) {
	t.Parallel()
	runtimeScope := newGeneratorScope(t)
	moduleSpecPath, referenceIdent := meta.BaseModelModuleSpec(runtimeScope)
	outDir := t.TempDir()

	app := &meta.Application{
		Name: "crm",
		Models: []*meta.Model{{
			Name: "Partner",
			Path: "@/crm/models/partner.ts",
			Services: []*meta.Service{{
				Name:                  "CreatePartner",
				AccessibilityModifier: "public",
				IsStatic:              true,
				ProtobufType:          "google.protobuf.Empty",
				TypeParameters: []*meta.TypeParameter{
					{ReferenceIdent: referenceIdent, ModuleSpecPath: moduleSpecPath},
					{ReferenceIdent: "Other", ModuleSpecPath: "/virtual/other"},
				},
				Parameters: []*meta.Parameter{{Name: "partner_id", ProtobufType: "string"}},
			}},
		}},
	}

	results, err := (&webServiceGenerator{
		runtimeScope:  runtimeScope,
		module:        &meta.Module{ApplicationStr: "crm"},
		modulesWebDir: outDir,
	}).generate(app)
	if err != nil {
		t.Fatalf("generate: %v", err)
	}
	if len(results) != 1 {
		t.Fatalf("results = %#v", results)
	}
	body, err := os.ReadFile(filepath.Join(outDir, "service.ts"))
	if err != nil {
		t.Fatalf("read service.ts: %v", err)
	}
	text := string(body)
	if !strings.Contains(text, "CreateWebApiService<typeof Partner.CreatePartner<Partner, any>>") {
		t.Fatalf("expected typed service wrapper, got %s", text)
	}
	if !strings.Contains(text, "undefined") {
		t.Fatalf("expected undefined return type for Empty, got %s", text)
	}
}
