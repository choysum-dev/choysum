// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsbridge

import (
	"context"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"google.golang.org/grpc/metadata"
)

func TestDoUnaryCall_MissingDescriptor_Residuals(t *testing.T) {
	loader.ResetGlobalForTests()
	t.Cleanup(loader.ResetGlobalForTests)

	pl := loader.New()
	pl.RegisterProto("demo/h8.proto", `
syntax = "proto3";
package demo;
message Req { string name = 1; }
message Resp { string name = 1; }
service Svc { rpc Echo(Req) returns (Resp); }
`)

	_, err := doUnaryCall(context.Background(), pl, "demo.Svc", "demo.Svc.Missing", "/demo.Svc/Missing", map[string]interface{}{})
	if err == nil || !strings.Contains(err.Error(), "failed to load method descriptor") {
		t.Fatalf("missing descriptor = %v", err)
	}
}

func TestCloneMetadataAndRegisterProto_Residuals(t *testing.T) {
	if got := cloneMetadata(nil); len(got) != 0 {
		t.Fatalf("nil clone = %#v, want empty metadata", got)
	}
	src := metadata.Pairs("k", "v")
	cloned := cloneMetadata(src)
	if len(cloned.Get("k")) != 1 || cloned.Get("k")[0] != "v" {
		t.Fatalf("clone = %#v", cloned)
	}
	src["k"][0] = "changed"
	if cloned.Get("k")[0] != "v" {
		t.Fatal("clone must be independent of source value-slice mutations")
	}

	loader.ResetGlobalForTests()
	t.Cleanup(loader.ResetGlobalForTests)
	pl := loader.New()
	fn := registerProtoFunc(pl)
	engine := newTestQuickjsEngine(t)
	ret := fn(engine.Ctx, engine.Ctx.Undefined(), nil)
	defer ret.Free()
	if !ret.IsException() {
		t.Fatal("registerProto with no args should throw")
	}
	exc := engine.Ctx.Exception()
	if exc == nil || !strings.Contains(exc.Error(), "argument") {
		t.Fatalf("registerProto no-arg exception = %v", exc)
	}
}
