// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package gots

import (
	"errors"
	"strings"
	"testing"

	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/types/descriptorpb"
	"google.golang.org/protobuf/types/pluginpb"
)

func TestGeneratorGenerate_SkipsNilAndEmptyDescriptors(t *testing.T) {
	g := NewGenerator()
	req := minimalRequest()
	req.ProtoFile = append(req.ProtoFile, nil, &descriptorpb.FileDescriptorProto{Name: strPtr("")})
	if _, err := g.Generate(req); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}

func TestGeneratorGenerate_MissingDescriptor(t *testing.T) {
	g := NewGenerator()
	req := minimalRequest()
	req.FileToGenerate = append(req.FileToGenerate, "missing.proto")
	if _, err := g.Generate(req); err == nil || !strings.Contains(err.Error(), "missing descriptor") {
		t.Fatalf("err = %v", err)
	}
}

func TestSummarizeResponse_Nil(t *testing.T) {
	if got := SummarizeResponse(nil); got != nil {
		t.Fatalf("got = %#v", got)
	}
}

func TestSummarizeGeneratedFile_FallbackServiceExports(t *testing.T) {
	content := `export const DemoService = {};
export const file_sample = fileDesc('');
export const DemoSchema = messageDesc(file_sample, 0);`
	s := SummarizeGeneratedFile("demo_pb.ts", content)
	if len(s.ServiceExports) == 0 || s.ServiceExports[0] != "DemoService" {
		t.Fatalf("service exports = %#v", s.ServiceExports)
	}
}

func TestDiffFileSummariesWithOptions_MessageShapeWhitelist(t *testing.T) {
	want := []FileSummary{{
		Name: "a_pb.ts",
		MessageShapes: map[string][]string{
			"Demo": {"id: string"},
			"Keep": {"ok: boolean"},
		},
	}}
	got := []FileSummary{{
		Name: "a_pb.ts",
		MessageShapes: map[string][]string{
			"Demo":  {"id: number"},
			"Keep":  {"ok: boolean"},
			"Extra": {"x: string"},
		},
	}}

	diffs := DiffFileSummariesWithOptions(want, got, DiffOptions{
		IgnoreMessageShapes: []string{"Demo"},
		IgnoreMessageShapesByFile: map[string][]string{
			"a_pb.ts": {"Extra"},
		},
	})
	if len(diffs) != 0 {
		t.Fatalf("expected whitelisted message shapes, got:\n%s", strings.Join(diffs, "\n"))
	}

	diffs = DiffFileSummaries(want, got)
	if len(diffs) == 0 {
		t.Fatal("expected diffs without whitelist")
	}
}

func TestDiffFileSummariesWithOptions_UnexpectedAndMissingFiles(t *testing.T) {
	want := []FileSummary{{Name: "want_only_pb.ts"}}
	got := []FileSummary{{Name: "got_only_pb.ts"}}
	diffs := DiffFileSummariesWithOptions(want, got, DiffOptions{IgnoreFiles: []string{}})
	joined := strings.Join(diffs, "\n")
	if !strings.Contains(joined, "missing file: want_only_pb.ts") || !strings.Contains(joined, "unexpected file: got_only_pb.ts") {
		t.Fatalf("diffs = %s", joined)
	}
}

func TestSplitIdentifierParts_SkipsEmptySegments(t *testing.T) {
	parts := splitIdentifierParts("__foo___bar__")
	if len(parts) != 2 || parts[0] != "foo" || parts[1] != "bar" {
		t.Fatalf("parts = %#v", parts)
	}
}

func TestIsSupportedTargetTSParameter_AllowsEmptyCommaSegments(t *testing.T) {
	if !isSupportedTargetTSParameter("target=ts,,") {
		t.Fatal("expected empty comma segments to be ignored")
	}
	if !isSupportedTargetTSParameter(" target=ts , import_extension=none ") {
		t.Fatal("expected trimmed whitelisted params")
	}
}

func TestGeneratorGenerate_RenderFileMarshalFailure(t *testing.T) {
	restoreGotsCoverageHooks(t)
	protoMarshalFn = func(proto.Message) ([]byte, error) { return nil, errGotsCoverage }
	g := NewGenerator()
	if _, err := g.Generate(minimalRequest()); err == nil {
		t.Fatal("expected marshal failure")
	}
}

func TestDiffFileSummariesWithOptions_MessageShapeMissing(t *testing.T) {
	want := []FileSummary{{
		Name:          "a_pb.ts",
		MessageShapes: map[string][]string{"Demo": {"id: string"}},
	}}
	got := []FileSummary{{
		Name:          "a_pb.ts",
		MessageShapes: map[string][]string{"Demo": {"id: number"}, "Other": {"x: string"}},
	}}
	diffs := DiffFileSummariesWithOptions(want, got, DiffOptions{})
	joined := strings.Join(diffs, "\n")
	if !strings.Contains(joined, "message shape mismatch") || !strings.Contains(joined, "unexpected message shape") {
		t.Fatalf("diffs = %s", joined)
	}
}

func TestGotsTypeHelperEdgeCases(t *testing.T) {
	if isOptionalField(nil, "proto3") {
		t.Fatal("nil field must not be optional")
	}
	if fieldTypeFor(&renderContext{}, nil) != "unknown" {
		t.Fatal("nil field type")
	}
	ctx := &renderContext{symbols: map[string]*symbol{}, currentFile: "x.proto"}
	f := &descriptorpb.FieldDescriptorProto{Type: descriptorpb.FieldDescriptorProto_TYPE_GROUP.Enum()}
	if scalarOrSymbolType(ctx, f) != "unknown" {
		t.Fatal("unknown scalar type")
	}
	if _, ok := mapFieldType(ctx, ".missing.MapEntry"); ok {
		t.Fatal("missing map symbol")
	}
	ctx.symbols[".m.Entry"] = &symbol{Kind: symbolMapEntry, MapFields: map[string]*descriptorpb.FieldDescriptorProto{"key": {}}}
	if _, ok := mapFieldType(ctx, ".m.Entry"); ok {
		t.Fatal("incomplete map entry fields")
	}
	if mapKeyTypeForRecordKey(nil) != "string" {
		t.Fatal("nil map key")
	}
	if resolveSymbolType(ctx, ".missing.Type") != "unknown" {
		t.Fatal("unknown symbol")
	}
	if splitIdentifierParts("___") != nil {
		t.Fatalf("all-empty parts = %#v", splitIdentifierParts("___"))
	}
	if got := splitIdentifierParts("a__b"); len(got) != 2 || got[0] != "a" || got[1] != "b" {
		t.Fatalf("split a__b = %#v", got)
	}
	if len(splitIdentifierParts("__")) != 0 {
		t.Fatal("expected empty split for bare underscores")
	}
	if splitIdentifierParts("@@@") != nil {
		t.Fatal("expected nil after sanitize empties input")
	}
	importCtx := &renderContext{imports: map[string]map[string]struct{}{}}
	importCtx.addImport("", "value:Skip")
	importCtx.addImport("./skip_pb", "")
	importCtx.addImportType("./peer_pb", "Peer")
	importCtx.addImportType("./peer_pb", "PeerAgain")
	importCtx.addImportValue("./peer_pb", "file_peer")
	if len(importCtx.imports) != 1 {
		t.Fatalf("imports = %#v", importCtx.imports)
	}
}

func TestGeneratorGenerate_EmptyDependencyAndNestedOutputPath(t *testing.T) {
	g := NewGenerator()
	fd := &descriptorpb.FileDescriptorProto{
		Name:        strPtr("dep_edge.proto"),
		Package:     strPtr("edge"),
		Dependency:  []string{"", "  "},
		MessageType: []*descriptorpb.DescriptorProto{{Name: strPtr("Ping")}},
	}
	req := &pluginpb.CodeGeneratorRequest{
		Parameter:      strPtr("target=ts"),
		FileToGenerate: []string{"dep_edge.proto"},
		ProtoFile:      []*descriptorpb.FileDescriptorProto{fd},
	}
	if _, err := g.Generate(req); err != nil {
		t.Fatalf("generate: %v", err)
	}
}

func restoreGotsCoverageHooks(t *testing.T) {
	t.Helper()
	origRel, origMarshal := filepathRelFn, protoMarshalFn
	t.Cleanup(func() {
		filepathRelFn = origRel
		protoMarshalFn = origMarshal
	})
}

func TestRelativeImportPath_FallbackOnRelError(t *testing.T) {
	restoreGotsCoverageHooks(t)
	filepathRelFn = func(string, string) (string, error) { return "", errGotsCoverage }
	if got := relativeImportPath("dir/a.proto", "dir/b.proto"); got == "" {
		t.Fatal("expected fallback rel path")
	}
}

func TestGeneratorGenerate_SkipsDependencyWithoutDescriptor(t *testing.T) {
	g := NewGenerator()
	main := &descriptorpb.FileDescriptorProto{
		Name:        strPtr("main.proto"),
		Package:     strPtr("sample"),
		Dependency:  []string{"missing_dep.proto"},
		MessageType: []*descriptorpb.DescriptorProto{{Name: strPtr("Demo")}},
	}
	req := &pluginpb.CodeGeneratorRequest{
		Parameter:      strPtr("target=ts"),
		FileToGenerate: []string{"main.proto"},
		ProtoFile:      []*descriptorpb.FileDescriptorProto{main},
	}
	if _, err := g.Generate(req); err != nil {
		t.Fatalf("generate: %v", err)
	}
}

func TestDiffFileSummariesWithOptions_MessageShapeAbsentInGot(t *testing.T) {
	want := []FileSummary{{Name: "a_pb.ts", MessageShapes: map[string][]string{"Demo": {"id: string"}, "Keep": {"x: int"}}}}
	got := []FileSummary{{Name: "a_pb.ts", MessageShapes: map[string][]string{"Keep": {"x: int"}, "Other": {"y: string"}}}}
	diffs := DiffFileSummariesWithOptions(want, got, DiffOptions{})
	joined := strings.Join(diffs, "\n")
	if !strings.Contains(joined, "message shape missing") {
		t.Fatalf("diffs = %s", joined)
	}
}

var errGotsCoverage = errors.New("gots coverage guard")

func TestGeneratorGenerate_MapEntryTopLevelSkipped(t *testing.T) {
	g := NewGenerator()
	fd := &descriptorpb.FileDescriptorProto{
		Name:    strPtr("map_only.proto"),
		Package: strPtr("sample"),
		MessageType: []*descriptorpb.DescriptorProto{{
			Name: strPtr("TagMapEntry"),
			Options: &descriptorpb.MessageOptions{
				MapEntry: boolPtr(true),
			},
			Field: []*descriptorpb.FieldDescriptorProto{
				{Name: strPtr("key"), Number: int32Ptr(1), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum()},
				{Name: strPtr("value"), Number: int32Ptr(2), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum()},
			},
		}, {
			Name: strPtr("Holder"),
			Field: []*descriptorpb.FieldDescriptorProto{{
				Name: strPtr("tags"), Number: int32Ptr(1), Label: descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(),
				Type: descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(), TypeName: strPtr(".sample.TagMapEntry"),
			}},
		}},
	}
	req := &pluginpb.CodeGeneratorRequest{
		Parameter:      strPtr("target=ts"),
		FileToGenerate: []string{"map_only.proto"},
		ProtoFile:      []*descriptorpb.FileDescriptorProto{fd},
	}
	resp, err := g.Generate(req)
	if err != nil {
		t.Fatalf("generate: %v", err)
	}
	if len(resp.GetFile()) != 1 {
		t.Fatalf("files = %d", len(resp.GetFile()))
	}
	if !strings.Contains(resp.GetFile()[0].GetContent(), "export type Holder") {
		t.Fatal("expected Holder message in output")
	}
}
