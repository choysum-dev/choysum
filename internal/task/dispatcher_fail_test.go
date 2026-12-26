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
}
