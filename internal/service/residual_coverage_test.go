// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/dynamicpb"
)

func TestRuntimeOptionsValidate(t *testing.T) {
	t.Parallel()

	if err := (runtimeOptions{}).Validate(); err == nil || !strings.Contains(err.Error(), "distPath") {
		t.Fatalf("empty opts: %v", err)
	}
	if err := (runtimeOptions{distPath: "dist"}).Validate(); err == nil || !strings.Contains(err.Error(), "bundleMode") {
		t.Fatalf("missing bundleMode: %v", err)
	}
	if err := (runtimeOptions{distPath: "dist", bundleMode: "application"}).Validate(); err == nil || !strings.Contains(err.Error(), "webBaseURL") {
		t.Fatalf("missing webBaseURL: %v", err)
	}
	if err := (runtimeOptions{distPath: "dist", bundleMode: "application", webBaseURL: "/web/"}).Validate(); err != nil {
		t.Fatalf("valid opts: %v", err)
	}
}

func TestNewRuntimeOptionsTaskAndAuthOverrides(t *testing.T) {
	t.Parallel()

	opts := newRuntimeOptions(
		scope.PathsRuntimeOptions{DistPath: "/tmp/dist"}, true,
		scope.CompileRuntimeOptions{BundleMode: "application"}, true,
		scope.ServerRuntimeOptions{WebBaseURL: "/web/", RootRedirectURL: "/web/home", Environment: "default"}, true,
		scope.AuthRuntimeOptions{
			Enabled:            true,
			GrpcMethodAccess:   true,
			GrpcRecordRule:     true,
			GrpcCompanyFilter:  true,
			GrpcFieldRule:      true,
			GrpcEntryPolicy:    map[string]*config.EntryMethodConfig{"auth.User/Login": {}},
			InternalKey:        "ik",
			AuthzDecisionLog:   "all",
			AuthzDecisionAudit: true,
		}, true,
		scope.TaskRuntimeOptions{Task: &config.TaskConfig{
			Worker: &config.TaskWorkerConfig{
				HeartbeatIntervalMs:           11,
				LeaseDurationMs:               22,
				CancelPollIntervalMs:          33,
				AlreadyRunningRetryAfterMaxMs: 44,
			},
			Sanitize: &config.TaskSanitizeConfig{
				PayloadMaxBytes: 101,
				ResultMaxBytes:  202,
				ErrorMaxBytes:   303,
			},
		}}, true,
	)

	if opts.distPath != "/tmp/dist" || opts.bundleMode != "application" || opts.webBaseURL != "/web/" || opts.rootRedirectURL != "/web/home" || opts.serverEnv != "default" {
		t.Fatalf("path/server opts = %#v", opts)
	}
	if !opts.authEnabled || !opts.authGrpcMethodAccess || opts.authInternalKey != "ik" || opts.authzDecisionLog != "all" || !opts.authzDecisionAudit {
		t.Fatalf("auth opts = %#v", opts)
	}
	if opts.taskWorkerHeartbeatIntervalMs != 11 || opts.taskWorkerLeaseDurationMs != 22 || opts.taskWorkerCancelPollIntervalMs != 33 || opts.taskWorkerAlreadyRunningRetryAfterMaxMs != 44 {
		t.Fatalf("task worker opts = %#v", opts)
	}
	if opts.taskSanitizePayloadMaxBytes != 101 || opts.taskSanitizeResultMaxBytes != 202 || opts.taskSanitizeErrorMaxBytes != 303 {
		t.Fatalf("task sanitize opts = %#v", opts)
	}

	ignored := newRuntimeOptions(
		scope.PathsRuntimeOptions{}, false,
		scope.CompileRuntimeOptions{BundleMode: "   "}, true,
		scope.ServerRuntimeOptions{}, false,
		scope.AuthRuntimeOptions{}, false,
		scope.TaskRuntimeOptions{Task: &config.TaskConfig{
			Worker:   &config.TaskWorkerConfig{},
			Sanitize: &config.TaskSanitizeConfig{},
		}}, true,
	)
	defaults := config.NewDefaultTaskConfig()
	compileDefaults := config.NewDefaultCompileConfig()
	if ignored.bundleMode != compileDefaults.BundleMode {
		t.Fatalf("whitespace bundleMode should keep default %q, got %q", compileDefaults.BundleMode, ignored.bundleMode)
	}
	if ignored.taskWorkerHeartbeatIntervalMs != defaults.Worker.HeartbeatIntervalMs ||
		ignored.taskWorkerLeaseDurationMs != defaults.Worker.LeaseDurationMs ||
		ignored.taskWorkerCancelPollIntervalMs != defaults.Worker.CancelPollIntervalMs ||
		ignored.taskWorkerAlreadyRunningRetryAfterMaxMs != defaults.Worker.AlreadyRunningRetryAfterMaxMs ||
		ignored.taskSanitizePayloadMaxBytes != defaults.Sanitize.PayloadMaxBytes ||
		ignored.taskSanitizeResultMaxBytes != defaults.Sanitize.ResultMaxBytes ||
		ignored.taskSanitizeErrorMaxBytes != defaults.Sanitize.ErrorMaxBytes {
		t.Fatalf("zero task overrides should keep defaults, got %#v", ignored)
	}
}

func TestResolvedRuntimeOptionsFallbacks(t *testing.T) {
	t.Parallel()

	var nilSvc *ApplicationService
	got := nilSvc.resolvedRuntimeOptions()
	compileDefaults := config.NewDefaultCompileConfig()
	serverDefaults := config.NewDefaultServerConfig()
	if got.bundleMode != compileDefaults.BundleMode || got.webBaseURL != serverDefaults.WebBaseURL {
		t.Fatalf("nil service defaults = %#v, want bundleMode=%q webBaseURL=%q", got, compileDefaults.BundleMode, serverDefaults.WebBaseURL)
	}

	empty := &ApplicationService{}
	got = empty.resolvedRuntimeOptions()
	if hasRuntimeOptions(got) {
		t.Fatalf("empty service without scope should keep zero options, got %#v", got)
	}

	svc := &ApplicationService{runtimeOptions: runtimeOptions{bundleMode: "application", webBaseURL: "/web/"}}
	got = svc.resolvedRuntimeOptions()
	if got.bundleMode != "application" || got.webBaseURL != "/web/" {
		t.Fatalf("cached options = %#v", got)
	}

	distPath := t.TempDir()
	runtimeScope := newHelperScope(distPath)
	svc = &ApplicationService{runtimeScope: runtimeScope}
	got = svc.resolvedRuntimeOptions()
	if got.distPath != distPath {
		t.Fatalf("scope-backed distPath = %q, want %q", got.distPath, distPath)
	}
}

// Not parallel: mutates the package-level task worker proto caches.
func TestTaskWorkerThinWrappers(t *testing.T) {
	resetTaskWorkerProtoCaches()
	t.Cleanup(resetTaskWorkerProtoCaches)

	svc := &ApplicationService{name: "task"}
	methodHandler := svc.taskWorkerMethodHandler()
	if methodHandler == nil {
		t.Fatal("taskWorkerMethodHandler returned nil")
	}
	resp, err := methodHandler(nil, context.Background(), func(any) error {
		return errors.New("decode fail")
	}, nil)
	if resp != nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("methodHandler via wrapper: resp=%#v err=%v", resp, err)
	}

	unary := svc.taskWorkerUnaryHandler()
	if unary == nil {
		t.Fatal("taskWorkerUnaryHandler returned nil")
	}
	resp, err = unary(context.Background(), "bad")
	if resp != nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("unaryHandler via wrapper: resp=%#v err=%v", resp, err)
	}

	desc, err := svc.taskWorkerServiceDesc()
	if err != nil || desc == nil || desc.ServiceName != "task.TaskWorker" {
		t.Fatalf("taskWorkerServiceDesc: desc=%#v err=%v", desc, err)
	}
}

func TestTaskExecutionStoreIntervalDefaults(t *testing.T) {
	t.Parallel()

	store := taskExecutionStore{runtimeOpts: runtimeOptions{
		bundleMode:                              "application",
		webBaseURL:                              "/web/",
		taskWorkerHeartbeatIntervalMs:           0,
		taskWorkerCancelPollIntervalMs:          0,
		taskWorkerLeaseDurationMs:               0,
		taskWorkerAlreadyRunningRetryAfterMaxMs: 0,
	}}
	if got := store.heartbeatInterval(); got != 20*time.Second {
		t.Fatalf("heartbeat default = %v", got)
	}
	if got := store.cancelWatchInterval(); got != 2*time.Second {
		t.Fatalf("cancel watch default = %v", got)
	}
	if got := store.leaseDuration(); got != 60*time.Second {
		t.Fatalf("lease default = %v", got)
	}
	if got := store.alreadyRunningRetryAfterMax(); got != 60*time.Second {
		t.Fatalf("retry-after default = %v", got)
	}

	store.runtimeOpts.taskWorkerHeartbeatIntervalMs = 15
	store.runtimeOpts.taskWorkerCancelPollIntervalMs = 25
	store.runtimeOpts.taskWorkerLeaseDurationMs = 35
	store.runtimeOpts.taskWorkerAlreadyRunningRetryAfterMaxMs = 45
	if got := store.heartbeatInterval(); got != 15*time.Millisecond {
		t.Fatalf("heartbeat custom = %v", got)
	}
	if got := store.cancelWatchInterval(); got != 25*time.Millisecond {
		t.Fatalf("cancel watch custom = %v", got)
	}
	if got := store.leaseDuration(); got != 35*time.Millisecond {
		t.Fatalf("lease custom = %v", got)
	}
	if got := store.alreadyRunningRetryAfterMax(); got != 45*time.Millisecond {
		t.Fatalf("retry-after custom = %v", got)
	}
}

func TestAuthorizeExecuteJobMethodNilReq(t *testing.T) {
	t.Parallel()

	g := serviceGuard{}
	_, err := g.authorizeExecuteJobMethod(context.Background(), nil, map[string]interface{}{}, nil, false)
	if status.Code(err) != codes.InvalidArgument {
		t.Fatalf("nil req err = %v", err)
	}
}

func TestHandleErrorDeadlineExceeded(t *testing.T) {
	t.Parallel()

	runtimeScope := newHelperScope(t.TempDir())
	svc := &ApplicationService{runtimeScope: runtimeScope}
	_, err := svc.handleError(context.DeadlineExceeded)
	if status.Code(err) != codes.DeadlineExceeded {
		t.Fatalf("deadline exceeded mapped to %v", status.Code(err))
	}
}

type capturingSlogHandler struct {
	records []slog.Record
}

func (h *capturingSlogHandler) Enabled(context.Context, slog.Level) bool { return true }
func (h *capturingSlogHandler) Handle(_ context.Context, r slog.Record) error {
	h.records = append(h.records, r.Clone())
	return nil
}
func (h *capturingSlogHandler) WithAttrs([]slog.Attr) slog.Handler { return h }
func (h *capturingSlogHandler) WithGroup(string) slog.Handler     { return h }

func TestLogAssetRequestResultLevels(t *testing.T) {
	t.Parallel()

	handler := &capturingSlogHandler{}
	runtimeScope := newHelperScope(t.TempDir())
	runtimeScope.logger = slog.New(handler)
	svc := &ApplicationService{runtimeScope: runtimeScope}

	req := httptest.NewRequest(http.MethodGet, "/web/x", nil)
	svc.logAssetRequestResult(req, http.StatusOK)
	svc.logAssetRequestResult(req, http.StatusNotFound)
	svc.logAssetRequestResult(req, http.StatusInternalServerError)

	if len(handler.records) != 3 {
		t.Fatalf("records = %d, want 3", len(handler.records))
	}
	want := []struct {
		level   slog.Level
		message string
		status  int
	}{
		{slog.LevelDebug, "web asset served", http.StatusOK},
		{slog.LevelWarn, "web asset request failed", http.StatusNotFound},
		{slog.LevelError, "web asset request failed", http.StatusInternalServerError},
	}
	for i, tc := range want {
		rec := handler.records[i]
		if rec.Level != tc.level || rec.Message != tc.message {
			t.Fatalf("record[%d] level=%v msg=%q, want level=%v msg=%q", i, rec.Level, rec.Message, tc.level, tc.message)
		}
		statusAttr := 0
		rec.Attrs(func(a slog.Attr) bool {
			if a.Key == "status" {
				statusAttr = int(a.Value.Int64())
			}
			return true
		})
		if statusAttr != tc.status {
			t.Fatalf("record[%d] status=%d, want %d", i, statusAttr, tc.status)
		}
	}
}

func TestAssetStatusResponseWriterWriteImpliesOK(t *testing.T) {
	t.Parallel()

	rr := httptest.NewRecorder()
	writer := &assetStatusResponseWriter{ResponseWriter: rr}
	n, err := writer.Write([]byte("hello"))
	if err != nil || n != 5 {
		t.Fatalf("Write = %d, %v", n, err)
	}
	if writer.status != http.StatusOK || !writer.wroteHeader {
		t.Fatalf("writer state = %#v", writer)
	}
	if rr.Code != http.StatusOK || rr.Body.String() != "hello" {
		t.Fatalf("response = %d %q", rr.Code, rr.Body.String())
	}
}

func TestParseExecuteJobReqMissingFields(t *testing.T) {
	t.Parallel()

	adapter := taskWorkerAdapter{}
	parsed, err := adapter.parseExecuteJobReq(mustBuildExecuteJobReqMsg(t, map[string]any{
		"job_id":               "job-x",
		"full_method":          "task.Job/GetJob",
		"scheduler_user_id":    "sched",
		"triggered_by_user_id": "user",
		"attempt":              int32(3),
		"timeout_ms":           int32(1500),
	}))
	if err != nil {
		t.Fatalf("parseExecuteJobReq: %v", err)
	}
	if parsed.Attempt != 3 || parsed.Payload == nil {
		t.Fatalf("parsed = %#v", parsed)
	}

	cases := []map[string]any{
		{
			"job_id":               " ",
			"full_method":          "task.Job/GetJob",
			"scheduler_user_id":    "sched",
			"triggered_by_user_id": "user",
		},
		{
			"job_id":               "job-x",
			"full_method":          " ",
			"scheduler_user_id":    "sched",
			"triggered_by_user_id": "user",
		},
		{
			"job_id":               "job-x",
			"full_method":          "task.Job/GetJob",
			"scheduler_user_id":    " ",
			"triggered_by_user_id": "user",
		},
		{
			"job_id":               "job-x",
			"full_method":          "task.Job/GetJob",
			"scheduler_user_id":    "sched",
			"triggered_by_user_id": " ",
		},
	}
	for _, fields := range cases {
		_, err = adapter.parseExecuteJobReq(mustBuildExecuteJobReqMsg(t, fields))
		if err == nil || !strings.Contains(err.Error(), "missing required fields") {
			t.Fatalf("fields=%#v error=%v", fields, err)
		}
	}
}

func mustBuildExecuteJobReqMsg(t *testing.T, fields map[string]any) *dynamicpb.Message {
	t.Helper()
	_, reqDesc, _, _, err := taskWorkerDescriptors("task")
	if err != nil {
		t.Fatalf("taskWorkerDescriptors: %v", err)
	}
	reqMsg := dynamicpb.NewMessage(reqDesc)
	if err := serviceCodec.mapToMessage(fields, reqMsg); err != nil {
		t.Fatalf("mapToMessage: %v", err)
	}
	return reqMsg
}

// Not parallel: mutates the package-level task worker proto caches.
// Covers interceptor short-circuit wiring (handler is intentionally not invoked).
func TestTaskWorkerMethodHandlerInterceptorShortCircuit(t *testing.T) {
	resetTaskWorkerProtoCaches()
	t.Cleanup(resetTaskWorkerProtoCaches)

	svc := &ApplicationService{name: "task"}
	called := false
	resp, err := svc.taskWorkerMethodHandler()(nil, context.Background(), func(msg any) error {
		if _, ok := msg.(*dynamicpb.Message); !ok {
			t.Fatalf("expected dynamic message, got %T", msg)
		}
		return nil
	}, func(ctx context.Context, req any, info *grpc.UnaryServerInfo, handler grpc.UnaryHandler) (any, error) {
		called = true
		if info.FullMethod != "/task.TaskWorker/ExecuteJob" {
			t.Fatalf("full method = %q, want /task.TaskWorker/ExecuteJob", info.FullMethod)
		}
		return "ok", nil
	})
	if err != nil || resp != "ok" || !called {
		t.Fatalf("wrapper interceptor path: resp=%#v err=%v called=%v", resp, err, called)
	}
}
