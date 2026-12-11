// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	taskcontract "github.com/choysum-dev/choysum/pkg/task"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

type stoppedPollQueue struct {
	stubTaskQueue
	job *taskcontract.QueueJob
}

func (q *stoppedPollQueue) ListReady(context.Context, time.Time, int) ([]taskcontract.QueueJob, error) {
	if q.job == nil {
		return nil, nil
	}
	return []taskcontract.QueueJob{*q.job}, nil
}

func setWorkerRetryAfter(resp *dynamicpb.Message, value protoreflect.Value) {
	fields := resp.Descriptor().Fields()
	resp.Set(fields.ByName("retry_after_ms"), value)
}

func TestDispatcherPollOnceClampAndStoppedGuards(t *testing.T) {
	original := dispatcherRawAvailableSlots
	t.Cleanup(func() { dispatcherRawAvailableSlots = original })
	dispatcherRawAvailableSlots = func(*Dispatcher) int { return -1 }

	queue := &stoppedPollQueue{job: queuedContractJob("stopped-job", 3)}
	d := NewDispatcherWithRuntime(dispatcherGuardScope(), nil, taskcontract.Runtime{Queue: queue})
	d.sema = make(chan struct{}, 1)
	d.Stop()
	d.pollOnce("poll")
	if len(d.readyQ) != 0 {
		t.Fatalf("readyQ = %#v, want empty when stopped", d.readyQ)
	}

	queue2 := &stoppedPollQueue{job: queuedContractJob("metric-job", 3)}
	d2 := NewDispatcherWithRuntime(dispatcherGuardScope(), nil, taskcontract.Runtime{Queue: queue2})
	d2.sema = make(chan struct{}, 2)
	d2.pollOnce("poll")
	if len(d2.readyQ) == 0 {
		t.Fatal("expected poll fallback to enqueue ready jobs")
	}

	originalStop := dispatcherPollStoppedAfterReady
	t.Cleanup(func() { dispatcherPollStoppedAfterReady = originalStop })
	dispatcherPollStoppedAfterReady = func(*Dispatcher) bool { return true }
	queue3 := &stoppedPollQueue{job: queuedContractJob("stopped-after-ready", 3)}
	d3 := NewDispatcherWithRuntime(dispatcherGuardScope(), nil, taskcontract.Runtime{Queue: queue3})
	d3.pollOnce("wake")
	if len(d3.readyQ) != 0 {
		t.Fatalf("readyQ = %#v, want empty when stopped after ready", d3.readyQ)
	}
}

func TestCallExecuteJobMappingAndResponseGuards(t *testing.T) {
	runtimeScope := dispatcherGuardScope()
	d := NewDispatcher(runtimeScope, func(context.Context, string) (*grpc.ClientConn, error) {
		t.Fatal("unexpected dial")
		return nil, errors.New("dialed")
	})

	originalReq := mapExecuteJobRequest
	t.Cleanup(func() { mapExecuteJobRequest = originalReq })
	mapExecuteJobRequest = func(_ map[string]interface{}, _ *dynamicpb.Message) error {
		return errors.New("map req boom")
	}
	if _, err := d.callExecuteJob(context.Background(), &Job{TargetApp: "auth", FullMethod: "auth.User/Login"}, "token"); err == nil || err.Error() != "map req boom" {
		t.Fatalf("MapToMessage error = %v", err)
	}
	mapExecuteJobRequest = originalReq

	conn := serveGuardWorker(t, runtimeScope, func(context.Context, *dynamicpb.Message, *dynamicpb.Message) error {
		return status.Error(codes.DeadlineExceeded, "slow")
	})
	d.dialer = func(context.Context, string) (*grpc.ClientConn, error) { return conn, nil }
	_, err := d.callExecuteJob(context.Background(), &Job{
		TargetApp: "auth", FullMethod: "auth.User/Login", TimeoutMs: 50,
		SchedulerUserId: "u", TriggeredByUserId: "u",
	}, "token")
	if status.Code(err) != codes.DeadlineExceeded {
		t.Fatalf("timeout error = %v", err)
	}

	okConn := serveGuardWorker(t, runtimeScope, func(_ context.Context, _ *dynamicpb.Message, resp *dynamicpb.Message) error {
		setWorkerStatus(resp, 1)
		return nil
	})

	conn = serveGuardWorker(t, runtimeScope, func(context.Context, *dynamicpb.Message, *dynamicpb.Message) error {
		return status.Error(codes.Internal, "boom")
	})
	d.dialer = func(context.Context, string) (*grpc.ClientConn, error) { return conn, nil }
	if _, err := d.callExecuteJob(context.Background(), &Job{
		TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "u", TriggeredByUserId: "u",
	}, "token"); err == nil || status.Code(err) != codes.Internal {
		t.Fatalf("internal invoke error = %v", err)
	}

	conn = serveGuardWorker(t, runtimeScope, func(context.Context, *dynamicpb.Message, *dynamicpb.Message) error {
		return status.Error(codes.Unauthenticated, "bad token")
	})
	d.dialer = func(context.Context, string) (*grpc.ClientConn, error) { return conn, nil }
	if _, err := d.callExecuteJob(context.Background(), &Job{
		TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "u", TriggeredByUserId: "u",
	}, "token"); err == nil {
		t.Fatal("expected unauthenticated invoke error")
	} else if _, ok := err.(unauthenticatedError); !ok {
		t.Fatalf("error type = %T, want unauthenticatedError", err)
	}

	conn = serveGuardWorker(t, runtimeScope, func(_ context.Context, _ *dynamicpb.Message, resp *dynamicpb.Message) error {
		return status.Error(codes.Unavailable, "down")
	})
	d.dialer = func(context.Context, string) (*grpc.ClientConn, error) { return conn, nil }
	if _, err := d.callExecuteJob(context.Background(), &Job{
		TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "u", TriggeredByUserId: "u",
	}, "token"); err == nil || status.Code(err) != codes.Unavailable {
		t.Fatalf("unavailable error = %v", err)
	}

	originalInvoke := invokeExecuteJobRPC
	t.Cleanup(func() { invokeExecuteJobRPC = originalInvoke })
	invokeExecuteJobRPC = func(context.Context, *grpc.ClientConn, string, *dynamicpb.Message, *dynamicpb.Message) error {
		return context.DeadlineExceeded
	}
	d.dialer = func(context.Context, string) (*grpc.ClientConn, error) { return okConn, nil }
	if _, err := d.callExecuteJob(context.Background(), &Job{
		TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "u", TriggeredByUserId: "u",
	}, "token"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("context deadline error = %v", err)
	}
	invokeExecuteJobRPC = originalInvoke
	d.dialer = func(context.Context, string) (*grpc.ClientConn, error) { return okConn, nil }

	hookResp := mapExecuteJobResponse
	t.Cleanup(func() { mapExecuteJobResponse = hookResp })
	mapExecuteJobResponse = func(protoreflect.Message) (map[string]interface{}, error) {
		return map[string]interface{}{
			"status":         "EXECUTE_JOB_STATUS_SUCCEEDED",
			"result":         "payload",
			"error":          map[string]interface{}{"message": "x"},
			"retry_after_ms": 42,
		}, nil
	}
	resp, err := d.callExecuteJob(context.Background(), &Job{
		TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "u", TriggeredByUserId: "u",
	}, "token")
	if err != nil {
		t.Fatal(err)
	}
	if resp.Result != "payload" || resp.Error == nil || resp.RetryAfterMs != 42 {
		t.Fatalf("resp = %#v", resp)
	}

	mapExecuteJobResponse = func(protoreflect.Message) (map[string]interface{}, error) {
		return map[string]interface{}{
			"status":         "EXECUTE_JOB_STATUS_SUCCEEDED",
			"retry_after_ms": float64(11),
		}, nil
	}
	resp, err = d.callExecuteJob(context.Background(), &Job{
		TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "u", TriggeredByUserId: "u",
	}, "token")
	if err != nil || resp.RetryAfterMs != 11 {
		t.Fatalf("float64 retry resp = %#v err=%v", resp, err)
	}

	mapExecuteJobResponse = func(protoreflect.Message) (map[string]interface{}, error) {
		return map[string]interface{}{"status": "EXECUTE_JOB_STATUS_SUCCEEDED", "retry_after_ms": int(7)}, nil
	}
	resp, err = d.callExecuteJob(context.Background(), &Job{
		TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "u", TriggeredByUserId: "u",
	}, "token")
	if err != nil || resp.RetryAfterMs != 7 {
		t.Fatalf("int retry resp = %#v err=%v", resp, err)
	}

	mapExecuteJobResponse = func(protoreflect.Message) (map[string]interface{}, error) {
		return map[string]interface{}{"status": "EXECUTE_JOB_STATUS_SUCCEEDED", "retry_after_ms": "9"}, nil
	}
	resp, err = d.callExecuteJob(context.Background(), &Job{
		TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "u", TriggeredByUserId: "u",
	}, "token")
	if err != nil || resp.RetryAfterMs != 9 {
		t.Fatalf("string retry resp = %#v err=%v", resp, err)
	}

	mapExecuteJobResponse = func(protoreflect.Message) (map[string]interface{}, error) {
		return map[string]interface{}{"status": "EXECUTE_JOB_STATUS_SUCCEEDED", "retry_after_ms": int64(5)}, nil
	}
	resp, err = d.callExecuteJob(context.Background(), &Job{
		TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "u", TriggeredByUserId: "u",
	}, "token")
	if err != nil || resp.RetryAfterMs != 5 {
		t.Fatalf("int64 retry resp = %#v err=%v", resp, err)
	}

	mapExecuteJobResponse = func(protoreflect.Message) (map[string]interface{}, error) {
		return map[string]interface{}{"status": "EXECUTE_JOB_STATUS_SUCCEEDED", "retry_after_ms": "not-a-number"}, nil
	}
	resp, err = d.callExecuteJob(context.Background(), &Job{
		TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "u", TriggeredByUserId: "u",
	}, "token")
	if err != nil || resp.RetryAfterMs != 0 {
		t.Fatalf("invalid string retry resp = %#v err=%v", resp, err)
	}
	mapExecuteJobResponse = hookResp

	originalResp := mapExecuteJobResponse
	t.Cleanup(func() { mapExecuteJobResponse = originalResp })
	mapExecuteJobResponse = func(protoreflect.Message) (map[string]interface{}, error) {
		return nil, errors.New("map resp boom")
	}
	conn = serveGuardWorker(t, runtimeScope, func(_ context.Context, _ *dynamicpb.Message, resp *dynamicpb.Message) error {
		setWorkerStatus(resp, 1)
		return nil
	})
	d.dialer = func(context.Context, string) (*grpc.ClientConn, error) { return conn, nil }
	if _, err := d.callExecuteJob(context.Background(), &Job{
		TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "u", TriggeredByUserId: "u",
	}, "token"); err == nil || err.Error() != "map resp boom" {
		t.Fatalf("MessageToMap error = %v", err)
	}
}

var _ = converter.MapToMessage
