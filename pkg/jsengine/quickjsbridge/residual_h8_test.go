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
	t.Parallel()
	loader.ResetGlobalForTests()
	t.Cleanup(loader.ResetGlobalForTests)

	pl := loader.New()
	_, err := doUnaryCall(context.Background(), pl, "demo.Svc", "demo.Svc.Missing", "/demo.Svc/Missing", map[string]interface{}{})
	if err == nil || !strings.Contains(err.Error(), "failed to load method descriptor") {
		t.Fatalf("missing descriptor = %v", err)
	}
}

func TestCloneMetadataAndRegisterProto_Residuals(t *testing.T) {
	t.Parallel()

	if got := cloneMetadata(nil); got != nil && len(got) != 0 {
		t.Fatalf("nil clone = %#v", got)
	}
	src := metadata.Pairs("k", "v")
	cloned := cloneMetadata(src)
	if len(cloned.Get("k")) != 1 || cloned.Get("k")[0] != "v" {
		t.Fatalf("clone = %#v", cloned)
	}
	src.Set("k", "changed")
	if cloned.Get("k")[0] != "v" {
		t.Fatal("clone must be independent of source mutations")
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
	_ = engine.Ctx.Exception()
}
