// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package initialsetup

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"

	"github.com/choysum-dev/choysum/internal/module/evolution/scripts"
	"github.com/choysum-dev/choysum/internal/module/evolution/systemidentity"
	"github.com/choysum-dev/choysum/internal/provision"
	"github.com/choysum-dev/choysum/internal/server/runplan"
	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
)

var (
	newRuntimeExecutor = jsexecutor.NewRuntimeExecutor
	planServe          = runplan.Plan
)

// ScopeDeps reads workspace state from runtimeScope and opens a runtime
// executor over the installed modules only when a service call is needed.
func ScopeDeps(runtimeScope scope.Scope) Deps {
	return Deps{
		Phase:      func() (provision.Phase, error) { return provision.Resolve(runtimeScope) },
		OpenCaller: func() (Caller, func(), error) { return openExecutorCaller(runtimeScope) },
	}
}

// openExecutorCaller starts a runtime executor loaded with the serve scripts
// and returns a Caller over it plus the func that stops it.
func openExecutorCaller(runtimeScope scope.Scope) (Caller, func(), error) {
	serveScripts, err := loadServeScripts(runtimeScope)
	if err != nil {
		return nil, nil, err
	}
	executor, err := newRuntimeExecutor(runtimeScope, nil)
	if err != nil {
		return nil, nil, err
	}
	executor.SetJsScripts(serveScripts)
	if err := executor.Start(); err != nil {
		_ = executor.Stop()
		return nil, nil, err
	}
	closeCaller := func() {
		if stopErr := executor.Stop(); stopErr != nil {
			runtimeScope.Logger().Warn("stop setup runtime executor", "error", stopErr)
		}
	}
	return executorCaller{executor: executor, scope: runtimeScope}, closeCaller, nil
}

// loadServeScripts returns the service init scripts `choysum run` would load
// for the installed apps (bundles/index.js, or apps/<name>/index.js per app).
func loadServeScripts(runtimeScope scope.Scope) ([]*jsengine.JsScript, error) {
	pathOpts, _ := scope.PathsRuntimeOptionsFromScope(runtimeScope)
	distRoot := pathOpts.DistPath
	if strings.TrimSpace(distRoot) == "" {
		return nil, errors.New("dist path is not configured")
	}
	bundleMode := config.NewDefaultCompileConfig().BundleMode
	if compileOpts, ok := scope.CompileRuntimeOptionsFromScope(runtimeScope); ok && strings.TrimSpace(compileOpts.BundleMode) != "" {
		bundleMode = compileOpts.BundleMode
	}
	_, decision, err := planServe(distRoot, bundleMode, runtimeScope.Logger(), nil)
	if err != nil {
		return nil, err
	}
	if decision.RunMode != runplan.RunModeApplication {
		return nil, fmt.Errorf("installed apps are not ready to serve: %s", decision.Reason)
	}

	paths := []string{config.BundlesIndexJS(distRoot)}
	if strings.ToLower(strings.TrimSpace(decision.CompileBundleMode)) != "bundle" {
		paths = paths[:0]
		for _, app := range decision.ServeTargets {
			paths = append(paths, config.AppIndexJS(distRoot, app))
		}
	}
	serveScripts := make([]*jsengine.JsScript, 0, len(paths))
	for _, path := range paths {
		content, err := os.ReadFile(path)
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		serveScripts = append(serveScripts, &jsengine.JsScript{FileName: path, Content: string(content)})
	}
	if len(serveScripts) == 0 {
		return nil, fmt.Errorf("no service scripts found under %s; reinstall the modules to rebuild dist", distRoot)
	}
	return jsengine.DedupeInitScripts(serveScripts)
}

// executorCaller runs each CLI setup call in its own transaction with the
// anonymous setup entry policy and stamps auth.user_choybot as the audit actor.
type executorCaller struct {
	executor jsexecutor.JsExecutor
	scope    scope.Scope
}

// Call executes service with args and returns the JS result; errors are wrapped
// with the service name and keep the underlying error chain.
func (c executorCaller) Call(ctx context.Context, service string, lang string, args ...any) (any, error) {
	reqCtx := map[string]any{"tz": "UTC"}
	if lang != "" {
		reqCtx["lang"] = lang
	}
	reqContext := map[string]any{
		"ctx": reqCtx,
	}
	if systemID := strings.TrimSpace(systemidentity.LookupSystemUserID(ctx, c.scope)); systemID != "" && systemidentity.SystemUserPresent(ctx, c.scope) {
		reqContext["identity"] = map[string]any{"userId": systemID}
	}
	requestID := "cli-setup-" + xid.New().String()
	reqMeta := map[string]any{
		"requestId": requestID,
		"traceId":   requestID,
		"depth":     0,
		"kind":      "grpc",
	}
	if err := applySetupEntryPolicy(c.scope, reqMeta, service); err != nil {
		return nil, fmt.Errorf("call %s: %w", service, err)
	}
	reqContext["req"] = reqMeta
	req := &jsengine.JsRequest{
		Id:      requestID,
		Service: service,
		Args:    args,
		Context: reqContext,
	}

	var result any
	err := c.scope.WithContext(ctx).Transactor().Required(ctx, func(txScope scope.Scope, _ scope.Transaction) error {
		resp, execErr := c.executor.Execute(scripts.BuildExecContext(scope.ContextWithScope(ctx, txScope), txScope), req)
		if execErr != nil {
			return execErr
		}
		if resp != nil {
			result = resp.Result
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("call %s: %w", service, err)
	}
	return result, nil
}

// applySetupEntryPolicy copies the gRPC anonymous-setup skips onto req meta.
// Missing policy fails closed; the caller does not fall back to admin identity.
func applySetupEntryPolicy(runtimeScope scope.Scope, reqMeta map[string]any, service string) error {
	methodKey, err := setupMethodKey(service)
	if err != nil {
		return err
	}
	opts, ok := scope.AuthRuntimeOptionsFromScope(runtimeScope)
	if !ok {
		return errors.New("auth runtime options unavailable")
	}
	reqMeta["fullMethod"] = "/" + methodKey
	reqMeta["method"] = methodKey

	if !opts.Enabled {
		reqMeta["companyMode"] = "skip"
		reqMeta["recordRuleMode"] = "skip"
		reqMeta["fieldRuleMode"] = "skip"
		return nil
	}
	if !opts.GrpcCompanyFilter {
		reqMeta["companyMode"] = "skip"
	}
	if !opts.GrpcRecordRule {
		reqMeta["recordRuleMode"] = "skip"
	}
	if !opts.GrpcFieldRule {
		reqMeta["fieldRuleMode"] = "skip"
	}
	if opts.GrpcEntryPolicy == nil {
		return fmt.Errorf("setup entry policy missing for %s", methodKey)
	}
	methodCfg, ok := opts.GrpcEntryPolicy[methodKey]
	if !ok || methodCfg == nil {
		return fmt.Errorf("setup entry policy missing for %s", methodKey)
	}
	if opts.GrpcCompanyFilter && methodCfg.SkipCompanyFilter {
		reqMeta["companyMode"] = "skip"
	}
	if opts.GrpcRecordRule {
		if methodCfg.SkipRecordRule {
			reqMeta["recordRuleMode"] = "skip"
		} else if allow := setupRecordRuleAllow(methodCfg.RecordRuleAllow); len(allow) > 0 {
			reqMeta["recordRuleMode"] = "allowlist"
			reqMeta["recordRuleAllow"] = allow
		}
	}
	if opts.GrpcFieldRule && methodCfg.SkipFieldRule {
		reqMeta["fieldRuleMode"] = "skip"
	}
	return nil
}

func setupMethodKey(service string) (string, error) {
	service = strings.TrimSpace(service)
	i := strings.LastIndex(service, ".")
	if i <= 0 || i == len(service)-1 || strings.Count(service, ".") < 2 {
		return "", fmt.Errorf("setup service %q is not app.Model.Method", service)
	}
	return service[:i] + "/" + service[i+1:], nil
}

func setupRecordRuleAllow(items []config.EntryRecordRuleAllow) []string {
	allow := make([]string, 0, len(items))
	for _, item := range items {
		model := strings.TrimSpace(item.Model)
		if model == "" {
			continue
		}
		for _, op := range item.Ops {
			op = strings.TrimSpace(op)
			if op == "" {
				continue
			}
			allow = append(allow, model+":"+op)
		}
	}
	return allow
}
