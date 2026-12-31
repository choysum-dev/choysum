// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package caller_test

import (
	"context"
	"path/filepath"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/internal/defaultscope"
	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	modmeta "github.com/choysum-dev/choysum/internal/module/meta"
	"github.com/choysum-dev/choysum/internal/testing/scopetest"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsengine/quickjsengine"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestServiceName(t *testing.T) {
	t.Parallel()
	got, err := importcaller.ServiceName("base.Country", "Create")
	if err != nil || got != "base.Country.Create" {
		t.Fatalf("ServiceName = %q %v", got, err)
	}
	if _, err := importcaller.ServiceName("Country", "Create"); err == nil {
		t.Fatal("expected error for short model name")
	}
	if _, err := importcaller.ServiceName("", "Create"); err == nil {
		t.Fatal("expected error for empty model")
	}
	if _, err := importcaller.ServiceName("base.Country", "  "); err == nil {
		t.Fatal("expected error for empty method")
	}
}

func TestMergeImportContext_ReservedImportFile(t *testing.T) {
	t.Parallel()
	got := importcaller.MergeImportContext(map[string]any{
		"lang":        "zh_CN",
		"import_file": false,
		"":            "skip",
		"  ":          "skip",
	})
	if got["import_file"] != true {
		t.Fatalf("import_file = %#v, want true", got["import_file"])
	}
	if got["lang"] != "zh_CN" {
		t.Fatalf("lang = %#v", got["lang"])
	}
	ctxMap, ok := got["ctx"].(map[string]any)
	if !ok || ctxMap["import_file"] != true || ctxMap["lang"] != "zh_CN" {
		t.Fatalf("nested ctx = %#v", got["ctx"])
	}
	if _, ok := got[""]; ok {
		t.Fatal("empty key should be skipped")
	}
}

func TestMergeInstallContext_SetsInstallMode(t *testing.T) {
	t.Parallel()
	got := importcaller.MergeInstallContext(map[string]any{"lang": "en_US"})
	if got["install_mode"] != true || got["import_file"] != true {
		t.Fatalf("flat flags = %#v", got)
	}
	ctxMap, ok := got["ctx"].(map[string]any)
	if !ok || ctxMap["install_mode"] != true {
		t.Fatalf("nested ctx = %#v", got["ctx"])
	}
	// Re-merge via MergeImportContext must preserve install_mode.
	again := importcaller.MergeImportContext(got)
	if again["install_mode"] != true {
		t.Fatalf("preserved install_mode = %#v", again["install_mode"])
	}
	// String / numeric truthy values must also preserve install_mode.
	for _, raw := range []any{"true", "1", "YES", 1, int64(1), float64(1)} {
		preserved := importcaller.MergeImportContext(map[string]any{"install_mode": raw})
		if preserved["install_mode"] != true {
			t.Fatalf("install_mode=%#v preserved=%#v", raw, preserved["install_mode"])
		}
	}
	cleared := importcaller.MergeImportContext(map[string]any{"install_mode": "no"})
	if _, ok := cleared["install_mode"]; ok {
		t.Fatalf("falsey install_mode should be dropped, got %#v", cleared["install_mode"])
	}
	nested := importcaller.MergeImportContext(map[string]any{
		"ctx": map[string]any{
			"":     "skip-nested",
			"lang": "fr_FR",
		},
		"identity": map[string]any{"userId": "u1"},
		"req":      map[string]any{"kind": "grpc"},
		"keep":     true,
	})
	if nested["lang"] != "fr_FR" || nested["keep"] != true {
		t.Fatalf("nested merge=%#v", nested)
	}
	identity, ok := nested["identity"].(map[string]any)
	if !ok || identity["userId"] != "u1" {
		t.Fatalf("identity should be preserved top-level, got %#v", nested["identity"])
	}
	reqMeta, ok := nested["req"].(map[string]any)
	if !ok || reqMeta["kind"] != "grpc" {
		t.Fatalf("req should be preserved top-level, got %#v", nested["req"])
	}
	if ctxMap, _ := nested["ctx"].(map[string]any); ctxMap != nil {
		if _, ok := ctxMap["identity"]; ok {
			t.Fatal("identity must not fold into business ctx")
		}
	}
}

func TestCallerContextRoundTrip(t *testing.T) {
	t.Parallel()
	caller := stubCaller{}
	ctx := importcaller.ContextWithCaller(nil, caller)
	got, ok := importcaller.CallerFromContext(ctx)
	if !ok || got != caller {
		t.Fatalf("CallerFromContext = %#v %v", got, ok)
	}
	if _, ok := importcaller.CallerFromContext(nil); ok {
		t.Fatal("expected false for nil context")
	}
	if _, ok := importcaller.CallerFromContext(context.Background()); ok {
		t.Fatal("expected false when caller missing")
	}
}

func TestNewRequestID(t *testing.T) {
	t.Parallel()
	id := importcaller.NewRequestID()
	if !strings.HasPrefix(id, "import-caller-") || len(id) <= len("import-caller-") {
		t.Fatalf("NewRequestID = %q", id)
	}
}

func TestInstallModeCaller(t *testing.T) {
	t.Parallel()
	if _, err := (importcaller.InstallModeCaller{}).Call(context.Background(), importcaller.CallRequest{}); err == nil {
		t.Fatal("nil inner")
	}
	inner := &captureCaller{}
	got, err := (importcaller.InstallModeCaller{Inner: inner}).Call(context.Background(), importcaller.CallRequest{
		Model:   "base.Country",
		Method:  "Create",
		Context: map[string]any{"lang": "en_US"},
	})
	if err != nil || got != "ok" {
		t.Fatalf("Call = %#v %v", got, err)
	}
	if inner.last.Context["install_mode"] != true || inner.last.Context["import_file"] != true {
		t.Fatalf("context = %#v", inner.last.Context)
	}
	if _, ok := inner.last.Context["identity"]; ok {
		t.Fatalf("install caller must not stamp identity before auth.user_choybot exists: %#v", inner.last.Context["identity"])
	}
}

func TestInstallModeCaller_DoesNotInjectIdentityWhenOnlyAuthUserAdminExists(t *testing.T) {
	importcaller.ResetCachedInstallSuperuserForTest()
	t.Cleanup(importcaller.ResetCachedInstallSuperuserForTest)

	runtimeScope := newInstallModeCallerTestScope(t)
	if err := runtimeScope.Session().DB.Create(&modmeta.ModelData{
		Application: "auth",
		Module:      "auth",
		Name:        "user_admin",
		ModelId:     "model-user",
		ModelName:   "User",
		ResID:       "admin-res-id-000001",
		NoUpdate:    true,
	}).Error; err != nil {
		t.Fatalf("seed auth.user_admin: %v", err)
	}

	inner := &captureCaller{}
	ctx := scope.ContextWithScope(context.Background(), runtimeScope)
	got, err := (importcaller.InstallModeCaller{Inner: inner}).Call(ctx, importcaller.CallRequest{
		Model:  "sandbox.SandboxRecord",
		Method: "UpdateById",
		Context: map[string]any{
			"lang": "zh_CN",
		},
	})
	if err != nil || got != "ok" {
		t.Fatalf("Call = %#v %v", got, err)
	}
	if _, ok := inner.last.Context["identity"]; ok {
		t.Fatalf("auth.user_admin must not become request identity: %#v", inner.last.Context["identity"])
	}
	if inner.last.Context["install_mode"] != true {
		t.Fatalf("install_mode missing: %#v", inner.last.Context)
	}
}

func TestInstallModeCaller_InjectsAuthUserChoybotIdentity(t *testing.T) {
	importcaller.ResetCachedInstallSuperuserForTest()
	t.Cleanup(importcaller.ResetCachedInstallSuperuserForTest)

	runtimeScope := newInstallModeCallerTestScope(t)
	if err := runtimeScope.Session().DB.Create(&modmeta.ModelData{
		Application: "auth",
		Module:      "auth",
		Name:        "user_choybot",
		ModelId:     "model-user",
		ModelName:   "User",
		ResID:       "choybot-res-id-000001",
		NoUpdate:    true,
	}).Error; err != nil {
		t.Fatalf("seed auth.user_choybot: %v", err)
	}

	inner := &captureCaller{}
	ctx := scope.ContextWithScope(context.Background(), runtimeScope)
	got, err := (importcaller.InstallModeCaller{Inner: inner}).Call(ctx, importcaller.CallRequest{
		Model:  "sandbox.SandboxRecord",
		Method: "UpdateById",
		Context: map[string]any{
			"lang": "zh_CN",
		},
	})
	if err != nil || got != "ok" {
		t.Fatalf("Call = %#v %v", got, err)
	}
	identity, _ := inner.last.Context["identity"].(map[string]any)
	if identity == nil || identity["userId"] != "choybot-res-id-000001" {
		t.Fatalf("identity = %#v, want auth.user_choybot ResID", inner.last.Context["identity"])
	}
	if inner.last.Context["install_mode"] != true {
		t.Fatalf("install_mode missing: %#v", inner.last.Context)
	}
}

func TestInstallModeCaller_PreservesExplicitIdentity(t *testing.T) {
	inner := &captureCaller{}
	_, err := (importcaller.InstallModeCaller{Inner: inner}).Call(context.Background(), importcaller.CallRequest{
		Model:  "base.Country",
		Method: "Create",
		Context: map[string]any{
			"identity": map[string]any{"userId": "explicit-user"},
		},
	})
	if err != nil {
		t.Fatalf("Call: %v", err)
	}
	identity, _ := inner.last.Context["identity"].(map[string]any)
	if identity["userId"] != "explicit-user" {
		t.Fatalf("explicit identity dropped: %#v", identity)
	}
}

func TestBoundContextCaller(t *testing.T) {
	t.Parallel()
	if _, err := (importcaller.BoundContextCaller{}).Call(context.Background(), importcaller.CallRequest{}); err == nil {
		t.Fatal("expected nil inner error")
	}

	inner := &captureCaller{}
	caller := importcaller.BoundContextCaller{
		Base: map[string]any{
			"identity": map[string]any{"userId": "u1"},
			"ctx":      map[string]any{"activeCompanyId": "co-base"},
		},
		Inner: inner,
	}
	got, err := caller.Call(context.Background(), importcaller.CallRequest{
		Model:  "base.Country",
		Method: "Search",
		Context: map[string]any{
			"":    "skip",
			"  ":  "skip",
			"ctx": map[string]any{"lang": "zh_CN"},
			"req": map[string]any{"kind": "hub"},
		},
	})
	if err != nil || got != "ok" {
		t.Fatalf("Call = %#v %v", got, err)
	}
	mergedCtx, ok := inner.last.Context["ctx"].(map[string]any)
	if !ok || mergedCtx["activeCompanyId"] != "co-base" || mergedCtx["lang"] != "zh_CN" {
		t.Fatalf("merged ctx = %#v", inner.last.Context["ctx"])
	}
	if _, ok := inner.last.Context["identity"].(map[string]any); !ok {
		t.Fatalf("identity missing: %#v", inner.last.Context)
	}
	if reqMeta, ok := inner.last.Context["req"].(map[string]any); !ok || reqMeta["kind"] != "hub" {
		t.Fatalf("req = %#v", inner.last.Context["req"])
	}

	// Per-call clone: mutating the delivered req must not touch Base.
	baseReq := map[string]any{"kind": "hub", "depth": 0}
	baseIdentity := map[string]any{"userId": "u1"}
	cloneCaller := importcaller.BoundContextCaller{
		Base:  map[string]any{"req": baseReq, "identity": baseIdentity},
		Inner: &captureCaller{},
	}
	if _, err := cloneCaller.Call(context.Background(), importcaller.CallRequest{}); err != nil {
		t.Fatalf("clone Call: %v", err)
	}
	delivered := cloneCaller.Inner.(*captureCaller).last.Context
	deliveredReq := delivered["req"].(map[string]any)
	deliveredReq["depth"] = 9
	deliveredIdentity := delivered["identity"].(map[string]any)
	deliveredIdentity["userId"] = "mutated"
	if baseReq["depth"] != 0 {
		t.Fatalf("Base req mutated: %#v", baseReq)
	}
	if baseIdentity["userId"] != "u1" {
		t.Fatalf("Base identity mutated: %#v", baseIdentity)
	}

	// Non-map ctx overlay keeps cloned base ctx (empty when Base has no ctx).
	inner2 := &captureCaller{}
	caller2 := importcaller.BoundContextCaller{Inner: inner2, Base: map[string]any{"keep": true}}
	if _, err := caller2.Call(context.Background(), importcaller.CallRequest{
		Context: map[string]any{"ctx": "not-a-map"},
	}); err != nil {
		t.Fatalf("Call: %v", err)
	}
	if ctxMap, ok := inner2.last.Context["ctx"].(map[string]any); !ok || len(ctxMap) != 0 {
		t.Fatalf("non-map ctx overlay = %#v", inner2.last.Context["ctx"])
	}
}

type captureCaller struct {
	last importcaller.CallRequest
}

func (c *captureCaller) Call(_ context.Context, req importcaller.CallRequest) (any, error) {
	c.last = req
	return "ok", nil
}

func TestEngineCaller_CallPropagatesExecContext(t *testing.T) {
	engineIface, err := quickjsengine.NewFactory()()
	if err != nil {
		t.Fatalf("NewFactory: %v", err)
	}
	engine := engineIface.(*quickjsengine.QuickjsEngine)
	t.Cleanup(func() { _ = engine.Close() })

	marker := context.WithValue(context.Background(), markerKey{}, "tx")
	stub := engine.Ctx.Eval(`
		globalThis.$choysum = globalThis.$choysum || {};
		globalThis.$choysum.__rpc__ = async (req) => ({ id: req.id, result: { ok: true }, context: {} });
		true
	`)
	defer stub.Free()

	engCaller := importcaller.EngineCaller{Engine: engine}
	restoreOuter := engine.SwapExecContext(context.WithValue(context.Background(), markerKey{}, "outer"))
	defer restoreOuter()

	got, err := engCaller.Call(marker, importcaller.CallRequest{
		Model:  "base.Country",
		Method: "Search",
		Args:   []any{},
	})
	if err != nil {
		t.Fatalf("Call: %v", err)
	}
	m, ok := got.(map[string]any)
	if !ok || m["ok"] != true {
		t.Fatalf("result = %#v", got)
	}
	if engine.ExecContext().Value(markerKey{}) != "outer" {
		t.Fatalf("ExecContext not restored: %#v", engine.ExecContext().Value(markerKey{}))
	}
}

func TestEngineCaller_InheritsCurrentIdentity(t *testing.T) {
	engineIface, err := quickjsengine.NewFactory()()
	if err != nil {
		t.Fatalf("NewFactory: %v", err)
	}
	engine := engineIface.(*quickjsengine.QuickjsEngine)
	t.Cleanup(func() { _ = engine.Close() })

	stub := engine.Ctx.Eval(`
		globalThis.$choysum = globalThis.$choysum || {};
		globalThis.$choysum.request = {
			context: {
				identity: { userId: "admin-1" },
				req: { depth: 0 },
				ctx: { activeCompanyId: "co-main", enabledCompanyIds: ["co-main"] }
			}
		};
		globalThis.$choysum.__rpc__ = async (req) => ({ id: req.id, result: req.context, context: {} });
		true
	`)
	defer stub.Free()

	engCaller := importcaller.EngineCaller{Engine: engine}
	got, err := engCaller.Call(context.Background(), importcaller.CallRequest{
		Model:  "base.Currency",
		Method: "Search",
	})
	if err != nil {
		t.Fatalf("Call: %v", err)
	}
	ctxMap, ok := got.(map[string]any)
	if !ok {
		t.Fatalf("result = %#v", got)
	}
	identity, _ := ctxMap["identity"].(map[string]any)
	if identity["userId"] != "admin-1" {
		t.Fatalf("identity = %#v", ctxMap["identity"])
	}
	biz, _ := ctxMap["ctx"].(map[string]any)
	if biz["activeCompanyId"] != "co-main" {
		t.Fatalf("company ctx = %#v", biz)
	}

	explicit, err := engCaller.Call(context.Background(), importcaller.CallRequest{
		Model:   "base.Currency",
		Method:  "Search",
		Context: map[string]any{"identity": map[string]any{"userId": "explicit-user"}},
	})
	if err != nil {
		t.Fatalf("explicit Call: %v", err)
	}
	explicitMap, _ := explicit.(map[string]any)
	explicitID, _ := explicitMap["identity"].(map[string]any)
	if explicitID["userId"] != "explicit-user" {
		t.Fatalf("explicit identity overwritten: %#v", explicitMap["identity"])
	}
}

func TestEngineCaller_Errors(t *testing.T) {
	if _, err := (importcaller.EngineCaller{}).Call(context.Background(), importcaller.CallRequest{Model: "base.Country", Method: "Create"}); err == nil {
		t.Fatal("expected nil engine error")
	}

	engineIface, err := quickjsengine.NewFactory()()
	if err != nil {
		t.Fatalf("NewFactory: %v", err)
	}
	engine := engineIface.(*quickjsengine.QuickjsEngine)
	t.Cleanup(func() { _ = engine.Close() })

	engCaller := importcaller.EngineCaller{Engine: engine}
	if _, err := engCaller.Call(context.Background(), importcaller.CallRequest{Model: "Country", Method: "Create"}); err == nil {
		t.Fatal("expected ServiceName error")
	}

	clear := engine.Ctx.Eval(`globalThis.$choysum = {}; true`)
	defer clear.Free()
	if _, err := engCaller.Call(context.Background(), importcaller.CallRequest{Model: "base.Country", Method: "Create"}); err == nil {
		t.Fatal("expected missing __rpc__ error")
	}

	errStub := engine.Ctx.Eval(`
		globalThis.$choysum.__rpc__ = async () => { throw new Error("boom"); };
		true
	`)
	defer errStub.Free()
	if _, err := engCaller.Call(context.Background(), importcaller.CallRequest{Model: "base.Country", Method: "Create"}); err == nil {
		t.Fatal("expected boom error")
	}
}

func TestExecutorCaller(t *testing.T) {
	stub := &stubJsEngine{resp: &jsengine.JsResponse{Result: map[string]any{"Id": "1"}}}
	execCaller := importcaller.ExecutorCaller{Engine: stub}
	got, err := execCaller.Call(context.WithValue(context.Background(), markerKey{}, "x"), importcaller.CallRequest{
		Model:   "base.Country",
		Method:  "Create",
		Args:    []any{map[string]any{"Code": "A"}},
		Context: map[string]any{"import_file": false},
	})
	if err != nil {
		t.Fatalf("Call: %v", err)
	}
	if stub.lastCtx.Value(markerKey{}) != "x" {
		t.Fatal("Execute did not receive Call context")
	}
	if stub.lastReq.Context["import_file"] != true {
		t.Fatalf("context = %#v", stub.lastReq.Context)
	}
	if m, ok := got.(map[string]any); !ok || m["Id"] != "1" {
		t.Fatalf("result = %#v", got)
	}

	if _, err := (importcaller.ExecutorCaller{}).Call(context.Background(), importcaller.CallRequest{Model: "base.Country", Method: "Create"}); err == nil {
		t.Fatal("expected nil engine error")
	}
	if _, err := (importcaller.ExecutorCaller{Engine: stub}).Call(context.Background(), importcaller.CallRequest{Model: "Country", Method: "Create"}); err == nil {
		t.Fatal("expected ServiceName error")
	}
	stub.err = context.Canceled
	if _, err := (importcaller.ExecutorCaller{Engine: stub}).Call(context.Background(), importcaller.CallRequest{Model: "base.Country", Method: "Create"}); err == nil {
		t.Fatal("expected execute error")
	}
	stub.err = nil
	stub.resp = nil
	got, err = (importcaller.ExecutorCaller{Engine: stub}).Call(context.Background(), importcaller.CallRequest{Model: "base.Country", Method: "Create"})
	if err != nil || got != nil {
		t.Fatalf("nil resp: got %#v err %v", got, err)
	}
}

func TestEngineCaller_MergeExportContext(t *testing.T) {
	engineIface, err := quickjsengine.NewFactory()()
	if err != nil {
		t.Fatalf("NewFactory: %v", err)
	}
	engine := engineIface.(*quickjsengine.QuickjsEngine)
	t.Cleanup(func() { _ = engine.Close() })

	stub := engine.Ctx.Eval(`
		globalThis.$choysum = globalThis.$choysum || {};
		globalThis.$choysum.__rpc__ = async (req) => ({ id: req.id, result: req.context, context: {} });
		true
	`)
	defer stub.Free()

	engCaller := importcaller.EngineCaller{
		Engine:       engine,
		MergeContext: importcaller.MergeExportContext,
	}
	got, err := engCaller.Call(context.Background(), importcaller.CallRequest{
		Model:   "base.Country",
		Method:  "Search",
		Context: map[string]any{"import_file": true},
	})
	if err != nil {
		t.Fatalf("Call: %v", err)
	}
	ctxMap, ok := got.(map[string]any)
	if !ok {
		t.Fatalf("result = %#v", got)
	}
	if _, hasImport := ctxMap["import_file"]; hasImport {
		t.Fatalf("export merge kept import_file: %#v", ctxMap)
	}
}

type markerKey struct{}

type stubCaller struct{}

func (stubCaller) Call(context.Context, importcaller.CallRequest) (any, error) {
	return nil, nil
}

type stubJsEngine struct {
	lastCtx context.Context
	lastReq *jsengine.JsRequest
	resp    *jsengine.JsResponse
	err     error
}

func (s *stubJsEngine) Load([]*jsengine.JsScript) error { return nil }
func (s *stubJsEngine) Close() error                    { return nil }
func (s *stubJsEngine) Execute(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	s.lastCtx = ctx
	s.lastReq = req
	return s.resp, s.err
}

func newInstallModeCallerTestScope(t *testing.T) scope.Scope {
	t.Helper()
	cfg := &config.Config{Db: &config.DbConfig{Dialect: "sqlite", DSN: filepath.Join(t.TempDir(), "install-mode.db")}}
	runtimeScope := defaultscope.NewDefaultScope(context.Background(), scopetest.FactoryInputFromConfig(cfg), nil)
	if err := runtimeScope.Session().AutoMigrate(&meta.Module{}, &modmeta.ModelData{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}
	return runtimeScope
}
