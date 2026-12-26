// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"database/sql"
	"errors"
	"io"
	"log/slog"
	"path/filepath"
	"strings"
	"testing"

	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/server/middleware/accesslog"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/peer"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/dynamicpb"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

type internalHostIdentityScope struct {
	ctx     context.Context
	cfg     *config.Config
	session *scope.Session
}

func (s *internalHostIdentityScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s *internalHostIdentityScope) Transactor() scope.Transactor {
	return scopetest.NewPassthroughTransactor(s)
}
func (s *internalHostIdentityScope) Session() *scope.Session { return s.session }
func (s *internalHostIdentityScope) WithContext(ctx context.Context) scope.Scope {
	return &internalHostIdentityScope{ctx: ctx, cfg: s.cfg, session: s.session}
}
func (s *internalHostIdentityScope) Context() context.Context {
	if s.ctx != nil {
		return s.ctx
	}
	return context.Background()
}
func (s *internalHostIdentityScope) Logger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}
func (s *internalHostIdentityScope) Config() *config.Config { return s.cfg }
func (s *internalHostIdentityScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(s.Config())
}

func seedInternalHostChoybot(t *testing.T) (*internalHostIdentityScope, string) {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "host-id.sqlite")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.AutoMigrate(&meta.Module{}, &modmeta.ModelData{}, &meta.Model{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}
	userID := "choybot-" + xid.New().String()
	companyID := "co-" + xid.New().String()
	if err := db.Create(&meta.Module{Name: "auth", Status: meta.Installed, Version: "1.0.0"}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Create(&modmeta.ModelData{
		Module: "auth", Name: "user_choybot", Application: "auth",
		ModelName: "User", ModelId: xid.New().String(), ResID: userID,
	}).Error; err != nil {
		t.Fatal(err)
	}
	table := "auth_user_host_id"
	if err := db.Create(&meta.Model{
		BaseModel:   meta.BaseModel{Id: sql.NullString{String: xid.New().String(), Valid: true}},
		Name:        "User",
		Application: "auth",
		ModelTable:  table,
		Path:        "@/auth/service/models/user.ts",
	}).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`CREATE TABLE "` + table + `" (id TEXT PRIMARY KEY, company_id TEXT)`).Error; err != nil {
		t.Fatal(err)
	}
	if err := db.Exec(`INSERT INTO "`+table+`" (id, company_id) VALUES (?, ?)`, userID, companyID).Error; err != nil {
		t.Fatal(err)
	}
	cfg := &config.Config{
		Auth:   config.NewDefaultAuthConfig(),
		Server: config.NewDefaultServerConfig(),
	}
	cfg.Auth.Enabled = true
	cfg.Auth.GrpcMethodAccess = true
	cfg.Auth.InternalKey = "secret"
	return &internalHostIdentityScope{
		ctx:     context.Background(),
		cfg:     cfg,
		session: &scope.Session{DB: db},
	}, userID
}

func TestIsInternalHostIdentityMethod(t *testing.T) {
	cases := map[string]bool{
		"/task.Schedule/Search":                 true,
		"/task.Schedule/Create":                 true,
		"/task.Schedule/UpdateById":             true,
		"/auth.TranslationTerm/GetTranslations": true,
		"/meta.MetaField/Search":                true,
		"/meta.MetaModel/Browse":                true,
		"/meta.MetaModel/Create":                false,
		"/meta.MetaField/UpdateById":            false,
		"/task.TaskWorker/ExecuteJob":           false,
		"/task.Job/GetJob":                      false,
		"/auth.User/Login":                      false,
	}
	for method, want := range cases {
		if got := isInternalHostIdentityMethod(method); got != want {
			t.Fatalf("isInternalHostIdentityMethod(%q) = %v, want %v", method, got, want)
		}
	}
}

func TestInjectInternalHostIdentityStampsAllowlistedHostCall(t *testing.T) {
	runtimeScope, userID := seedInternalHostChoybot(t)
	opts := runtimeOptionsFromScope(runtimeScope)
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
	got, stamped, err := injectInternalHostIdentity(ctx, runtimeScope, opts, "/task.Schedule/Search")
	if err != nil {
		t.Fatalf("inject: %v", err)
	}
	if !stamped {
		t.Fatal("expected host identity stamp")
	}
	identity := auth.IdentityFromContext(got)
	if identity == nil || identity.GetUserID() != userID {
		t.Fatalf("identity = %#v, want %s", identity, userID)
	}
	if !stampedInternalHostIdentity(got) {
		t.Fatal("expected stamped marker")
	}
}

func TestInjectInternalHostIdentityPreservesBearer(t *testing.T) {
	runtimeScope, _ := seedInternalHostChoybot(t)
	opts := runtimeOptionsFromScope(runtimeScope)
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
	ctx = auth.ContextWithIdentity(ctx, &testIdentity{userID: "human-1", tokenID: "tok-1"})
	got, stamped, err := injectInternalHostIdentity(ctx, runtimeScope, opts, "/task.Schedule/Create")
	if err != nil {
		t.Fatalf("inject: %v", err)
	}
	if stamped {
		t.Fatal("bearer identity must not be rewritten")
	}
	identity := auth.IdentityFromContext(got)
	if identity == nil || identity.GetUserID() != "human-1" {
		t.Fatalf("identity = %#v, want human-1", identity)
	}
}

func TestInjectInternalHostIdentitySkipsNonAllowlistedAndTaskWorker(t *testing.T) {
	runtimeScope, _ := seedInternalHostChoybot(t)
	opts := runtimeOptionsFromScope(runtimeScope)
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
	for _, method := range []string{"/task.Job/GetJob", "/auth.User/Login", "/task.TaskWorker/ExecuteJob"} {
		got, stamped, err := injectInternalHostIdentity(ctx, runtimeScope, opts, method)
		if err != nil {
			t.Fatalf("%s inject: %v", method, err)
		}
		if stamped || auth.IdentityFromContext(got) != nil {
			t.Fatalf("%s must stay identity-free, stamped=%v identity=%#v", method, stamped, auth.IdentityFromContext(got))
		}
	}
}

func TestAuthorizeUnarySkipsACLForStampedHostIdentity(t *testing.T) {
	runtimeScope, userID := seedInternalHostChoybot(t)
	svc := &ApplicationService{runtimeScope: runtimeScope, name: "task"}
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
	ctx, stamped, err := injectInternalHostIdentity(ctx, runtimeScope, runtimeOptionsFromScope(runtimeScope), "/task.Schedule/Search")
	if err != nil || !stamped {
		t.Fatalf("stamp = %v, %v", stamped, err)
	}
	jsCtx := map[string]interface{}{"req": map[string]any{"depth": 0}, "identity": map[string]any{"userId": userID}}
	if _, err := svc.guard().authorizeUnary(ctx, runtimeScope, jsCtx, "/task.Schedule/Search"); err != nil {
		t.Fatalf("stamped host call should skip method ACL, got %v", err)
	}
}

func TestUnaryHandlerInternalHostScheduleAndGuards(t *testing.T) {
	loader.Global().RegisterProto("unaryguard/echo.proto", `syntax = "proto3";
package unaryguard;

service Echo {
  rpc Ping(PingReq) returns (PingReply);
}

message PingReq {}
message PingReply { string msg = 1; }
`)
	methodDesc, err := loader.Global().GetMethodDescriptor("unaryguard.Echo.Ping")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	runtimeScope, userID := seedInternalHostChoybot(t)
	var gotUser string
	var gotSudo any
	svc := &ApplicationService{runtimeScope: runtimeScope, name: "task", jsExecutor: &stubJsExecutor{
		execute: func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			identity, _ := req.Context["identity"].(map[string]any)
			gotUser, _ = identity["userId"].(string)
			ctxMap, _ := req.Context["ctx"].(map[string]any)
			gotSudo = ctxMap["sudo"]
			return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"msg": "ok"}}, nil
		},
	}}
	handler := svc.unaryHandler("task", "Schedule", "Search", methodDesc.Output())

	t.Run("allowlisted host call stamps choybot sudo", func(t *testing.T) {
		gotUser, gotSudo = "", nil
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
		if _, err := handler(ctx, dynamicpb.NewMessage(methodDesc.Input())); err != nil {
			t.Fatalf("stamped Schedule/Search: %v", err)
		}
		if gotUser != userID {
			t.Fatalf("js userId = %q, want %s", gotUser, userID)
		}
		if gotSudo != true {
			t.Fatalf("js sudo = %#v, want true", gotSudo)
		}
	})

	t.Run("bearer identity is not rewritten to choybot", func(t *testing.T) {
		runtimeScope.cfg.Auth.GrpcMethodAccess = false
		gotUser, gotSudo = "", nil
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
		ctx = auth.ContextWithIdentity(ctx, &testIdentity{userID: "human-1", tokenID: "tok-1"})
		if _, err := handler(ctx, dynamicpb.NewMessage(methodDesc.Input())); err != nil {
			t.Fatalf("bearer Schedule/Search: %v", err)
		}
		if gotUser != "human-1" {
			t.Fatalf("js userId = %q, want human-1", gotUser)
		}
		if gotSudo == true {
			t.Fatal("bearer call must not receive host sudo")
		}
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
	})

	t.Run("stamped host call is recorded on the access log", func(t *testing.T) {
		var buf bytes.Buffer
		logger := slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
		interceptor := accesslog.UnaryInterceptor(accesslog.Options{Access: true}, logger)
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
		_, err := interceptor(ctx, dynamicpb.NewMessage(methodDesc.Input()), &grpc.UnaryServerInfo{FullMethod: "/task.Schedule/Search"}, handler)
		if err != nil {
			t.Fatalf("stamped access log call: %v", err)
		}
		if !strings.Contains(buf.String(), `"user":"`+userID+`"`) {
			t.Fatalf("expected access log user %s, log=%s", userID, buf.String())
		}
	})

	t.Run("bearer host call keeps the original access log user", func(t *testing.T) {
		runtimeScope.cfg.Auth.GrpcMethodAccess = false
		var buf bytes.Buffer
		logger := slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
		interceptor := accesslog.UnaryInterceptor(accesslog.Options{Access: true}, logger)
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
		ctx = auth.ContextWithIdentity(ctx, &testIdentity{userID: "human-1", tokenID: "tok-1"})
		_, err := interceptor(ctx, dynamicpb.NewMessage(methodDesc.Input()), &grpc.UnaryServerInfo{FullMethod: "/task.Schedule/Search"}, handler)
		if err != nil {
			t.Fatalf("bearer access log call: %v", err)
		}
		if !strings.Contains(buf.String(), `"user":"human-1"`) {
			t.Fatalf("expected access log user human-1, log=%s", buf.String())
		}
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
	})

	t.Run("non-allowlisted method stays missing identity", func(t *testing.T) {
		loginHandler := svc.unaryHandler(methodDesc.ParentFile().Package().Name(), methodDesc.Parent().Name(), methodDesc.Name(), methodDesc.Output())
		ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
		_, err := loginHandler(ctx, dynamicpb.NewMessage(methodDesc.Input()))
		if status.Code(err) != codes.Unauthenticated || status.Convert(err).Message() != "missing identity" {
			t.Fatalf("non-allowlisted host call = %v, want missing identity", err)
		}
	})
}

func TestInternalHostIdentityGuardBranches(t *testing.T) {
	if stampedInternalHostIdentity(nil) {
		t.Fatal("nil context must not look stamped")
	}
	if isTaskWorkerFullMethod("task.TaskWorker") || isTaskWorkerFullMethod("/task.TaskWorker/") || isTaskWorkerFullMethod("/task.TaskWorker/ExecuteJob/extra") {
		t.Fatal("malformed TaskWorker methods must be rejected")
	}
	if !isTaskWorkerFullMethod("task.TaskWorker/ExecuteJob") {
		t.Fatal("bare TaskWorker method should be recognized")
	}

	runtimeScope, _ := seedInternalHostChoybot(t)
	opts := runtimeOptionsFromScope(runtimeScope)
	keyCtx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))

	got, stamped, err := injectInternalHostIdentity(nil, runtimeScope, opts, "/task.Schedule/Search")
	if err != nil {
		t.Fatalf("nil ctx inject: %v", err)
	}
	if stamped || auth.IdentityFromContext(got) != nil {
		t.Fatalf("nil ctx without caller auth must stay unstamped, stamped=%v", stamped)
	}

	got, stamped, err = injectInternalHostIdentity(context.Background(), runtimeScope, opts, "/task.Schedule/Search")
	if err != nil {
		t.Fatalf("missing internal key inject: %v", err)
	}
	if stamped || auth.IdentityFromContext(got) != nil {
		t.Fatal("calls without internal key or mTLS must stay unstamped")
	}

	emptyAuthScope := &internalHostIdentityScope{
		ctx:     context.Background(),
		cfg:     runtimeScope.cfg,
		session: &scope.Session{DB: mustOpenEmptyHostIdentityDB(t)},
	}
	got, stamped, err = injectInternalHostIdentity(keyCtx, emptyAuthScope, opts, "/task.Schedule/Search")
	if err != nil {
		t.Fatalf("missing choybot inject: %v", err)
	}
	if stamped || auth.IdentityFromContext(got) != nil {
		t.Fatal("missing choybot must skip the host stamp")
	}

	if err := runtimeScope.session.DB.Callback().Query().Before("gorm:query").Register("fail_auth_module", func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == (&meta.Module{}).TableName() {
			tx.AddError(errors.New("forced auth module query failure"))
		}
	}); err != nil {
		t.Fatalf("register callback: %v", err)
	}
	t.Cleanup(func() { _ = runtimeScope.session.DB.Callback().Query().Remove("fail_auth_module") })
	if _, _, err = injectInternalHostIdentity(keyCtx, runtimeScope, opts, "/task.Schedule/Search"); err == nil {
		t.Fatal("expected ResolveSystemUser operational error to surface")
	}
}

func mustOpenEmptyHostIdentityDB(t *testing.T) *gorm.DB {
	t.Helper()
	db, err := gorm.Open(sqlite.Open(filepath.Join(t.TempDir(), "host-id-empty.sqlite")), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	return db
}

func TestAuthorizeExecuteJobCallerRejectsInvalidJobToken(t *testing.T) {
	runtimeScope, _ := seedInternalHostChoybot(t)
	svc := &ApplicationService{runtimeScope: runtimeScope, name: "task"}
	req := &executeJobRequest{
		JobId:             "job-invalid-token",
		Attempt:           1,
		FullMethod:        "task.Job/GetJob",
		SchedulerUserId:   "scheduler-1",
		TriggeredByUserId: "user-1",
	}
	ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "scheduler-1", tokenID: "tok-1"})
	if _, _, err := svc.guard().authorizeExecuteJobCaller(ctx, req); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("invalid job token = %v, want Unauthenticated", err)
	}
}

func TestInternalCallerTLSGuards(t *testing.T) {
	if tlsInfoFromContext(nil) != nil {
		t.Fatal("nil context must not yield TLS info")
	}
	if got := extractClientSANs(nil); got != nil {
		t.Fatalf("nil TLS SAN list = %#v", got)
	}
	tlsState := &tls.ConnectionState{PeerCertificates: []*x509.Certificate{{DNSNames: []string{"other.choysum.internal", "  "}}}}
	if hasAllowedSAN(tlsState, []string{"task.choysum.internal"}) {
		t.Fatal("mismatched SAN must not authorize")
	}
	if got := extractClientSANs(tlsState); len(got) != 1 || got[0] != "other.choysum.internal" {
		t.Fatalf("SAN list = %#v", got)
	}
	sanCtx := peer.NewContext(context.Background(), &peer.Peer{AuthInfo: credentials.TLSInfo{State: *tlsState}})
	if tlsInfoFromContext(sanCtx) == nil {
		t.Fatal("expected TLS info from peer context")
	}
}

func TestUnaryHandlerInternalHostIdentityResolveError(t *testing.T) {
	loader.Global().RegisterProto("unaryguard/echo.proto", `syntax = "proto3";
package unaryguard;

service Echo {
  rpc Ping(PingReq) returns (PingReply);
}

message PingReq {}
message PingReply { string msg = 1; }
`)
	methodDesc, err := loader.Global().GetMethodDescriptor("unaryguard.Echo.Ping")
	if err != nil {
		t.Fatalf("GetMethodDescriptor: %v", err)
	}
	runtimeScope, _ := seedInternalHostChoybot(t)
	if err := runtimeScope.session.DB.Callback().Query().Before("gorm:query").Register("fail_auth_module_unary", func(tx *gorm.DB) {
		if tx.Statement != nil && tx.Statement.Table == (&meta.Module{}).TableName() {
			tx.AddError(errors.New("forced auth module query failure"))
		}
	}); err != nil {
		t.Fatalf("register callback: %v", err)
	}
	t.Cleanup(func() { _ = runtimeScope.session.DB.Callback().Query().Remove("fail_auth_module_unary") })
	svc := &ApplicationService{runtimeScope: runtimeScope, name: "task", jsExecutor: &stubJsExecutor{
		execute: func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			t.Fatal("handler must fail before JS execution")
			return nil, nil
		},
	}}
	handler := svc.unaryHandler("task", "Schedule", "Search", methodDesc.Output())
	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
	if _, err := handler(ctx, dynamicpb.NewMessage(methodDesc.Input())); err == nil {
		t.Fatal("expected host identity resolve error")
	}
}
