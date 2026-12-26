// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	_ "github.com/choysum-dev/choysum/internal/defaultjsexecutor"
	"github.com/choysum-dev/choysum/internal/testing/jsexecutortest"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/grpc/loader"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/oerrors"
	"github.com/choysum-dev/choysum/pkg/scope"
	"go.opentelemetry.io/otel/baggage"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/peer"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/proto"
	"google.golang.org/protobuf/reflect/protodesc"
	"google.golang.org/protobuf/reflect/protoreflect"
	"google.golang.org/protobuf/types/descriptorpb"
	"google.golang.org/protobuf/types/dynamicpb"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/timestamppb"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type helperScope struct {
	ctx     context.Context
	cfg     *config.Config
	logger  *slog.Logger
	session *scope.Session
	props   *[]scope.Propagation
}

type serviceTestTransaction struct {
	ctx     context.Context
	session *scope.Session
}

type serviceTestTransactor struct {
	runtimeScope scope.Scope
	run          func(func(scope.Scope) error) error
	props        *[]scope.Propagation
}

func (e *helperScope) Run(fn func(runtimeScope scope.Scope) error) error { return fn(e) }
func (e *helperScope) Transactor() scope.Transactor {
	return &serviceTestTransactor{runtimeScope: e, run: e.Run, props: e.props}
}
func (e *helperScope) Session() *scope.Session { return e.session }
func (e *helperScope) WithContext(ctx context.Context) scope.Scope {
	clone := *e
	clone.ctx = ctx
	return &clone
}
func (e *helperScope) Context() context.Context { return e.ctx }
func (e *helperScope) Logger() *slog.Logger     { return e.logger }
func (e *helperScope) Config() *config.Config   { return e.cfg }

func (e *helperScope) FactoryInput() scope.FactoryInput {
	return scopetest.FactoryInputFromConfig(e.Config())
}

type controlledScope struct {
	*helperScope
	runFn func(fn func(runtimeScope scope.Scope) error) error
}

func (e *controlledScope) Run(fn func(runtimeScope scope.Scope) error) error {
	if e.runFn != nil {
		return e.runFn(fn)
	}
	return fn(e)
}

func (e *controlledScope) Transactor() scope.Transactor {
	return &serviceTestTransactor{runtimeScope: e, run: e.Run, props: e.helperScope.props}
}

func (e *controlledScope) WithContext(ctx context.Context) scope.Scope {
	clone := *e
	base := *e.helperScope
	base.ctx = ctx
	clone.helperScope = &base
	return &clone
}

func (u *serviceTestTransactor) Do(ctx context.Context, opts scope.TransactionOptions, fn scope.TxFunc) error {
	if opts.Propagation == "" {
		opts.Propagation = scope.PropagationRequired
	}
	if u.props != nil {
		*u.props = append(*u.props, opts.Propagation)
	}
	txCtx := ctx
	if txCtx == nil {
		txCtx = u.runtimeScope.Context()
	}
	txScope := u.runtimeScope.WithContext(txCtx)
	tx := &serviceTestTransaction{session: txScope.Session()}
	tx.ctx = scope.ContextWithTransaction(txCtx, tx)
	invoke := func() error {
		return fn(txScope.WithContext(tx.ctx), tx)
	}
	if u.run != nil {
		return u.run(func(scope.Scope) error { return invoke() })
	}
	return invoke()
}

func (u *serviceTestTransactor) Required(ctx context.Context, fn scope.TxFunc) error {
	return u.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationRequired}, fn)
}

func (u *serviceTestTransactor) RequiresNew(ctx context.Context, fn scope.TxFunc) error {
	return u.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationRequiresNew}, fn)
}

func (u *serviceTestTransactor) Nested(ctx context.Context, fn scope.TxFunc) error {
	return u.Do(ctx, scope.TransactionOptions{Propagation: scope.PropagationNested}, fn)
}

func (tx *serviceTestTransaction) Context() context.Context {
	if tx == nil {
		return nil
	}
	return tx.ctx
}

func (tx *serviceTestTransaction) Session() *scope.Session {
	if tx == nil {
		return nil
	}
	return tx.session
}

func (tx *serviceTestTransaction) Savepoint(string) error           { return nil }
func (tx *serviceTestTransaction) RollbackToSavepoint(string) error { return nil }
func (tx *serviceTestTransaction) ReleaseSavepoint(string) error    { return nil }

type testIdentity struct {
	userID  string
	tokenID string
	meta    map[string]any
}

func (i *testIdentity) GetUserID() string           { return i.userID }
func (i *testIdentity) GetTokenID() string          { return i.tokenID }
func (i *testIdentity) GetMetadata() map[string]any { return i.meta }
func (i *testIdentity) IsValid() bool               { return true }

type aclTestEngine struct {
	execute func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error)
}

func (e *aclTestEngine) Load(_ []*jsengine.JsScript) error { return nil }

func (e *aclTestEngine) Execute(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	if e.execute != nil {
		return e.execute(ctx, req)
	}
	return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"allowed": true, "reason": "test_allow"}}, nil
}

func (e *aclTestEngine) Close() error { return nil }

// stubJsExecutor is a minimal JsExecutor that returns Execute results verbatim
// (unlike RuntimeExecutor, which always materializes a Routing object).
type stubJsExecutor struct {
	execute func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error)
}

func (e *stubJsExecutor) Execute(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	if e.execute != nil {
		return e.execute(ctx, req)
	}
	return &jsengine.JsResponse{Id: req.Id, Result: true}, nil
}
func (e *stubJsExecutor) GetJsScripts() []*jsengine.JsScript      { return nil }
func (e *stubJsExecutor) SetJsScripts(_ []*jsengine.JsScript)     {}
func (e *stubJsExecutor) Reload(_ ...*jsengine.JsScript) error    { return nil }
func (e *stubJsExecutor) AppendJsScripts(_ ...*jsengine.JsScript) {}
func (e *stubJsExecutor) Start() error                            { return nil }
func (e *stubJsExecutor) Stop() error                             { return nil }

func newHelperScope(distPath string) *helperScope {
	return &helperScope{
		ctx: context.Background(),
		cfg: &config.Config{
			DistPath: distPath,
			Compile:  &config.CompileConfig{BundleMode: string(config.BundleModeBundle)},
			Server:   config.NewDefaultServerConfig(),
			Auth:     config.NewDefaultAuthConfig(),
		},
		logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}
}

func newACLTestExecutor(t *testing.T, runtimeScope scope.Scope, execute func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error)) jsexecutor.JsExecutor {
	t.Helper()
	executor, err := jsexecutor.NewRuntimeExecutor(runtimeScope, nil, jsexecutor.WithJsEngine(func() (jsengine.JsEngine, error) {
		return &aclTestEngine{execute: execute}, nil
	}))
	if err != nil {
		t.Fatalf("new executor: %v", err)
	}
	if err := executor.Start(); err != nil {
		t.Fatalf("start executor: %v", err)
	}
	t.Cleanup(func() {
		if err := executor.Stop(); err != nil {
			t.Fatalf("stop executor: %v", err)
		}
	})
	return executor
}

func TestServiceOptionsAndHelperFunctions(t *testing.T) {
	runtimeScope := newHelperScope(t.TempDir())
	svc := &ApplicationService{runtimeScope: runtimeScope, name: "auth"}

	called := false
	WithHasGrpcMethod(func(fullMethod string) bool {
		called = fullMethod == "/auth.User/Login"
		return called
	})(svc)
	WithBundleMode("application")(svc)

	if svc.Name() != "auth" || svc.bundleMode != "application" {
		t.Fatalf("unexpected service identity/config: name=%q mode=%q", svc.Name(), svc.bundleMode)
	}
	if !svc.hasGrpcMethod("/auth.User/Login") || !called {
		t.Fatal("expected WithHasGrpcMethod to store callback")
	}

	if meta, ok := getJsReqMeta(map[string]interface{}{"req": map[string]any{"depth": 2}}); !ok || meta["depth"] != 2 {
		t.Fatalf("unexpected getJsReqMeta result: meta=%#v ok=%v", meta, ok)
	}
	if _, ok := getJsReqMeta(map[string]interface{}{"req": "bad"}); ok {
		t.Fatal("expected getJsReqMeta to reject non-map req payload")
	}
	if got := getJsReqDepth(map[string]any{"depth": 3}); got != 3 {
		t.Fatalf("getJsReqDepth() = %d, want 3", got)
	}
	for _, reqMeta := range []map[string]any{nil, {"depth": -1}, {"depth": "3"}} {
		if got := getJsReqDepth(reqMeta); got != 0 {
			t.Fatalf("expected invalid depth to fall back to 0, got %d for %#v", got, reqMeta)
		}
	}
}

func TestHandleErrorVariants(t *testing.T) {
	var logBuf bytes.Buffer
	runtimeScope := newHelperScope(t.TempDir())
	runtimeScope.logger = slog.New(slog.NewTextHandler(&logBuf, nil))
	svc := &ApplicationService{runtimeScope: runtimeScope}

	if result, err := svc.handleError(nil); result != nil || err != nil {
		t.Fatalf("handleError(nil) = %#v, %v", result, err)
	}
	if _, err := svc.handleError(context.Canceled); status.Code(err) != codes.Canceled {
		t.Fatalf("context.Canceled mapped to %v, want %v", status.Code(err), codes.Canceled)
	}

	existing := status.Error(codes.NotFound, "missing")
	if _, err := svc.handleError(existing); status.Code(err) != codes.NotFound || status.Convert(err).Message() != "missing" {
		t.Fatalf("existing status error changed unexpectedly: %v", err)
	}

	valid := oerrors.New("auth", "DENY", "no access").WithGrpcCode(codes.PermissionDenied)
	_, err := svc.handleError(valid)
	if status.Code(err) != codes.PermissionDenied {
		t.Fatalf("expected permission denied status, got %v", status.Code(err))
	}
	if len(status.Convert(err).Details()) != 1 {
		t.Fatalf("expected error details to be attached, got %#v", status.Convert(err).Details())
	}

	invalid := oerrors.New("auth", "BROKEN", "fallback")
	invalid.GrpcCode = 0
	_, err = svc.handleError(invalid)
	if status.Code(err) != codes.Internal || status.Convert(err).Message() != "fallback" {
		t.Fatalf("expected invalid grpc code to fall back to internal, got %v", err)
	}

	_, err = svc.handleError(errors.New("plain failure"))
	if status.Code(err) != codes.Internal || status.Convert(err).Message() != "plain failure" {
		t.Fatalf("expected plain error to map to internal, got %v", err)
	}
}

func TestEmitTaskMetric(t *testing.T) {
	var nilSvc *ApplicationService
	nilSvc.emitTaskMetric("task_inflight", map[string]any{"count": 1})

	runtimeScope := newHelperScope(t.TempDir())
	fields := map[string]any{"count": 2}
	svc := &ApplicationService{runtimeScope: runtimeScope}

	svc.emitTaskMetric("task_inflight", fields)

	if fields["metric"] != "task_inflight" {
		t.Fatalf("expected metric field to be injected, got %#v", fields)
	}
}

func TestBuildJsContext_IgnoresBaggageCompanyScope(t *testing.T) {
	ctx := context.Background()

	id := &testIdentity{
		userID:  "u1",
		tokenID: "t1",
		meta: map[string]any{
			"allowedCompanyIds": []string{"A", "B", "C"},
			"activeCompanyId":   "A",
			"enabledCompanyIds": []string{"A", "B"},
		},
	}
	ctx = auth.ContextWithIdentity(ctx, id)

	mActive, err := baggage.NewMember("ctx.activeCompanyId", "C")
	if err != nil {
		t.Fatalf("new member activeCompanyId: %v", err)
	}
	mEnabled, err := baggage.NewMember("ctx.enabledCompanyIds", "C")
	if err != nil {
		t.Fatalf("new member enabledCompanyIds: %v", err)
	}
	mLang, err := baggage.NewMember("ctx.lang", "zh")
	if err != nil {
		t.Fatalf("new member lang: %v", err)
	}
	bag, err := baggage.New(mActive, mEnabled, mLang)
	if err != nil {
		t.Fatalf("new baggage: %v", err)
	}
	ctx = baggage.ContextWithBaggage(ctx, bag)

	s := &ApplicationService{runtimeScope: &helperScope{ctx: ctx, logger: slog.Default()}}
	jsCtx := s.buildJsContext(ctx)

	ctxMap, ok := jsCtx["ctx"].(map[string]any)
	if !ok {
		t.Fatalf("jsCtx.ctx missing or wrong type")
	}

	if got := ctxMap["activeCompanyId"]; got != "A" {
		t.Fatalf("activeCompanyId mismatch: got=%v want=%v", got, "A")
	}

	gotEnabled, ok := ctxMap["enabledCompanyIds"].([]string)
	if !ok {
		t.Fatalf("enabledCompanyIds missing or wrong type: %T", ctxMap["enabledCompanyIds"])
	}
	if len(gotEnabled) != 2 || gotEnabled[0] != "A" || gotEnabled[1] != "B" {
		t.Fatalf("enabledCompanyIds mismatch: got=%v want=[A B]", gotEnabled)
	}

	if got := ctxMap["lang"]; got != "zh" {
		t.Fatalf("lang should still be allowed from baggage: got=%v want=%v", got, "zh")
	}
}

func TestBuildJsContext_TimezoneFallback(t *testing.T) {
	newCtxWithBaggage := func(meta map[string]any, tzBaggage string) context.Context {
		ctx := context.Background()
		if meta != nil {
			ctx = auth.ContextWithIdentity(ctx, &testIdentity{userID: "u1", tokenID: "t1", meta: meta})
		}
		if tzBaggage != "" {
			m, err := baggage.NewMember("ctx.tz", tzBaggage)
			if err != nil {
				t.Fatalf("new member tz: %v", err)
			}
			bag, err := baggage.New(m)
			if err != nil {
				t.Fatalf("new baggage: %v", err)
			}
			ctx = baggage.ContextWithBaggage(ctx, bag)
		}
		return ctx
	}

	s := &ApplicationService{runtimeScope: &helperScope{ctx: context.Background(), logger: slog.Default()}}

	t.Run("user timezone wins over baggage", func(t *testing.T) {
		ctx := newCtxWithBaggage(map[string]any{
			"timezone":          "America/New_York",
			"companyTimezone":   "Asia/Shanghai",
			"activeCompanyId":   "A",
			"allowedCompanyIds": []string{"A"},
		}, "Europe/Paris")
		jsCtx := s.buildJsContext(ctx)
		ctxMap := jsCtx["ctx"].(map[string]any)
		if got := ctxMap["tz"]; got != "America/New_York" {
			t.Fatalf("tz mismatch: got=%v want=America/New_York", got)
		}
		if got := ctxMap["companyTz"]; got != "Asia/Shanghai" {
			t.Fatalf("companyTz mismatch: got=%v want=Asia/Shanghai", got)
		}
	})

	t.Run("empty user uses baggage then company", func(t *testing.T) {
		ctx := newCtxWithBaggage(map[string]any{
			"companyTimezone":   "Asia/Tokyo",
			"activeCompanyId":   "A",
			"allowedCompanyIds": []string{"A"},
		}, "Europe/Berlin")
		jsCtx := s.buildJsContext(ctx)
		ctxMap := jsCtx["ctx"].(map[string]any)
		if got := ctxMap["tz"]; got != "Europe/Berlin" {
			t.Fatalf("tz mismatch: got=%v want=Europe/Berlin", got)
		}
		if got := ctxMap["clientTz"]; got != "Europe/Berlin" {
			t.Fatalf("clientTz mismatch: got=%v want=Europe/Berlin", got)
		}
		if got := ctxMap["companyTz"]; got != "Asia/Tokyo" {
			t.Fatalf("companyTz mismatch: got=%v want=Asia/Tokyo", got)
		}
	})

	t.Run("empty user and baggage falls back to company then UTC", func(t *testing.T) {
		ctx := newCtxWithBaggage(map[string]any{
			"companyTimezone":   "Asia/Shanghai",
			"activeCompanyId":   "A",
			"allowedCompanyIds": []string{"A"},
		}, "")
		jsCtx := s.buildJsContext(ctx)
		ctxMap := jsCtx["ctx"].(map[string]any)
		if got := ctxMap["tz"]; got != "Asia/Shanghai" {
			t.Fatalf("tz mismatch: got=%v want=Asia/Shanghai", got)
		}
	})

	t.Run("invalid baggage ignored", func(t *testing.T) {
		ctx := newCtxWithBaggage(map[string]any{
			"companyTimezone":   "UTC",
			"activeCompanyId":   "A",
			"allowedCompanyIds": []string{"A"},
		}, "Not/A_Zone")
		jsCtx := s.buildJsContext(ctx)
		ctxMap := jsCtx["ctx"].(map[string]any)
		if got := ctxMap["tz"]; got != "UTC" {
			t.Fatalf("tz mismatch: got=%v want=UTC", got)
		}
		if _, ok := ctxMap["clientTz"]; ok {
			t.Fatalf("clientTz should be absent for invalid baggage")
		}
	})

	t.Run("invalid preferred meta alias falls through to valid alias", func(t *testing.T) {
		ctx := newCtxWithBaggage(map[string]any{
			"tz":                "Not/A_Zone",
			"timezone":          "Europe/Berlin",
			"companyTimezone":   "Local",
			"companyTz":         "Asia/Tokyo",
			"activeCompanyId":   "A",
			"allowedCompanyIds": []string{"A"},
		}, "")
		jsCtx := s.buildJsContext(ctx)
		ctxMap := jsCtx["ctx"].(map[string]any)
		if got := ctxMap["tz"]; got != "Europe/Berlin" {
			t.Fatalf("tz mismatch: got=%v want=Europe/Berlin", got)
		}
		if got := ctxMap["companyTz"]; got != "Asia/Tokyo" {
			t.Fatalf("companyTz mismatch: got=%v want=Asia/Tokyo", got)
		}
	})

	t.Run("Local is rejected as IANA timezone", func(t *testing.T) {
		ctx := newCtxWithBaggage(map[string]any{
			"timezone":          "Local",
			"companyTimezone":   "Local",
			"activeCompanyId":   "A",
			"allowedCompanyIds": []string{"A"},
		}, "")
		jsCtx := s.buildJsContext(ctx)
		ctxMap := jsCtx["ctx"].(map[string]any)
		// No valid user/company IANA → UTC fallback for display tz.
		if got := ctxMap["tz"]; got != "UTC" {
			t.Fatalf("tz mismatch: got=%v want=UTC", got)
		}
		if got, ok := ctxMap["companyTz"]; ok && got != nil && got != "" {
			t.Fatalf("companyTz should be empty when only Local is present: got=%v", got)
		}
	})

	t.Run("baggage sets clientTz even when user tz wins", func(t *testing.T) {
		ctx := newCtxWithBaggage(map[string]any{
			"timezone":          "America/New_York",
			"companyTimezone":   "Asia/Shanghai",
			"activeCompanyId":   "A",
			"allowedCompanyIds": []string{"A"},
		}, "Europe/Paris")
		jsCtx := s.buildJsContext(ctx)
		ctxMap := jsCtx["ctx"].(map[string]any)
		if got := ctxMap["tz"]; got != "America/New_York" {
			t.Fatalf("tz mismatch: got=%v want=America/New_York", got)
		}
		if got := ctxMap["clientTz"]; got != "Europe/Paris" {
			t.Fatalf("clientTz mismatch: got=%v want=Europe/Paris", got)
		}
	})

	t.Run("no identity defaults to UTC", func(t *testing.T) {
		jsCtx := s.buildJsContext(context.Background())
		ctxMap := jsCtx["ctx"].(map[string]any)
		if got := ctxMap["tz"]; got != "UTC" {
			t.Fatalf("tz mismatch: got=%v want=UTC", got)
		}
		if _, ok := ctxMap["clientTz"]; ok {
			t.Fatalf("clientTz should be absent without baggage")
		}
	})

	t.Run("meta tz alias preferred over timezone", func(t *testing.T) {
		ctx := newCtxWithBaggage(map[string]any{
			"tz":                "Asia/Tokyo",
			"timezone":          "America/New_York",
			"activeCompanyId":   "A",
			"allowedCompanyIds": []string{"A"},
		}, "")
		jsCtx := s.buildJsContext(ctx)
		ctxMap := jsCtx["ctx"].(map[string]any)
		if got := ctxMap["tz"]; got != "Asia/Tokyo" {
			t.Fatalf("tz mismatch: got=%v want=Asia/Tokyo", got)
		}
	})

	t.Run("activeCompanyTimezone alias fills companyTz", func(t *testing.T) {
		ctx := newCtxWithBaggage(map[string]any{
			"activeCompanyTimezone": "Europe/Paris",
			"activeCompanyId":       "A",
			"allowedCompanyIds":     []string{"A"},
		}, "")
		jsCtx := s.buildJsContext(ctx)
		ctxMap := jsCtx["ctx"].(map[string]any)
		if got := ctxMap["companyTz"]; got != "Europe/Paris" {
			t.Fatalf("companyTz mismatch: got=%v want=Europe/Paris", got)
		}
		if got := ctxMap["tz"]; got != "Europe/Paris" {
			t.Fatalf("tz should fall through to company: got=%v", got)
		}
	})

	t.Run("oversized baggage tz is ignored", func(t *testing.T) {
		long := strings.Repeat("a", 65)
		ctx := newCtxWithBaggage(map[string]any{
			"companyTimezone":   "UTC",
			"activeCompanyId":   "A",
			"allowedCompanyIds": []string{"A"},
		}, long)
		jsCtx := s.buildJsContext(ctx)
		ctxMap := jsCtx["ctx"].(map[string]any)
		if _, ok := ctxMap["clientTz"]; ok {
			t.Fatalf("clientTz should be absent for oversized baggage")
		}
		if got := ctxMap["tz"]; got != "UTC" {
			t.Fatalf("tz mismatch: got=%v want=UTC", got)
		}
	})
}

func TestNormalizeIANATimezone(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		in   string
		ok   bool
		want string
	}{
		{name: "empty", in: "", ok: false},
		{name: "whitespace", in: "   ", ok: false},
		{name: "too long", in: strings.Repeat("A", 65), ok: false},
		{name: "Local", in: "Local", ok: false},
		{name: "local fold", in: "local", ok: false},
		{name: "invalid", in: "Not/A_Zone", ok: false},
		{name: "UTC", in: "UTC", ok: true, want: "UTC"},
		{name: "trim", in: "  Europe/Berlin  ", ok: true, want: "Europe/Berlin"},
	}
	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got, ok := normalizeIANATimezone(tc.in)
			if ok != tc.ok {
				t.Fatalf("ok mismatch for %q: got=%v want=%v", tc.in, ok, tc.ok)
			}
			if tc.ok && got != tc.want {
				t.Fatalf("value mismatch for %q: got=%q want=%q", tc.in, got, tc.want)
			}
			if !tc.ok && got != "" {
				t.Fatalf("expected empty value on failure for %q, got %q", tc.in, got)
			}
		})
	}
}

func TestServiceCodec(t *testing.T) {
	structMsg, err := structpb.NewStruct(map[string]any{"name": "choysum", "count": 2})
	if err != nil {
		t.Fatalf("NewStruct: %v", err)
	}
	anyValue, err := serviceCodec.messageToAny(structMsg.ProtoReflect())
	if err != nil {
		t.Fatalf("messageToAny() error = %v", err)
	}
	convertedMap, ok := anyValue.(map[string]interface{})
	if !ok || convertedMap["name"] != "choysum" || convertedMap["count"] != float64(2) {
		t.Fatalf("unexpected messageToAny result: %#v", anyValue)
	}

	structDesc := structMsg.ProtoReflect().Descriptor()
	dynStruct := serviceCodec.newMessage(structDesc)
	if err := serviceCodec.anyToMessage(map[string]interface{}{"enabled": true}, dynStruct); err != nil {
		t.Fatalf("anyToMessage() error = %v", err)
	}
	convertedStruct, err := serviceCodec.messageToAny(dynStruct.ProtoReflect())
	if err != nil {
		t.Fatalf("messageToAny(dynamic struct) error = %v", err)
	}
	if convertedStruct.(map[string]interface{})["enabled"] != true {
		t.Fatalf("unexpected dynamic struct conversion: %#v", convertedStruct)
	}

	listDesc := (&structpb.ListValue{}).ProtoReflect().Descriptor()
	dynList := serviceCodec.newMessage(listDesc)
	if err := serviceCodec.sliceToMessage([]interface{}{"a", 2.0, true}, dynList); err != nil {
		t.Fatalf("sliceToMessage() error = %v", err)
	}
	convertedList, err := serviceCodec.messageToAny(dynList.ProtoReflect())
	if err != nil {
		t.Fatalf("messageToAny(dynamic list) error = %v", err)
	}
	listValues, ok := convertedList.([]interface{})
	if !ok || len(listValues) != 3 || listValues[0] != "a" || listValues[1] != float64(2) || listValues[2] != true {
		t.Fatalf("unexpected list conversion result: %#v", convertedList)
	}

	errorInfoDesc := (&oerrors.ErrorInfo{}).ProtoReflect().Descriptor()
	secondValue := serviceCodec.newMessage(errorInfoDesc)
	if err := serviceCodec.mapToMessage(map[string]interface{}{"domain": "svc", "code": "E001", "message": "boom"}, secondValue); err != nil {
		t.Fatalf("mapToMessage() error = %v", err)
	}
	convertedSecondValue, err := serviceCodec.messageToAny(secondValue.ProtoReflect())
	if err != nil {
		t.Fatalf("messageToAny(second dynamic value) error = %v", err)
	}
	convertedErrorInfo, ok := convertedSecondValue.(map[string]interface{})
	if !ok || convertedErrorInfo["domain"] != "svc" || convertedErrorInfo["code"] != "E001" || convertedErrorInfo["message"] != "boom" {
		t.Fatalf("unexpected mapToMessage conversion result: %#v", convertedSecondValue)
	}

	valueDesc := (&structpb.Value{}).ProtoReflect().Descriptor().Fields().ByName("string_value")
	protoValue, err := serviceCodec.convertToProtoValue("hello", valueDesc)
	if err != nil {
		t.Fatalf("convertToProtoValue() error = %v", err)
	}
	if protoValue.String() != "hello" {
		t.Fatalf("unexpected proto value: %#v", protoValue)
	}
}

func TestServiceScriptsAndWebHandlers(t *testing.T) {
	distDir := t.TempDir()
	appDir := filepath.Join(distDir, "apps", "auth")
	webDir := filepath.Join(distDir, "web")
	assetsDir := filepath.Join(webDir, "assets")
	for _, dir := range []string{appDir, assetsDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}
	if err := os.WriteFile(filepath.Join(appDir, "index.js"), []byte("console.log('auth')"), 0o644); err != nil {
		t.Fatalf("write app script: %v", err)
	}
	if err := os.WriteFile(filepath.Join(webDir, "index.html"), []byte("<html>spa</html>"), 0o644); err != nil {
		t.Fatalf("write index.html: %v", err)
	}
	if err := os.WriteFile(filepath.Join(webDir, "about.html"), []byte("about"), 0o644); err != nil {
		t.Fatalf("write about.html: %v", err)
	}
	if err := os.WriteFile(filepath.Join(assetsDir, "app.js"), []byte("asset"), 0o644); err != nil {
		t.Fatalf("write asset: %v", err)
	}
	if err := os.WriteFile(filepath.Join(webDir, "favicon.ico"), []byte("ico"), 0o644); err != nil {
		t.Fatalf("write favicon: %v", err)
	}
	if err := os.WriteFile(filepath.Join(webDir, "apple-touch-icon.png"), []byte("png"), 0o644); err != nil {
		t.Fatalf("write apple-touch: %v", err)
	}

	runtimeScope := newHelperScope(distDir)
	runtimeScope.cfg.Server.WebBaseURL = "/web"
	runtimeScope.cfg.Server.RootRedirectURL = "/portal"

	serviceSvc := &ApplicationService{runtimeScope: runtimeScope, name: "auth", appDistPath: appDir}
	scripts := serviceSvc.ServiceScripts()
	if len(scripts) != 1 || scripts[0].FileName != filepath.Join(appDir, "index.js") || scripts[0].Content != "console.log('auth')" {
		t.Fatalf("unexpected service scripts: %#v", scripts)
	}
	if webScripts := (&ApplicationService{runtimeScope: runtimeScope, name: "web", appDistPath: webDir, scriptDistPath: appDir}).ServiceScripts(); len(webScripts) != 1 {
		t.Fatalf("expected web service scripts from scriptDistPath, got %#v", webScripts)
	}
	if webScriptsNil := (&ApplicationService{runtimeScope: runtimeScope, name: "web", appDistPath: webDir}).ServiceScripts(); webScriptsNil != nil {
		t.Fatalf("expected web without scriptDistPath/index.js to return nil, got %#v", webScriptsNil)
	}
	if missingScripts := (&ApplicationService{runtimeScope: runtimeScope, name: "auth", appDistPath: filepath.Join(distDir, "apps", "missing")}).ServiceScripts(); missingScripts != nil {
		t.Fatalf("expected missing script path to return nil, got %#v", missingScripts)
	}

	webSvc := &ApplicationService{runtimeScope: runtimeScope, name: "web", appDistPath: webDir}
	handlers, err := webSvc.WebHandlers()
	if err != nil {
		t.Fatalf("WebHandlers() error = %v", err)
	}
	// /web/, /, /favicon.ico, /apple-touch-icon.png, /apple-touch-icon-precomposed.png
	if len(handlers) != 5 {
		t.Fatalf("unexpected handler map: %#v", handlers)
	}
	favRR := httptest.NewRecorder()
	handlers["/favicon.ico"].ServeHTTP(favRR, httptest.NewRequest(http.MethodGet, "/favicon.ico", nil))
	if favRR.Code != http.StatusOK || favRR.Body.String() != "ico" {
		t.Fatalf("favicon root handler: code=%d body=%q", favRR.Code, favRR.Body.String())
	}
	methodRR := httptest.NewRecorder()
	handlers["/favicon.ico"].ServeHTTP(methodRR, httptest.NewRequest(http.MethodPost, "/favicon.ico", nil))
	if methodRR.Code != http.StatusMethodNotAllowed {
		t.Fatalf("favicon POST status=%d, want 405", methodRR.Code)
	}
	touchRR := httptest.NewRecorder()
	handlers["/apple-touch-icon-precomposed.png"].ServeHTTP(touchRR, httptest.NewRequest(http.MethodGet, "/apple-touch-icon-precomposed.png", nil))
	if touchRR.Code != http.StatusOK || touchRR.Body.String() != "png" {
		t.Fatalf("apple-touch root handler: code=%d body=%q", touchRR.Code, touchRR.Body.String())
	}

	// Missing icon files are skipped; nil receivers are no-ops.
	emptyWeb := &ApplicationService{runtimeScope: runtimeScope, name: "web", appDistPath: t.TempDir()}
	emptyHandlers, err := emptyWeb.WebHandlers()
	if err != nil {
		t.Fatalf("empty web handlers: %v", err)
	}
	if _, ok := emptyHandlers["/favicon.ico"]; ok {
		t.Fatal("missing favicon must not register root handler")
	}
	var nilSvc *ApplicationService
	nilSvc.registerRootIconHandlers(nil)
	nilSvc.registerRootIconHandlers(map[string]http.Handler{})

	// Handler registered, then file removed → Open fails with 404.
	goneDir := t.TempDir()
	gonePath := filepath.Join(goneDir, "favicon.ico")
	if err := os.WriteFile(gonePath, []byte("ico"), 0o644); err != nil {
		t.Fatalf("write gone favicon: %v", err)
	}
	goneSvc := &ApplicationService{runtimeScope: runtimeScope, name: "web", appDistPath: goneDir}
	goneHandlers := map[string]http.Handler{}
	goneSvc.registerRootIconHandlers(goneHandlers)
	if err := os.Remove(gonePath); err != nil {
		t.Fatalf("remove favicon: %v", err)
	}
	goneRR := httptest.NewRecorder()
	goneHandlers["/favicon.ico"].ServeHTTP(goneRR, httptest.NewRequest(http.MethodGet, "/favicon.ico", nil))
	if goneRR.Code != http.StatusNotFound {
		t.Fatalf("removed favicon status=%d, want 404", goneRR.Code)
	}

	// Open succeeds on a directory, but Stat rejects non-regular files.
	nonRegularDir := t.TempDir()
	nonRegularPath := filepath.Join(nonRegularDir, "favicon.ico")
	// registerRootIconHandlers skips non-regular Stat at registration; install a
	// regular file first, swap to a directory after the handler is bound.
	if err := os.WriteFile(nonRegularPath, []byte("ico"), 0o644); err != nil {
		t.Fatalf("write favicon file: %v", err)
	}
	nonRegularSvc := &ApplicationService{runtimeScope: runtimeScope, name: "web", appDistPath: nonRegularDir}
	nonRegularHandlers := map[string]http.Handler{}
	nonRegularSvc.registerRootIconHandlers(nonRegularHandlers)
	if err := os.Remove(nonRegularPath); err != nil {
		t.Fatalf("remove file: %v", err)
	}
	if err := os.Mkdir(nonRegularPath, 0o755); err != nil {
		t.Fatalf("replace with directory: %v", err)
	}
	nonRegularRR := httptest.NewRecorder()
	nonRegularHandlers["/favicon.ico"].ServeHTTP(nonRegularRR, httptest.NewRequest(http.MethodGet, "/favicon.ico", nil))
	if nonRegularRR.Code != http.StatusNotFound {
		t.Fatalf("directory favicon status=%d, want 404", nonRegularRR.Code)
	}

	assetReq := httptest.NewRequest(http.MethodGet, "/web/assets/app.js", nil)
	assetRR := httptest.NewRecorder()
	handlers["/web/"].ServeHTTP(assetRR, assetReq)
	if assetRR.Code != http.StatusOK || assetRR.Body.String() != "asset" {
		t.Fatalf("unexpected asset handler response: code=%d body=%q", assetRR.Code, assetRR.Body.String())
	}

	pageReq := httptest.NewRequest(http.MethodGet, "/web/about.html", nil)
	pageRR := httptest.NewRecorder()
	handlers["/web/"].ServeHTTP(pageRR, pageReq)
	if pageRR.Code != http.StatusOK || pageRR.Body.String() != "about" {
		t.Fatalf("unexpected static page response: code=%d body=%q", pageRR.Code, pageRR.Body.String())
	}

	spaReq := httptest.NewRequest(http.MethodGet, "/web/dashboard", nil)
	spaRR := httptest.NewRecorder()
	handlers["/web/"].ServeHTTP(spaRR, spaReq)
	if spaRR.Code != http.StatusOK || spaRR.Body.String() != "<html>spa</html>" {
		t.Fatalf("unexpected spa fallback response: code=%d body=%q", spaRR.Code, spaRR.Body.String())
	}

	secretPath := filepath.Join(distDir, "secret.txt")
	if err := os.WriteFile(secretPath, []byte("super-secret"), 0o644); err != nil {
		t.Fatalf("write secret file: %v", err)
	}
	traversalReq := httptest.NewRequest(http.MethodGet, "/web/../secret.txt", nil)
	traversalRR := httptest.NewRecorder()
	handlers["/web/"].ServeHTTP(traversalRR, traversalReq)
	if traversalRR.Code != http.StatusOK || traversalRR.Body.String() != "<html>spa</html>" {
		t.Fatalf("unexpected traversal response: code=%d body=%q", traversalRR.Code, traversalRR.Body.String())
	}

	dirReq := httptest.NewRequest(http.MethodGet, "/web/assets", nil)
	dirRR := httptest.NewRecorder()
	handlers["/web/"].ServeHTTP(dirRR, dirReq)
	if dirRR.Code != http.StatusOK || dirRR.Body.String() != "<html>spa</html>" {
		t.Fatalf("unexpected directory fallback response: code=%d body=%q", dirRR.Code, dirRR.Body.String())
	}

	rootWebReq := httptest.NewRequest(http.MethodGet, "/web/", nil)
	rootWebRR := httptest.NewRecorder()
	handlers["/web/"].ServeHTTP(rootWebRR, rootWebReq)
	if rootWebRR.Code != http.StatusOK || rootWebRR.Body.String() != "<html>spa</html>" {
		t.Fatalf("unexpected web root response: code=%d body=%q", rootWebRR.Code, rootWebRR.Body.String())
	}

	rootReq := httptest.NewRequest(http.MethodGet, "/", nil)
	rootRR := httptest.NewRecorder()
	handlers["/"].ServeHTTP(rootRR, rootReq)
	if rootRR.Code != http.StatusFound || rootRR.Header().Get("Location") != "/portal/" {
		t.Fatalf("unexpected root redirect response: code=%d location=%q", rootRR.Code, rootRR.Header().Get("Location"))
	}

	redirectSvc := &ApplicationService{runtimeScope: runtimeScope, name: "web", appDistPath: filepath.Join(distDir, "empty-web")}
	if err := os.MkdirAll(redirectSvc.appDistPath, 0o755); err != nil {
		t.Fatalf("mkdir empty web dir: %v", err)
	}
	redirectRR := httptest.NewRecorder()
	redirectSvc.staticFileHandler(redirectSvc.appDistPath, "/web/").ServeHTTP(redirectRR, httptest.NewRequest(http.MethodGet, "/web/missing", nil))
	if redirectRR.Code != http.StatusFound || redirectRR.Header().Get("Location") != "/web/" {
		t.Fatalf("unexpected static handler redirect: code=%d location=%q", redirectRR.Code, redirectRR.Header().Get("Location"))
	}

	nonWebHandlers, err := (&ApplicationService{runtimeScope: runtimeScope, name: "auth", appDistPath: appDir}).WebHandlers()
	if err != nil || nonWebHandlers != nil {
		t.Fatalf("expected non-web service to have no handlers, got handlers=%#v err=%v", nonWebHandlers, err)
	}
}

func TestStaticFileHandlerLogsAssetRequestOutcomes(t *testing.T) {
	distDir := t.TempDir()
	webDir := filepath.Join(distDir, "web")
	assetsDir := filepath.Join(webDir, "assets")
	if err := os.MkdirAll(assetsDir, 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", assetsDir, err)
	}
	if err := os.WriteFile(filepath.Join(assetsDir, "app.js"), []byte("asset"), 0o644); err != nil {
		t.Fatalf("write asset: %v", err)
	}

	var logBuf bytes.Buffer
	runtimeScope := newHelperScope(distDir)
	runtimeScope.logger = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	handler := (&ApplicationService{runtimeScope: runtimeScope, name: "web", appDistPath: webDir}).staticFileHandler(webDir, "/web/")

	successRR := httptest.NewRecorder()
	handler.ServeHTTP(successRR, httptest.NewRequest(http.MethodGet, "/web/assets/app.js", nil))
	if successRR.Code != http.StatusOK || successRR.Body.String() != "asset" {
		t.Fatalf("unexpected asset handler response: code=%d body=%q", successRR.Code, successRR.Body.String())
	}
	if logs := logBuf.String(); !strings.Contains(logs, "web asset served") || !strings.Contains(logs, "status=200") || !strings.Contains(logs, "path=/web/assets/app.js") {
		t.Fatalf("expected successful asset request debug log, got %q", logs)
	}

	missingRR := httptest.NewRecorder()
	handler.ServeHTTP(missingRR, httptest.NewRequest(http.MethodGet, "/web/assets/missing.js", nil))
	if missingRR.Code != http.StatusNotFound {
		t.Fatalf("unexpected missing asset response: code=%d body=%q", missingRR.Code, missingRR.Body.String())
	}
	logs := logBuf.String()
	if !strings.Contains(logs, "web asset request failed") {
		t.Fatalf("expected failed asset request log, got %q", logs)
	}
	if !strings.Contains(logs, "status=404") || !strings.Contains(logs, "path=/web/assets/missing.js") {
		t.Fatalf("expected failed asset log attrs, got %q", logs)
	}
	if !strings.Contains(logs, "web asset served") {
		t.Fatalf("expected success asset debug log to remain present, got %q", logs)
	}
}

func TestSafeStaticPathRejectsParentRoot(t *testing.T) {
	webPath := filepath.Join(t.TempDir(), "web")
	if err := os.MkdirAll(webPath, 0o755); err != nil {
		t.Fatalf("mkdir web path: %v", err)
	}

	if got, ok := safeStaticPath(webPath, "/api/about.html", "/web/"); ok || got != "" {
		t.Fatalf("safeStaticPath(prefix mismatch) = (%q, %v), want (\"\", false)", got, ok)
	}

	if got, ok := safeStaticPath(webPath, "/web/about.html", "/web/"); !ok {
		t.Fatalf("safeStaticPath(valid) ok = %v, want true", ok)
	} else {
		want := filepath.Join(webPath, "about.html")
		gotEval, err := filepath.Abs(got)
		if err != nil {
			t.Fatalf("abs got path: %v", err)
		}
		wantEval, err := filepath.Abs(want)
		if err != nil {
			t.Fatalf("abs want path: %v", err)
		}
		if gotEval != wantEval {
			t.Fatalf("safeStaticPath(valid) = %q, want %q", gotEval, wantEval)
		}
	}

	if got, ok := safeStaticPath(webPath, "/web/..", "/web/"); ok || got != "" {
		t.Fatalf("safeStaticPath() = (%q, %v), want (\"\", false)", got, ok)
	}

	if got, ok := safeStaticPath(webPath, "/web/../../secret.txt", "/web/"); ok || got != "" {
		t.Fatalf("safeStaticPath(deeper traversal) = (%q, %v), want (\"\", false)", got, ok)
	}
}

func TestNewApplicationServiceResolvesPaths(t *testing.T) {
	distDir := t.TempDir()
	authAPIProtoDir := config.APIAppProtoDir(distDir, "auth")
	webAPIProtoDir := config.APIAppProtoDir(distDir, "web")
	for _, dir := range []string{
		filepath.Join(distDir, "web"),
		filepath.Join(distDir, "bundles"),
		filepath.Join(distDir, "apps", "auth"),
		authAPIProtoDir,
		webAPIProtoDir,
	} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}
	runtimeScope := newHelperScope(distDir)

	bundleSvc, err := NewApplicationService(runtimeScope, "auth", nil, WithHasGrpcMethod(func(string) bool { return true }))
	if err != nil {
		t.Fatalf("NewApplicationService(bundle) error = %v", err)
	}
	if bundleSvc.appDistPath != filepath.Join(distDir, "bundles") || bundleSvc.protoRootDir != authAPIProtoDir || len(bundleSvc.protoImportPaths) != 1 || bundleSvc.protoImportPaths[0] != authAPIProtoDir {
		t.Fatalf("unexpected bundle service paths: %#v", bundleSvc)
	}
	if bundleSvc.hasGrpcMethod == nil {
		t.Fatalf("expected options to be applied on bundle service: %#v", bundleSvc)
	}

	appSvc, err := NewApplicationService(runtimeScope, "auth", nil, WithBundleMode("application"))
	if err != nil {
		t.Fatalf("NewApplicationService(application) error = %v", err)
	}
	if appSvc.appDistPath != filepath.Join(distDir, "apps", "auth") || appSvc.protoRootDir != authAPIProtoDir || appSvc.protoImportPaths[0] != authAPIProtoDir {
		t.Fatalf("unexpected application service paths: %#v", appSvc)
	}

	webSvc, err := NewApplicationService(runtimeScope, "web", nil)
	if err != nil {
		t.Fatalf("NewApplicationService(web) error = %v", err)
	}
	if webSvc.appDistPath != filepath.Join(distDir, "web") ||
		webSvc.scriptDistPath != filepath.Join(distDir, "bundles") ||
		webSvc.protoRootDir != webAPIProtoDir ||
		len(webSvc.protoImportPaths) != 1 ||
		webSvc.protoImportPaths[0] != webAPIProtoDir {
		t.Fatalf("unexpected web service paths: %#v", webSvc)
	}

	webAppMode, err := NewApplicationService(runtimeScope, "web", nil, WithBundleMode("application"))
	if err != nil {
		t.Fatalf("NewApplicationService(web, application) error = %v", err)
	}
	if webAppMode.appDistPath != filepath.Join(distDir, "web") ||
		webAppMode.scriptDistPath != filepath.Join(distDir, "apps", "web") ||
		webAppMode.protoRootDir != webAPIProtoDir ||
		len(webAppMode.protoImportPaths) != 1 ||
		webAppMode.protoImportPaths[0] != webAPIProtoDir {
		t.Fatalf("unexpected web application-mode paths: %#v", webAppMode)
	}
}

func TestBundleMode_ServiceDescs_LoadsOnlyTargetAppProto(t *testing.T) {
	distRoot := t.TempDir()
	if err := os.MkdirAll(filepath.Join(distRoot, "bundles"), 0o755); err != nil {
		t.Fatalf("mkdir dist/bundles: %v", err)
	}

	authProtoDir := config.APIAppProtoDir(distRoot, "auth")
	metaProtoDir := config.APIAppProtoDir(distRoot, "meta")
	if err := os.MkdirAll(authProtoDir, 0o755); err != nil {
		t.Fatalf("mkdir auth proto dir: %v", err)
	}
	if err := os.MkdirAll(metaProtoDir, 0o755); err != nil {
		t.Fatalf("mkdir meta proto dir: %v", err)
	}

	authProto := `syntax = "proto3";
package auth;

service AuthService {
  rpc Ping(PingRequest) returns (PingReply);
}

message PingRequest { string msg = 1; }
message PingReply { string msg = 1; }
`
	metaProto := `syntax = "proto3";
package meta;

service MetaService {
  rpc Ping(PingRequest) returns (PingReply);
}

message PingRequest { string msg = 1; }
message PingReply { string msg = 1; }
`

	if err := os.WriteFile(filepath.Join(authProtoDir, "auth.proto"), []byte(authProto), 0o644); err != nil {
		t.Fatalf("write auth.proto: %v", err)
	}
	if err := os.WriteFile(filepath.Join(metaProtoDir, "meta.proto"), []byte(metaProto), 0o644); err != nil {
		t.Fatalf("write meta.proto: %v", err)
	}

	runtimeScope := newHelperScope(distRoot)

	svc, err := NewApplicationService(runtimeScope, "auth", nil)
	if err != nil {
		t.Fatalf("NewApplicationService(auth): %v", err)
	}
	descs, err := svc.ServiceDescs()
	if err != nil {
		t.Fatalf("auth ServiceDescs: %v", err)
	}
	if len(descs) != 2 {
		t.Fatalf("expected 2 service desc for auth (AuthService+TaskWorker); got %d", len(descs))
	}
	var hasAuthService bool
	var hasTaskWorker bool
	for _, desc := range descs {
		if desc.ServiceName == "auth.AuthService" {
			hasAuthService = true
		}
		if desc.ServiceName == "auth.TaskWorker" {
			hasTaskWorker = true
		}
		if desc.ServiceName == "auth.I18n" {
			t.Fatalf("auth must not inject I18n: %q", desc.ServiceName)
		}
		if strings.Contains(desc.ServiceName, "meta.") {
			t.Fatalf("auth desc should not include meta: %q", desc.ServiceName)
		}
	}
	if !hasAuthService {
		t.Fatalf("missing auth.AuthService descriptor")
	}
	if !hasTaskWorker {
		t.Fatalf("missing auth.TaskWorker descriptor")
	}

	metaSvc, err := NewApplicationService(runtimeScope, "meta", nil)
	if err != nil {
		t.Fatalf("NewApplicationService(meta): %v", err)
	}
	metaDescs, err := metaSvc.ServiceDescs()
	if err != nil {
		t.Fatalf("meta ServiceDescs: %v", err)
	}
	if len(metaDescs) != 2 {
		t.Fatalf("expected 2 service desc for meta (Service+TaskWorker); got %d", len(metaDescs))
	}
	var hasService bool
	var hasMetaTaskWorker bool
	for _, desc := range metaDescs {
		if desc.ServiceName == "meta.MetaService" {
			hasService = true
		}
		if desc.ServiceName == "meta.TaskWorker" {
			hasMetaTaskWorker = true
		}
		if desc.ServiceName == "meta.I18n" {
			t.Fatalf("meta must not inject I18n: %q", desc.ServiceName)
		}
		if strings.Contains(desc.ServiceName, "auth.") {
			t.Fatalf("meta desc should not include auth: %q", desc.ServiceName)
		}
	}
	if !hasService {
		t.Fatalf("missing meta.MetaService descriptor")
	}
	if !hasMetaTaskWorker {
		t.Fatalf("missing meta.TaskWorker descriptor")
	}
	if got := metaDescs[0].ServiceName; got != "meta.MetaService" {
		t.Fatalf("unexpected meta service name: got=%q want=%q", got, "meta.MetaService")
	}
}

func TestInjectMethodMetaAndEntryPolicy(t *testing.T) {
	runtimeScope := newHelperScope(t.TempDir())
	runtimeScope.cfg.Auth.Enabled = true
	runtimeScope.cfg.Auth.GrpcCompanyFilter = false
	runtimeScope.cfg.Auth.GrpcRecordRule = true
	runtimeScope.cfg.Auth.GrpcFieldRule = true
	runtimeScope.cfg.Auth.GrpcEntryPolicy = map[string]*config.EntryMethodConfig{
		"auth.User/Login": {
			RecordRuleAllow: []config.EntryRecordRuleAllow{
				{Model: "auth.User", Ops: []string{"read", "create"}},
				{Model: "", Ops: []string{"ignored"}},
			},
			SkipFieldRule: true,
		},
	}
	svc := &ApplicationService{runtimeScope: runtimeScope}
	jsCtx := map[string]interface{}{"req": map[string]any{"depth": 0}}

	svc.injectMethodMetaAndEntryPolicy(jsCtx, "/auth.User/Login")
	rm := jsCtx["req"].(map[string]any)
	if rm["fullMethod"] != "/auth.User/Login" || rm["method"] != "auth.User/Login" {
		t.Fatalf("unexpected method metadata: %#v", rm)
	}
	if rm["companyMode"] != "skip" {
		t.Fatalf("expected global company filter disable to inject skip mode, got %#v", rm)
	}
	if rm["recordRuleMode"] != "allowlist" {
		t.Fatalf("expected record rule allowlist mode, got %#v", rm)
	}
	allow, ok := rm["recordRuleAllow"].([]string)
	if !ok || len(allow) != 2 || allow[0] != "auth.User:read" || allow[1] != "auth.User:create" {
		t.Fatalf("unexpected recordRuleAllow: %#v", rm["recordRuleAllow"])
	}
	if rm["fieldRuleMode"] != "skip" {
		t.Fatalf("expected fieldRuleMode skip from method policy, got %#v", rm)
	}

	jsCtx = map[string]interface{}{"req": map[string]any{"depth": 1}}
	svc.injectMethodMetaAndEntryPolicy(jsCtx, "/auth.User/Login")
	rm = jsCtx["req"].(map[string]any)
	if _, ok := rm["companyMode"]; ok {
		t.Fatalf("expected non-top-level request to skip policy injection, got %#v", rm)
	}

	runtimeScope.cfg.Auth.Enabled = false
	jsCtx = map[string]interface{}{"req": map[string]any{"depth": 0}}
	svc.injectMethodMetaAndEntryPolicy(jsCtx, "/auth.User/Login")
	rm = jsCtx["req"].(map[string]any)
	if rm["companyMode"] != "skip" || rm["recordRuleMode"] != "skip" || rm["fieldRuleMode"] != "skip" {
		t.Fatalf("expected auth disabled to force skip modes, got %#v", rm)
	}

	svc.injectMethodMetaAndEntryPolicy(map[string]interface{}{}, "/auth.User/Login")
}

func TestEnforceMethodAccessShortCircuitsAndErrors(t *testing.T) {
	loader.Global().RegisterProto("google/protobuf/struct.proto", googleProtobufStructProto)
	loader.Global().RegisterProto("auth/check_method_access.proto", guardACLTestProto)
	runtimeScope := newHelperScope(t.TempDir())
	runtimeScope.cfg.Auth.Enabled = true
	runtimeScope.cfg.Auth.GrpcMethodAccess = true
	svc := &ApplicationService{runtimeScope: runtimeScope}

	if err := svc.enforceMethodAccess(context.Background(), runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 1}}, "/auth.User/Login"); err != nil {
		t.Fatalf("expected non-top-level request to bypass ACL, got %v", err)
	}

	runtimeScope.cfg.Auth.GrpcEntryPolicy = map[string]*config.EntryMethodConfig{
		"auth.User/Login": {SkipAuthentication: true},
	}
	if err := svc.enforceMethodAccess(context.Background(), runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/auth.User/Login"); err != nil {
		t.Fatalf("expected skipAuthentication policy to bypass ACL, got %v", err)
	}

	runtimeScope.cfg.Auth.GrpcEntryPolicy = map[string]*config.EntryMethodConfig{
		"auth.User/Login": {SkipMethodAccess: true},
	}
	if err := svc.enforceMethodAccess(context.Background(), runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/auth.User/Login"); err != nil {
		t.Fatalf("expected skipMethodAccess policy to bypass ACL, got %v", err)
	}

	runtimeScope.cfg.Auth.GrpcEntryPolicy = nil
	for _, fullMethod := range []string{"auth.User/CheckMethodAccess"} {
		if err := svc.enforceMethodAccess(context.Background(), runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, fullMethod); err != nil {
			t.Fatalf("expected excluded method %q to bypass ACL, got %v", fullMethod, err)
		}
	}

	if err := svc.enforceMethodAccess(context.Background(), runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/auth.User/Login"); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("expected missing identity to be unauthenticated, got %v", err)
	}

	ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "", tokenID: "t1"})
	if err := svc.enforceMethodAccess(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/auth.User/Login"); status.Code(err) != codes.Unauthenticated {
		t.Fatalf("expected blank user id to be unauthenticated, got %v", err)
	}

	ctx = auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u1", tokenID: "t1"})
	err := svc.enforceMethodAccess(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0, "traceId": "t", "spanId": "s"}, "ctx": map[string]any{"activeCompanyId": "c1"}}, "/auth.User/Login")
	if status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("expected missing service dialer to map to failed precondition, got %v", err)
	}

	err = svc.enforceMethodAccessStrict(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/auth.User/Login")
	if status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("expected strict ACL to use same missing dialer mapping, got %v", err)
	}

	runtimeScope.cfg.Auth.Enabled = false
	if err := svc.enforceMethodAccessStrict(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/auth.User/Login"); err != nil {
		t.Fatalf("expected disabled auth to bypass strict ACL, got %v", err)
	}
}

func TestEnforceMethodAccessExecutorPaths(t *testing.T) {
	t.Run("allowed ACL returns thread routing", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = nil

		var capturedReq *jsengine.JsRequest
		executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			capturedReq = req
			return &jsengine.JsResponse{
				Id: req.Id,
				Result: map[string]any{
					"allowed":    true,
					"reason":     "method_access_allow",
					"hitRuleIds": []string{"ma_allow"},
				},
				Routing: &jsengine.JsExecutionRouting{ThreadID: uint32(7)},
			}, nil
		})

		svc := &ApplicationService{
			runtimeScope:  runtimeScope,
			jsExecutor:    executor,
			hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
		}
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u1", tokenID: "t1"})
		jsCtx := map[string]interface{}{
			"req": map[string]any{"depth": 0},
			"ctx": map[string]any{"companyId": "legacy-company"},
		}

		routing, err := svc.guard().authorizeUnary(ctx, runtimeScope, jsCtx, "/sales.Order/Delete")
		if err != nil {
			t.Fatalf("authorizeUnary() error = %v", err)
		}
		if capturedReq == nil {
			t.Fatal("expected ACL request to be executed")
		}
		if capturedReq.Service != "auth.User.CheckMethodAccess" {
			t.Fatalf("unexpected ACL service: %q", capturedReq.Service)
		}
		reqArg, ok := capturedReq.Args[0].(map[string]any)
		if len(capturedReq.Args) != 1 || !ok || reqArg["CompanyId"] != "legacy-company" || reqArg["ServiceFullName"] != "/sales.Order/Delete" {
			t.Fatalf("unexpected ACL args: %#v", capturedReq.Args)
		}
		if routing == nil || routing.ThreadID == 0 {
			t.Fatalf("expected non-zero routing thread id, got %#v", routing)
		}
		if reqMeta, ok := jsCtx["req"].(map[string]any); ok {
			if legacy, exists := reqMeta["__threadId"]; exists {
				t.Fatalf("expected legacy thread key to be absent, got %#v", legacy)
			}
		}
	})

	t.Run("allowed ACL without routing still succeeds", func(t *testing.T) {
		// Bypass defaultjsexecutor (which always fills Routing) so checkMethodAccess's
		// nil-Routing return path is reachable.
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = nil

		svc := &ApplicationService{
			runtimeScope: runtimeScope,
			jsExecutor: &stubJsExecutor{execute: func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
				return &jsengine.JsResponse{
					Id: req.Id,
					Result: map[string]any{
						"allowed":    true,
						"reason":     "method_access_allow",
						"hitRuleIds": []string{"ma_no_routing"},
					},
				}, nil
			}},
			hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
		}
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u1", tokenID: "t1"})
		routing, err := svc.guard().authorizeUnary(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/sales.Order/Browse")
		if err != nil {
			t.Fatalf("authorizeUnary() error = %v", err)
		}
		if routing != nil {
			t.Fatalf("expected nil routing when ACL response omits Routing, got %#v", routing)
		}
	})

	t.Run("invalid ACL result type becomes unavailable", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = nil

		executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			return &jsengine.JsResponse{Id: req.Id, Result: "bad"}, nil
		})

		svc := &ApplicationService{
			runtimeScope:  runtimeScope,
			jsExecutor:    executor,
			hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
		}
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u1", tokenID: "t1"})

		err := svc.enforceMethodAccess(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/sales.Order/Delete")
		if status.Code(err) != codes.Unavailable || !strings.Contains(status.Convert(err).Message(), "invalid CheckMethodAccess result type") {
			t.Fatalf("expected invalid ACL result type to map to unavailable, got %v", err)
		}
	})

	t.Run("ACL decision map missing allowed becomes unavailable", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = nil

		executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"reason": "method_access_deny"}}, nil
		})

		svc := &ApplicationService{
			runtimeScope:  runtimeScope,
			jsExecutor:    executor,
			hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
		}
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u1", tokenID: "t1"})

		err := svc.enforceMethodAccess(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/sales.Order/Delete")
		if status.Code(err) != codes.Unavailable || !strings.Contains(status.Convert(err).Message(), "invalid or missing 'allowed' field") {
			t.Fatalf("expected missing allowed field to map to unavailable, got %v", err)
		}
	})

	t.Run("denied ACL returns permission denied", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = nil

		executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"allowed": false, "reason": "method_access_deny"}}, nil
		})

		svc := &ApplicationService{
			runtimeScope:  runtimeScope,
			jsExecutor:    executor,
			hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
		}
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u1", tokenID: "t1"})

		err := svc.enforceMethodAccess(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/sales.Order/Delete")
		if status.Code(err) != codes.PermissionDenied {
			t.Fatalf("expected denied ACL to map to permission denied, got %v", err)
		}
	})

	t.Run("storage non-whitelist method returns permission denied", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = nil

		const deniedMethod = "/document.AttachmentContent/RunGarbageCollection"

		executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			reqArg, ok := req.Args[0].(map[string]any)
			if len(req.Args) != 1 || !ok || reqArg["ServiceFullName"] != deniedMethod {
				t.Fatalf("unexpected ACL args for storage non-whitelist check: %#v", req.Args)
			}
			return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"allowed": false, "reason": "method_access_deny"}}, nil
		})

		svc := &ApplicationService{
			runtimeScope:  runtimeScope,
			jsExecutor:    executor,
			hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
		}
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u1", tokenID: "t1"})

		err := svc.enforceMethodAccess(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, deniedMethod)
		if status.Code(err) != codes.PermissionDenied {
			t.Fatalf("expected storage non-whitelist ACL deny to map to permission denied, got %v", err)
		}
	})

	t.Run("strict ACL ignores entry policy skips", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = map[string]*config.EntryMethodConfig{
			"sales.Order/Delete": {
				SkipAuthentication: true,
				SkipMethodAccess:   true,
			},
		}

		executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"allowed": false, "reason": "method_access_deny"}}, nil
		})

		svc := &ApplicationService{
			runtimeScope:  runtimeScope,
			jsExecutor:    executor,
			hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
		}
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u1", tokenID: "t1"})

		err := svc.enforceMethodAccessStrict(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/sales.Order/Delete")
		if status.Code(err) != codes.PermissionDenied {
			t.Fatalf("expected strict ACL to ignore entry policy skips and deny access, got %v", err)
		}
	})
}

func TestEnforceMethodAccessDecisionObservabilityLogging(t *testing.T) {
	t.Run("decision envelope normalizes hitRuleIds from string slice and csv", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = nil
		runtimeScope.cfg.Auth.AuthzDecisionLog = "all"

		cases := []struct {
			name string
			ids  any
			want string
		}{
			{name: "stringSlice", ids: []string{" b ", "", "a", "a"}, want: "hitRuleIds=\"[a b]\""},
			{name: "csv", ids: "b, a, a, ", want: "hitRuleIds=\"[a b]\""},
			{name: "nilIds", ids: nil, want: ""},
			{name: "unsupported", ids: 42, want: ""},
		}

		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				var logBuf bytes.Buffer
				runtimeScope.logger = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))
				executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
					return &jsengine.JsResponse{
						Id: req.Id,
						Result: map[string]any{
							"allowed":    true,
							"reason":     "method_access_allow",
							"hitRuleIds": tc.ids,
						},
					}, nil
				})
				svc := &ApplicationService{
					runtimeScope:  runtimeScope,
					jsExecutor:    executor,
					hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
				}
				ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u-hit", tokenID: "t1"})
				err := svc.enforceMethodAccess(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/sales.Order/Allow")
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				logs := logBuf.String()
				if tc.want == "" {
					if strings.Contains(logs, "hitRuleIds=") {
						t.Fatalf("did not expect hitRuleIds in logs, got:\n%s", logs)
					}
					return
				}
				if !strings.Contains(logs, tc.want) {
					t.Fatalf("expected log to contain %q, got:\n%s", tc.want, logs)
				}
			})
		}
	})

	t.Run("decision envelope forwards reason and hitRuleIds into decision_summary", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = nil
		runtimeScope.cfg.Auth.AuthzDecisionLog = "all"
		runtimeScope.cfg.Auth.AuthzDecisionAudit = true

		var logBuf bytes.Buffer
		runtimeScope.logger = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))

		executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			return &jsengine.JsResponse{
				Id: req.Id,
				Result: map[string]any{
					"allowed":    false,
					"reason":     "method_access_deny",
					"hitRuleIds": []any{" ma_2 ", "", "ma_1", "ma_1"},
				},
			}, nil
		})

		svc := &ApplicationService{
			runtimeScope:  runtimeScope,
			jsExecutor:    executor,
			hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
		}
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u-e5", tokenID: "t1"})
		jsCtx := map[string]interface{}{
			"req": map[string]any{"depth": 0},
			"ctx": map[string]any{"activeCompanyId": "company-a"},
		}

		err := svc.enforceMethodAccess(ctx, runtimeScope, jsCtx, "/sales.Order/Deny")
		if status.Code(err) != codes.PermissionDenied {
			t.Fatalf("expected permission denied, got %v", err)
		}
		logs := logBuf.String()
		for _, want := range []string{
			"event=authz.decision_summary",
			"layer=method_access",
			"decision=deny",
			"basis=acl_denied",
			"reason=method_access_deny",
			"hitRuleIds=\"[ma_1 ma_2]\"",
			"audit=true",
		} {
			if !strings.Contains(logs, want) {
				t.Fatalf("expected log to contain %q, got:\n%s", want, logs)
			}
		}
	})

	t.Run("allow and deny emit camelCase decision_summary with audit", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = nil
		runtimeScope.cfg.Auth.AuthzDecisionLog = "all"
		runtimeScope.cfg.Auth.AuthzDecisionAudit = true

		var logBuf bytes.Buffer
		runtimeScope.logger = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))

		executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			allowed := false
			reason := "method_access_deny"
			if len(req.Args) == 1 {
				if reqArg, ok := req.Args[0].(map[string]any); ok {
					if method, ok := reqArg["ServiceFullName"].(string); ok && method == "/sales.Order/Allow" {
						allowed = true
						reason = "method_access_allow"
					}
				}
			}
			return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"allowed": allowed, "reason": reason}}, nil
		})

		svc := &ApplicationService{
			runtimeScope:  runtimeScope,
			jsExecutor:    executor,
			hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
		}
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u-obs", tokenID: "t1"})
		jsCtx := map[string]interface{}{
			"req": map[string]any{"depth": 0},
			"ctx": map[string]any{
				"activeCompanyId":   "company-a",
				"enabledCompanyIds": []any{"company-a", " ", "company-b"},
			},
		}

		if _, err := svc.guard().authorizeUnary(ctx, runtimeScope, jsCtx, "/sales.Order/Allow"); err != nil {
			t.Fatalf("authorizeUnary(allow) error = %v", err)
		}
		err := svc.enforceMethodAccess(ctx, runtimeScope, jsCtx, "/sales.Order/Deny")
		if status.Code(err) != codes.PermissionDenied {
			t.Fatalf("expected deny ACL, got %v", err)
		}

		logs := logBuf.String()
		for _, want := range []string{
			"authz.decision_summary",
			"method_access",
			"fullMethod",
			"userId",
			"activeCompanyId",
			"enabledCompanyIds",
			"acl_allowed",
			"acl_denied",
			"audit=true",
		} {
			if !strings.Contains(logs, want) {
				t.Fatalf("expected decision log to contain %q, got:\n%s", want, logs)
			}
		}
	})

	t.Run("deny mode with companyId fallback and string company list", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = nil
		runtimeScope.cfg.Auth.AuthzDecisionLog = "deny"
		runtimeScope.cfg.Auth.AuthzDecisionAudit = false

		var logBuf bytes.Buffer
		runtimeScope.logger = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))

		executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"allowed": false, "reason": "method_access_deny"}}, nil
		})

		svc := &ApplicationService{
			runtimeScope:  runtimeScope,
			jsExecutor:    executor,
			hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
		}
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u-obs-2", tokenID: "t2"})
		jsCtx := map[string]interface{}{
			"req": map[string]any{"depth": 0},
			"ctx": map[string]any{
				"companyId":         "legacy-c1",
				"enabledCompanyIds": []string{"legacy-c1", "legacy-c2"},
			},
		}

		err := svc.enforceMethodAccess(ctx, runtimeScope, jsCtx, "/sales.Order/Delete")
		if status.Code(err) != codes.PermissionDenied {
			t.Fatalf("expected deny ACL, got %v", err)
		}

		logs := logBuf.String()
		for _, want := range []string{
			"authz.decision_summary",
			"method_access",
			"acl_denied",
			"legacy-c1",
		} {
			if !strings.Contains(logs, want) {
				t.Fatalf("expected decision log to contain %q, got:\n%s", want, logs)
			}
		}
		if strings.Contains(logs, "audit=true") {
			t.Fatalf("did not expect audit log when AuthzDecisionAudit=false, got:\n%s", logs)
		}
	})

	t.Run("check failure emits acl_check_failed extra", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = true
		runtimeScope.cfg.Auth.GrpcMethodAccess = true
		runtimeScope.cfg.Auth.GrpcEntryPolicy = nil
		runtimeScope.cfg.Auth.AuthzDecisionLog = "deny"

		var logBuf bytes.Buffer
		runtimeScope.logger = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))

		executor := newACLTestExecutor(t, runtimeScope, func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			return nil, errors.New("acl boom")
		})

		svc := &ApplicationService{
			runtimeScope:  runtimeScope,
			jsExecutor:    executor,
			hasGrpcMethod: func(fullMethod string) bool { return fullMethod == "/auth.User/CheckMethodAccess" },
		}
		ctx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "u-obs-3", tokenID: "t3"})

		err := svc.enforceMethodAccess(ctx, runtimeScope, map[string]interface{}{"req": map[string]any{"depth": 0}}, "/sales.Order/Delete")
		if status.Code(err) != codes.Unavailable {
			t.Fatalf("expected check failure unavailable, got %v", err)
		}
		logs := logBuf.String()
		if !strings.Contains(logs, "acl_check_failed") || !strings.Contains(logs, "authz.decision_summary") {
			t.Fatalf("expected acl_check_failed decision summary, got:\n%s", logs)
		}
	})

	t.Run("logAuthzDecisionSummary no-ops on nil scope logger or payload", func(t *testing.T) {
		payload := map[string]any{"event": "authz.decision_summary", "layer": "method_access"}
		// Each OR branch of the early-return guard must be exercised.
		logAuthzDecisionSummary(nil, payload, false)

		nilLoggerScope := newHelperScope(t.TempDir())
		nilLoggerScope.logger = nil
		logAuthzDecisionSummary(nilLoggerScope, payload, true)

		runtimeScope := newHelperScope(t.TempDir())
		var logBuf bytes.Buffer
		runtimeScope.logger = slog.New(slog.NewTextHandler(&logBuf, &slog.HandlerOptions{Level: slog.LevelInfo}))
		logAuthzDecisionSummary(runtimeScope, nil, false)
		if logBuf.Len() != 0 {
			t.Fatalf("expected nil payload to skip logging, got %q", logBuf.String())
		}
	})
}

func TestAuthorizeInternalCallerFromContext(t *testing.T) {
	runtimeScope := newHelperScope(t.TempDir())
	runtimeScope.cfg.Auth.InternalKey = "secret"
	runtimeScope.cfg.Server.Environment = "development"

	if authorizeInternalCallerFromContext(context.Background(), nil) {
		t.Fatal("expected nil env to be rejected")
	}
	if authorizeInternalCallerFromContext(context.Background(), runtimeScope) {
		t.Fatal("expected missing metadata to be rejected")
	}

	ctx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
	if !authorizeInternalCallerFromContext(ctx, runtimeScope) {
		t.Fatal("expected matching internal key to be accepted")
	}

	runtimeScope.cfg.Server.Environment = "production"
	if !authorizeInternalCallerFromContext(ctx, runtimeScope) {
		t.Fatal("expected production environment to accept matching internal key")
	}

	runtimeScope.cfg.Auth.JobTokenAllowedSANs = []string{"task.choysum.internal"}
	tlsState := tls.ConnectionState{PeerCertificates: []*x509.Certificate{{DNSNames: []string{"task.choysum.internal"}}}}
	sanCtx := peer.NewContext(context.Background(), &peer.Peer{AuthInfo: credentials.TLSInfo{State: tlsState}})
	if !authorizeInternalCallerFromContext(sanCtx, runtimeScope) {
		t.Fatal("expected production mTLS SAN to authorize internal caller")
	}
}

func TestAuthorizeExecuteJobCallerPrefersJobTokenOverInternalKey(t *testing.T) {
	runtimeScope := newHelperScope(t.TempDir())
	runtimeScope.cfg.Auth.InternalKey = "secret"
	runtimeScope.cfg.Server.Environment = "production"
	svc := &ApplicationService{name: "task", runtimeScope: runtimeScope}
	req := &executeJobRequest{
		JobId:             "job-prefer-token",
		Attempt:           1,
		FullMethod:        "task.Job/GetJob",
		SchedulerUserId:   "scheduler-1",
		TriggeredByUserId: "user-1",
	}

	tokenCtx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
	tokenCtx = auth.ContextWithIdentity(tokenCtx, &testIdentity{userID: "scheduler-1", tokenID: "tok-1", meta: map[string]any{
		"purpose":           "task_job",
		"jobId":             req.JobId,
		"fullMethod":        req.FullMethod,
		"targetApp":         "task",
		"schedulerUserId":   req.SchedulerUserId,
		"triggeredByUserId": req.TriggeredByUserId,
		"attempt":           float64(req.Attempt),
	}})
	gotCtx, internalCaller, err := svc.guard().authorizeExecuteJobCaller(tokenCtx, req)
	if err != nil {
		t.Fatalf("job token path: %v", err)
	}
	if internalCaller {
		t.Fatal("expected job token identity to take precedence over internal key")
	}
	if id := auth.IdentityFromContext(gotCtx); id == nil || id.GetUserID() != "scheduler-1" {
		t.Fatalf("identity = %#v, want scheduler-1", id)
	}

	keyCtx := metadata.NewIncomingContext(context.Background(), metadata.Pairs(internalKeyHeader, "secret"))
	gotCtx, internalCaller, err = svc.guard().authorizeExecuteJobCaller(keyCtx, req)
	if err != nil {
		t.Fatalf("internal key path: %v", err)
	}
	if !internalCaller {
		t.Fatal("expected key-only ExecuteJob to use the internal caller path")
	}
	if id := auth.IdentityFromContext(gotCtx); id == nil || id.GetUserID() != req.SchedulerUserId {
		t.Fatalf("synthesized identity = %#v, want SchedulerUserId %q", id, req.SchedulerUserId)
	}

	runtimeScope.cfg.Auth.JobTokenAllowedSANs = []string{"task.choysum.internal"}
	tlsState := tls.ConnectionState{PeerCertificates: []*x509.Certificate{{DNSNames: []string{"task.choysum.internal"}}}}
	sanCtx := peer.NewContext(context.Background(), &peer.Peer{AuthInfo: credentials.TLSInfo{State: tlsState}})
	gotCtx, internalCaller, err = svc.guard().authorizeExecuteJobCaller(sanCtx, req)
	if err != nil {
		t.Fatalf("mTLS SAN path: %v", err)
	}
	if !internalCaller {
		t.Fatal("expected SAN-only ExecuteJob to use the internal caller path")
	}
	if id := auth.IdentityFromContext(gotCtx); id == nil || id.GetUserID() != req.SchedulerUserId {
		t.Fatalf("SAN synthesized identity = %#v, want SchedulerUserId %q", id, req.SchedulerUserId)
	}

	badTokenCtx := auth.ContextWithIdentity(context.Background(), &testIdentity{userID: "other-user", tokenID: "tok-bad", meta: map[string]any{
		"purpose": "task_job",
	}})
	if _, _, err := svc.guard().authorizeExecuteJobCaller(badTokenCtx, req); err == nil {
		t.Fatal("expected invalid job token identity to be rejected")
	}
}

func TestInternalCallerSANHelpers(t *testing.T) {
	if tlsInfoFromContext(nil) != nil {
		t.Fatal("expected nil context to have no TLS info")
	}
	if tlsInfoFromContext(context.Background()) != nil {
		t.Fatal("expected context without peer to have no TLS info")
	}
	peerCtx := peer.NewContext(context.Background(), &peer.Peer{})
	if tlsInfoFromContext(peerCtx) != nil {
		t.Fatal("expected peer without TLS auth info to have no TLS info")
	}
	if extractClientSANs(nil) != nil {
		t.Fatal("expected nil TLS state to have no SANs")
	}
	if hasAllowedSAN(nil, []string{"task.choysum.internal"}) {
		t.Fatal("expected nil TLS state not to match SAN allowlist")
	}
	if hasAllowedSAN(&tls.ConnectionState{PeerCertificates: []*x509.Certificate{{DNSNames: []string{"task.choysum.internal"}}}}, nil) {
		t.Fatal("expected empty SAN allowlist not to match")
	}

	tlsState := &tls.ConnectionState{PeerCertificates: []*x509.Certificate{{
		DNSNames: []string{" other.choysum.internal ", "", "other.choysum.internal"},
	}}}
	sans := extractClientSANs(tlsState)
	if len(sans) != 1 || sans[0] != "other.choysum.internal" {
		t.Fatalf("extracted SANs = %#v, want other.choysum.internal", sans)
	}
	if hasAllowedSAN(tlsState, []string{"  ", "task.choysum.internal"}) {
		t.Fatal("expected mismatched SAN not to authorize")
	}
	if !hasAllowedSAN(tlsState, []string{"OTHER.CHOYSUM.INTERNAL"}) {
		t.Fatal("expected case-insensitive SAN allowlist match")
	}
}

func TestParseProtoFilesEdgeCases(t *testing.T) {
	svc := &ApplicationService{runtimeScope: newHelperScope(t.TempDir())}

	descs, err := svc.parseProtoFiles([]string{"ignored.proto"})
	if err != nil {
		t.Fatalf("parseProtoFiles(empty import paths) error = %v", err)
	}
	if descs != nil {
		t.Fatalf("expected nil descs when protoImportPaths is empty, got %#v", descs)
	}

	rootDir := t.TempDir()
	svc.protoImportPaths = []string{rootDir}
	descs, err = svc.parseProtoFiles([]string{filepath.Join(t.TempDir(), "outside.proto")})
	if err != nil {
		t.Fatalf("parseProtoFiles(outside root) error = %v", err)
	}
	if descs != nil {
		t.Fatalf("expected nil descs for files outside import root, got %#v", descs)
	}

	brokenProto := filepath.Join(rootDir, "broken.proto")
	if err := os.WriteFile(brokenProto, []byte("syntax = \"proto3\"; package broken; service S { rpc Ping(Bad) returns (); }"), 0o644); err != nil {
		t.Fatalf("write broken proto: %v", err)
	}
	if _, err := svc.parseProtoFiles([]string{brokenProto}); err == nil || !strings.Contains(err.Error(), "error parsing proto files") {
		t.Fatalf("expected wrapped parseProtoFiles error, got %v", err)
	}
}

func TestMethodHandlerErrorAndInterceptorPaths(t *testing.T) {
	methodDesc, _, _, _, err := taskWorkerDescriptors("task")
	if err != nil {
		t.Fatalf("taskWorkerDescriptors() error = %v", err)
	}
	svc := &ApplicationService{runtimeScope: newHelperScope(t.TempDir())}
	handler := svc.methodHandler(methodDesc.ParentFile().Package().Name(), methodDesc.Parent().Name(), methodDesc)

	_, err = handler(nil, context.Background(), func(any) error {
		return errors.New("decode failed")
	}, nil)
	if status.Code(err) != codes.InvalidArgument {
		t.Fatalf("expected invalid argument on decode error, got %v", err)
	}

	intercepted := false
	resp, err := handler(nil, context.Background(), func(msg any) error {
		_, ok := msg.(*dynamicpb.Message)
		if !ok {
			t.Fatalf("expected decoder target to be dynamicpb.Message, got %T", msg)
		}
		return nil
	}, func(ctx context.Context, req any, info *grpc.UnaryServerInfo, next grpc.UnaryHandler) (any, error) {
		intercepted = true
		if info.FullMethod != "/task.TaskWorker/ExecuteJob" {
			t.Fatalf("unexpected full method: %s", info.FullMethod)
		}
		return "intercepted", nil
	})
	if err != nil {
		t.Fatalf("methodHandler(interceptor) error = %v", err)
	}
	if !intercepted || resp != "intercepted" {
		t.Fatalf("expected interceptor result, got resp=%#v intercepted=%v", resp, intercepted)
	}
}

func TestDescriptorCodecListRoundTrip(t *testing.T) {
	fileProto := &descriptorpb.FileDescriptorProto{
		Syntax:  proto.String("proto3"),
		Name:    proto.String("demo_list.proto"),
		Package: proto.String("demo"),
		MessageType: []*descriptorpb.DescriptorProto{
			{
				Name: proto.String("Tags"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("tags"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
				}},
			},
			{
				Name: proto.String("Nested"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("label"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
				}},
			},
			{
				Name: proto.String("Items"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:     proto.String("items"),
					Number:   proto.Int32(1),
					Label:    descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(),
					Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
					TypeName: proto.String(".demo.Nested"),
				}},
			},
			{
				Name: proto.String("Flags"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("flags"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_BOOL.Enum(),
				}},
			},
			{
				Name: proto.String("Times"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:     proto.String("times"),
					Number:   proto.Int32(1),
					Label:    descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(),
					Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
					TypeName: proto.String(".google.protobuf.Timestamp"),
				}},
			},
		},
		Dependency: []string{"google/protobuf/timestamp.proto"},
	}
	tsFile := (&timestamppb.Timestamp{}).ProtoReflect().Descriptor().ParentFile()
	files, err := protodesc.NewFiles(&descriptorpb.FileDescriptorSet{
		File: []*descriptorpb.FileDescriptorProto{
			protodesc.ToFileDescriptorProto(tsFile),
			fileProto,
		},
	})
	if err != nil {
		t.Fatalf("NewFiles: %v", err)
	}
	var tagsDesc, itemsDesc, flagsDesc, timesDesc protoreflect.MessageDescriptor
	files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		if fd.Package() != "demo" {
			return true
		}
		tagsDesc = fd.Messages().ByName("Tags")
		itemsDesc = fd.Messages().ByName("Items")
		flagsDesc = fd.Messages().ByName("Flags")
		timesDesc = fd.Messages().ByName("Times")
		return false
	})
	if tagsDesc == nil || itemsDesc == nil || flagsDesc == nil || timesDesc == nil {
		t.Fatal("missing descriptors")
	}
	tagsField := tagsDesc.Fields().ByName("tags")
	itemsField := itemsDesc.Fields().ByName("items")
	flagsField := flagsDesc.Fields().ByName("flags")
	timesField := timesDesc.Fields().ByName("times")

	empty, err := serviceCodec.listToAny(nil, tagsField)
	if err != nil || len(empty) != 0 {
		t.Fatalf("listToAny(nil) = %#v, %v", empty, err)
	}

	reqMsg := dynamicpb.NewMessage(tagsDesc)
	list := reqMsg.Mutable(tagsField).List()
	list.Append(protoreflect.ValueOfString("a"))
	list.Append(protoreflect.ValueOfString("b"))

	got, err := serviceCodec.listToAny(reqMsg.Get(tagsField).List(), tagsField)
	if err != nil {
		t.Fatalf("listToAny: %v", err)
	}
	if len(got) != 2 || got[0] != "a" || got[1] != "b" {
		t.Fatalf("listToAny got %#v", got)
	}

	respMsg := dynamicpb.NewMessage(tagsDesc)
	if err := serviceCodec.anyToList([]interface{}{"x", "y"}, respMsg, tagsField); err != nil {
		t.Fatalf("anyToList: %v", err)
	}
	outList := respMsg.Get(tagsField).List()
	if outList.Len() != 2 || outList.Get(0).String() != "x" || outList.Get(1).String() != "y" {
		t.Fatalf("anyToList populated %#v", outList)
	}
	if _, ok := asInterfaceSlice(nil); !ok {
		t.Fatal("nil should convert to empty slice")
	}
	if _, ok := asInterfaceSlice("nope"); ok {
		t.Fatal("non-slice should fail")
	}
	if err := serviceCodec.anyToList("bad", respMsg, tagsField); err == nil {
		t.Fatal("expected anyToList type error")
	}
	if err := serviceCodec.anyToList([]interface{}{"z"}, nil, tagsField); err == nil {
		t.Fatal("expected invalid list field error")
	}
	if err := serviceCodec.anyToList([]interface{}{"x"}, dynamicpb.NewMessage(flagsDesc), flagsField); err == nil {
		t.Fatal("expected scalar convert error")
	}

	itemsMsg := dynamicpb.NewMessage(itemsDesc)
	nestedDesc := itemsField.Message()
	nested := dynamicpb.NewMessage(nestedDesc)
	nested.Set(nestedDesc.Fields().ByName("label"), protoreflect.ValueOfString("n1"))
	itemsMsg.Mutable(itemsField).List().Append(protoreflect.ValueOf(nested))
	msgItems, err := serviceCodec.listToAny(itemsMsg.Get(itemsField).List(), itemsField)
	if err != nil {
		t.Fatalf("listToAny(message): %v", err)
	}
	if len(msgItems) != 1 {
		t.Fatalf("expected 1 nested item, got %#v", msgItems)
	}
	outItems := dynamicpb.NewMessage(itemsDesc)
	if err := serviceCodec.anyToList([]interface{}{map[string]interface{}{"label": "n2"}}, outItems, itemsField); err != nil {
		t.Fatalf("anyToList(message): %v", err)
	}
	if outItems.Get(itemsField).List().Len() != 1 {
		t.Fatalf("expected nested list len 1")
	}
	outTimes := dynamicpb.NewMessage(timesDesc)
	if err := serviceCodec.anyToList([]interface{}{"not-a-rfc3339"}, outTimes, timesField); err == nil {
		t.Fatal("expected nested timestamp convert error")
	}
	timesMsg := dynamicpb.NewMessage(timesDesc)
	goodTS := dynamicpb.NewMessage(timesField.Message())
	if err := serviceCodec.anyToMessage("2020-01-02T03:04:05Z", goodTS); err != nil {
		t.Fatalf("seed timestamp: %v", err)
	}
	timesMsg.Mutable(timesField).List().Append(protoreflect.ValueOf(goodTS))
	if _, err := serviceCodec.listToAny(timesMsg.Get(timesField).List(), timesField); err != nil {
		t.Fatalf("listToAny(timestamp): %v", err)
	}

	orig := convertMessageToAny
	t.Cleanup(func() { convertMessageToAny = orig })
	convertMessageToAny = func(msg protoreflect.Message) (interface{}, error) {
		return nil, errors.New("forced message convert failure")
	}
	if _, err := serviceCodec.listToAny(timesMsg.Get(timesField).List(), timesField); err == nil {
		t.Fatal("expected listToAny message convert error")
	}
}

func TestExecuteUnaryRepeatedAndTimestampRoundTrip(t *testing.T) {
	fileProto := &descriptorpb.FileDescriptorProto{
		Syntax:  proto.String("proto3"),
		Name:    proto.String("demo_unary.proto"),
		Package: proto.String("demo"),
		Dependency: []string{
			"google/protobuf/timestamp.proto",
		},
		MessageType: []*descriptorpb.DescriptorProto{
			{
				Name: proto.String("TagsReq"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("tags"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
				}},
			},
			{
				Name: proto.String("TagsResp"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("result"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
				}},
			},
			{
				Name: proto.String("TouchReq"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:     proto.String("at"),
					Number:   proto.Int32(1),
					Label:    descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
					TypeName: proto.String(".google.protobuf.Timestamp"),
				}},
			},
			{
				Name: proto.String("TouchResp"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:     proto.String("result"),
					Number:   proto.Int32(1),
					Label:    descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
					TypeName: proto.String(".google.protobuf.Timestamp"),
				}},
			},
		},
	}

	tsFile := (&timestamppb.Timestamp{}).ProtoReflect().Descriptor().ParentFile()
	files, err := protodesc.NewFiles(&descriptorpb.FileDescriptorSet{
		File: []*descriptorpb.FileDescriptorProto{
			protodesc.ToFileDescriptorProto(tsFile),
			fileProto,
		},
	})
	if err != nil {
		t.Fatalf("NewFiles: %v", err)
	}
	var tagsReq, tagsResp, touchReq, touchResp protoreflect.MessageDescriptor
	files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		if fd.Package() != "demo" {
			return true
		}
		tagsReq = fd.Messages().ByName("TagsReq")
		tagsResp = fd.Messages().ByName("TagsResp")
		touchReq = fd.Messages().ByName("TouchReq")
		touchResp = fd.Messages().ByName("TouchResp")
		return false
	})
	if tagsReq == nil || tagsResp == nil || touchReq == nil || touchResp == nil {
		t.Fatal("missing message descriptors")
	}

	runtimeScope := newHelperScope(t.TempDir())
	svc := &ApplicationService{
		runtimeScope: runtimeScope,
		jsExecutor: &stubJsExecutor{execute: func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			return &jsengine.JsResponse{Id: req.Id, Result: req.Args[0]}, nil
		}},
	}

	reqMsg := dynamicpb.NewMessage(tagsReq)
	tagsField := tagsReq.Fields().ByName("tags")
	reqMsg.Mutable(tagsField).List().Append(protoreflect.ValueOfString("a"))
	reqMsg.Mutable(tagsField).List().Append(protoreflect.ValueOfString("b"))
	out, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demo", "Demo", "Tags", tagsResp, reqMsg)
	if err != nil {
		t.Fatalf("executeUnary(list): %v", err)
	}
	resultField := tagsResp.Fields().ByName("result")
	gotList := out.Get(resultField).List()
	if gotList.Len() != 2 || gotList.Get(0).String() != "a" || gotList.Get(1).String() != "b" {
		t.Fatalf("unexpected list result %#v", gotList)
	}

	touchIn := dynamicpb.NewMessage(touchReq)
	atField := touchReq.Fields().ByName("at")
	tsMsg := dynamicpb.NewMessage(atField.Message())
	if err := serviceCodec.anyToMessage("2020-01-02T03:04:05Z", tsMsg); err != nil {
		t.Fatalf("seed timestamp: %v", err)
	}
	touchIn.Set(atField, protoreflect.ValueOf(tsMsg))
	touchOut, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demo", "Demo", "Touch", touchResp, touchIn)
	if err != nil {
		t.Fatalf("executeUnary(timestamp): %v", err)
	}
	touchResult := touchOut.Get(touchResp.Fields().ByName("result")).Message()
	gotTS, err := serviceCodec.messageToAny(touchResult)
	if err != nil {
		t.Fatalf("messageToAny(timestamp): %v", err)
	}
	if gotTS != "2020-01-02T03:04:05Z" {
		t.Fatalf("timestamp round-trip got %#v", gotTS)
	}

	svc.jsExecutor = &stubJsExecutor{execute: func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
		return &jsengine.JsResponse{Id: req.Id, Result: "not-an-array"}, nil
	}}
	if _, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demo", "Demo", "Tags", tagsResp, reqMsg); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("expected InvalidArgument for list result conversion, got %v", err)
	}

	orig := convertMessageToAny
	t.Cleanup(func() { convertMessageToAny = orig })
	convertMessageToAny = func(msg protoreflect.Message) (interface{}, error) {
		return nil, errors.New("forced list arg convert failure")
	}
	// Reuse touch request which has a message field; force list path via times-like list on tags is scalar-only.
	// Build a request with repeated timestamp messages to hit listToAny error in executeUnary.
	timesReqFile := &descriptorpb.FileDescriptorProto{
		Syntax:  proto.String("proto3"),
		Name:    proto.String("demo_times_req.proto"),
		Package: proto.String("demotimes"),
		Dependency: []string{
			"google/protobuf/timestamp.proto",
		},
		MessageType: []*descriptorpb.DescriptorProto{{
			Name: proto.String("TimesReq"),
			Field: []*descriptorpb.FieldDescriptorProto{{
				Name:     proto.String("times"),
				Number:   proto.Int32(1),
				Label:    descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(),
				Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
				TypeName: proto.String(".google.protobuf.Timestamp"),
			}},
		}, {
			Name: proto.String("TimesResp"),
			Field: []*descriptorpb.FieldDescriptorProto{{
				Name:   proto.String("result"),
				Number: proto.Int32(1),
				Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
				Type:   descriptorpb.FieldDescriptorProto_TYPE_BOOL.Enum(),
			}},
		}},
	}
	timesFiles, err := protodesc.NewFiles(&descriptorpb.FileDescriptorSet{
		File: []*descriptorpb.FileDescriptorProto{
			protodesc.ToFileDescriptorProto(tsFile),
			timesReqFile,
		},
	})
	if err != nil {
		t.Fatalf("times NewFiles: %v", err)
	}
	var timesReq, timesResp protoreflect.MessageDescriptor
	timesFiles.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		if fd.Package() != "demotimes" {
			return true
		}
		timesReq = fd.Messages().ByName("TimesReq")
		timesResp = fd.Messages().ByName("TimesResp")
		return false
	})
	timesIn := dynamicpb.NewMessage(timesReq)
	timesField := timesReq.Fields().ByName("times")
	one := dynamicpb.NewMessage(timesField.Message())
	_ = serviceCodec.anyToMessage("2020-01-02T03:04:05Z", one)
	timesIn.Mutable(timesField).List().Append(protoreflect.ValueOf(one))
	svc.jsExecutor = &stubJsExecutor{}
	if _, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demo", "Demo", "Times", timesResp, timesIn); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("expected InvalidArgument for list arg conversion, got %v", err)
	}
}

func TestExecuteUnaryValueArgArityAndConvertInvalidArgument(t *testing.T) {
	valueFile := (&structpb.Value{}).ProtoReflect().Descriptor().ParentFile()
	fileProto := &descriptorpb.FileDescriptorProto{
		Syntax:  proto.String("proto3"),
		Name:    proto.String("demo_value_arity.proto"),
		Package: proto.String("demovalue"),
		Dependency: []string{
			"google/protobuf/struct.proto",
		},
		MessageType: []*descriptorpb.DescriptorProto{
			{
				Name: proto.String("PairReq"),
				Field: []*descriptorpb.FieldDescriptorProto{
					{
						Name:     proto.String("maybe"),
						Number:   proto.Int32(1),
						Label:    descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
						Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
						TypeName: proto.String(".google.protobuf.Value"),
					},
					{
						Name:   proto.String("label"),
						Number: proto.Int32(2),
						Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
						Type:   descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
					},
				},
			},
			{
				Name: proto.String("PairResp"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("result"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
				}},
			},
			{
				Name: proto.String("LabelResult"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("label"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
				}},
			},
			{
				Name: proto.String("DirtyResp"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:     proto.String("result"),
					Number:   proto.Int32(1),
					Label:    descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
					TypeName: proto.String(".demovalue.LabelResult"),
				}},
			},
		},
	}
	files, err := protodesc.NewFiles(&descriptorpb.FileDescriptorSet{
		File: []*descriptorpb.FileDescriptorProto{
			protodesc.ToFileDescriptorProto(valueFile),
			fileProto,
		},
	})
	if err != nil {
		t.Fatalf("NewFiles: %v", err)
	}
	var pairReq, pairResp, dirtyResp protoreflect.MessageDescriptor
	files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		if fd.Package() != "demovalue" {
			return true
		}
		pairReq = fd.Messages().ByName("PairReq")
		pairResp = fd.Messages().ByName("PairResp")
		dirtyResp = fd.Messages().ByName("DirtyResp")
		return false
	})
	if pairReq == nil || pairResp == nil || dirtyResp == nil {
		t.Fatal("missing message descriptors")
	}

	runtimeScope := newHelperScope(t.TempDir())
	var capturedArgs []any
	svc := &ApplicationService{
		runtimeScope: runtimeScope,
		jsExecutor: &stubJsExecutor{execute: func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			capturedArgs = append([]any(nil), req.Args...)
			return &jsengine.JsResponse{Id: req.Id, Result: req.Args[1]}, nil
		}},
	}

	// Unset Value must still occupy arg[0] as nil so label stays at arg[1].
	reqMsg := dynamicpb.NewMessage(pairReq)
	reqMsg.Set(pairReq.Fields().ByName("label"), protoreflect.ValueOfString("kept"))
	out, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demovalue", "Demo", "Pair", pairResp, reqMsg)
	if err != nil {
		t.Fatalf("executeUnary(unset Value): %v", err)
	}
	if len(capturedArgs) != 2 || capturedArgs[0] != nil || capturedArgs[1] != "kept" {
		t.Fatalf("unexpected args for unset Value arity: %#v", capturedArgs)
	}
	if out.Get(pairResp.Fields().ByName("result")).String() != "kept" {
		t.Fatalf("unexpected result %#v", out.Interface())
	}

	// Explicit null_value Value also occupies a nil slot.
	capturedArgs = nil
	reqMsg = dynamicpb.NewMessage(pairReq)
	nullValue := dynamicpb.NewMessage(pairReq.Fields().ByName("maybe").Message())
	nullField := nullValue.Descriptor().Fields().ByName("null_value")
	nullValue.Set(nullField, protoreflect.ValueOfEnum(0))
	reqMsg.Set(pairReq.Fields().ByName("maybe"), protoreflect.ValueOfMessage(nullValue))
	reqMsg.Set(pairReq.Fields().ByName("label"), protoreflect.ValueOfString("after-null"))
	if _, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demovalue", "Demo", "Pair", pairResp, reqMsg); err != nil {
		t.Fatalf("executeUnary(null Value): %v", err)
	}
	if len(capturedArgs) != 2 || capturedArgs[0] != nil || capturedArgs[1] != "after-null" {
		t.Fatalf("unexpected args for null Value arity: %#v", capturedArgs)
	}

	// JS null scalar result (e.g. AppSetting.Set first write) must succeed with result unset.
	svc.jsExecutor = &stubJsExecutor{execute: func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
		return &jsengine.JsResponse{Id: req.Id, Result: nil}, nil
	}}
	nullOut, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demovalue", "Demo", "Pair", pairResp, reqMsg)
	if err != nil {
		t.Fatalf("executeUnary(null scalar result): %v", err)
	}
	if nullOut.Has(pairResp.Fields().ByName("result")) {
		t.Fatalf("null JS result must leave proto result unset, got %#v", nullOut.Interface())
	}

	// JS null message result must still fail conversion (not silently unset).
	svc.jsExecutor = &stubJsExecutor{execute: func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
		return &jsengine.JsResponse{Id: req.Id, Result: nil}, nil
	}}
	if _, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demovalue", "Demo", "Dirty", dirtyResp, reqMsg); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("expected InvalidArgument for null message result, got %v", err)
	}

	svc.jsExecutor = &stubJsExecutor{execute: func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
		return &jsengine.JsResponse{Id: req.Id, Result: map[string]any{"unknown": "x"}}, nil
	}}
	if _, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demovalue", "Demo", "Dirty", dirtyResp, reqMsg); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("expected InvalidArgument for dirty result map, got %v", err)
	}
}

func TestExecuteUnaryMapFieldAndConvertInvalidArgument(t *testing.T) {
	fileProto := &descriptorpb.FileDescriptorProto{
		Syntax:  proto.String("proto3"),
		Name:    proto.String("demo_map_unary.proto"),
		Package: proto.String("demomap"),
		MessageType: []*descriptorpb.DescriptorProto{
			{
				Name: proto.String("LabelsReq"),
				NestedType: []*descriptorpb.DescriptorProto{{
					Name:    proto.String("LabelsEntry"),
					Options: &descriptorpb.MessageOptions{MapEntry: proto.Bool(true)},
					Field: []*descriptorpb.FieldDescriptorProto{
						{Name: proto.String("key"), Number: proto.Int32(1), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum()},
						{Name: proto.String("value"), Number: proto.Int32(2), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum()},
					},
				}},
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:     proto.String("labels"),
					Number:   proto.Int32(1),
					Label:    descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(),
					Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
					TypeName: proto.String(".demomap.LabelsReq.LabelsEntry"),
				}},
			},
			{
				Name: proto.String("LabelsResp"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("result"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_BOOL.Enum(),
				}},
			},
			{
				Name: proto.String("TouchReq"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:     proto.String("at"),
					Number:   proto.Int32(1),
					Label:    descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
					TypeName: proto.String(".google.protobuf.Timestamp"),
				}},
			},
			{
				Name: proto.String("TouchResp"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("result"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
				}},
			},
		},
		Dependency: []string{"google/protobuf/timestamp.proto"},
	}
	tsFile := (&timestamppb.Timestamp{}).ProtoReflect().Descriptor().ParentFile()
	files, err := protodesc.NewFiles(&descriptorpb.FileDescriptorSet{
		File: []*descriptorpb.FileDescriptorProto{
			protodesc.ToFileDescriptorProto(tsFile),
			fileProto,
		},
	})
	if err != nil {
		t.Fatalf("NewFiles: %v", err)
	}
	var labelsReq, labelsResp, touchReq, touchResp protoreflect.MessageDescriptor
	files.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		if fd.Package() != "demomap" {
			return true
		}
		labelsReq = fd.Messages().ByName("LabelsReq")
		labelsResp = fd.Messages().ByName("LabelsResp")
		touchReq = fd.Messages().ByName("TouchReq")
		touchResp = fd.Messages().ByName("TouchResp")
		return false
	})
	if labelsReq == nil || labelsResp == nil || touchReq == nil || touchResp == nil {
		t.Fatal("missing message descriptors")
	}

	runtimeScope := newHelperScope(t.TempDir())
	var capturedArgs []any
	svc := &ApplicationService{
		runtimeScope: runtimeScope,
		jsExecutor: &stubJsExecutor{execute: func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
			capturedArgs = append([]any(nil), req.Args...)
			return &jsengine.JsResponse{Id: req.Id, Result: true}, nil
		}},
	}

	reqMsg := dynamicpb.NewMessage(labelsReq)
	labelsField := labelsReq.Fields().ByName("labels")
	reqMsg.Mutable(labelsField).Map().Set(protoreflect.ValueOfString("env").MapKey(), protoreflect.ValueOfString("prod"))
	if _, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demomap", "Demo", "Labels", labelsResp, reqMsg); err != nil {
		t.Fatalf("executeUnary(map): %v", err)
	}
	labelsArg, ok := capturedArgs[0].(map[string]any)
	if !ok || labelsArg["env"] != "prod" {
		t.Fatalf("unexpected map arg: %#v", capturedArgs)
	}

	// Message-valued map + forced convert failure → InvalidArgument.
	attrsFile := &descriptorpb.FileDescriptorProto{
		Syntax:  proto.String("proto3"),
		Name:    proto.String("demo_map_msg_unary.proto"),
		Package: proto.String("demomapmsg"),
		MessageType: []*descriptorpb.DescriptorProto{
			{
				Name: proto.String("Nested"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("label"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum(),
				}},
			},
			{
				Name: proto.String("AttrsReq"),
				NestedType: []*descriptorpb.DescriptorProto{{
					Name:    proto.String("AttrsEntry"),
					Options: &descriptorpb.MessageOptions{MapEntry: proto.Bool(true)},
					Field: []*descriptorpb.FieldDescriptorProto{
						{Name: proto.String("key"), Number: proto.Int32(1), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_STRING.Enum()},
						{Name: proto.String("value"), Number: proto.Int32(2), Label: descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(), Type: descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(), TypeName: proto.String(".demomapmsg.Nested")},
					},
				}},
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:     proto.String("attrs"),
					Number:   proto.Int32(1),
					Label:    descriptorpb.FieldDescriptorProto_LABEL_REPEATED.Enum(),
					Type:     descriptorpb.FieldDescriptorProto_TYPE_MESSAGE.Enum(),
					TypeName: proto.String(".demomapmsg.AttrsReq.AttrsEntry"),
				}},
			},
			{
				Name: proto.String("AttrsResp"),
				Field: []*descriptorpb.FieldDescriptorProto{{
					Name:   proto.String("result"),
					Number: proto.Int32(1),
					Label:  descriptorpb.FieldDescriptorProto_LABEL_OPTIONAL.Enum(),
					Type:   descriptorpb.FieldDescriptorProto_TYPE_BOOL.Enum(),
				}},
			},
		},
	}
	attrsFiles, err := protodesc.NewFiles(&descriptorpb.FileDescriptorSet{File: []*descriptorpb.FileDescriptorProto{attrsFile}})
	if err != nil {
		t.Fatalf("attrs NewFiles: %v", err)
	}
	var attrsReq, attrsResp protoreflect.MessageDescriptor
	attrsFiles.RangeFiles(func(fd protoreflect.FileDescriptor) bool {
		if fd.Package() != "demomapmsg" {
			return true
		}
		attrsReq = fd.Messages().ByName("AttrsReq")
		attrsResp = fd.Messages().ByName("AttrsResp")
		return false
	})
	attrsIn := dynamicpb.NewMessage(attrsReq)
	attrsField := attrsReq.Fields().ByName("attrs")
	nested := dynamicpb.NewMessage(attrsField.MapValue().Message())
	nested.Set(nested.Descriptor().Fields().ByName("label"), protoreflect.ValueOfString("core"))
	attrsIn.Mutable(attrsField).Map().Set(protoreflect.ValueOfString("primary").MapKey(), protoreflect.ValueOfMessage(nested))

	orig := convertMessageToAny
	t.Cleanup(func() { convertMessageToAny = orig })
	convertMessageToAny = func(msg protoreflect.Message) (interface{}, error) {
		return nil, errors.New("forced map value convert failure")
	}
	if _, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demomapmsg", "Demo", "Attrs", attrsResp, attrsIn); status.Code(err) != codes.InvalidArgument {
		t.Fatalf("expected InvalidArgument for map value convert, got %v", err)
	}
	convertMessageToAny = orig

	if got, err := serviceCodec.mapToAny(nil, attrsField); err != nil || len(got) != 0 {
		t.Fatalf("mapToAny(nil) = %#v, %v", got, err)
	}
	okMap, err := serviceCodec.mapToAny(attrsIn.Get(attrsField).Map(), attrsField)
	if err != nil || okMap["primary"] == nil {
		t.Fatalf("mapToAny(message values) = %#v, %v", okMap, err)
	}

	touchIn := dynamicpb.NewMessage(touchReq)
	atField := touchReq.Fields().ByName("at")
	tsMsg := dynamicpb.NewMessage(atField.Message())
	if err := serviceCodec.anyToMessage("2020-01-02T03:04:05Z", tsMsg); err != nil {
		t.Fatalf("seed timestamp: %v", err)
	}
	touchIn.Set(atField, protoreflect.ValueOf(tsMsg))
	convertMessageToAny = func(msg protoreflect.Message) (interface{}, error) {
		return nil, errors.New("forced message convert failure")
	}
	if _, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demomap", "Demo", "Touch", touchResp, touchIn); status.Code(err) != codes.InvalidArgument || !strings.Contains(status.Convert(err).Message(), "Error converting message to Any") {
		t.Fatalf("expected InvalidArgument for message arg convert, got %v", err)
	}
	convertMessageToAny = orig

	svc.jsExecutor = &stubJsExecutor{execute: func(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
		return &jsengine.JsResponse{Id: req.Id, Result: 123}, nil
	}}
	if _, err := svc.executeUnary(context.Background(), runtimeScope, map[string]interface{}{}, nil, "demomap", "Demo", "Touch", touchResp, touchIn); status.Code(err) != codes.InvalidArgument || !strings.Contains(status.Convert(err).Message(), "Error converting result to proto value") {
		t.Fatalf("expected InvalidArgument for scalar result convert, got %v", err)
	}
}

func TestExecuteUnaryPropagatesExecutorErrors(t *testing.T) {
	methodDesc, reqDesc, _, _, err := taskWorkerDescriptors("task")
	if err != nil {
		t.Fatalf("taskWorkerDescriptors() error = %v", err)
	}
	reqMsg := dynamicpb.NewMessage(reqDesc)
	svc := &ApplicationService{runtimeScope: newHelperScope(t.TempDir()), jsExecutor: jsexecutortest.NewUninitializedExecutor()}

	_, err = svc.executeUnary(
		context.Background(),
		svc.runtimeScope,
		map[string]interface{}{"req": map[string]any{"depth": 0}},
		nil,
		methodDesc.ParentFile().Package().Name(),
		methodDesc.Parent().Name(),
		methodDesc.Name(),
		methodDesc.Output(),
		reqMsg,
	)
	if err == nil || !strings.Contains(err.Error(), "executor-not-initialized: thread pool is not initialized") {
		t.Fatalf("expected executeUnary to propagate executor setup error, got %v", err)
	}
}

func TestUnaryHandlerErrorPaths(t *testing.T) {
	methodDesc, _, _, _, err := taskWorkerDescriptors("task")
	if err != nil {
		t.Fatalf("taskWorkerDescriptors() error = %v", err)
	}

	t.Run("run error is mapped through handleError", func(t *testing.T) {
		runtimeScope := &controlledScope{
			helperScope: newHelperScope(t.TempDir()),
			runFn: func(fn func(runtimeScope scope.Scope) error) error {
				return errors.New("boom")
			},
		}
		svc := &ApplicationService{runtimeScope: runtimeScope}
		handler := svc.unaryHandler(methodDesc.ParentFile().Package().Name(), methodDesc.Parent().Name(), methodDesc.Name(), methodDesc.Output())

		_, err := handler(context.Background(), dynamicpb.NewMessage(methodDesc.Input()))
		if status.Code(err) != codes.Internal || status.Convert(err).Message() != "boom" {
			t.Fatalf("expected unaryHandler to map run error to internal status, got %v", err)
		}
	})

	t.Run("nil output message falls back to internal status", func(t *testing.T) {
		runtimeScope := &controlledScope{
			helperScope: newHelperScope(t.TempDir()),
			runFn: func(fn func(runtimeScope scope.Scope) error) error {
				return nil
			},
		}
		svc := &ApplicationService{runtimeScope: runtimeScope}
		handler := svc.unaryHandler(methodDesc.ParentFile().Package().Name(), methodDesc.Parent().Name(), methodDesc.Name(), methodDesc.Output())

		_, err := handler(context.Background(), dynamicpb.NewMessage(methodDesc.Input()))
		if status.Code(err) != codes.Internal || status.Convert(err).Message() != "outMsg is nil" {
			t.Fatalf("expected outMsg nil fallback, got %v", err)
		}
	})

	t.Run("executeUnary errors are mapped through handleError", func(t *testing.T) {
		runtimeScope := newHelperScope(t.TempDir())
		runtimeScope.cfg.Auth.Enabled = false
		svc := &ApplicationService{runtimeScope: runtimeScope, jsExecutor: jsexecutortest.NewUninitializedExecutor()}
		handler := svc.unaryHandler(methodDesc.ParentFile().Package().Name(), methodDesc.Parent().Name(), methodDesc.Name(), methodDesc.Output())

		_, err := handler(context.Background(), dynamicpb.NewMessage(methodDesc.Input()))
		if status.Code(err) != codes.Internal || !strings.Contains(status.Convert(err).Message(), "executor-not-initialized: thread pool is not initialized") {
			t.Fatalf("expected executeUnary failure to map to internal status, got %v", err)
		}
	})
}

func TestLoaderRegisterPath(t *testing.T) {
	if got := loaderRegisterPath("web", "web.proto"); got != "web/web.proto" {
		t.Fatalf("api-layout path = %q, want web/web.proto", got)
	}
	if got := loaderRegisterPath("web", "web/web.proto"); got != "web/web.proto" {
		t.Fatalf("already-prefixed path = %q, want unchanged", got)
	}
	if got := loaderRegisterPath("web", "google/protobuf/empty.proto"); got != "google/protobuf/empty.proto" {
		t.Fatalf("google path = %q", got)
	}
	if got := loaderRegisterPath("", "x.proto"); got != "x.proto" {
		t.Fatalf("empty app = %q", got)
	}
	if got := loaderRegisterPath("web", ""); got != "" {
		t.Fatalf("empty rel = %q, want empty", got)
	}
	if got := loaderRegisterPath("web", "."); got != "" {
		t.Fatalf("dot rel = %q, want empty", got)
	}
}

func TestServiceDescsRegistersLoaderAndSkipsTaskWorkerForWeb(t *testing.T) {
	t.Run("non-web service registers proto in global loader", func(t *testing.T) {
		root := t.TempDir()
		protoDir := filepath.Join(root, "loaderapp")
		if err := os.MkdirAll(protoDir, 0o755); err != nil {
			t.Fatalf("mkdir proto dir: %v", err)
		}
		protoText := `syntax = "proto3";
package loaderapp;

service LoaderService {
  rpc Ping(PingRequest) returns (PingReply);
}

message PingRequest { string msg = 1; }
message PingReply { string msg = 1; }
`
		if err := os.WriteFile(filepath.Join(protoDir, "loader.proto"), []byte(protoText), 0o644); err != nil {
			t.Fatalf("write loader proto: %v", err)
		}

		runtimeScope := newHelperScope(root)
		svc := &ApplicationService{runtimeScope: runtimeScope, name: "loaderapp", appDistPath: root, protoRootDir: root, protoImportPaths: []string{root}}
		descs, err := svc.ServiceDescs()
		if err != nil {
			t.Fatalf("ServiceDescs(loaderapp) error = %v", err)
		}
		if len(descs) != 2 {
			t.Fatalf("expected loaderapp desc plus TaskWorker, got %#v", descs)
		}
		for _, desc := range descs {
			if desc.ServiceName == "loaderapp.I18n" {
				t.Fatalf("loaderapp must not inject I18n in %#v", descs)
			}
		}
		md, err := loader.Global().GetMethodDescriptor("loaderapp.LoaderService.Ping")
		if err != nil {
			t.Fatalf("global loader missing registered method: %v", err)
		}
		if string(md.FullName()) != "loaderapp.LoaderService.Ping" {
			t.Fatalf("unexpected method descriptor: %s", md.FullName())
		}
	})

	t.Run("web service does not inject TaskWorker", func(t *testing.T) {
		root := t.TempDir()
		protoDir := filepath.Join(root, "web")
		if err := os.MkdirAll(protoDir, 0o755); err != nil {
			t.Fatalf("mkdir web proto dir: %v", err)
		}
		protoText := `syntax = "proto3";
package web;

service WebService {
  rpc Ping(PingRequest) returns (PingReply);
}

message PingRequest { string msg = 1; }
message PingReply { string msg = 1; }
`
		if err := os.WriteFile(filepath.Join(protoDir, "web.proto"), []byte(protoText), 0o644); err != nil {
			t.Fatalf("write web proto: %v", err)
		}

		runtimeScope := newHelperScope(root)
		svc := &ApplicationService{runtimeScope: runtimeScope, name: "web", appDistPath: root, protoRootDir: root, protoImportPaths: []string{root}}
		descs, err := svc.ServiceDescs()
		if err != nil {
			t.Fatalf("ServiceDescs(web) error = %v", err)
		}
		var hasWebService, hasTaskWorker bool
		for _, desc := range descs {
			switch desc.ServiceName {
			case "web.WebService":
				hasWebService = true
			case "web.TaskWorker":
				hasTaskWorker = true
			case "web.I18n":
				t.Fatalf("web must not inject I18n: %#v", descs)
			}
		}
		if !hasWebService || hasTaskWorker || len(descs) != 1 {
			t.Fatalf("expected web.WebService only without TaskWorker/I18n, got %#v", descs)
		}
	})

	t.Run("api-app-proto-dir layout registers web/web.proto for loader", func(t *testing.T) {
		// Matches NewApplicationService: protoRootDir == protoImportPaths == api/<app>/proto.
		root := t.TempDir()
		protoDir := filepath.Join(root, "api", "web", "proto")
		if err := os.MkdirAll(protoDir, 0o755); err != nil {
			t.Fatalf("mkdir api web proto: %v", err)
		}
		protoText := `syntax = "proto3";
package web;

service TranslationTerm {
  rpc GetTranslations(GetTranslationsReq) returns (GetTranslationsResp);
}

message GetTranslationsReq { string lang = 1; }
message GetTranslationsResp { string hash = 1; }
`
		if err := os.WriteFile(filepath.Join(protoDir, "web.proto"), []byte(protoText), 0o644); err != nil {
			t.Fatalf("write web.proto: %v", err)
		}

		loader.ResetGlobalForTests()
		runtimeScope := newHelperScope(root)
		svc := &ApplicationService{
			runtimeScope:     runtimeScope,
			name:             "web",
			appDistPath:      filepath.Join(root, "web"),
			protoRootDir:     protoDir,
			protoImportPaths: []string{protoDir},
		}
		if err := os.MkdirAll(svc.appDistPath, 0o755); err != nil {
			t.Fatalf("mkdir web dist: %v", err)
		}
		if _, err := svc.ServiceDescs(); err != nil {
			t.Fatalf("ServiceDescs(web api layout) error = %v", err)
		}
		md, err := loader.Global().GetMethodDescriptor("web.TranslationTerm.GetTranslations")
		if err != nil {
			t.Fatalf("expected web GetTranslations descriptor after Go RegisterProto, got %v", err)
		}
		if string(md.FullName()) != "web.TranslationTerm.GetTranslations" {
			t.Fatalf("unexpected method: %s", md.FullName())
		}
	})
}

func TestServiceDescsEdgeCases(t *testing.T) {
	t.Run("missing proto directory still injects TaskWorker", func(t *testing.T) {
		root := t.TempDir()
		runtimeScope := newHelperScope(root)
		svc := &ApplicationService{runtimeScope: runtimeScope, name: "auth", appDistPath: root, protoRootDir: filepath.Join(root, "missing")}

		descs, err := svc.ServiceDescs()
		if err != nil {
			t.Fatalf("ServiceDescs(missing) error = %v", err)
		}
		var hasTaskWorker bool
		for _, desc := range descs {
			switch desc.ServiceName {
			case "auth.TaskWorker":
				hasTaskWorker = true
			case "auth.I18n":
				t.Fatalf("auth must not inject I18n: %#v", descs)
			}
		}
		if !hasTaskWorker || len(descs) != 1 {
			t.Fatalf("expected TaskWorker only for missing proto dir, got %#v", descs)
		}
	})

	t.Run("non-web empty proto dir still injects TaskWorker", func(t *testing.T) {
		root := t.TempDir()
		protoDir := filepath.Join(root, "assets")
		if err := os.MkdirAll(protoDir, 0o755); err != nil {
			t.Fatalf("mkdir proto dir: %v", err)
		}
		runtimeScope := newHelperScope(root)
		svc := &ApplicationService{runtimeScope: runtimeScope, name: "auth", appDistPath: root, protoRootDir: protoDir}

		descs, err := svc.ServiceDescs()
		if err != nil {
			t.Fatalf("ServiceDescs(empty) error = %v", err)
		}
		var hasTaskWorker bool
		for _, desc := range descs {
			switch desc.ServiceName {
			case "auth.TaskWorker":
				hasTaskWorker = true
			case "auth.I18n":
				t.Fatalf("auth must not inject I18n: %#v", descs)
			}
		}
		if !hasTaskWorker || len(descs) != 1 {
			t.Fatalf("expected TaskWorker only for empty proto dir, got %#v", descs)
		}
	})

	t.Run("broken proto returns parse error", func(t *testing.T) {
		root := t.TempDir()
		protoDir := filepath.Join(root, "assets")
		if err := os.MkdirAll(protoDir, 0o755); err != nil {
			t.Fatalf("mkdir proto dir: %v", err)
		}
		if err := os.WriteFile(filepath.Join(protoDir, "broken.proto"), []byte("syntax = \"proto3\"; package broken; service S { rpc Ping(Bad) returns (); }"), 0o644); err != nil {
			t.Fatalf("write broken proto: %v", err)
		}
		runtimeScope := newHelperScope(root)
		svc := &ApplicationService{runtimeScope: runtimeScope, name: "auth", appDistPath: root, protoRootDir: protoDir, protoImportPaths: []string{protoDir}}

		if _, err := svc.ServiceDescs(); err == nil || !strings.Contains(err.Error(), "error parsing proto files") {
			t.Fatalf("expected ServiceDescs to surface parse error, got %v", err)
		}
	})
}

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
func (h *capturingSlogHandler) WithGroup(string) slog.Handler      { return h }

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
