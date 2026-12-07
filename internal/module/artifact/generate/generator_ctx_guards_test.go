// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package generator

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/internal/module/artifact/staging"
	"github.com/choysum-dev/choysum/pkg/meta"
)

func TestGenerateCtxNilContextUsesBackground(t *testing.T) {
	t.Parallel()
	g := &grpcGenerator{module: &meta.Module{}}
	results, err := g.GenerateCtx(nil)
	if err != nil {
		t.Fatalf("GenerateCtx(nil): %v", err)
	}
	if results != nil {
		t.Fatalf("results = %#v", results)
	}
}

func TestProtobufSyncProtoToDistNilContext(t *testing.T) {
	t.Parallel()
	runtimeScope := newGeneratorScope(t)
	g := &protobufGenerator{
		runtimeScope: runtimeScope,
		module:       &meta.Module{ApplicationStr: "crm"},
		distAppDir:   t.TempDir(),
	}
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "crm.proto"), []byte(`syntax = "proto3";`), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx := staging.WithTmpRoot(context.Background(), t.TempDir())
	if err := g.syncProtoToDist(ctx, src); err != nil {
		t.Fatalf("syncProtoToDist: %v", err)
	}
}

func TestProtobufSyncProtoToDistDirectCanceled(t *testing.T) {
	t.Parallel()
	runtimeScope := newGeneratorScope(t)
	g := &protobufGenerator{
		runtimeScope: runtimeScope,
		module:       &meta.Module{ApplicationStr: "crm"},
		distAppDir:   t.TempDir(),
	}
	src := t.TempDir()
	if err := os.WriteFile(filepath.Join(src, "crm.proto"), []byte(`syntax = "proto3";`), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := g.syncProtoToDistDirect(ctx, src); err == nil {
		t.Fatal("expected canceled")
	}
}
