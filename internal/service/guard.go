// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package service

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/choysum-dev/choysum/internal/auth/methodaccess"
	"github.com/choysum-dev/choysum/internal/jwtauth"
	"github.com/choysum-dev/choysum/internal/module/evolution/systemidentity"
	middleware "github.com/choysum-dev/choysum/internal/server/middleware/auth"
	"github.com/choysum-dev/choysum/pkg/auth"
	"github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/oerrors"
	"github.com/choysum-dev/choysum/pkg/scope"
	"github.com/rs/xid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

type serviceGuard struct {
	runtimeScope  scope.Scope
	runtimeOpts   runtimeOptions
	appName       string
	jsExecutor    jsexecutor.ScriptExecutor
	hasGrpcMethod func(fullMethod string) bool
}

func (s *ApplicationService) guard() serviceGuard {
	return serviceGuard{
		runtimeScope:  s.runtimeScope,
		runtimeOpts:   s.resolvedRuntimeOptions(),
		appName:       s.name,
		jsExecutor:    s.jsExecutor,
		hasGrpcMethod: s.hasGrpcMethod,
	}
}

func (g serviceGuard) authorizeUnary(ctx context.Context, runtimeScope scope.Scope, jsCtx map[string]interface{}, fullMethod string) (*jsengine.JsExecutionRouting, error) {
	g.injectMethodMetaAndEntryPolicy(jsCtx, fullMethod)
	if isWorkerOnlyFullMethod(strings.TrimPrefix(fullMethod, "/")) {
		return nil, accessDeniedError{reason: "worker_only_method"}
	}
	if stampedInternalHostIdentity(ctx) {
		return nil, nil
	}
	return g.runMethodAccess(ctx, runtimeScope, jsCtx, fullMethod, false)
}

func (g serviceGuard) authorizeExecuteJobCaller(ctx context.Context, req *executeJobRequest) (context.Context, error) {
	if req == nil || !strings.HasPrefix(req.FullMethod, g.appName+".") {
		return ctx, status.Error(codes.InvalidArgument, "fullMethod does not match target app")
	}
	if err := g.validateJobToken(ctx, req); err != nil {
		return ctx, err
	}
	return ctx, nil
}

func (g serviceGuard) authorizeExecuteJobMethod(ctx context.Context, runtimeScope scope.Scope, jsCtx map[string]interface{}, req *executeJobRequest) (*jsengine.JsExecutionRouting, error) {
	if req == nil {
		return nil, status.Error(codes.InvalidArgument, "fullMethod does not match target app")
	}

	fullMethod := "/" + req.FullMethod
	g.injectMethodMetaAndEntryPolicy(jsCtx, fullMethod)

	systemUserID := ""
	if runtimeScope != nil {
		systemUserID = strings.TrimSpace(systemidentity.LookupSystemUserID(ctx, runtimeScope))
	}
	isSystemScheduler := systemUserID != "" && strings.TrimSpace(req.SchedulerUserId) == systemUserID
	if isWorkerOnlyFullMethod(req.FullMethod) {
		if isSystemSchedulerOnlyWorkerMethod(req.FullMethod) {
			if isSystemScheduler {
				return nil, nil
			}
			return nil, accessDeniedError{reason: "worker_only_method"}
		}
		// User-enqueued worker methods have no public descriptor; the job token
		// already bound this ExecuteJob call to the queued row.
		return nil, nil
	}

	return g.runMethodAccess(ctx, runtimeScope, jsCtx, fullMethod, true)
}

func (g serviceGuard) enforceMethodAccess(ctx context.Context, runtimeScope scope.Scope, jsCtx map[string]interface{}, fullMethod string) error {
	_, err := g.runMethodAccess(ctx, runtimeScope, jsCtx, fullMethod, false)
	return err
}

func (g serviceGuard) enforceMethodAccessStrict(ctx context.Context, runtimeScope scope.Scope, jsCtx map[string]interface{}, fullMethod string) error {
	_, err := g.runMethodAccess(ctx, runtimeScope, jsCtx, fullMethod, true)
	return err
}

func (g serviceGuard) runMethodAccess(ctx context.Context, runtimeScope scope.Scope, jsCtx map[string]interface{}, fullMethod string, strict bool) (*jsengine.JsExecutionRouting, error) {
	opts := g.runtimeOpts
	if !hasRuntimeOptions(opts) {
		opts = runtimeOptionsFromScope(g.runtimeScope)
	}
	if !opts.authEnabled || !opts.authGrpcMethodAccess {
		return nil, nil
	}

	emit := func(string, string, map[string]any) {}
	logMode := strings.TrimSpace(opts.authzDecisionLog)
	logDenied := strict || logMode == "deny" || logMode == "all"
	logAllowed := logMode == "all"
	auditEnabled := opts.authzDecisionAudit
	if logDenied || logAllowed || auditEnabled {
		emit = func(decision string, basis string, extra map[string]any) {
			if decision == "deny" {
				if !logDenied {
					return
				}
			} else if !logAllowed {
				return
			}

			userID := ""
			if id := auth.IdentityFromContext(ctx); id != nil {
				userID = strings.TrimSpace(id.GetUserID())
			}
			jobID := ""
			if cm, ok := jsCtx["ctx"].(map[string]any); ok {
				jobID = strings.TrimSpace(fmt.Sprintf("%v", cm["jobId"]))
				if jobID == "<nil>" {
					jobID = ""
				}
			}
			activeCompanyID := ""
			enabledCompanyIDs := []string{}
			if cm, ok := jsCtx["ctx"].(map[string]any); ok {
				if v, ok := cm["activeCompanyId"].(string); ok {
					activeCompanyID = strings.TrimSpace(v)
				} else if v, ok := cm["companyId"].(string); ok {
					activeCompanyID = strings.TrimSpace(v)
				}
				if vv, ok := cm["enabledCompanyIds"].([]string); ok {
					enabledCompanyIDs = append([]string{}, vv...)
				} else if vv, ok := cm["enabledCompanyIds"].([]any); ok {
					for _, item := range vv {
						value := strings.TrimSpace(fmt.Sprintf("%v", item))
						if value != "" {
							enabledCompanyIDs = append(enabledCompanyIDs, value)
						}
					}
				}
			}

			payload := map[string]any{
				"event":             "authz.decision_summary",
				"layer":             "method_access",
				"decision":          decision,
				"basis":             basis,
				"reason":            basis,
				"fullMethod":        fullMethod,
				"userId":            userID,
				"activeCompanyId":   activeCompanyID,
				"enabledCompanyIds": enabledCompanyIDs,
			}
			if jobID != "" {
				payload["jobId"] = jobID
			}
			if strict {
				payload["strict"] = true
			}
			for key, value := range extra {
				payload[key] = value
			}

			logAuthzDecisionSummary(g.runtimeScope, payload, false)
			if auditEnabled {
				logAuthzDecisionSummary(g.runtimeScope, payload, true)
			}
		}
	}

	entryPolicy := opts.authGrpcEntryPolicy
	excluded := []string{
		"grpc.health.v1.Health/*",
		"Health/*",
		"grpc.reflection.v1alpha.ServerReflection/*",
		"grpc.reflection.v1.ServerReflection/*",
		"grpc.channelz.v1.Channelz/*",
		"auth.User/CheckMethodAccess",
	}
	if !strict && entryPolicy != nil {
		for methodKey, methodCfg := range entryPolicy {
			if methodCfg == nil || !methodCfg.SkipMethodAccess {
				continue
			}
			excluded = append(excluded, strings.TrimSpace(methodKey))
		}
	}

	var reqMeta map[string]any
	if meta, ok := getJsReqMeta(jsCtx); ok {
		reqMeta = meta
	}
	if getJsReqDepth(reqMeta) != 0 {
		return nil, nil
	}

	methodKey := strings.TrimPrefix(fullMethod, "/")
	if !strict && entryPolicy != nil {
		if methodCfg, ok := entryPolicy[methodKey]; ok && methodCfg != nil {
			if methodCfg.SkipAuthentication || methodCfg.SkipMethodAccess {
				return nil, nil
			}
		}
	}

	for _, method := range excluded {
		if method == fullMethod || strings.HasSuffix(fullMethod, "/"+method) {
			return nil, nil
		}
	}

	identity := auth.IdentityFromContext(ctx)
	if identity == nil || strings.TrimSpace(identity.GetUserID()) == "" {
		return nil, status.Error(codes.Unauthenticated, "missing identity")
	}

	companyID := ""
	if cm, ok := jsCtx["ctx"].(map[string]any); ok {
		if v, ok := cm["activeCompanyId"].(string); ok {
			companyID = v
		} else if v, ok := cm["companyId"].(string); ok {
			companyID = v
		}
	}

	allowed, routing, diagnostics, aclErr := g.checkMethodAccess(ctx, runtimeScope, jsCtx, fullMethod, companyID)
	if aclErr != nil {
		emit("deny", "acl_check_failed", map[string]any{"error": aclErr.Error()})
		if g.hasGrpcMethod == nil || !g.hasGrpcMethod("/auth.User/CheckMethodAccess") {
			return nil, client.ToStatusError(aclErr)
		}
		return nil, status.Error(codes.Unavailable, fmt.Sprintf("permission check failed: %v", aclErr))
	}
	if !allowed {
		emit("deny", "acl_denied", methodAccessDiagnosticsExtra(diagnostics))
		return nil, accessDeniedError{reason: diagnostics.reason}
	}

	emit("allow", "acl_allowed", methodAccessDiagnosticsExtra(diagnostics))
	return routing, nil
}

func logAuthzDecisionSummary(runtimeScope scope.Scope, payload map[string]any, audit bool) {
	if runtimeScope == nil || runtimeScope.Logger() == nil || payload == nil {
		return
	}
	keys := make([]string, 0, len(payload))
	for key := range payload {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	attrs := make([]any, 0, len(keys)*2+2)
	if audit {
		attrs = append(attrs, "audit", true)
	}
	for _, key := range keys {
		attrs = append(attrs, key, payload[key])
	}
	runtimeScope.Logger().Info("authz decision", attrs...)
}

type methodAccessDiagnostics struct {
	reason     string
	hitRuleIds []string
}

func methodAccessDiagnosticsExtra(diag methodAccessDiagnostics) map[string]any {
	extra := map[string]any{}
	if reason := strings.TrimSpace(diag.reason); reason != "" {
		extra["reason"] = reason
	}
	if len(diag.hitRuleIds) > 0 {
		extra["hitRuleIds"] = append([]string{}, diag.hitRuleIds...)
	}
	return extra
}

func normalizeHitRuleIdsFromAny(raw any) []string {
	seen := map[string]struct{}{}
	out := make([]string, 0)
	appendID := func(value string) {
		id := strings.TrimSpace(value)
		if id == "" {
			return
		}
		if _, ok := seen[id]; ok {
			return
		}
		seen[id] = struct{}{}
		out = append(out, id)
	}

	switch typed := raw.(type) {
	case nil:
		return nil
	case []string:
		for _, item := range typed {
			appendID(item)
		}
	case []any:
		for _, item := range typed {
			appendID(fmt.Sprintf("%v", item))
		}
	case string:
		for _, part := range strings.Split(typed, ",") {
			appendID(part)
		}
	default:
		return nil
	}
	sort.Strings(out)
	return out
}

// parseCheckMethodAccessResult accepts MethodAccessDecision envelopes from JS.
func parseCheckMethodAccessResult(result any) (allowed bool, diag methodAccessDiagnostics, err error) {
	typed, ok := result.(map[string]any)
	if !ok {
		return false, methodAccessDiagnostics{}, fmt.Errorf("invalid CheckMethodAccess result type: %T", result)
	}
	allowedVal, ok := typed["allowed"].(bool)
	if !ok {
		return false, methodAccessDiagnostics{}, fmt.Errorf("invalid or missing 'allowed' field in CheckMethodAccess result map")
	}
	reason, _ := typed["reason"].(string)
	return allowedVal, methodAccessDiagnostics{
		reason:     strings.TrimSpace(reason),
		hitRuleIds: normalizeHitRuleIdsFromAny(typed["hitRuleIds"]),
	}, nil
}

func (g serviceGuard) checkMethodAccess(ctx context.Context, runtimeScope scope.Scope, jsCtx map[string]interface{}, fullMethod string, companyID string) (bool, *jsengine.JsExecutionRouting, methodAccessDiagnostics, error) {
	var hasLocalMethod func() bool
	if g.hasGrpcMethod != nil {
		hasLocalMethod = func() bool { return g.hasGrpcMethod(methodaccess.FullMethod) }
	}
	result, err := methodaccess.Check(ctx, methodaccess.Options{
		RuntimeScope:    runtimeScope,
		JSExecutor:      g.jsExecutor,
		HasLocalMethod:  hasLocalMethod,
		JSCtx:           jsCtx,
		CompanyID:       companyID,
		ServiceFullName: fullMethod,
	})
	if err != nil {
		return false, nil, methodAccessDiagnostics{}, err
	}
	return result.Allowed, result.Routing, methodAccessDiagnostics{
		reason:     result.Reason,
		hitRuleIds: append([]string(nil), result.HitRuleIds...),
	}, nil
}

func (g serviceGuard) injectMethodMetaAndEntryPolicy(jsCtx map[string]interface{}, fullMethod string) {
	reqMeta, ok := getJsReqMeta(jsCtx)
	if !ok {
		return
	}

	methodKey := strings.TrimPrefix(fullMethod, "/")
	reqMeta["fullMethod"] = fullMethod
	reqMeta["method"] = methodKey

	if getJsReqDepth(reqMeta) != 0 {
		return
	}

	opts := g.runtimeOpts
	if !hasRuntimeOptions(opts) {
		opts = runtimeOptionsFromScope(g.runtimeScope)
	}
	if !opts.authEnabled {
		reqMeta["companyMode"] = "skip"
		reqMeta["recordRuleMode"] = "skip"
		reqMeta["fieldRuleMode"] = "skip"
		return
	}

	companyFilterEnabled := opts.authGrpcCompanyFilter
	recordRuleEnabled := opts.authGrpcRecordRule
	fieldRuleEnabled := opts.authGrpcFieldRule

	if !companyFilterEnabled {
		reqMeta["companyMode"] = "skip"
	}
	if !recordRuleEnabled {
		reqMeta["recordRuleMode"] = "skip"
	}
	if !fieldRuleEnabled {
		reqMeta["fieldRuleMode"] = "skip"
	}

	if opts.authGrpcEntryPolicy == nil {
		return
	}

	methodCfg, ok := opts.authGrpcEntryPolicy[methodKey]
	if !ok || methodCfg == nil {
		return
	}

	if companyFilterEnabled && methodCfg.SkipCompanyFilter {
		reqMeta["companyMode"] = "skip"
	}
	if recordRuleEnabled {
		if methodCfg.SkipRecordRule {
			reqMeta["recordRuleMode"] = "skip"
		} else if len(methodCfg.RecordRuleAllow) > 0 {
			reqMeta["recordRuleMode"] = "allowlist"
			capHint := 0
			for _, item := range methodCfg.RecordRuleAllow {
				model := strings.TrimSpace(item.Model)
				if model == "" {
					continue
				}
				for _, op := range item.Ops {
					if strings.TrimSpace(op) == "" {
						continue
					}
					capHint++
				}
			}
			allow := make([]string, 0, capHint)
			for _, item := range methodCfg.RecordRuleAllow {
				model := strings.TrimSpace(item.Model)
				if model == "" {
					continue
				}
				for _, op := range item.Ops {
					op = strings.TrimSpace(op)
					if op == "" {
						continue
					}
					allow = append(allow, fmt.Sprintf("%s:%s", model, op))
				}
			}
			if len(allow) > 0 {
				reqMeta["recordRuleAllow"] = allow
			}
		}
	}
	if fieldRuleEnabled && methodCfg.SkipFieldRule {
		reqMeta["fieldRuleMode"] = "skip"
	}
}

func (g serviceGuard) validateJobToken(ctx context.Context, req *executeJobRequest) error {
	identity := auth.IdentityFromContext(ctx)
	if identity == nil || !identity.IsValid() {
		return status.Error(codes.Unauthenticated, "missing identity")
	}
	if strings.TrimSpace(identity.GetUserID()) != req.SchedulerUserId {
		return status.Error(codes.Unauthenticated, "identity mismatch")
	}
	meta := identity.GetMetadata()
	if meta == nil {
		return status.Error(codes.Unauthenticated, "missing task token metadata")
	}
	if fmt.Sprintf("%v", meta["purpose"]) != "task_job" {
		return status.Error(codes.Unauthenticated, "task token purpose mismatch")
	}
	if fmt.Sprintf("%v", meta["jobId"]) != req.JobId {
		return status.Error(codes.Unauthenticated, "jobId mismatch")
	}
	if fmt.Sprintf("%v", meta["fullMethod"]) != req.FullMethod {
		return status.Error(codes.Unauthenticated, "fullMethod mismatch")
	}
	if fmt.Sprintf("%v", meta["targetApp"]) != g.appName {
		return status.Error(codes.Unauthenticated, "targetApp mismatch")
	}
	if fmt.Sprintf("%v", meta["schedulerUserId"]) != req.SchedulerUserId {
		return status.Error(codes.Unauthenticated, "schedulerUserId mismatch")
	}
	if fmt.Sprintf("%v", meta["triggeredByUserId"]) != req.TriggeredByUserId {
		return status.Error(codes.Unauthenticated, "triggeredByUserId mismatch")
	}
	if value, ok := meta["attempt"]; ok {
		attempt := 0
		switch typed := value.(type) {
		case int:
			attempt = typed
		case int64:
			attempt = int(typed)
		case float64:
			attempt = int(typed)
		}
		if attempt != req.Attempt {
			return status.Error(codes.Unauthenticated, "attempt mismatch")
		}
	}
	return nil
}

func (g serviceGuard) mapExecutionError(err error) executeJobResponse {
	return mapExecutionError(err)
}

func authorizeInternalCallerFromContext(ctx context.Context, runtimeScope scope.Scope) bool {
	return authorizeInternalCallerWithOptions(ctx, runtimeOptionsFromScope(runtimeScope))
}

func authorizeInternalCallerWithOptions(ctx context.Context, opts runtimeOptions) bool {
	return middleware.AuthorizeInternalCaller(ctx, opts.authInternalKey, opts.authJobTokenAllowedSANs)
}

func tlsInfoFromContext(ctx context.Context) *tls.ConnectionState {
	return middleware.TLSInfoFromContext(ctx)
}

func extractClientSANs(ctxTLS *tls.ConnectionState) []string {
	return middleware.ExtractClientSANs(ctxTLS)
}

func hasAllowedSAN(ctxTLS *tls.ConnectionState, allowed []string) bool {
	return middleware.HasAllowedSAN(ctxTLS, allowed)
}

func ensureInternalIdentity(ctx context.Context, appName string, req *executeJobRequest) context.Context {
	if req == nil {
		return ctx
	}
	if identity := auth.IdentityFromContext(ctx); identity != nil && identity.IsValid() {
		return ctx
	}
	userID := strings.TrimSpace(req.SchedulerUserId)
	if userID == "" {
		return ctx
	}
	jobID := strings.TrimSpace(req.JobId)
	if jobID == "" {
		jobID = xid.New().String()
	}
	meta := map[string]any{
		"purpose":           "task_job",
		"jobId":             jobID,
		"targetApp":         appName,
		"fullMethod":        req.FullMethod,
		"schedulerUserId":   req.SchedulerUserId,
		"triggeredByUserId": req.TriggeredByUserId,
		"attempt":           req.Attempt,
	}
	expiresAt := time.Now().Add(5 * time.Minute)
	identity := jwtauth.NewIdentity(userID, jobID, meta, expiresAt, time.Now(), auth.AccessToken, "choysum-internal")
	return auth.ContextWithIdentity(ctx, identity)
}

type accessDeniedError struct {
	reason string
}

func (e accessDeniedError) Error() string {
	return "access denied"
}

func (e accessDeniedError) GRPCStatus() *status.Status {
	return status.New(codes.PermissionDenied, "access denied")
}

func accessDeniedReason(err error) string {
	var denied accessDeniedError
	if errors.As(err, &denied) {
		return strings.TrimSpace(denied.reason)
	}
	return ""
}

func errToTaskError(err error) map[string]any {
	if err == nil {
		return nil
	}
	st, _ := status.FromError(err)
	info := oerrors.GetErrorInfo(err)
	out := map[string]any{
		"grpc_code": int32(st.Code()),
		"message":   st.Message(),
	}
	if reason := accessDeniedReason(err); reason != "" {
		out["details"] = map[string]any{"reason": reason}
	}
	if info != nil {
		if info.Domain != "" {
			out["domain"] = info.Domain
		}
		if info.Code != "" {
			out["code"] = info.Code
		}
		if len(info.Metadata) > 0 {
			details := make(map[string]any, len(info.Metadata))
			for key, value := range info.Metadata {
				details[key] = value
			}
			out["details"] = details
		}
	}
	return out
}

func mapExecutionError(err error) executeJobResponse {
	mapped := executeJobResponse{Status: "FAILED_NON_RETRYABLE"}
	st, _ := status.FromError(err)
	switch st.Code() {
	case codes.Unavailable, codes.DeadlineExceeded, codes.Canceled, codes.ResourceExhausted, codes.Aborted, codes.Internal, codes.Unknown:
		mapped.Status = "FAILED_RETRYABLE"
	}
	info := oerrors.GetErrorInfo(err)
	if info != nil && info.Domain == "meta.lock" && info.Code == "LEASE_CONFLICT" {
		mapped.Status = "RESOURCE_BUSY"
		if info.Metadata != nil {
			if value, ok := info.Metadata["retry_after_ms"]; ok {
				if parsed, parseErr := time.ParseDuration(value + "ms"); parseErr == nil {
					mapped.RetryAfterMs = int64(parsed / time.Millisecond)
				}
			}
		}
	}
	mapped.Error = errToTaskError(err)
	return mapped
}
