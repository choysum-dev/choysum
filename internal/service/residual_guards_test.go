// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/bufbuild/protocompile"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/oerrors"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/reflect/protoreflect"
)

func TestInvocationRuntimeHandleErrorResidualBranches(t *testing.T) {
	t.Parallel()
	runtime := invocationRuntime{runtimeScope: &taskWorkerTestScope{
		ctx: context.Background(),
		cfg: &config.Config{},
		db:  newTaskExecutionStoreTestDB(t),
	}}

	if _, err := runtime.handleError(context.DeadlineExceeded); status.Code(err) != codes.DeadlineExceeded {
		t.Fatalf("deadline exceeded = %v", err)
	}

	prevAttach := attachInvocationErrorInfo
	attachInvocationErrorInfo = func(st *status.Status, _ *oerrors.ErrorInfo) (*status.Status, error) {
		return nil, errors.New("attach failed")
	}
	t.Cleanup(func() { attachInvocationErrorInfo = prevAttach })

	infoErr := oerrors.FromInfo(&oerrors.ErrorInfo{
		Domain: "svc", Code: "E2", Message: "detail fail", GrpcCode: int32(codes.Aborted),
	}, nil)
	if _, err := runtime.handleError(infoErr); status.Code(err) != codes.Aborted {
		t.Fatalf("attach failure fallback = %v", err)
	}
}

func TestSafeStaticPathAbsFailures(t *testing.T) {
	t.Parallel()

	t.Run("base abs failure", func(t *testing.T) {
		t.Parallel()
		prev := serviceSafeStaticPathAbs
		serviceSafeStaticPathAbs = func(string) (string, error) {
			return "", errors.New("base abs failed")
		}
		t.Cleanup(func() { serviceSafeStaticPathAbs = prev })

		if got, ok := safeStaticPath("/web/root", "/web/page.html", "/web/"); ok || got != "" {
			t.Fatalf("base abs fail = (%q,%v)", got, ok)
		}
	})

	t.Run("candidate abs failure", func(t *testing.T) {
		t.Parallel()
		prev := serviceSafeStaticPathAbs
		calls := 0
		serviceSafeStaticPathAbs = func(path string) (string, error) {
			calls++
			if calls == 1 {
				return "/web/root", nil
			}
			return "", errors.New("candidate abs failed")
		}
		t.Cleanup(func() { serviceSafeStaticPathAbs = prev })

		if got, ok := safeStaticPath("/web/root", "/web/page.html", "/web/"); ok || got != "" {
			t.Fatalf("candidate abs fail = (%q,%v)", got, ok)
		}
	})

	t.Run("rel failure", func(t *testing.T) {
		t.Parallel()
		prevAbs := serviceSafeStaticPathAbs
		prevRel := serviceSafeStaticPathRel
		serviceSafeStaticPathAbs = filepath.Abs
		serviceSafeStaticPathRel = func(string, string) (string, error) {
			return "", errors.New("rel failed")
		}
		t.Cleanup(func() {
			serviceSafeStaticPathAbs = prevAbs
			serviceSafeStaticPathRel = prevRel
		})

		root := t.TempDir()
		if got, ok := safeStaticPath(root, "/web/page.html", "/web/"); ok || got != "" {
			t.Fatalf("rel fail = (%q,%v)", got, ok)
		}
	})
}

func TestParseProtoFilesSkipsRelativeErrors(t *testing.T) {
	t.Parallel()
	svc := &ApplicationService{
		runtimeScope:     newHelperScope(t.TempDir()),
		protoImportPaths: []string{filepath.Join(t.TempDir(), "import-root")},
	}
	descs, err := svc.parseProtoFiles([]string{"/definitely/not/under/import/x.proto"})
	if err != nil || len(descs) != 0 {
		t.Fatalf("outside proto = (%#v,%v)", descs, err)
	}

	prev := serviceProtoRelPath
	serviceProtoRelPath = func(string, string) (string, error) {
		return "", errors.New("rel failed")
	}
	t.Cleanup(func() { serviceProtoRelPath = prev })

	descs, err = svc.parseProtoFiles([]string{filepath.Join(svc.protoImportPaths[0], "broken.proto")})
	if err != nil || len(descs) != 0 {
		t.Fatalf("rel error proto = (%#v,%v)", descs, err)
	}
}

func TestServiceDescs_SkipsRegisterRelAndReadFailures(t *testing.T) {
	importRoot := t.TempDir()
	protoPath := filepath.Join(importRoot, "ping.proto")
	if err := os.WriteFile(protoPath, []byte(`syntax = "proto3";
package regguard;

service PingService {
  rpc Ping(PingReq) returns (PingResp);
}

message PingReq {}
message PingResp {}
`), 0o644); err != nil {
		t.Fatalf("write proto: %v", err)
	}

	svc := &ApplicationService{
		runtimeScope:     newHelperScope(importRoot),
		name:             "regguard",
		appDistPath:      importRoot,
		protoRootDir:     importRoot,
		protoImportPaths: []string{importRoot},
	}

	prevRel := serviceRegisterProtoRelPath
	serviceRegisterProtoRelPath = func(string, string) (string, error) {
		return "", errors.New("register rel failed")
	}
	t.Cleanup(func() { serviceRegisterProtoRelPath = prevRel })

	descs, err := svc.ServiceDescs()
	if err != nil {
		t.Fatalf("ServiceDescs: %v", err)
	}
	if !serviceDescSetHas(descs, "regguard.TaskWorker") {
		t.Fatalf("descs = %#v", serviceNames(descs))
	}

	serviceRegisterProtoRelPath = filepath.Rel
	prevRead := serviceReadProtoContent
	serviceReadProtoContent = func(string) ([]byte, error) {
		return nil, errors.New("read failed")
	}
	t.Cleanup(func() { serviceReadProtoContent = prevRead })

	descs, err = svc.ServiceDescs()
	if err != nil {
		t.Fatalf("ServiceDescs after read failure: %v", err)
	}
	if !serviceDescSetHas(descs, "regguard.TaskWorker") {
		t.Fatalf("descs after read failure = %#v", serviceNames(descs))
	}
}

func serviceDescSetHas(descs []*grpc.ServiceDesc, name string) bool {
	for _, desc := range descs {
		if desc != nil && desc.ServiceName == name {
			return true
		}
	}
	return false
}

func TestNewApplicationService_DefaultsEmptyBundleMode(t *testing.T) {
	root := t.TempDir()
	bundles := filepath.Join(root, "bundles")
	if err := os.MkdirAll(bundles, 0o755); err != nil {
		t.Fatalf("mkdir bundles: %v", err)
	}

	prev := newApplicationServiceRuntimeOptionsFromScope
	newApplicationServiceRuntimeOptionsFromScope = func(scope.Scope) runtimeOptions {
		return runtimeOptions{distPath: root}
	}
	t.Cleanup(func() { newApplicationServiceRuntimeOptionsFromScope = prev })

	svc, err := NewApplicationService(newHelperScope(root), "auth", nil)
	if err != nil {
		t.Fatalf("NewApplicationService: %v", err)
	}
	wantDist := filepath.Join(root, "bundles")
	if svc.appDistPath != wantDist || svc.scriptDistPath != wantDist {
		t.Fatalf("bundle paths = app %q script %q, want %q", svc.appDistPath, svc.scriptDistPath, wantDist)
	}
}

func TestTaskWorkerDescriptorSetFromFileGuards(t *testing.T) {
	t.Parallel()

	compileFile := func(t *testing.T, path, content string) protoreflect.FileDescriptor {
		t.Helper()
		resolver := &protocompile.SourceResolver{
			Accessor: protocompile.SourceAccessorFromMap(map[string]string{path: content}),
		}
		compiler := protocompile.Compiler{Resolver: protocompile.WithStandardImports(resolver)}
		files, err := compiler.Compile(context.Background(), path)
		if err != nil {
			t.Fatalf("Compile(%s): %v", path, err)
		}
		return files[0]
	}

	t.Run("missing service", func(t *testing.T) {
		t.Parallel()
		fd := compileFile(t, "empty.proto", `syntax = "proto3"; package tw; message Empty {}`)
		if _, err := taskWorkerDescriptorSetFromFile(fd); err == nil {
			t.Fatal("expected missing service error")
		}
	})

	t.Run("missing method", func(t *testing.T) {
		t.Parallel()
		fd := compileFile(t, "noservice.proto", `syntax = "proto3"; package tw; service Worker {}`)
		if _, err := taskWorkerDescriptorSetFromFile(fd); err == nil {
			t.Fatal("expected missing method error")
		}
	})

}

func TestTaskWorkerDescriptorSetFromFileHookFailureIsCached(t *testing.T) {
	appName := "twhookfail"
	taskWorkerMu.Lock()
	delete(taskWorkerCache, appName)
	delete(taskWorkerErrs, appName)
	taskWorkerMu.Unlock()
	t.Cleanup(func() {
		taskWorkerMu.Lock()
		delete(taskWorkerCache, appName)
		delete(taskWorkerErrs, appName)
		taskWorkerMu.Unlock()
	})

	prev := taskWorkerDescriptorSetFromFileHook
	taskWorkerDescriptorSetFromFileHook = func(protoreflect.FileDescriptor) (*taskWorkerDescriptorSet, error) {
		return nil, errors.New("hook failed")
	}
	t.Cleanup(func() { taskWorkerDescriptorSetFromFileHook = prev })

	if _, _, _, _, err := taskWorkerDescriptors(appName); err == nil || err.Error() != "hook failed" {
		t.Fatalf("taskWorkerDescriptors() = %v", err)
	}
}

