// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package parser

import (
	"testing"
)

func TestParseExport_NilMapAndReexports(t *testing.T) {
	t.Parallel()
	p := &TsParser{
		Path: "/virtual/modules/test/service/edge.ts",
		Content: "" +
			"import { Named as Alias } from './named';\n" +
			"import Local from './local';\n" +
			"export { Alias };\n" +
			"export { default as ReDefault } from './other';\n" +
			"export type { TypeOnly } from './types';\n" +
			"export default Local;\n",
	}
	// ExportsMap starts nil — ParseExport must allocate.
	if err := p.ParseExport(nil); err != nil {
		t.Fatalf("ParseExport: %v", err)
	}
	if p.ExportsMap == nil {
		t.Fatal("ExportsMap still nil")
	}
	if got := p.ExportsMap["Alias"]; got == nil || got.ReferenceIdent != "Named" {
		t.Fatalf("Alias export = %#v", got)
	}
	if got := p.ExportsMap["ReDefault"]; got == nil || got.ReferenceIdent != "default" {
		t.Fatalf("ReDefault = %#v", got)
	}
	if got := p.ExportsMap["default"]; got == nil {
		t.Fatal("missing default export")
	} else if got.ReferenceIdent != "default" || got.ModuleSpecPath != "/virtual/modules/test/service/local" {
		// export default Local resolves through the default import of Local.
		t.Fatalf("default export = %#v", got)
	}
	if got := p.ExportsMap["TypeOnly"]; got == nil || !got.IsTypeOnly {
		t.Fatalf("TypeOnly export should be present and type-only, got %#v", got)
	}
}

func TestConvertReferenceWithModuleSpec_StarImport(t *testing.T) {
	t.Parallel()
	p := &TsParser{
		Path: "/virtual/modules/test/service/star.ts",
		ImportsMap: map[string]*Import{
			"helpers": {
				ReferenceIdent: "*",
				ModuleSpecPath: "/virtual/modules/test/shared/helpers",
			},
			"Named": {
				ReferenceIdent: "Named",
				ModuleSpecPath: "/virtual/modules/test/service/named",
			},
		},
		ExportsMap: map[string]*Export{},
	}

	mod, ref := p.ConvertReferenceWithModuleSpec("helpers")
	if mod != "/virtual/modules/test/shared/helpers" || ref != "" {
		t.Fatalf("star import convert = %q,%q", mod, ref)
	}
	mod, ref = p.ConvertReferenceWithModuleSpec("Named")
	if mod != "/virtual/modules/test/service/named" || ref != "Named" {
		t.Fatalf("named import convert = %q,%q", mod, ref)
	}
	mod, ref = p.ConvertReferenceWithModuleSpec("Missing")
	if mod != "/virtual/modules/test/service/star" || ref != "Missing" {
		t.Fatalf("missing import fallback = %q,%q", mod, ref)
	}
}

func TestTsgoNodeHelpers_NilAndKinds(t *testing.T) {
	t.Parallel()
	text, start, end, line, col := tsgoNodeStableInfo(nil, nil)
	if text != "" || start != 0 || end != 0 || line != 0 || col != 0 {
		t.Fatalf("nil stable info = %q %d %d %d %d", text, start, end, line, col)
	}
	if got := tsgoNodeTypeName(nil); got != "" {
		t.Fatalf("nil type name = %q", got)
	}
}
