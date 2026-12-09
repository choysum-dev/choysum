// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package generator

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestProtobufSyncProtoToDist_BundleModeSkips(t *testing.T) {
	t.Parallel()
	runtimeScope := newGeneratorScope(t)
	runtimeScope.cfg.Compile.BundleMode = string(config.BundleModeBundle)
	g := &protobufGenerator{
		runtimeScope: runtimeScope,
		module:       &meta.Module{ApplicationStr: "crm"},
		distAppDir:   filepath.Join(t.TempDir(), "dist-app"),
	}
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "crm.proto"), []byte(`syntax = "proto3";`), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := g.syncProtoToDist(nil, src); err != nil {
		t.Fatalf("bundle syncProtoToDist: %v", err)
	}
	if err := g.syncProtoToDistDirect(nil, src); err != nil {
		t.Fatalf("bundle syncProtoToDistDirect: %v", err)
	}
	if _, err := os.Stat(g.distAppDir); !os.IsNotExist(err) {
		t.Fatalf("bundle mode should not create dist app dir, err=%v", err)
	}
}

func TestProtobufCopyEmbeddedProtoFiles_WriteBlocked(t *testing.T) {
	t.Parallel()
	g := &protobufGenerator{}
	blocked := filepath.Join(t.TempDir(), "blocked")
	if err := os.WriteFile(blocked, []byte("not-a-dir"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := g.copyEmbeddedProtoFiles(blocked, true); err == nil {
		t.Fatal("expected copyEmbeddedProtoFiles to fail when dest is a file")
	}
}

func TestBuildWorkspaceGeneratedTSConfig_RequiresChoysumPath(t *testing.T) {
	t.Parallel()
	if _, err := buildWorkspaceGeneratedTSConfig(t.TempDir(), ""); err == nil || !strings.Contains(err.Error(), "defaultChoysumPath is required") {
		t.Fatalf("empty choysum path err = %v", err)
	}
	if _, err := buildWorkspaceGeneratedTSConfig(t.TempDir(), "/"); err == nil || !strings.Contains(err.Error(), "non-root") {
		t.Fatalf("root choysum path err = %v", err)
	}

	runtimeScope := newGeneratorScope(t)
	runtimeScope.cfg.DefaultChoysumPath = ""
	if _, err := ensureWorkspaceGeneratedTSConfig(runtimeScope); err == nil || !strings.Contains(err.Error(), "defaultChoysumPath is required") {
		t.Fatalf("ensure without choysum path err = %v", err)
	}
}

func TestServiceClientGenerate_NilContextEmptyModelsAndTypeParams(t *testing.T) {
	t.Parallel()
	runtimeScope := newGeneratorScope(t)
	protoDir := t.TempDir()
	serviceDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(protoDir, "partner.proto"), []byte("syntax = \"proto3\";"), 0o644); err != nil {
		t.Fatal(err)
	}
	gen := &serviceClientGenerator{
		runtimeScope:      runtimeScope,
		module:            &meta.Module{ApplicationStr: "crm"},
		modulesProtoDir:   protoDir,
		modulesServiceDir: serviceDir,
	}
	if results, err := gen.generate(nil, &meta.Application{Name: "crm", Models: nil}); err != nil || results != nil {
		t.Fatalf("empty models = %#v %v", results, err)
	}

	app := testApp()
	svc := app.Models[1].Services[0]
	svc.TypeParameters = []*meta.TypeParameter{
		{ReferenceIdent: "Partner", ModuleSpecPath: "@/partner/service/models"},
		{ReferenceIdent: "Other", ModuleSpecPath: "@/other"},
	}
	svc.ProtobufType = "google.protobuf.Empty"
	if _, err := gen.generate(context.Background(), app); err != nil {
		t.Fatalf("generate with type params: %v", err)
	}
}

func TestSelectSameNameModelsInPrimaryExtensionChain_MixedEmptyPathAnchor(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 3, 15, 12, 0, 0, 0, time.UTC)
	anchor := &meta.Model{
		BaseModel: meta.BaseModel{
			UpdatedAt: now.Add(time.Minute),
			Id:        sql.NullString{String: "anchor", Valid: true},
		},
		Name: "Partner",
	}
	other := &meta.Model{
		BaseModel: meta.BaseModel{
			UpdatedAt: now,
			Id:        sql.NullString{String: "other", Valid: true},
		},
		Name: "Partner",
		Path: "/modules/partner/service/models/partner.ts",
	}
	selected := selectSameNameModelsInPrimaryExtensionChain([]*meta.Model{other, anchor, nil})
	if len(selected) != 1 || selected[0] != anchor {
		t.Fatalf("empty-path anchor with path peers = %#v", selected)
	}
}
