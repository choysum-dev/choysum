// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"errors"
	"net"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/task"
	"github.com/choysum-dev/choysum/pkg/config"
	grpcclient "github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/grpc/converter"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/test/bufconn"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/dynamicpb"
	"gorm.io/gorm"
)

const taskCancelGetJobProto = `syntax = "proto3";
package task;
import "google/protobuf/struct.proto";

service Job {
	rpc GetJob(Job_GetJob_Req) returns (Job_GetJob_Resp);
}

message Job_GetJob_Req {
	string jobId = 1;
	google.protobuf.Value fields = 2;
}

message Job_GetJob_Resp {
	google.protobuf.Value result = 1;
}
`

func TestHandleExisting_MissingRowAndUpdateFailure(t *testing.T) {
	t.Run("missing job is retryable", func(t *testing.T) {
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: context.Background(),
			cfg: &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()},
			db:  newTaskExecutionStoreTestDB(t),
		}}
		state, _, err := store.handleExisting(context.Background(), &executeJobRequest{JobId: "missing"}, "owner-next")
		if state != "FAILED_RETRYABLE" || !errors.Is(err, gorm.ErrRecordNotFound) {
			t.Fatalf("missing job = (%s, %v)", state, err)
		}
	})

	t.Run("blocked update is retryable", func(t *testing.T) {
		db := newTaskExecutionStoreTestDB(t)
		if err := db.Exec(`CREATE TRIGGER guard_block_job_update
BEFORE UPDATE ON task_job_execution
BEGIN
  SELECT RAISE(ABORT, 'blocked update');
END;`).Error; err != nil {
			t.Fatalf("create trigger: %v", err)
		}
		now := time.Now().UTC()
		if err := db.Create(&task.Execution{
			JobId: "job-blocked", Status: "failed", LeaseOwner: "owner-old", CreatedAt: now, UpdatedAt: now,
		}).Error; err != nil {
			t.Fatalf("insert: %v", err)
		}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: context.Background(),
			cfg: &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()},
			db:  db,
		}}
		state, _, err := store.handleExisting(context.Background(), &executeJobRequest{JobId: "job-blocked", Attempt: 2}, "owner-next")
		if state != "FAILED_RETRYABLE" || err == nil || !strings.Contains(err.Error(), "blocked update") {
			t.Fatalf("blocked update = (%s, %v)", state, err)
		}
	})
}

func TestHandleExisting_LostCompareAndSwap(t *testing.T) {
	db := newTaskExecutionStoreTestDB(t)
	now := time.Now().UTC()
	if err := db.Create(&task.Execution{
		JobId: "job-cas", Status: "failed", LeaseOwner: "owner-old", CreatedAt: now, UpdatedAt: now,
	}).Error; err != nil {
		t.Fatalf("insert: %v", err)
	}

	// Flip the row to succeeded inside the same transaction so the conditional
	// update matches nothing and handleExisting reloads the terminal state.
	var flipped atomic.Bool
	db.Callback().Update().Before("gorm:update").Register("guard_lose_cas", func(tx *gorm.DB) {
		if !flipped.CompareAndSwap(false, true) {
			return
		}
		if err := tx.Session(&gorm.Session{NewDB: true}).Exec(
			`UPDATE task_job_execution SET status = ? WHERE job_id = ?`, "succeeded", "job-cas",
		).Error; err != nil {
			tx.AddError(err)
		}
	})

	store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
		ctx: context.Background(),
		cfg: &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()},
		db:  db,
	}}
	state, resp, err := store.handleExisting(context.Background(), &executeJobRequest{JobId: "job-cas", Attempt: 3}, "owner-next")
	if err != nil || state != "SUCCEEDED" || resp.Status != "SUCCEEDED" {
		t.Fatalf("lost cas = (%s, %#v, %v)", state, resp, err)
	}
}

func TestWatchCancel_NilCheckerReturns(t *testing.T) {
	store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
		ctx: context.Background(),
		cfg: &config.Config{Task: &config.TaskConfig{Worker: &config.TaskWorkerConfig{CancelPollIntervalMs: 5}}},
	}}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	done := make(chan struct{})
	go func() {
		store.watchCancel(ctx, "job-nil-checker", nil, nil, nil)
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("nil checker did not stop watchCancel")
	}
}

func TestIsCancelRequestedViaTask_DialMapAndTimestampGuards(t *testing.T) {
	registerTaskCancelProto(t, taskCancelGetJobProto)
	t.Cleanup(func() { registerTaskCancelProto(t, taskCancelGetJobProto) })

	t.Run("missing job descriptor", func(t *testing.T) {
		registerTaskCancelProto(t, "syntax = \"proto3\";\npackage task;\nmessage Unused {}\n")
		t.Cleanup(func() { registerTaskCancelProto(t, taskCancelGetJobProto) })

		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: context.Background(),
			cfg: &config.Config{},
		}}
		ctx := grpcclient.ContextWithServiceDialer(context.Background(), func(context.Context, string) (*grpc.ClientConn, error) {
			t.Fatal("dialer should not run when GetJob is not registered")
			return nil, errors.New("unreachable")
		})
		cancelled, ok := store.isCancelRequestedViaTask(ctx, "job-missing-desc")
		if cancelled || ok {
			t.Fatalf("missing descriptor = %v,%v", cancelled, ok)
		}
	})

	t.Run("dial failure", func(t *testing.T) {
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: context.Background(),
			cfg: &config.Config{Auth: config.NewDefaultAuthConfig(), Server: config.NewDefaultServerConfig()},
		}}
		ctx := grpcclient.ContextWithServiceDialer(context.Background(), func(context.Context, string) (*grpc.ClientConn, error) {
			return nil, errors.New("dial failed")
		})
		cancelled, ok := store.isCancelRequestedViaTask(ctx, "job-dial")
		if cancelled || ok {
			t.Fatalf("dial failure = %v,%v", cancelled, ok)
		}
	})

	t.Run("request fields that do not match the descriptor", func(t *testing.T) {
		registerTaskCancelProto(t, `syntax = "proto3";
package task;
import "google/protobuf/struct.proto";

service Job {
  rpc GetJob(Job_GetJob_Req) returns (Job_GetJob_Resp);
}

message Job_GetJob_Req { int32 jobId = 1; }
message Job_GetJob_Resp { google.protobuf.Value result = 1; }
`)
		t.Cleanup(func() { registerTaskCancelProto(t, taskCancelGetJobProto) })

		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: context.Background(),
			cfg: &config.Config{},
		}}
		ctx := grpcclient.ContextWithServiceDialer(context.Background(), func(context.Context, string) (*grpc.ClientConn, error) {
			t.Fatal("dialer should not run when the request cannot be encoded")
			return nil, errors.New("unreachable")
		})
		cancelled, ok := store.isCancelRequestedViaTask(ctx, "job-bad-request")
		if cancelled || ok {
			t.Fatalf("map failure = %v,%v", cancelled, ok)
		}
	})

	t.Run("response map failure", func(t *testing.T) {
		store, ctx := cancelCheckStore(t, mustTaskCancelGetJobMD(t), func(*dynamicpb.Message) {})
		prev := convertMessageToMap
		convertMessageToMap = func(protoreflect.Message) (map[string]any, error) {
			return nil, errors.New("map failed")
		}
		t.Cleanup(func() { convertMessageToMap = prev })

		cancelled, ok := store.isCancelRequestedViaTask(ctx, "job-map-fail")
		if cancelled || ok {
			t.Fatalf("map failure = %v,%v", cancelled, ok)
		}
	})

	t.Run("empty GetJob result is not cancelled", func(t *testing.T) {
		md := mustTaskCancelGetJobMD(t)
		store, ctx := cancelCheckStore(t, md, func(*dynamicpb.Message) {})
		cancelled, ok := store.isCancelRequestedViaTask(ctx, "job-empty-result")
		if cancelled || !ok {
			t.Fatalf("empty result = %v,%v", cancelled, ok)
		}
	})

	t.Run("CancelRequestedAt on generated GetJob result", func(t *testing.T) {
		md := mustTaskCancelGetJobMD(t)
		store, ctx := cancelCheckStore(t, md, func(resp *dynamicpb.Message) {
			if err := fillGetJobResult(resp, map[string]any{
				"CancelRequestedAt": "2024-01-02T03:04:05Z",
			}); err != nil {
				t.Fatalf("MapToMessage: %v", err)
			}
		})
		cancelled, ok := store.isCancelRequestedViaTask(ctx, "job-cancel-requested-at")
		if !cancelled || !ok {
			t.Fatalf("CancelRequestedAt timestamp = %v,%v", cancelled, ok)
		}
	})
}

func registerTaskCancelProto(t *testing.T, content string) {
	t.Helper()
	loader.Global().RegisterProto("google/protobuf/struct.proto", googleProtobufStructProto)
	loader.Global().RegisterProto("task/taskworker_cancel_getjob.proto", content)
}

func fillGetJobResult(resp *dynamicpb.Message, job map[string]any) error {
	return converter.MapToMessage(map[string]any{"result": job}, resp)
}

func cancelCheckStore(t *testing.T, md protoreflect.MethodDescriptor, fill func(*dynamicpb.Message)) (taskExecutionStore, context.Context) {
	t.Helper()
	lis := bufconn.Listen(1024 * 1024)
	server := grpc.NewServer()
	server.RegisterService(&grpc.ServiceDesc{
		ServiceName: "task.Job",
		HandlerType: (*interface{})(nil),
		Methods: []grpc.MethodDesc{{
			MethodName: "GetJob",
			Handler: func(srv any, ctx context.Context, dec func(any) error, interceptor grpc.UnaryServerInterceptor) (any, error) {
				reqMsg := dynamicpb.NewMessage(md.Input())
				if err := dec(reqMsg); err != nil {
					return nil, err
				}
				resp := dynamicpb.NewMessage(md.Output())
				fill(resp)
				return resp, nil
			},
		}},
	}, nil)
	go func() { _ = server.Serve(lis) }()
	t.Cleanup(server.Stop)

	var conn *grpc.ClientConn
	t.Cleanup(func() {
		if conn != nil {
			_ = conn.Close()
		}
	})
	dialer := func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		if serviceName != "task.Job" {
			return nil, errors.New("unexpected service " + serviceName)
		}
		if conn != nil {
			return conn, nil
		}
		c, err := grpc.DialContext(ctx, "bufnet",
			grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) { return lis.Dial() }),
			grpc.WithTransportCredentials(insecure.NewCredentials()),
		)
		if err != nil {
			return nil, err
		}
		conn = c
		return conn, nil
	}
	ctx := grpcclient.ContextWithServiceDialer(context.Background(), dialer)
	return taskExecutionStore{runtimeScope: &taskWorkerTestScope{ctx: ctx, cfg: &config.Config{}}}, ctx
}

func mustTaskCancelGetJobMD(t *testing.T) protoreflect.MethodDescriptor {
	t.Helper()
	registerTaskCancelProto(t, taskCancelGetJobProto)
	md, err := loader.Global().GetMethodDescriptor("task.Job.GetJob")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	return md
}

func TestParseExecuteJobReq_NumericBranchesViaMapStub(t *testing.T) {
	_, reqDesc, _, _, err := taskWorkerDescriptors("task")
	if err != nil {
		t.Fatalf("taskWorkerDescriptors: %v", err)
	}

	run := func(t *testing.T, reqMap map[string]any, wantAttempt int, wantTimeout int64) {
		t.Helper()
		prev := convertMessageToMap
		convertMessageToMap = func(protoreflect.Message) (map[string]any, error) {
			return reqMap, nil
		}
		t.Cleanup(func() { convertMessageToMap = prev })

		parsed, err := taskWorkerAdapter{appName: "task"}.parseExecuteJobReq(dynamicpb.NewMessage(reqDesc))
		if err != nil {
			t.Fatalf("parseExecuteJobReq: %v", err)
		}
		if parsed.Attempt != wantAttempt || parsed.TimeoutMs != wantTimeout {
			t.Fatalf("parsed = attempt %d timeout %d, want %d %d", parsed.Attempt, parsed.TimeoutMs, wantAttempt, wantTimeout)
		}
	}

	base := map[string]any{
		"job_id":               "job-1",
		"full_method":          "task.Job/GetJob",
		"scheduler_user_id":    "scheduler-1",
		"triggered_by_user_id": "user-2",
	}

	t.Run("attempt int", func(t *testing.T) {
		m := make(map[string]any, len(base)+1)
		for k, v := range base {
			m[k] = v
		}
		m["attempt"] = int(7)
		m["timeout_ms"] = int64(11)
		run(t, m, 7, 11)
	})

	t.Run("attempt int32", func(t *testing.T) {
		m := make(map[string]any, len(base)+2)
		for k, v := range base {
			m[k] = v
		}
		m["attempt"] = int32(3)
		m["timeout_ms"] = int32(22)
		run(t, m, 3, 22)
	})

	t.Run("attempt int64 and timeout int", func(t *testing.T) {
		m := make(map[string]any, len(base)+2)
		for k, v := range base {
			m[k] = v
		}
		m["attempt"] = int64(4)
		m["timeout_ms"] = int(33)
		run(t, m, 4, 33)
	})

	t.Run("timeout float64", func(t *testing.T) {
		m := make(map[string]any, len(base)+2)
		for k, v := range base {
			m[k] = v
		}
		m["attempt"] = float64(5)
		m["timeout_ms"] = float64(44)
		run(t, m, 5, 44)
	})
}

func TestWatchCancel_DefaultsWhenChannelFull(t *testing.T) {
	store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
		ctx: context.Background(),
		cfg: &config.Config{Task: &config.TaskConfig{Worker: &config.TaskWorkerConfig{CancelPollIntervalMs: 5}}},
	}}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	cancelled := make(chan struct{}, 1)
	cancelled <- struct{}{}
	cancelCalled := make(chan struct{}, 1)
	checks := 0
	go store.watchCancel(ctx, "job-full", cancelled, func() {
		select {
		case cancelCalled <- struct{}{}:
		default:
		}
	}, func(context.Context, string) (bool, bool) {
		checks++
		return checks >= 2, true
	})

	select {
	case <-cancelCalled:
	case <-time.After(500 * time.Millisecond):
		t.Fatal("expected cancel callback when channel already full")
	}
}

func TestHeartbeat_DefaultsWhenChannelsFull(t *testing.T) {
	t.Run("lease lost channel full", func(t *testing.T) {
		db := newTaskExecutionStoreTestDB(t)
		now := time.Now().UTC()
		if err := db.Create(&task.Execution{
			JobId: "job-lease-full", Status: "running", LeaseOwner: "other-owner",
			CreatedAt: now, UpdatedAt: now,
		}).Error; err != nil {
			t.Fatalf("insert: %v", err)
		}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: context.Background(),
			cfg: &config.Config{Task: &config.TaskConfig{Worker: &config.TaskWorkerConfig{
				HeartbeatIntervalMs: 5,
				LeaseDurationMs:     20,
			}}},
			db: db,
		}}

		ctx, cancel := context.WithCancel(context.Background())
		t.Cleanup(cancel)
		stop := make(chan struct{})
		t.Cleanup(func() { close(stop) })

		leaseLost := make(chan struct{}, 1)
		leaseLost <- struct{}{}
		cancelCalled := make(chan struct{}, 1)

		go store.heartbeat(ctx, "job-lease-full", "owner-1", stop, nil, func() {
			select {
			case cancelCalled <- struct{}{}:
			default:
			}
		}, leaseLost)

		select {
		case <-cancelCalled:
		case <-time.After(500 * time.Millisecond):
			t.Fatal("expected cancel callback after lease lost with full channel")
		}
	})

	t.Run("cancelled channel full", func(t *testing.T) {
		registerTaskCancelProto(t, taskCancelGetJobProto)
		md := mustTaskCancelGetJobMD(t)
		_, dialCtx := cancelCheckStore(t, md, func(resp *dynamicpb.Message) {
			if err := fillGetJobResult(resp, map[string]any{
				"CancelRequestedAt": time.Now().UTC().Format(time.RFC3339),
			}); err != nil {
				t.Fatalf("MapToMessage: %v", err)
			}
		})

		db := newTaskExecutionStoreTestDB(t)
		now := time.Now().UTC()
		if err := db.Create(&task.Execution{
			JobId: "job-cancel-full", Status: "running", LeaseOwner: "owner-1",
			LeaseUntil: &now, StartedAt: &now, CreatedAt: now, UpdatedAt: now,
		}).Error; err != nil {
			t.Fatalf("insert: %v", err)
		}
		store := taskExecutionStore{runtimeScope: &taskWorkerTestScope{
			ctx: dialCtx,
			cfg: &config.Config{Task: &config.TaskConfig{Worker: &config.TaskWorkerConfig{
				HeartbeatIntervalMs: 5,
				LeaseDurationMs:     20,
			}}},
			db: db,
		}}

		runCtx, cancel := context.WithCancel(dialCtx)
		t.Cleanup(cancel)
		stop := make(chan struct{})
		t.Cleanup(func() { close(stop) })

		cancelled := make(chan struct{}, 1)
		cancelled <- struct{}{}
		cancelCalled := make(chan struct{}, 1)

		go store.heartbeat(runCtx, "job-cancel-full", "owner-1", stop, cancelled, func() {
			select {
			case cancelCalled <- struct{}{}:
			default:
			}
		}, make(chan struct{}, 1))

		select {
		case <-cancelCalled:
		case <-time.After(500 * time.Millisecond):
			t.Fatal("expected cancel callback when cancelled channel full")
		}
	})
}
