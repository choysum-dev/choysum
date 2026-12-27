// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package caller

import (
	"context"
	"fmt"

	"github.com/buke/quickjs-go"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsengine/quickjsengine"
)

// EngineCaller invokes Model methods on the current QuickJS engine via $choysum.__rpc__.
// Safe to use from inside $choysum.import.run / $choysum.export.run (same Ctx + Await;
// does not re-enter engine.Execute).
type EngineCaller struct {
	Engine *quickjsengine.QuickjsEngine
	// MergeContext builds JsRequest.Context; defaults to MergeImportContext.
	MergeContext func(map[string]any) map[string]any
}

// Call implements Caller.
func (c EngineCaller) Call(ctx context.Context, req CallRequest) (any, error) {
	if c.Engine == nil || c.Engine.Ctx == nil {
		return nil, fmt.Errorf("caller: quickjs engine is required")
	}
	// Propagate the runner transaction context so $choysum.db / ORM see the same tx
	// as RecordWriter (Nested/RequiresNew), not only the outer Execute ExecContext.
	if ctx != nil {
		restore := c.Engine.SwapExecContext(ctx)
		defer restore()
	}
	service, err := ServiceName(req.Model, req.Method)
	if err != nil {
		return nil, err
	}
	merge := c.MergeContext
	if merge == nil {
		merge = MergeImportContext
	}
	jsReq := &jsengine.JsRequest{
		Id:      NewRequestID(),
		Service: service,
		Args:    req.Args,
		Context: merge(req.Context),
	}
	return invokeRPC(c.Engine.Ctx, jsReq)
}

func invokeRPC(qctx *quickjs.Context, req *jsengine.JsRequest) (any, error) {
	fn := qctx.Eval("$choysum.__rpc__")
	defer fn.Free()
	if fn.IsException() {
		return nil, fmt.Errorf("caller: evaluate __rpc__: %w", quickjsengine.NormalizeException(qctx.Exception(), "exception without details"))
	}
	if !fn.IsFunction() {
		return nil, fmt.Errorf("caller: $choysum.__rpc__ is not a function")
	}
	jsReq, err := qctx.Marshal(req)
	if err != nil {
		return nil, fmt.Errorf("caller: marshal request: %w", err)
	}
	defer jsReq.Free()

	jsResp := fn.Execute(qctx.Null(), jsReq).Await()
	defer jsResp.Free()
	if jsResp.IsException() {
		return nil, fmt.Errorf("caller: call %s: %w", req.Service, quickjsengine.NormalizeException(qctx.Exception(), "exception without details"))
	}
	if jsResp.IsError() {
		return nil, formatCallJSError(req.Service, jsResp.ToError(), jsResp.String())
	}

	var res jsengine.JsResponse
	if err := qctx.Unmarshal(jsResp, &res); err != nil {
		return nil, fmt.Errorf("caller: unmarshal response: %w", err)
	}
	return res.Result, nil
}

// formatCallJSError maps a JS Error value (or a nil ToError) into a Go error.
func formatCallJSError(service string, toErr error, raw string) error {
	if normErr := quickjsengine.NormalizeError(toErr); normErr != nil {
		return fmt.Errorf("caller: call %s: %w", service, normErr)
	}
	if raw != "" {
		return fmt.Errorf("caller: call %s: unknown JS error: %s", service, raw)
	}
	return fmt.Errorf("caller: call %s: unknown JS error", service)
}

// ExecutorCaller invokes Model methods through a jsengine.JsEngine (Hub / CLI).
type ExecutorCaller struct {
	Engine jsengine.JsEngine
	// MergeContext builds JsRequest.Context; defaults to MergeImportContext.
	MergeContext func(map[string]any) map[string]any
}

// Call implements Caller.
func (c ExecutorCaller) Call(ctx context.Context, req CallRequest) (any, error) {
	if c.Engine == nil {
		return nil, fmt.Errorf("caller: js engine is required")
	}
	service, err := ServiceName(req.Model, req.Method)
	if err != nil {
		return nil, err
	}
	merge := c.MergeContext
	if merge == nil {
		merge = MergeImportContext
	}
	jsReq := &jsengine.JsRequest{
		Id:      NewRequestID(),
		Service: service,
		Args:    req.Args,
		Context: merge(req.Context),
	}
	resp, err := c.Engine.Execute(ctx, jsReq)
	if err != nil {
		return nil, err
	}
	if resp == nil {
		return nil, nil
	}
	return resp.Result, nil
}

// InstallModeCaller wraps a Caller so every Call forces install_mode in the RPC context.
// Inner EngineCaller/ExecutorCaller re-run MergeImportContext, which preserves install_mode.
type InstallModeCaller struct {
	Inner Caller
}

// Call implements Caller with install_mode RPC context.
// When identity.userId is missing, stamps auth.user_choybot so seed writes have an actor.
// install_mode remains the authorization bypass.
func (c InstallModeCaller) Call(ctx context.Context, req CallRequest) (any, error) {
	if c.Inner == nil {
		return nil, fmt.Errorf("caller: install mode inner caller is required")
	}
	req.Context = injectInstallSuperuserIdentity(ctx, MergeInstallContext(req.Context))
	return c.Inner.Call(ctx, req)
}
