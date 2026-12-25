// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"fmt"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/task"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/dynamicpb"
)

func TestTaskWorkerUnary_ParseAndMethodAccessFailures(t *testing.T) {
	resetTaskWorkerProtoCaches()
	t.Cleanup(resetTaskWorkerProtoCaches)

	t.Run("nil interceptor parses the request", func(t *testing.T) {
		svc := &ApplicationService{name: "task", runtimeScope: taskFlowScope(t, &config.Config{
			Auth:   config.NewDefaultAuthConfig(),
			Server: config.NewDefaultServerConfig(),
		})}
		resp, err := svc.taskWorkerAdapter().methodHandler()(nil, context.Background(), func(msg any) error {
			if _, ok := msg.(*dynamicpb.Message); !ok {
				t.Fatalf("decode target = %T", msg)
			}
			return converter.MapToMessage(map[string]any{
				"job_id":               "   ",
				"full_method":          "task.Job/GetJob",
				"scheduler_user_id":    "scheduler-1",
				"triggered_by_user_id": "user-1",
			}, msg.(*dynamicpb.Message))
		}, nil)
		if resp != nil || status.Code(err) != codes.InvalidArgument || status.Convert(err).Message() != "missing required fields" {
			t.Fatalf("blank job id = (%#v, %v)", resp, err)
		}
	})

	t.Run("method access failure is non retryable", func(t *testing.T) {
		loader.Global().RegisterProto("google/protobuf/struct.proto", googleProtobufStructProto)
		loader.Global().RegisterProto("auth/check_method_access.proto", guardACLTestProto)
		cfg := &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()}
		cfg.Auth.Enabled = true
		cfg.Auth.GrpcMethodAccess = true
		cfg.Auth.GrpcEntryPolicy = nil
		svc := &ApplicationService{name: "task", runtimeScope: taskFlowScope(t, cfg)}
		req := &executeJobRequest{
			JobId:             "job-acl",
			Attempt:           1,
			FullMethod:        "task.Job/GetJob",
			SchedulerUserId:   "scheduler-1",
			TriggeredByUserId: "user-1",
		}
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{
			userID: req.SchedulerUserId, tokenID: "tok",
			meta: map[string]any{
				"purpose":           "task_job",
				"jobId":             req.JobId,
				"fullMethod":        req.FullMethod,
				"targetApp":         "task",
				"schedulerUserId":   req.SchedulerUserId,
				"triggeredByUserId": req.TriggeredByUserId,
				"attempt":           float64(req.Attempt),
			},
		})
		resp, err := svc.taskWorkerAdapter().unaryHandler()(ctx, buildTaskWorkerReqMsg(t, "task", map[string]any{
			"job_id":               req.JobId,
			"attempt":              req.Attempt,
			"full_method":          req.FullMethod,
			"scheduler_user_id":    req.SchedulerUserId,
			"triggered_by_user_id": req.TriggeredByUserId,
		}))
		if err != nil {
			t.Fatalf("unaryHandler: %v", err)
		}
		respMap := taskWorkerRespMap(t, resp)
		if respMap["status"] != "EXECUTE_JOB_STATUS_FAILED_NON_RETRYABLE" {
			t.Fatalf("status = %#v", respMap["status"])
		}
		errMap := requireAnyMap(t, respMap["error"])
		if fmt.Sprintf("%v", errMap["grpc_code"]) != fmt.Sprintf("%d", codes.FailedPrecondition) {
			t.Fatalf("error = %#v", errMap)
		}
	})
}

func TestTaskWorkerUnary_LeaseLostAndCancelAfterStart(t *testing.T) {
	resetTaskWorkerProtoCaches()
	t.Cleanup(resetTaskWorkerProtoCaches)
	registerWorkerEchoProto(t)

	t.Run("lease lost after the handler starts", func(t *testing.T) {
		cfg := taskFlowConfig()
		cfg.Task.Worker.HeartbeatIntervalMs = 5
		db := newTaskExecutionStoreTestDB(t)
		runtimeScope := &taskWorkerTestScope{ctx: context.Background(), cfg: cfg, db: db}
		release := make(chan struct{})
		var closeRelease sync.Once
		finish := func() { closeRelease.Do(func() { close(release) }) }
		t.Cleanup(finish)

		started := make(chan struct{})
		var once sync.Once
		executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			once.Do(func() { close(started) })
			<-release
			return &jsengine.JsResponse{Id: req.Id, Result: "late"}, nil
		})
		svc := &ApplicationService{name: "task", runtimeScope: runtimeScope, jsExecutor: executor}
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))

		type callResult struct {
			resp any
			err  error
		}
		done := make(chan callResult, 1)
		go func() {
			resp, err := svc.taskWorkerAdapter().unaryHandler()(ctx, workerEchoRequest(t, "job-lease-lost"))
			done <- callResult{resp, err}
		}()
		select {
		case <-started:
		case <-time.After(2 * time.Second):
			t.Fatal("target method did not start")
		}
		if err := db.Model(&task.Execution{}).Where("job_id = ?", "job-lease-lost").Update("lease_owner", "other").Error; err != nil {
			t.Fatalf("steal lease: %v", err)
		}
		// Give the 5ms heartbeat at least one tick to observe the stolen lease.
		deadline := time.After(2 * time.Second)
		for {
			var owner string
			if err := db.Model(&task.Execution{}).Select("lease_owner").Where("job_id = ?", "job-lease-lost").Scan(&owner).Error; err != nil {
				t.Fatalf("lease_owner: %v", err)
			}
			if owner == "other" {
				time.Sleep(30 * time.Millisecond)
				break
			}
			select {
			case <-deadline:
				t.Fatal("timed out waiting for stolen lease to persist")
			case <-time.After(10 * time.Millisecond):
			}
		}
		finish()

		select {
		case got := <-done:
			if got.err != nil {
				t.Fatalf("unaryHandler: %v", got.err)
			}
			respMap := taskWorkerRespMap(t, got.resp)
			if respMap["status"] != "EXECUTE_JOB_STATUS_FAILED_RETRYABLE" {
				t.Fatalf("status = %#v", respMap)
			}
			errMap := requireAnyMap(t, respMap["error"])
			if fmt.Sprintf("%v", errMap["message"]) != "lease lost" {
				t.Fatalf("error = %#v", errMap)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("handler did not return after lease loss")
		}
	})

	t.Run("cancel requested after the handler starts", func(t *testing.T) {
		registerTaskCancelProto(t, taskCancelGetJobProto)
		t.Cleanup(func() { registerTaskCancelProto(t, taskCancelGetJobProto) })
		md, err := loader.Global().GetMethodDescriptor("task.Job.GetJob")
		if err != nil {
			t.Fatalf("GetMethodDescriptor: %v", err)
		}

		var armed atomic.Bool
		cancelHits := make(chan struct{}, 8)
		_, dialCtx := cancelCheckStore(t, md, func(resp *dynamicpb.Message) {
			payload := map[string]any{"result": map[string]any{}}
			if armed.Load() {
				payload = map[string]any{"result": map[string]any{"Status": "cancelled"}}
				select {
				case cancelHits <- struct{}{}:
				default:
				}
			}
			if err := converter.MapToMessage(payload, resp); err != nil {
				t.Errorf("MapToMessage: %v", err)
			}
		})

		cfg := taskFlowConfig()
		cfg.Task.Worker.CancelPollIntervalMs = 5
		cfg.Task.Worker.HeartbeatIntervalMs = 1000
		db := newTaskExecutionStoreTestDB(t)
		runtimeScope := &taskWorkerTestScope{ctx: context.Background(), cfg: cfg, db: db}
		release := make(chan struct{})
		var closeRelease sync.Once
		finish := func() { closeRelease.Do(func() { close(release) }) }
		t.Cleanup(finish)

		started := make(chan struct{})
		var once sync.Once
		executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			once.Do(func() { close(started) })
			<-release
			return &jsengine.JsResponse{Id: req.Id, Result: "late"}, nil
		})
		svc := &ApplicationService{name: "task", runtimeScope: runtimeScope, jsExecutor: executor}
		ctx := metadata.NewIncomingContext(dialCtx, metadata.Pairs(internalKeyHeader, "secret"))

		type callResult struct {
			resp any
			err  error
		}
		done := make(chan callResult, 1)
		go func() {
			resp, err := svc.taskWorkerAdapter().unaryHandler()(ctx, workerEchoRequest(t, "job-cancel-late"))
			done <- callResult{resp, err}
		}()
		select {
		case <-started:
		case <-time.After(2 * time.Second):
			t.Fatal("target method did not start")
		}
		armed.Store(true)
		select {
		case <-cancelHits:
		case <-time.After(2 * time.Second):
			t.Fatal("cancel poll did not observe cancelled status")
		}
		// One more cancel-poll interval so the worker applies CANCELLED before we unblock the handler.
		select {
		case <-cancelHits:
		case <-time.After(500 * time.Millisecond):
		}
		finish()

		select {
		case got := <-done:
			if got.err != nil {
				t.Fatalf("unaryHandler: %v", got.err)
			}
			respMap := taskWorkerRespMap(t, got.resp)
			if respMap["status"] != "EXECUTE_JOB_STATUS_CANCELLED" {
				t.Fatalf("status = %#v", respMap)
			}
		case <-time.After(2 * time.Second):
			t.Fatal("handler did not return after cancel")
		}
	})
}

func TestSetTaskError_NumericGRPCCodes(t *testing.T) {
	errDesc := mustTaskWorkerErrorDesc(t)
	for _, tc := range []struct {
		name string
		code any
		want int32
	}{
		{name: "int64", code: int64(3), want: 3},
		{name: "float64", code: float64(9), want: 9},
	} {
		t.Run(tc.name, func(t *testing.T) {
			msg := dynamicpb.NewMessage(errDesc)
			if err := setTaskError(msg, map[string]any{"grpc_code": tc.code, "message": tc.name}); err != nil {
				t.Fatalf("setTaskError: %v", err)
			}
			field := msg.Descriptor().Fields().ByName("grpc_code")
			if field == nil || !msg.Has(field) || int32(msg.Get(field).Int()) != tc.want {
				t.Fatalf("grpc_code = %#v", msg)
			}
			message := msg.Descriptor().Fields().ByName("message")
			if message == nil || msg.Get(message).String() != tc.name {
				t.Fatalf("message = %#v", msg.Get(message))
			}
		})
	}
}

func TestTaskWorkerDescriptors_EmptyNameAndCompileError(t *testing.T) {
	resetTaskWorkerProtoCaches()
	t.Cleanup(resetTaskWorkerProtoCaches)

	method, _, _, _, err := taskWorkerDescriptors("   ")
	if err != nil {
		t.Fatalf("empty app name: %v", err)
	}
	if method.FullName() != "taskworker.TaskWorker.ExecuteJob" {
		t.Fatalf("full name = %s", method.FullName())
	}

	if _, _, _, _, err := taskWorkerDescriptors("not a package"); err == nil {
		t.Fatal("expected proto compile error for an invalid package name")
	}
	_, err = (&ApplicationService{name: "not a package"}).buildExecuteJobResp(executeJobResponse{
		Status: "FAILED_RETRYABLE",
		Error:  map[string]any{"message": "compile"},
	})
	if status.Code(err) != codes.Internal || status.Convert(err).Message() == "" {
		t.Fatalf("buildExecuteJobResp = %v", err)
	}
}

func taskFlowConfig() *config.Config {
	cfg := &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()}
	cfg.Auth.Enabled = false
	cfg.Auth.InternalKey = "secret"
	cfg.Server.Environment = "development"
	cfg.Task = &config.TaskConfig{Worker: &config.TaskWorkerConfig{
		HeartbeatIntervalMs:  20,
		CancelPollIntervalMs: 20,
		LeaseDurationMs:      60000,
	}}
	return cfg
}

func taskFlowScope(t *testing.T, cfg *config.Config) *taskWorkerTestScope {
	t.Helper()
	return &taskWorkerTestScope{
		ctx: context.Background(),
		cfg: cfg,
		db:  newTaskExecutionStoreTestDB(t),
	}
}

func registerWorkerEchoProto(t *testing.T) {
	t.Helper()
	loader.Global().RegisterProto("task/taskworker_success_echo.proto", `syntax = "proto3";
package task;

service WorkerEcho {
  rpc Run(WorkerEchoRunReq) returns (WorkerEchoRunResp);
}

message WorkerEchoRunReq { string message = 1; }
message WorkerEchoRunResp { string result = 1; }
`)
}

func workerEchoRequest(t *testing.T, jobID string) *dynamicpb.Message {
	t.Helper()
	return buildTaskWorkerReqMsg(t, "task", map[string]any{
		"job_id":               jobID,
		"attempt":              1,
		"full_method":          "task.WorkerEcho/Run",
		"scheduler_user_id":    "scheduler-1",
		"triggered_by_user_id": "user-1",
		"payload":              map[string]any{"message": "hello"},
	})
}
