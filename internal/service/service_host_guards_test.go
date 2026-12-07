// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/dynamicpb"
)

func TestParseProtoFiles_SkipsStreamingMethods(t *testing.T) {
	root := t.TempDir()
	protoPath := filepath.Join(root, "stream.proto")
	body := `syntax = "proto3";
package streamguard;

service StreamGuard {
  rpc Watch(stream WatchReq) returns (WatchResp);
  rpc Push(WatchReq) returns (stream WatchResp);
  rpc Bidi(stream WatchReq) returns (stream WatchResp);
  rpc Ping(WatchReq) returns (WatchResp);
}

message WatchReq { string msg = 1; }
message WatchResp { string msg = 1; }
`
	if err := os.WriteFile(protoPath, []byte(body), 0o644); err != nil {
		t.Fatalf("write proto: %v", err)
	}
	svc := &ApplicationService{
		runtimeScope:     newHelperScope(t.TempDir()),
		protoImportPaths: []string{root},
	}
	descs, err := svc.parseProtoFiles([]string{protoPath})
	if err != nil {
		t.Fatalf("parseProtoFiles: %v", err)
	}
	if len(descs) != 1 || descs[0].ServiceName != "streamguard.StreamGuard" {
		t.Fatalf("descs = %#v", descs)
	}
	if len(descs[0].Methods) != 1 || descs[0].Methods[0].MethodName != "Ping" {
		t.Fatalf("methods = %#v", descs[0].Methods)
	}
	if len(descs[0].Streams) != 0 {
		t.Fatalf("streams = %#v", descs[0].Streams)
	}
}

func TestServiceDescs_AssetFallbackWalkAndOutsideRoot(t *testing.T) {
	t.Run("blank proto root reads assets", func(t *testing.T) {
		root := t.TempDir()
		assets := filepath.Join(root, "assets")
		if err := os.MkdirAll(assets, 0o755); err != nil {
			t.Fatalf("mkdir assets: %v", err)
		}
		body := `syntax = "proto3";
package assetfallback;

service PingService {
  rpc Ping(PingReq) returns (PingResp);
}

message PingReq {}
message PingResp {}
`
		if err := os.WriteFile(filepath.Join(assets, "ping.proto"), []byte(body), 0o644); err != nil {
			t.Fatalf("write proto: %v", err)
		}
		svc := &ApplicationService{
			runtimeScope:     newHelperScope(root),
			name:             "assetfallback",
			appDistPath:      root,
			protoRootDir:     "   ",
			protoImportPaths: []string{assets},
		}
		descs, err := svc.ServiceDescs()
		if err != nil {
			t.Fatalf("ServiceDescs: %v", err)
		}
		var sawPing, sawWorker bool
		for _, desc := range descs {
			switch desc.ServiceName {
			case "assetfallback.PingService":
				sawPing = true
			case "assetfallback.TaskWorker":
				sawWorker = true
			}
		}
		if !sawPing || !sawWorker {
			t.Fatalf("descs = %#v", serviceNames(descs))
		}
	})

	t.Run("unreadable proto directory fails the walk", func(t *testing.T) {
		if os.Geteuid() == 0 {
			t.Skip("mode 000 does not block root")
		}
		root := t.TempDir()
		blocked := filepath.Join(root, "blocked")
		if err := os.Mkdir(blocked, 0o755); err != nil {
			t.Fatalf("mkdir blocked: %v", err)
		}
		if err := os.Chmod(blocked, 0); err != nil {
			t.Fatalf("chmod blocked: %v", err)
		}
		t.Cleanup(func() { _ = os.Chmod(blocked, 0o755) })
		if _, err := os.ReadDir(blocked); err == nil {
			t.Skip("filesystem ignores mode 000; unreadable walk not exercised")
		}

		svc := &ApplicationService{
			runtimeScope: newHelperScope(root),
			name:         "walkguard",
			appDistPath:  root,
			protoRootDir: root,
		}
		if _, err := svc.ServiceDescs(); err == nil {
			t.Fatal("expected walk error for an unreadable proto directory")
		}
	})

	t.Run("proto outside the import root is skipped", func(t *testing.T) {
		protoRoot := t.TempDir()
		importRoot := t.TempDir()
		body := `syntax = "proto3";
package outsideguard;

service PingService {
  rpc Ping(PingReq) returns (PingResp);
}

message PingReq {}
message PingResp {}
`
		if err := os.WriteFile(filepath.Join(protoRoot, "out.proto"), []byte(body), 0o644); err != nil {
			t.Fatalf("write proto: %v", err)
		}
		svc := &ApplicationService{
			runtimeScope:     newHelperScope(protoRoot),
			name:             "outsideguard",
			appDistPath:      protoRoot,
			protoRootDir:     protoRoot,
			protoImportPaths: []string{importRoot},
		}
		descs, err := svc.ServiceDescs()
		if err != nil {
			t.Fatalf("ServiceDescs: %v", err)
		}
		if len(descs) != 1 || descs[0].ServiceName != "outsideguard.TaskWorker" {
			t.Fatalf("descs = %#v", serviceNames(descs))
		}
	})
}

func TestServiceScripts_UnreadableIndex(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("mode 000 does not block root")
	}
	dir := t.TempDir()
	script := filepath.Join(dir, "index.js")
	if err := os.WriteFile(script, []byte("keep"), 0o644); err != nil {
		t.Fatalf("write script: %v", err)
	}
	if err := os.Chmod(script, 0); err != nil {
		t.Fatalf("chmod script: %v", err)
	}
	t.Cleanup(func() { _ = os.Chmod(script, 0o644) })
	if _, err := os.ReadFile(script); err == nil {
		t.Skip("filesystem ignores mode 000; unreadable index not exercised")
	}

	scripts := (&ApplicationService{scriptDistPath: dir}).ServiceScripts()
	if scripts != nil {
		t.Fatalf("unreadable index.js = %#v", scripts)
	}
}

func TestNewApplicationService_MissingDist(t *testing.T) {
	runtimeScope := newHelperScope(t.TempDir())
	svc, err := NewApplicationService(runtimeScope, "auth", nil)
	if svc != nil || !os.IsNotExist(err) {
		t.Fatalf("NewApplicationService(missing dist) = (%v, %v)", svc, err)
	}
}

func TestUnaryAndMethodHandler_AuthAndSuccess(t *testing.T) {
	loader.Global().RegisterProto("unaryguard/echo.proto", `syntax = "proto3";
package unaryguard;

service Echo {
  rpc Ping(PingReq) returns (PingReply);
}

message PingReq {}
message PingReply { string msg = 1; }
`)
	methodDesc, err := loader.Global().GetMethodDescriptor("unaryguard.Echo.Ping")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	packageName := methodDesc.ParentFile().Package().Name()
	serviceName := methodDesc.Parent().Name()

	t.Run("missing identity is unauthenticated", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = nil
		svc := &ApplicationService{runtimeScope: runtimeScope, jsExecutor: &stubJsExecutor{}}
		handler := svc.unaryHandler(packageName, serviceName, methodDesc.Name(), methodDesc.Output())

		_, err := handler(context.Background(), dynamicpb.NewMessage(methodDesc.Input()))
		if status.Code(err) != codes.Unauthenticated || status.Convert(err).Message() != "missing identity" {
			t.Fatalf("unary auth error = %v", err)
		}
	})

	t.Run("nil interceptor returns the unary message", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = false
		svc := &ApplicationService{runtimeScope: runtimeScope, jsExecutor: &stubJsExecutor{}}
		handler := svc.methodHandler(packageName, serviceName, methodDesc)

		resp, err := handler(nil, context.Background(), func(msg any) error {
			if _, ok := msg.(*dynamicpb.Message); !ok {
				t.Fatalf("decode target = %T", msg)
			}
			return nil
		}, nil)
		if err != nil {
			t.Fatalf("methodHandler: %v", err)
		}
		if _, ok := resp.(*dynamicpb.Message); !ok {
			t.Fatalf("response = %T", resp)
		}
	})
}

func serviceNames(descs []*grpc.ServiceDesc) []string {
	names := make([]string, 0, len(descs))
	for _, desc := range descs {
		if desc == nil {
			names = append(names, "")
			continue
		}
		names = append(names, desc.ServiceName)
	}
	return names
}
