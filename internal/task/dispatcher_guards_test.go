// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/jobtoken"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/scope"
	taskcontract "github.com/choysum-dev/choysum/pkg/task"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/test/bufconn"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
)

func dispatcherGuardScope() *testScope {
	cfg := &config.Config{
		Auth:   &config.AuthConfig{InternalKey: "test"},
		Server: &config.ServerConfig{Environment: "development"},
		Task:   config.NewDefaultTaskConfig(),
	}
	cfg.Task.Dispatch.JobTokenTTLms = 1000
	cfg.Task.Dispatch.BackoffMaxMs = 1000
	return &testScope{
		ctx:    context.Background(),
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg:    cfg,
	}
}

type memoryJobQueue struct {
	stubTaskQueue
	job       *taskcontract.QueueJob
	getErr    error
	updateErr error
	gets      int
	getCtx    context.Context
	attempts  []int
	failed    *taskcontract.QueueFailure
	succeeded *taskcontract.QueueSuccess
	retried   *taskcontract.QueueRetry
}

func (q *memoryJobQueue) Get(ctx context.Context, _ string) (*taskcontract.QueueJob, error) {
	q.gets++
	q.getCtx = ctx
	if q.getErr != nil {
		return nil, q.getErr
	}
	if q.job == nil {
		return nil, nil
	}
	clone := *q.job
	return &clone, nil
}

func (q *memoryJobQueue) UpdateAttempt(_ context.Context, _ string, attempt int, _ time.Time) error {
	q.attempts = append(q.attempts, attempt)
	if q.updateErr != nil {
		return q.updateErr
	}
	if q.job != nil {
		q.job.Attempt = attempt
	}
	return nil
}

func (q *memoryJobQueue) MarkFailed(_ context.Context, _ string, update taskcontract.QueueFailure) error {
	copied := update
	q.failed = &copied
	return nil
}

func (q *memoryJobQueue) MarkSucceeded(_ context.Context, _ string, update taskcontract.QueueSuccess) error {
	copied := update
	q.succeeded = &copied
	return nil
}

func (q *memoryJobQueue) Retry(_ context.Context, _ string, update taskcontract.QueueRetry) error {
	copied := update
	q.retried = &copied
	return nil
}

type limitReadyQueue struct {
	stubTaskQueue
	limit  int
	called bool
}

func (q *limitReadyQueue) ListReady(_ context.Context, _ time.Time, limit int) ([]taskcontract.QueueJob, error) {
	q.called = true
	q.limit = limit
	return nil, nil
}

type gateReadyQueue struct {
	stubTaskQueue
	started chan struct{}
	release chan struct{}
	claims  int
}

func (q *gateReadyQueue) ListReady(ctx context.Context, _ time.Time, _ int) ([]taskcontract.QueueJob, error) {
	close(q.started)
	select {
	case <-q.release:
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	return []taskcontract.QueueJob{{ID: "should-not-claim", TargetApp: "auth", FullMethod: "auth.User/Login"}}, nil
}

func (q *gateReadyQueue) TryClaim(context.Context, string, time.Time) (bool, error) {
	q.claims++
	return true, nil
}

type countingReadyQueue struct {
	stubTaskQueue
	calls      atomic.Int32
	second     chan struct{}
	secondOnce sync.Once
}

func (q *countingReadyQueue) ListReady(context.Context, time.Time, int) ([]taskcontract.QueueJob, error) {
	n := q.calls.Add(1)
	if n >= 2 && q.second != nil {
		q.secondOnce.Do(func() { close(q.second) })
	}
	return nil, nil
}

func queuedContractJob(id string, maxAttempts int) *taskcontract.QueueJob {
	now := time.Now().UTC()
	return &taskcontract.QueueJob{
		ID:                id,
		TargetApp:         "auth",
		FullMethod:        "auth.User/Login",
		SchedulerUserID:   "admin",
		TriggeredByUserID: "admin",
		Status:            taskcontract.JobStatusDispatching,
		RunAfter:          now.Add(-time.Minute),
		Attempt:           0,
		MaxAttempts:       maxAttempts,
		CreatedAt:         now,
		UpdatedAt:         now,
	}
}

func serveGuardWorker(t *testing.T, runtimeScope scope.Scope, worker func(ctx context.Context, req, resp *dynamicpb.Message) error) *grpc.ClientConn {
	t.Helper()
	lis := bufconn.Listen(1024 * 1024)
	server := grpc.NewServer()
	jobtokenSvc := jobtoken.NewService(runtimeScope, &fakeAuthenticator{})
	svcDesc, err := jobtokenSvc.ServiceDesc()
	if err != nil {
		t.Fatalf("jobtoken service desc: %v", err)
	}
	server.RegisterService(svcDesc, jobtokenSvc)
	if worker != nil {
		methodDesc, err := taskWorkerMethod("auth")
		if err != nil {
			t.Fatalf("task worker method: %v", err)
		}
		server.RegisterService(&grpc.ServiceDesc{
			ServiceName: "auth.TaskWorker",
			HandlerType: (*interface{})(nil),
			Methods: []grpc.MethodDesc{{
				MethodName: "ExecuteJob",
				Handler: func(srv any, ctx context.Context, dec func(any) error, interceptor grpc.UnaryServerInterceptor) (any, error) {
					reqMsg := dynamicpb.NewMessage(methodDesc.Input())
					if err := dec(reqMsg); err != nil {
						return nil, err
					}
					respMsg := dynamicpb.NewMessage(methodDesc.Output())
					if err := worker(ctx, reqMsg, respMsg); err != nil {
						return nil, err
					}
					return respMsg, nil
				},
			}},
		}, nil)
	}
	go func() { _ = server.Serve(lis) }()
	conn, err := grpc.DialContext(context.Background(), "bufnet",
		grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		t.Fatalf("dial bufconn: %v", err)
	}
	t.Cleanup(func() {
		_ = conn.Close()
		server.Stop()
	})
	return conn
}

func setWorkerStatus(resp *dynamicpb.Message, status protoreflect.EnumNumber) {
	fields := resp.Descriptor().Fields()
	resp.Set(fields.ByName("status"), protoreflect.ValueOfEnum(status))
}

func setWorkerGrpcCode(resp *dynamicpb.Message, code int32) {
	fields := resp.Descriptor().Fields()
	errField := fields.ByName("error")
	errMsg := dynamicpb.NewMessage(errField.Message())
	errMsg.Set(errMsg.Descriptor().Fields().ByName("grpc_code"), protoreflect.ValueOfInt32(code))
	errMsg.Set(errMsg.Descriptor().Fields().ByName("message"), protoreflect.ValueOfString("unauthenticated"))
	resp.Set(errField, protoreflect.ValueOfMessage(errMsg))
}

func setWorkerResult(resp *dynamicpb.Message, value string) {
	fields := resp.Descriptor().Fields()
	resultField := fields.ByName("result")
	resultMsg := dynamicpb.NewMessage(resultField.Message())
	resultMsg.Set(resultMsg.Descriptor().Fields().ByName("string_value"), protoreflect.ValueOfString(value))
	resp.Set(resultField, protoreflect.ValueOfMessage(resultMsg))
}

func TestDispatcherWakeupEmptySourceDoesNotBlock(t *testing.T) {
	d := NewDispatcher(dispatcherGuardScope(), nil)
	done := make(chan struct{})
	go func() {
		defer close(done)
		d.Wakeup("")
		d.Wakeup("buffered")
	}()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("Wakeup blocked on a full channel")
	}
	select {
	case <-d.wakeCh:
	default:
		t.Fatal("expected the first wakeup to occupy the channel")
	}
}

func TestDispatcherLoopPollsOnTicker(t *testing.T) {
	queue := &countingReadyQueue{second: make(chan struct{})}
	d := NewDispatcherWithRuntime(dispatcherGuardScope(), nil, taskcontract.Runtime{Queue: queue})
	d.interval = 20 * time.Millisecond
	d.Start()
	t.Cleanup(d.Stop)

	select {
	case <-queue.second:
	case <-time.After(5 * time.Second):
		t.Fatalf("ListReady calls = %d, want ticker poll after startup", queue.calls.Load())
	}
}

func TestDispatcherPollOnceZeroFetchBatchUsesUnitLimit(t *testing.T) {
	queue := &limitReadyQueue{}
	d := NewDispatcherWithRuntime(dispatcherGuardScope(), nil, taskcontract.Runtime{Queue: queue})
	d.runtimeOpts.dispatchFetchBatchSize = 0
	d.sema = make(chan struct{})
	d.pollOnce("wake")
	if !queue.called || queue.limit != 1 {
		t.Fatalf("ListReady called=%v limit=%d, want limit 1", queue.called, queue.limit)
	}
}

func TestDispatcherPollOnceStopsAfterListReady(t *testing.T) {
	queue := &gateReadyQueue{started: make(chan struct{}), release: make(chan struct{})}
	d := NewDispatcherWithRuntime(dispatcherGuardScope(), nil, taskcontract.Runtime{Queue: queue})
	done := make(chan struct{})
	go func() {
		defer close(done)
		d.pollOnce("wake")
	}()
	select {
	case <-queue.started:
	case <-time.After(time.Second):
		t.Fatal("ListReady was not called")
	}
	// Cancel pollCtx (via Stop) so the blocked ListReady unblocks without Start()'d loop wg.
	d.Stop()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("pollOnce did not return after pollCtx cancel")
	}
	if queue.claims != 0 {
		t.Fatalf("TryClaim calls = %d, want 0", queue.claims)
	}
	if len(d.readyQ) != 0 {
		t.Fatalf("ready queue = %#v, want empty after stop", d.readyQ)
	}
}

func TestDispatcherSelectionGuards(t *testing.T) {
	d := NewDispatcher(dispatcherGuardScope(), nil)
	d.enqueueReady(nil)
	d.enqueueReady([]Job{})
	if len(d.readyQ) != 0 {
		t.Fatalf("ready queue = %#v", d.readyQ)
	}
	if got := d.popReadyForDispatch(0); got != nil {
		t.Fatalf("pop limit 0 = %#v", got)
	}
	if got := d.popReadyForDispatch(-1); got != nil {
		t.Fatalf("pop negative = %#v", got)
	}
	if got := d.selectDispatchJobs(nil, 3); got != nil {
		t.Fatalf("select empty = %#v", got)
	}
	if got := d.selectDispatchJobs([]Job{{Id: "a", TargetApp: "auth"}}, 0); got != nil {
		t.Fatalf("select limit 0 = %#v", got)
	}

	queue := &countingClaimQueue{}
	d.queue = queue
	d.runtimeOpts.dispatchMaxConcurrencyPerApp = 1
	d.appInFly["auth"] = 1
	d.claimAndRunReady(context.Background(), []Job{{Id: "blocked", TargetApp: "auth"}}, time.Now().UTC())
	if queue.claims != 0 {
		t.Fatalf("TryClaim calls = %d, want 0 when the app slot is full", queue.claims)
	}
}

func TestDispatcherHandleJobEarlyReturns(t *testing.T) {
	t.Run("nil dialer does not load the job", func(t *testing.T) {
		queue := &memoryJobQueue{job: queuedContractJob("no-dialer", 3)}
		d := NewDispatcherWithRuntime(dispatcherGuardScope(), nil, taskcontract.Runtime{Queue: queue})
		d.handleJob(queue.job.ID)
		if queue.gets != 0 {
			t.Fatalf("Get calls = %d, want 0", queue.gets)
		}
	})

	t.Run("nil scope or queue returns before dialing", func(t *testing.T) {
		queue := &memoryJobQueue{job: queuedContractJob("no-scope", 3)}
		dialer := client.ServiceDialer(func(context.Context, string) (*grpc.ClientConn, error) {
			t.Fatal("did not expect a dial")
			return nil, errors.New("dialed")
		})
		(&Dispatcher{queue: queue, dialer: dialer}).handleJob(queue.job.ID)
		if queue.gets != 0 {
			t.Fatalf("Get calls = %d, want 0", queue.gets)
		}
		d := NewDispatcher(dispatcherGuardScope(), dialer)
		d.queue = nil
		d.handleJob("no-queue")
	})

	t.Run("nil scope context still loads through a background context", func(t *testing.T) {
		runtimeScope := dispatcherGuardScope()
		runtimeScope.ctx = nil
		queue := &memoryJobQueue{getErr: errors.New("missing job")}
		d := NewDispatcherWithRuntime(runtimeScope, client.ServiceDialer(func(context.Context, string) (*grpc.ClientConn, error) {
			t.Fatal("did not expect a dial when Get fails")
			return nil, errors.New("dialed")
		}), taskcontract.Runtime{Queue: queue})
		d.handleJob("missing")
		if queue.gets != 1 || queue.getCtx == nil {
			t.Fatalf("gets=%d ctx=%v", queue.gets, queue.getCtx)
		}
	})

	t.Run("missing job returns without a terminal update", func(t *testing.T) {
		queue := &memoryJobQueue{}
		d := NewDispatcherWithRuntime(dispatcherGuardScope(), client.ServiceDialer(func(context.Context, string) (*grpc.ClientConn, error) {
			t.Fatal("did not expect a dial when the job is missing")
			return nil, errors.New("dialed")
		}), taskcontract.Runtime{Queue: queue})
		d.handleJob("none")
		if queue.gets != 1 || queue.failed != nil || queue.retried != nil {
			t.Fatalf("gets=%d failed=%v retried=%v", queue.gets, queue.failed, queue.retried)
		}
	})

	t.Run("future run_after still fails once max attempts are exhausted", func(t *testing.T) {
		job := queuedContractJob("future", 2)
		job.RunAfter = time.Now().UTC().Add(time.Hour)
		job.Attempt = 2
		queue := &memoryJobQueue{job: job}
		d := NewDispatcherWithRuntime(dispatcherGuardScope(), client.ServiceDialer(func(context.Context, string) (*grpc.ClientConn, error) {
			t.Fatal("did not expect a dial after max attempts")
			return nil, errors.New("dialed")
		}), taskcontract.Runtime{Queue: queue})
		d.handleJob(job.ID)
		if queue.failed == nil || !strings.Contains(string(queue.failed.ErrorJSON), "max attempts reached") {
			t.Fatalf("failed = %#v", queue.failed)
		}
	})
}

func TestDispatcherTerminalUpdatesIgnoreNilJobAndQueue(t *testing.T) {
	d := NewDispatcher(dispatcherGuardScope(), nil)
	d.succeedJob(nil, nil, map[string]any{"ok": true})
	d.failJob(nil, nil, map[string]any{"message": "x"}, nil)
	d.retryJob(nil, nil, 10, map[string]any{"message": "x"}, "src")
	d.markCancelled(nil, nil, "why")

	d.queue = nil
	job := &Job{Id: "orphan", TargetApp: "auth", FullMethod: "auth.User/Login"}
	d.succeedJob(nil, job, "ok")
	d.failJob(nil, job, "err", "result")
	d.retryJob(nil, job, 10, "err", "src")
	d.markCancelled(nil, job, "why")
}

func TestCallExecuteJobRejectsInvalidWorkerProto(t *testing.T) {
	d := NewDispatcher(dispatcherGuardScope(), client.ServiceDialer(func(context.Context, string) (*grpc.ClientConn, error) {
		t.Fatal("did not expect a dial when the worker proto cannot compile")
		return nil, errors.New("dialed")
	}))
	_, err := d.callExecuteJob(context.Background(), &Job{TargetApp: "123app", FullMethod: "auth.User/Login"}, "token")
	if err == nil {
		t.Fatal("expected task worker proto error")
	}
}

func TestCallExecuteJobCopiesResultField(t *testing.T) {
	runtimeScope := dispatcherGuardScope()
	conn := serveGuardWorker(t, runtimeScope, func(_ context.Context, _ *dynamicpb.Message, resp *dynamicpb.Message) error {
		setWorkerStatus(resp, 1)
		setWorkerResult(resp, "done")
		return nil
	})
	d := NewDispatcher(runtimeScope, func(context.Context, string) (*grpc.ClientConn, error) {
		return conn, nil
	})
	resp, err := d.callExecuteJob(context.Background(), &Job{
		Id:                "job-result",
		TargetApp:         "auth",
		FullMethod:        "auth.User/Login",
		PayloadJson:       []byte(`{"ok":true}`),
		SchedulerUserId:   "admin",
		TriggeredByUserId: "admin",
		Attempt:           1,
		TimeoutMs:         1000,
	}, "token")
	if err != nil {
		t.Fatalf("callExecuteJob() error = %v", err)
	}
	if resp.Status != "SUCCEEDED" {
		t.Fatalf("status = %s", resp.Status)
	}
	if resp.Result != "done" {
		t.Fatalf("result = %#v, want done", resp.Result)
	}
}

func TestHandleJobUnauthenticatedResponsePaths(t *testing.T) {
	t.Run("max attempts fails without a second call", func(t *testing.T) {
		runtimeScope := dispatcherGuardScope()
		var calls atomic.Int32
		conn := serveGuardWorker(t, runtimeScope, func(_ context.Context, _ *dynamicpb.Message, resp *dynamicpb.Message) error {
			calls.Add(1)
			setWorkerStatus(resp, 2)
			setWorkerGrpcCode(resp, int32(codes.Unauthenticated))
			return nil
		})
		job := queuedContractJob("unauth-max", 1)
		queue := &memoryJobQueue{job: job}
		d := NewDispatcherWithRuntime(runtimeScope, func(context.Context, string) (*grpc.ClientConn, error) {
			return conn, nil
		}, taskcontract.Runtime{Queue: queue})
		d.handleJob(job.ID)
		if calls.Load() != 1 {
			t.Fatalf("worker calls = %d, want 1", calls.Load())
		}
		if queue.failed == nil || !strings.Contains(string(queue.failed.ErrorJSON), "unauthenticated and max attempts reached") {
			t.Fatalf("failed = %#v", queue.failed)
		}
		if queue.succeeded != nil {
			t.Fatal("did not expect success")
		}
	})

	t.Run("refreshed call result is completed", func(t *testing.T) {
		runtimeScope := dispatcherGuardScope()
		var calls atomic.Int32
		conn := serveGuardWorker(t, runtimeScope, func(_ context.Context, _ *dynamicpb.Message, resp *dynamicpb.Message) error {
			if calls.Add(1) == 1 {
				setWorkerStatus(resp, 2)
				setWorkerGrpcCode(resp, int32(codes.Unauthenticated))
				return nil
			}
			setWorkerStatus(resp, 1)
			setWorkerResult(resp, "refreshed")
			return nil
		})
		job := queuedContractJob("unauth-refresh", 4)
		queue := &memoryJobQueue{job: job}
		d := NewDispatcherWithRuntime(runtimeScope, func(context.Context, string) (*grpc.ClientConn, error) {
			return conn, nil
		}, taskcontract.Runtime{Queue: queue})
		d.handleJob(job.ID)
		if calls.Load() != 2 {
			t.Fatalf("worker calls = %d, want 2", calls.Load())
		}
		if queue.succeeded == nil || !strings.Contains(string(queue.succeeded.ResultJSON), "refreshed") {
			t.Fatalf("succeeded = %#v", queue.succeeded)
		}
		if queue.failed != nil {
			t.Fatalf("failed = %#v", queue.failed)
		}
	})

	t.Run("attempt update failure retries before the worker", func(t *testing.T) {
		runtimeScope := dispatcherGuardScope()
		var calls atomic.Int32
		conn := serveGuardWorker(t, runtimeScope, func(context.Context, *dynamicpb.Message, *dynamicpb.Message) error {
			calls.Add(1)
			return nil
		})
		job := queuedContractJob("attempt-write", 3)
		queue := &memoryJobQueue{job: job, updateErr: errors.New("attempt write failed")}
		d := NewDispatcherWithRuntime(runtimeScope, func(context.Context, string) (*grpc.ClientConn, error) {
			return conn, nil
		}, taskcontract.Runtime{Queue: queue})
		d.interval = time.Second
		d.handleJob(job.ID)
		if calls.Load() != 0 {
			t.Fatalf("worker calls = %d, want 0", calls.Load())
		}
		if queue.retried == nil || !strings.Contains(string(queue.retried.ErrorJSON), "update attempt failed") || !strings.Contains(string(queue.retried.ErrorJSON), "attempt write failed") {
			t.Fatalf("retried = %#v", queue.retried)
		}
	})
}

func TestHandleUnauthenticatedAttemptAndRefreshFailures(t *testing.T) {
	runtimeScope := dispatcherGuardScope()
	conn := serveGuardWorker(t, runtimeScope, nil)

	t.Run("attempt update failure retries", func(t *testing.T) {
		queue := &memoryJobQueue{updateErr: errors.New("attempt write failed")}
		d := NewDispatcherWithRuntime(runtimeScope, func(_ context.Context, service string) (*grpc.ClientConn, error) {
			if service != jobtoken.ServiceFullName() {
				t.Fatalf("dialed %s before attempt update", service)
			}
			return conn, nil
		}, taskcontract.Runtime{Queue: queue})
		job := &Job{Id: "refresh-update", TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "admin", TriggeredByUserId: "admin", MaxAttempts: 4}
		resp, handled := d.handleUnauthenticated(context.Background(), nil, job, 1)
		if resp != nil || !handled {
			t.Fatalf("handleUnauthenticated() = (%#v, %v)", resp, handled)
		}
		if queue.retried == nil || !strings.Contains(string(queue.retried.ErrorJSON), "update attempt failed") {
			t.Fatalf("retried = %#v", queue.retried)
		}
	})

	t.Run("refresh call error at max attempts fails the job", func(t *testing.T) {
		queue := &memoryJobQueue{}
		d := NewDispatcherWithRuntime(runtimeScope, func(_ context.Context, service string) (*grpc.ClientConn, error) {
			if service == jobtoken.ServiceFullName() {
				return conn, nil
			}
			return nil, errors.New("worker down")
		}, taskcontract.Runtime{Queue: queue})
		job := &Job{Id: "refresh-max", TargetApp: "auth", FullMethod: "auth.User/Login", SchedulerUserId: "admin", TriggeredByUserId: "admin", MaxAttempts: 2}
		resp, handled := d.handleUnauthenticated(context.Background(), nil, job, 1)
		if resp != nil || !handled {
			t.Fatalf("handleUnauthenticated() = (%#v, %v)", resp, handled)
		}
		if queue.failed == nil || !strings.Contains(string(queue.failed.ErrorJSON), "worker down") {
			t.Fatalf("failed = %#v", queue.failed)
		}
	})
}

func TestExtractGrpcCodeIntegerWidths(t *testing.T) {
	code, ok := extractGrpcCode(map[string]any{"grpc_code": int64(16)})
	if !ok || code != 16 {
		t.Fatalf("int64 code = %d ok=%v", code, ok)
	}
	code, ok = extractGrpcCode(map[string]any{"grpc_code": int32(7)})
	if !ok || code != 7 {
		t.Fatalf("int32 code = %d ok=%v", code, ok)
	}
	if _, ok := extractGrpcCode(map[string]any{"message": "missing"}); ok {
		t.Fatal("missing grpc_code was extracted")
	}
}
