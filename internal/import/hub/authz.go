// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package hub

import (
	"context"
	"fmt"
	"strings"

	"github.com/choysum-dev/choysum/internal/auth/methodaccess"
	importcaller "github.com/choysum-dev/choysum/internal/import/caller"
	importproto "github.com/choysum-dev/choysum/internal/import/proto"
	"github.com/choysum-dev/choysum/internal/import/proto/importpb"
	"github.com/choysum-dev/choysum/internal/import/runner"
	"github.com/choysum-dev/choysum/pkg/auth"
	importpkg "github.com/choysum-dev/choysum/pkg/import"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/jsexecutor"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func checkModelImportAccess(ctx context.Context, deps Deps, targetModel, companyID string) error {
	targetModel = strings.TrimSpace(targetModel)
	if targetModel == "" {
		return status.Error(codes.InvalidArgument, "target_model is required")
	}

	companyID = strings.TrimSpace(companyID)
	if companyFieldRequired(ctx, deps.RuntimeScope, targetModel) && companyID == "" {
		return status.Error(codes.InvalidArgument, "company_id is required for company-scoped models")
	}

	// Import writers call Create (insert) and UpdateById (match/update); there is no ORM Write RPC.
	for _, method := range []string{"Create", "UpdateById"} {
		serviceName := fmt.Sprintf("/%s/%s", targetModel, method)
		if err := checkHubMethodAccess(ctx, deps, companyID, serviceName, "import"); err != nil {
			return err
		}
	}
	return nil
}

func checkHubMethodAccess(ctx context.Context, deps Deps, companyID, serviceFullName, action string) error {
	result, err := methodaccess.Check(ctx, methodaccess.Options{
		RuntimeScope:    deps.RuntimeScope,
		JSExecutor:      deps.JSExecutor,
		HasLocalMethod:  hubHasLocalMethod(deps),
		JSCtx:           importcaller.AuthRPCContext(ctx, companyID),
		CompanyID:       companyID,
		ServiceFullName: serviceFullName,
	})
	if err != nil {
		return status.Errorf(codes.PermissionDenied, "%s access check failed: %v", action, err)
	}
	if !result.Allowed {
		return status.Errorf(codes.PermissionDenied, "%s access denied", action)
	}
	return nil
}

func hubHasLocalMethod(deps Deps) func() bool {
	if deps.HasGrpcMethod == nil {
		return nil
	}
	return func() bool { return deps.HasGrpcMethod(methodaccess.FullMethod) }
}

func companyFieldRequired(ctx context.Context, runtimeScope scope.Scope, targetModel string) bool {
	return resolveModelCompanyField(ctx, runtimeScope, targetModel) != ""
}

// resolveModelCompanyField returns the model's company FK name, or "" when the
// model is not company-scoped / meta is unavailable.
func resolveModelCompanyField(ctx context.Context, runtimeScope scope.Scope, targetModel string) string {
	if runtimeScope == nil {
		return ""
	}
	session, ok := scope.SessionForScope(ctx, runtimeScope)
	if !ok || session == nil || session.DB == nil {
		return ""
	}
	app, name, err := splitModelFullName(targetModel)
	if err != nil {
		return ""
	}
	model := &meta.Model{}
	if err := session.DB.Where("application = ? AND name = ?", app, name).First(model).Error; err != nil {
		return ""
	}
	if model.CompanyField == nil {
		return ""
	}
	return strings.TrimSpace(*model.CompanyField)
}

func splitModelFullName(full string) (application, name string, err error) {
	full = strings.TrimSpace(full)
	dot := strings.Index(full, ".")
	if dot <= 0 || dot == len(full)-1 {
		return "", "", fmt.Errorf("invalid model")
	}
	return strings.TrimSpace(full[:dot]), strings.TrimSpace(full[dot+1:]), nil
}

func ensureIdentity(ctx context.Context) error {
	identity := auth.IdentityFromContext(ctx)
	if identity == nil || !identity.IsValid() || strings.TrimSpace(identity.GetUserID()) == "" {
		return status.Error(codes.Unauthenticated, "unauthenticated")
	}
	return nil
}

func activeCompanyID(ctx context.Context) string {
	identity := auth.IdentityFromContext(ctx)
	if identity == nil {
		return ""
	}
	metadata := identity.GetMetadata()
	if metadata == nil {
		return ""
	}
	if value, ok := metadata["activeCompanyId"]; ok {
		if text, ok := value.(string); ok {
			return strings.TrimSpace(text)
		}
	}
	if value, ok := metadata["companyId"]; ok {
		if text, ok := value.(string); ok {
			return strings.TrimSpace(text)
		}
	}
	return ""
}

func reportResponse(report importpkg.Report) *importpb.ImportRunResponse {
	return &importpb.ImportRunResponse{Report: importproto.ReportToProto(report)}
}

func runImport(
	ctx context.Context,
	deps Deps,
	req *importpb.ImportRunRequest,
	dryRun bool,
) (*importpb.ImportRunResponse, error) {
	if err := ensureIdentity(ctx); err != nil {
		return nil, err
	}
	if deps.RuntimeScope == nil {
		return nil, status.Error(codes.Unavailable, "runtime scope unavailable")
	}
	if deps.Run == nil && deps.JSExecutor == nil {
		return nil, status.Error(codes.Unavailable, "js executor unavailable")
	}

	spec, err := toRecordSpec(req, dryRun)
	if err != nil {
		return nil, err
	}
	companyID := strings.TrimSpace(req.GetCompanyId())
	if companyID == "" {
		companyID = activeCompanyID(ctx)
		spec.Options.CompanyID = companyID
	}
	// Gate CSV row injection: only company-scoped models get CompanyField set.
	spec.Options.CompanyField = resolveModelCompanyField(ctx, deps.RuntimeScope, spec.Model)
	if err := checkModelImportAccess(ctx, deps, spec.Model, companyID); err != nil {
		return nil, err
	}
	if err := validateImportSpec(spec); err != nil {
		return nil, status.Errorf(codes.InvalidArgument, "invalid import spec: %v", err)
	}

	reader := deps.SourceReader
	if reader == nil {
		reader = DocumentSourceReader{RuntimeScope: deps.RuntimeScope}
	}
	runCtx := ContextWithSourceReader(scope.ContextWithScope(ctx, deps.RuntimeScope), reader)
	if deps.JSExecutor != nil {
		runCtx = importcaller.ContextWithCaller(runCtx, importcaller.BoundContextCaller{
			Base: importcaller.AuthRPCContext(ctx, companyID),
			Inner: importcaller.ExecutorCaller{
				Engine: jsExecutorAdapter{inner: deps.JSExecutor},
			},
		})
	}

	runFn := deps.Run
	if runFn == nil {
		runFn = runner.Run
	}
	report, err := runFn(runCtx, deps.RuntimeScope, spec)
	if err != nil && len(report.Messages) == 0 {
		return nil, status.Errorf(codes.Internal, "import run failed: %v", err)
	}
	return reportResponse(report), nil
}

type jsExecutorAdapter struct {
	inner jsexecutor.JsExecutor
}

func (a jsExecutorAdapter) Load(_ []*jsengine.JsScript) error { return nil }

func (a jsExecutorAdapter) Execute(ctx context.Context, req *jsengine.JsRequest) (*jsengine.JsResponse, error) {
	return a.inner.Execute(ctx, req)
}

func (a jsExecutorAdapter) Close() error { return nil }

// validateImportSpec is swappable in tests to cover defensive validation failures.
var validateImportSpec = importpkg.ValidateSpec
