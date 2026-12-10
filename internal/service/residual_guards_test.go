// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/oerrors"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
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
	prev := serviceSafeStaticPathAbs
	calls := 0
	serviceSafeStaticPathAbs = func(path string) (string, error) {
		calls++
		if calls == 1 {
			return "", errors.New("base abs failed")
		}
		return "", errors.New("candidate abs failed")
	}
	t.Cleanup(func() { serviceSafeStaticPathAbs = prev })

	if got, ok := safeStaticPath("/web/root", "/web/page.html", "/web/"); ok || got != "" {
		t.Fatalf("base abs fail = (%q,%v)", got, ok)
	}
	calls = 0
	if got, ok := safeStaticPath("/web/root", "/web/page.html", "/web/"); ok || got != "" {
		t.Fatalf("candidate abs fail = (%q,%v)", got, ok)
	}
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
}

