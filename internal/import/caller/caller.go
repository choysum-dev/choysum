// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

// Package caller provides Go-side clients that invoke TS Model methods via $choysum.__rpc__ during import.
package caller

import (
	"context"
	"fmt"
	"strings"

	"github.com/rs/xid"
)

// CallRequest is the stable ORM invoke shape used by RecordWriter (EngineCaller / ExecutorCaller).
type CallRequest struct {
	Model   string         `json:"model"`
	Method  string         `json:"method"`
	Args    []any          `json:"args"`
	Context map[string]any `json:"context,omitempty"`
}

// Caller invokes TS Model methods (Create / UpdateById / Search / …) through the ORM path.
type Caller interface {
	Call(ctx context.Context, req CallRequest) (any, error)
}

type callerContextKey struct{}

// ContextWithCaller stores an ORM caller for RecordWriter (and tests).
func ContextWithCaller(ctx context.Context, caller Caller) context.Context {
	if ctx == nil {
		ctx = context.Background()
	}
	return context.WithValue(ctx, callerContextKey{}, caller)
}

// CallerFromContext loads the ORM caller injected for this import run.
func CallerFromContext(ctx context.Context) (Caller, bool) {
	if ctx == nil {
		return nil, false
	}
	caller, ok := ctx.Value(callerContextKey{}).(Caller)
	return caller, ok && caller != nil
}

// ServiceName builds the __rpc__ service path "app.Model.Method".
func ServiceName(model, method string) (string, error) {
	model = strings.TrimSpace(model)
	method = strings.TrimSpace(method)
	if model == "" || method == "" {
		return "", fmt.Errorf("model and method are required")
	}
	if !strings.Contains(model, ".") {
		return "", fmt.Errorf("model must be app.Model, got %q", model)
	}
	return model + "." + method, nil
}

// MergeImportContext ensures import_file=true and merges caller-provided context keys.
// Keys are placed both flat (legacy) and under "ctx" so TS getCtxValue can read them
// (JsRequest.Context mirrors $choysum.request.context, and business keys live in .ctx).
// Top-level identity/req are preserved for authz (not folded into business ctx).
func MergeImportContext(extra map[string]any) map[string]any {
	return mergeRPCBusinessContext(extra, true, false)
}

// MergeInstallContext is MergeImportContext plus install_mode=true for lifecycle ORM seeds.
func MergeInstallContext(extra map[string]any) map[string]any {
	return mergeRPCBusinessContext(extra, true, true)
}

// MergeExportContext merges caller-provided context for export ORM Search/reads.
// Preserves identity/req; does not set import_file.
func MergeExportContext(extra map[string]any) map[string]any {
	return mergeRPCBusinessContext(extra, false, false)
}

func mergeRPCBusinessContext(extra map[string]any, importFile, installMode bool) map[string]any {
	biz := map[string]any{}
	var identity any
	var reqMeta any
	for k, v := range extra {
		key := strings.TrimSpace(k)
		if key == "" {
			continue
		}
		if key == "ctx" {
			if nested, ok := v.(map[string]any); ok {
				for nk, nv := range nested {
					if strings.TrimSpace(nk) == "" {
						continue
					}
					biz[nk] = nv
				}
			}
			continue
		}
		if key == "identity" {
			identity = v
			continue
		}
		if key == "req" {
			reqMeta = v
			continue
		}
		biz[key] = v
	}
	if importFile {
		biz["import_file"] = true
	} else {
		delete(biz, "import_file")
	}
	if installMode || truthyInstallMode(biz["install_mode"]) {
		biz["install_mode"] = true
	} else {
		delete(biz, "install_mode")
	}
	out := map[string]any{}
	for k, v := range biz {
		out[k] = v
	}
	out["ctx"] = biz
	if identity != nil {
		out["identity"] = identity
	}
	if reqMeta != nil {
		out["req"] = reqMeta
	}
	return out
}

// BoundContextCaller injects a base JsRequest.Context into every Call.
type BoundContextCaller struct {
	Inner Caller
	Base  map[string]any
}

// Call implements Caller.
func (c BoundContextCaller) Call(ctx context.Context, req CallRequest) (any, error) {
	if c.Inner == nil {
		return nil, fmt.Errorf("caller: bound inner caller is required")
	}
	// Clone mutable Base maps so RecordRule depth / identity mutations stay per-call.
	merged := map[string]any{}
	for k, v := range c.Base {
		if nested, ok := v.(map[string]any); ok {
			merged[k] = cloneStringAnyMap(nested)
			continue
		}
		merged[k] = v
	}
	for k, v := range req.Context {
		if strings.TrimSpace(k) == "" {
			continue
		}
		if k == "ctx" {
			baseCtx, _ := merged["ctx"].(map[string]any)
			if baseCtx == nil {
				baseCtx = map[string]any{}
			}
			cloned := cloneStringAnyMap(baseCtx)
			if nested, ok := v.(map[string]any); ok {
				for nk, nv := range nested {
					cloned[nk] = nv
				}
			}
			merged["ctx"] = cloned
			continue
		}
		merged[k] = v
	}
	req.Context = merged
	return c.Inner.Call(ctx, req)
}

func cloneStringAnyMap(in map[string]any) map[string]any {
	if in == nil {
		return map[string]any{}
	}
	out := make(map[string]any, len(in))
	for k, v := range in {
		out[k] = v
	}
	return out
}

func truthyInstallMode(v any) bool {
	switch t := v.(type) {
	case bool:
		return t
	case string:
		s := strings.TrimSpace(strings.ToLower(t))
		return s == "1" || s == "true" || s == "yes"
	case int:
		return t != 0
	case int64:
		return t != 0
	case float64:
		return t != 0
	default:
		return false
	}
}

// NewRequestID returns a unique JsRequest id for ORM calls.
func NewRequestID() string {
	return "import-caller-" + xid.New().String()
}
