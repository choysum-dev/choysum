// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package task

import (
	"context"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/internal/jobtoken"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/grpc/client"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/test/bufconn"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"net"
	"path/filepath"
)

func TestDispatcherFailsWhenSchedulerUserMissing(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "missing-scheduler.sqlite")), &gorm.Config{})
	if err != nil {
		t.Fatal(err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.AutoMigrate(&Job{}); err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TABLE auth_user (id TEXT PRIMARY KEY, company_id TEXT, active_company_id TEXT, enabled_company_ids TEXT)`).Error; err != nil {
		t.Fatal(err)
	}

	cfg := &config.Config{
		Auth:   &config.AuthConfig{InternalKey: "test"},
		Server: &config.ServerConfig{Environment: "development"},
		Task:   config.NewDefaultTaskConfig(),
	}
	runtimeScope := &testScope{
		ctx:    context.Background(),
		db:     db,
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		cfg:    cfg,
	}

	lis := bufconn.Listen(1024 * 1024)
	server := grpc.NewServer()
	jobtokenSvc := jobtoken.NewService(runtimeScope, &fakeAuthenticator{})
	svcDesc, err := jobtokenSvc.ServiceDesc()
	if err != nil {
		t.Fatal(err)
	}
	server.RegisterService(svcDesc, jobtokenSvc)
	go func() { _ = server.Serve(lis) }()
	t.Cleanup(server.Stop)

	var conn *grpc.ClientConn
	dialer := func(ctx context.Context, serviceName string) (*grpc.ClientConn, error) {
		if conn != nil {
			return conn, nil
		}
		c, err := grpc.DialContext(ctx, "bufnet", grpc.WithContextDialer(func(context.Context, string) (net.Conn, error) {
			return lis.Dial()
		}), grpc.WithTransportCredentials(insecure.NewCredentials()))
		if err != nil {
			return nil, err
		}
		conn = c
		return conn, nil
	}

	job := Job{
		Id:                "job-missing-scheduler",
		TargetApp:         "auth",
		FullMethod:        "auth.User/Login",
		SchedulerUserId:   "gone",
		TriggeredByUserId: "admin",
		Status:            "queued",
		RunAfter:          time.Now().UTC().Add(-time.Minute),
		Attempt:           0,
		MaxAttempts:       3,
		CreatedAt:         time.Now().UTC(),
		UpdatedAt:         time.Now().UTC(),
	}
	if err := db.Create(&job).Error; err != nil {
		t.Fatal(err)
	}

	d := NewDispatcher(runtimeScope, client.ServiceDialer(dialer))
	d.handleJob(job.Id)

	var got Job
	if err := db.Where("id = ?", job.Id).First(&got).Error; err != nil {
		t.Fatal(err)
	}
	if got.Status != "failed" {
		t.Fatalf("status = %s, want failed", got.Status)
	}
	if !strings.Contains(string(got.LastErrorJson), "scheduler user not found") {
		t.Fatalf("last error = %s", got.LastErrorJson)
	}

	refresh := Job{
		Id:                "job-missing-scheduler-refresh",
		TargetApp:         "auth",
		FullMethod:        "auth.User/Login",
		SchedulerUserId:   "gone",
		TriggeredByUserId: "admin",
		Status:            "dispatching",
		RunAfter:          time.Now().UTC().Add(-time.Minute),
		Attempt:           1,
		MaxAttempts:       3,
		CreatedAt:         time.Now().UTC(),
		UpdatedAt:         time.Now().UTC(),
	}
	if err := db.Create(&refresh).Error; err != nil {
		t.Fatal(err)
	}
	resp, handled := d.handleUnauthenticated(context.Background(), db, &refresh, 1)
	if resp != nil || !handled {
		t.Fatalf("handleUnauthenticated() = (%#v, %v)", resp, handled)
	}
	var refreshed Job
	if err := db.Where("id = ?", refresh.Id).First(&refreshed).Error; err != nil {
		t.Fatal(err)
	}
	if refreshed.Status != "failed" || !strings.Contains(string(refreshed.LastErrorJson), "scheduler user not found") {
		t.Fatalf("refresh fail = %#v %s", refreshed, refreshed.LastErrorJson)
	}
}
