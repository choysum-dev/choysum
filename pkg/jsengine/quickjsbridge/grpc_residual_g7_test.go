// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package quickjsbridge

import (
	"context"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/grpc/loader"
)

func TestDoUnaryCallRequestConvertFailure(t *testing.T) {
	loader.ResetGlobalForTests()
	t.Cleanup(loader.ResetGlobalForTests)

	pl := loader.New()
	pl.RegisterProto("demo/g7.proto", `
syntax = "proto3";
package demo;
message Req { string name = 1; }
message Resp { string name = 1; }
service Svc { rpc Echo(Req) returns (Resp); }
`)

	_, err := doUnaryCall(context.Background(), pl, "demo.Svc", "demo.Svc.Echo", "/demo.Svc/Echo", map[string]interface{}{
		"name": []string{"not-a-string"},
	})
	if err == nil || !strings.Contains(err.Error(), "failed to convert request") {
		t.Fatalf("doUnaryCall convert = %v", err)
	}
}
