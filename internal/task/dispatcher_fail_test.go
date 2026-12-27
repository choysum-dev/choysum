// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"bytes"
	"context"
	"log/slog"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestDispatcherFailJobLogsReason(t *testing.T) {
	var buf bytes.Buffer
	runtimeScope := &testScope{
		ctx:    context.Background(),
		logger: slog.New(slog.NewTextHandler(&buf, nil)),
		cfg:    &config.Config{Server: config.NewDefaultServerConfig(), Auth: config.NewDefaultAuthConfig(), Task: config.NewDefaultTaskConfig()},
	}
	d := &Dispatcher{runtimeScope: runtimeScope, queue: failMarkQueue{failMark: false}}
	d.failJob(nil, &Job{
		Id:                "job-deny",
		TargetApp:         "meta",
		FullMethod:        "meta.MetaModuleOperation/Execute",
		Attempt:           1,
		SchedulerUserId:   "admin",
		TriggeredByUserId: "admin",
	}, map[string]any{
		"message":   "access denied",
		"grpc_code": 7,
		"details":   map[string]any{"reason": "missing_company_id"},
	}, nil)

	got := buf.String()
	if !strings.Contains(got, "task job failed") || !strings.Contains(got, "missing_company_id") || !strings.Contains(got, "access denied") {
		t.Fatalf("fail log = %s", got)
	}

	message, grpcCode, reason := jobFailureLogFields(map[string]any{
		"message": "access denied",
		"details": map[string]any{"reason": nil},
	})
	if message != "access denied" || grpcCode != nil || reason != "" {
		t.Fatalf("nil reason fields = %q %#v %q", message, grpcCode, reason)
	}
	message, _, _ = jobFailureLogFields("  worker boom  ")
	if message != "worker boom" {
		t.Fatalf("string failure message = %q", message)
	}
	if !isPermanentJobTokenIssueError(status.Error(codes.InvalidArgument, "scheduler user not found")) {
		t.Fatal("missing scheduler should be permanent")
	}
	if isPermanentJobTokenIssueError(status.Error(codes.Unavailable, "dial failed")) {
		t.Fatal("unavailable issuance should retry")
	}
}
