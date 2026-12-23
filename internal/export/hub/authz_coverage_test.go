// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package hub

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"

	"github.com/choysum-dev/choysum/internal/export/proto/exportpb"
	"github.com/choysum-dev/choysum/internal/export/registry"
	"github.com/choysum-dev/choysum/pkg/auth"
	exportpkg "github.com/choysum-dev/choysum/pkg/export"
	importpkg "github.com/choysum-dev/choysum/pkg/import"
	"github.com/choysum-dev/choysum/pkg/jsengine"
	"github.com/choysum-dev/choysum/pkg/meta"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestCheckModelExportAccessAuthRPCError(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtxError(t)
	err := checkModelExportAccess(ctx, Deps{RuntimeScope: runtimeScope}, "base.Country", "")
	if err == nil || status.Code(err) != codes.PermissionDenied {
		t.Fatalf("err = %v", err)
	}
}

func TestCheckModelExportAccessDenied(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtxDenied(t)
	err := checkModelExportAccess(ctx, Deps{RuntimeScope: runtimeScope}, "base.Country", "")
	if err == nil || status.Code(err) != codes.PermissionDenied {
		t.Fatalf("err = %v", err)
	}
}

func TestCheckModelExportAccessPartnerRequiresCompany(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedPartnerModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	err := checkModelExportAccess(ctx, withAllowACL(Deps{RuntimeScope: runtimeScope}), "partner.Partner", "")
	if err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestCheckModelExportAccessMissingModelLookup(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	ctx := authCtx(t)
	err := checkModelExportAccess(ctx, withAllowACL(Deps{RuntimeScope: runtimeScope}), "missing.App", "cmp-1")
	if err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestEnsureIdentityInvalid(t *testing.T) {
	if err := ensureIdentity(auth.ContextWithIdentity(context.Background(), invalidIdentity{})); err == nil {
		t.Fatal("expected invalid identity error")
	}
}

func TestActiveCompanyIDBranches(t *testing.T) {
	if got := activeCompanyID(context.Background()); got != "" {
		t.Fatalf("empty ctx = %q", got)
	}
	ctx := auth.ContextWithIdentity(context.Background(), nonStringMetaIdentity{})
	if got := activeCompanyID(ctx); got != "" {
		t.Fatalf("non-string metadata = %q", got)
	}
	ctx = auth.ContextWithIdentity(context.Background(), nilMetaIdentity{})
	if got := activeCompanyID(ctx); got != "" {
		t.Fatalf("nil metadata = %q", got)
	}
}

func TestModelCompanyFieldRequiredInvalidModel(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	ctx := runtimeScope.Context()
	if _, err := modelCompanyFieldRequired(ctx, runtimeScope, "invalid"); err == nil {
		t.Fatal("expected invalid model error")
	}
}

func TestModelCompanyFieldRequiredNilScope(t *testing.T) {
	required, err := modelCompanyFieldRequired(context.Background(), nil, "partner.Partner")
	if err != nil || required {
		t.Fatalf("required=%v err=%v", required, err)
	}
}

func TestSplitModelFullNameInvalid(t *testing.T) {
	if _, _, err := splitModelFullName("invalid"); err == nil {
		t.Fatal("expected invalid model")
	}
}

func TestRunExportValidateSpecFailure(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	prev := validateExportSpec
	validateExportSpec = func(exportpkg.Spec) error { return errors.New("bad spec") }
	t.Cleanup(func() { validateExportSpec = prev })
	_, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		Run: func(context.Context, scope.Scope, exportpkg.Spec) (importpkg.Report, error) {
			return importpkg.Report{}, nil
		},
	}), &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestRunExportReturnsReportWhenRunHasMessages(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	resp, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		Run: func(context.Context, scope.Scope, exportpkg.Spec) (importpkg.Report, error) {
			return importpkg.Report{
				Stats:    importpkg.Stats{Error: 1},
				Messages: []importpkg.Message{{Text: "row failed"}},
			}, errors.New("run failed")
		},
	}), &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err != nil {
		t.Fatalf("expected report response, got err=%v", err)
	}
	if resp.GetReport().GetStats().GetError() != 1 {
		t.Fatalf("report = %#v", resp.GetReport())
	}
}

func TestRunExportInternalErrorWithoutMessages(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	_, err := runExport(ctx, Deps{
		RuntimeScope: runtimeScope,
		Run: func(context.Context, scope.Scope, exportpkg.Spec) (importpkg.Report, error) {
			return importpkg.Report{}, errors.New("boom")
		},
	}, &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err == nil || status.Code(err) != codes.Internal {
		t.Fatalf("err = %v", err)
	}
}

func TestRunExportNoExecutorAvailable(t *testing.T) {
	ctx := authCtx(t)
	_, err := runExport(ctx, Deps{RuntimeScope: newHubTestScope(t)}, &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err == nil || status.Code(err) != codes.Unavailable {
		t.Fatalf("err = %v", err)
	}
}

func TestRunExportUsesActiveCompany(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedPartnerModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	var captured exportpkg.Spec
	_, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		Run: func(_ context.Context, _ scope.Scope, spec exportpkg.Spec) (importpkg.Report, error) {
			captured = spec
			return importpkg.Report{Stats: importpkg.Stats{Ok: 1}}, nil
		},
	}), &exportpb.ExportRunRequest{Model: "partner.Partner"}, false)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if captured.Options.CompanyID != "cmp_test" {
		t.Fatalf("company_id = %q", captured.Options.CompanyID)
	}
}

func TestRunExportToRecordSpecError(t *testing.T) {
	ctx := authCtx(t)
	_, err := runExport(ctx, Deps{
		RuntimeScope: newHubTestScope(t),
		Run: func(context.Context, scope.Scope, exportpkg.Spec) (importpkg.Report, error) {
			return importpkg.Report{}, nil
		},
	}, nil, false)
	if err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestAttachInlineCSVOmitsOversizedPayload(t *testing.T) {
	resp := &exportpb.ExportRunResponse{}
	large := make([]byte, maxInlineCSVBytes+1)
	attachInlineCSV(resp, large)
	if len(resp.GetCsvData()) != 0 {
		t.Fatalf("csv_data len = %d, want 0", len(resp.GetCsvData()))
	}
	attachInlineCSV(resp, []byte("a,b\n1,2\n"))
	if string(resp.GetCsvData()) != "a,b\n1,2\n" {
		t.Fatalf("csv_data = %q", resp.GetCsvData())
	}
	attachInlineCSV(nil, []byte("x"))
}

func TestEnsureExportDeliverable(t *testing.T) {
	if err := ensureExportDeliverable(nil, []byte("x"), nil); err == nil || status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("nil resp err = %v", err)
	}
	resp := &exportpb.ExportRunResponse{Report: &exportpb.ExportReport{}}
	if err := ensureExportDeliverable(resp, nil, nil); err != nil {
		t.Fatalf("empty output: %v", err)
	}
	resp.CsvData = []byte("inline")
	if err := ensureExportDeliverable(resp, []byte("inline"), nil); err != nil {
		t.Fatalf("inline csv: %v", err)
	}
	resp = &exportpb.ExportRunResponse{Report: &exportpb.ExportReport{ArtifactRef: "doc-1"}}
	if err := ensureExportDeliverable(resp, make([]byte, maxInlineCSVBytes+1), nil); err != nil {
		t.Fatalf("artifact ref: %v", err)
	}
	resp = &exportpb.ExportRunResponse{Report: &exportpb.ExportReport{}}
	if err := ensureExportDeliverable(resp, make([]byte, maxInlineCSVBytes+1), nil); err == nil || status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("oversized without artifact err = %v", err)
	}
	resp = &exportpb.ExportRunResponse{Report: &exportpb.ExportReport{}, PoData: []byte("msgid \"x\"\n")}
	if err := ensureExportDeliverable(resp, nil, []byte("msgid \"x\"\n")); err != nil {
		t.Fatalf("inline po: %v", err)
	}
	resp = &exportpb.ExportRunResponse{Report: &exportpb.ExportReport{}}
	if err := ensureExportDeliverable(resp, nil, make([]byte, maxInlinePOBytes+1)); err == nil || status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("oversized po without artifact err = %v", err)
	}
	resp = &exportpb.ExportRunResponse{Report: &exportpb.ExportReport{ArtifactRef: "doc-po"}}
	if err := ensureExportDeliverable(resp, nil, make([]byte, maxInlinePOBytes+1)); err != nil {
		t.Fatalf("oversized po with artifact ref: %v", err)
	}
}

func TestRunExportLargeCSVWithoutArtifactRef(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	ctx = auth.ContextWithIdentity(ctx, nilMetaIdentity{})
	prev := runExportWithResultFn
	runExportWithResultFn = func(_ context.Context, _ scope.Scope, _ exportpkg.Spec) (importpkg.Report, registry.Result, error) {
		return importpkg.Report{Stats: importpkg.Stats{Ok: 1}}, registry.Result{CSVBytes: make([]byte, maxInlineCSVBytes+1)}, nil
	}
	t.Cleanup(func() { runExportWithResultFn = prev })
	_, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		JSExecutor:   stubJSExecutor{},
	}), &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err == nil || status.Code(err) != codes.FailedPrecondition {
		t.Fatalf("err = %v", err)
	}
}

func TestJsExecutorAdapter(t *testing.T) {
	adapter := jsExecutorAdapter{inner: stubJSExecutor{}}
	if err := adapter.Load(nil); err != nil {
		t.Fatal(err)
	}
	resp, err := adapter.Execute(context.Background(), &jsengine.JsRequest{})
	if err != nil || resp == nil {
		t.Fatalf("Execute = %v err=%v", resp, err)
	}
	if err := adapter.Close(); err != nil {
		t.Fatal(err)
	}
}

func TestHubPreviewAndDescribeFieldsAuth(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtxDenied(t)
	h := New(Deps{RuntimeScope: runtimeScope})
	if _, err := h.DescribeFields(ctx, &exportpb.DescribeFieldsRequest{Model: "base.Country"}); err == nil {
		t.Fatal("expected denied DescribeFields")
	}
	if _, err := h.Preview(ctx, &exportpb.ExportRunRequest{Model: "base.Country"}); err == nil {
		t.Fatal("expected denied Preview")
	}
}

func TestHubDescribeFieldsUnauthenticated(t *testing.T) {
	h := New(withAllowACL(Deps{RuntimeScope: newHubTestScope(t)}))
	if _, err := h.DescribeFields(context.Background(), &exportpb.DescribeFieldsRequest{Model: "base.Country"}); err == nil {
		t.Fatal("expected unauthenticated")
	}
}

func TestHubDescribeFieldsNilRequest(t *testing.T) {
	h := New(withAllowACL(Deps{RuntimeScope: newHubTestScope(t)}))
	ctx := authCtx(t)
	if _, err := h.DescribeFields(ctx, nil); err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestHubDescribeFieldsUnavailableScope(t *testing.T) {
	h := New(Deps{})
	ctx := authCtx(t)
	if _, err := h.DescribeFields(ctx, &exportpb.DescribeFieldsRequest{Model: "base.Country"}); err == nil || status.Code(err) != codes.Unavailable {
		t.Fatalf("err = %v", err)
	}
}

func TestRunAsyncUnauthenticated(t *testing.T) {
	h := New(withAllowACL(Deps{}))
	if _, err := h.RunAsync(context.Background(), &exportpb.ExportRunAsyncRequest{}); err == nil {
		t.Fatal("expected unauthenticated")
	}
}

func TestModeFromProtoTemplate(t *testing.T) {
	mode, err := modeFromProto(exportpb.ExportMode_EXPORT_MODE_TEMPLATE)
	if err != nil || mode != exportpkg.ModeTemplate {
		t.Fatalf("mode = %q err=%v", mode, err)
	}
}

func TestModeFromProtoUnsupported(t *testing.T) {
	if _, err := modeFromProto(exportpb.ExportMode(99)); err == nil {
		t.Fatal("expected unsupported mode")
	}
}

func TestToRecordSpecTemplateSkipsPreviewLimit(t *testing.T) {
	spec, err := toRecordSpec(&exportpb.ExportRunRequest{
		Model: "base.Country",
		Mode:  exportpb.ExportMode_EXPORT_MODE_TEMPLATE,
	}, true)
	if err != nil {
		t.Fatal(err)
	}
	if spec.Limit != 0 {
		t.Fatalf("limit = %d", spec.Limit)
	}
}

func TestModelCompanyFieldRequiredEmptyCompanyField(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	db := runtimeScope.Session().DB
	if err := db.AutoMigrate(&meta.Model{}); err != nil {
		t.Fatal(err)
	}
	empty := "   "
	if err := db.Create(&meta.Model{
		Name: "NoCompany", Application: "test", Path: "/tmp", ModelTable: "test_nocompany", CompanyField: &empty,
	}).Error; err != nil {
		t.Fatal(err)
	}
	required, err := modelCompanyFieldRequired(runtimeScope.Context(), runtimeScope, "test.NoCompany")
	if err != nil || required {
		t.Fatalf("required=%v err=%v", required, err)
	}
}

type nilDBScope struct {
	ctx context.Context
}

func (s nilDBScope) Run(fn func(scope.Scope) error) error { return fn(s) }
func (s nilDBScope) Session() *scope.Session              { return &scope.Session{DB: nil} }
func (s nilDBScope) Transactor() scope.Transactor         { return nil }
func (s nilDBScope) WithContext(ctx context.Context) scope.Scope {
	next := s
	next.ctx = ctx
	return next
}
func (s nilDBScope) Context() context.Context {
	if s.ctx != nil {
		return s.ctx
	}
	return context.Background()
}
func (s nilDBScope) Logger() *slog.Logger { return slog.New(slog.NewTextHandler(io.Discard, nil)) }

func TestModelCompanyFieldRequiredNilDBSession(t *testing.T) {
	ctx := context.Background()
	stubScope := nilDBScope{ctx: ctx}
	required, err := modelCompanyFieldRequired(ctx, stubScope, "partner.Partner")
	if err != nil || required {
		t.Fatalf("required=%v err=%v", required, err)
	}
}

func TestToRecordSpecEmptyModel(t *testing.T) {
	_, err := toRecordSpec(&exportpb.ExportRunRequest{}, false)
	if err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestHubDescribeFieldsEmptyModel(t *testing.T) {
	h := New(withAllowACL(Deps{RuntimeScope: newHubTestScope(t)}))
	ctx := authCtx(t)
	_, err := h.DescribeFields(ctx, &exportpb.DescribeFieldsRequest{Model: "  "})
	if err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestCheckModelExportAccessEmptyModel(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	ctx := authCtx(t)
	err := checkModelExportAccess(ctx, withAllowACL(Deps{RuntimeScope: runtimeScope}), "  ", "")
	if err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestActiveCompanyIDCompanyIdFallback(t *testing.T) {
	ctx := auth.ContextWithIdentity(context.Background(), companyMetaIdentity{})
	if got := activeCompanyID(ctx); got != "cmp-fallback" {
		t.Fatalf("companyId fallback = %q", got)
	}
}

func TestRunExportWithExplicitCompanyID(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedPartnerModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	var captured exportpkg.Spec
	_, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		JSExecutor:   stubJSExecutor{},
		Run: func(_ context.Context, _ scope.Scope, spec exportpkg.Spec) (importpkg.Report, error) {
			captured = spec
			return importpkg.Report{Stats: importpkg.Stats{Ok: 1}}, nil
		},
	}), &exportpb.ExportRunRequest{Model: "partner.Partner", CompanyId: "cmp-explicit"}, false)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if captured.Options.CompanyID != "cmp-explicit" {
		t.Fatalf("company_id = %q", captured.Options.CompanyID)
	}
}

func TestRunExportWithJSExecutorAndInlineCSV(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	_, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		JSExecutor:   stubJSExecutor{},
		Run: func(context.Context, scope.Scope, exportpkg.Spec) (importpkg.Report, error) {
			return importpkg.Report{Stats: importpkg.Stats{Ok: 1}}, nil
		},
	}), &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
}

func TestRunExportUnauthenticated(t *testing.T) {
	_, err := runExport(context.Background(), withAllowACL(Deps{
		RuntimeScope: newHubTestScope(t),
		Run: func(context.Context, scope.Scope, exportpkg.Spec) (importpkg.Report, error) {
			return importpkg.Report{}, nil
		},
	}), &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err == nil || status.Code(err) != codes.Unauthenticated {
		t.Fatalf("err = %v", err)
	}
}

func TestRunExportUnavailableRuntimeScope(t *testing.T) {
	ctx := authCtx(t)
	_, err := runExport(ctx, Deps{JSExecutor: stubJSExecutor{}}, &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err == nil || status.Code(err) != codes.Unavailable {
		t.Fatalf("err = %v", err)
	}
}

func TestRunExportWithJSExecutorOnlyRunPath(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	prev := runExportWithResultFn
	runExportWithResultFn = func(_ context.Context, _ scope.Scope, _ exportpkg.Spec) (importpkg.Report, registry.Result, error) {
		return importpkg.Report{Stats: importpkg.Stats{Ok: 2}}, registry.Result{CSVBytes: []byte("Name\nA\n")}, nil
	}
	t.Cleanup(func() { runExportWithResultFn = prev })
	resp, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		JSExecutor:   stubJSExecutor{},
	}), &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if string(resp.GetCsvData()) != "Name\nA\n" {
		t.Fatalf("csv_data = %q", resp.GetCsvData())
	}
}

func TestToRecordSpecWhitespaceModel(t *testing.T) {
	_, err := toRecordSpec(&exportpb.ExportRunRequest{Model: "   "}, false)
	if err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestToRecordSpecUnspecifiedMode(t *testing.T) {
	spec, err := toRecordSpec(&exportpb.ExportRunRequest{
		Model: "base.Country",
		Mode:  exportpb.ExportMode_EXPORT_MODE_UNSPECIFIED,
	}, false)
	if err != nil || spec.Mode != exportpkg.ModeData {
		t.Fatalf("spec = %#v err=%v", spec, err)
	}
}

func TestRunExportJSExecutorOnlyReturnsReportWhenRunHasMessages(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	prev := runExportWithResultFn
	runExportWithResultFn = func(_ context.Context, _ scope.Scope, _ exportpkg.Spec) (importpkg.Report, registry.Result, error) {
		return importpkg.Report{
			Messages: []importpkg.Message{{Text: "partial failure"}},
		}, registry.Result{}, errors.New("boom")
	}
	t.Cleanup(func() { runExportWithResultFn = prev })
	resp, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		JSExecutor:   stubJSExecutor{},
	}), &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if len(resp.GetReport().GetMessages()) != 1 {
		t.Fatalf("report = %#v", resp.GetReport())
	}
}

func TestRunExportJSExecutorOnlySkipsEmptyInlineCSV(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	prev := runExportWithResultFn
	runExportWithResultFn = func(_ context.Context, _ scope.Scope, _ exportpkg.Spec) (importpkg.Report, registry.Result, error) {
		return importpkg.Report{Stats: importpkg.Stats{Ok: 1}}, registry.Result{}, nil
	}
	t.Cleanup(func() { runExportWithResultFn = prev })
	resp, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		JSExecutor:   stubJSExecutor{},
	}), &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if len(resp.GetCsvData()) != 0 {
		t.Fatalf("csv_data = %q", resp.GetCsvData())
	}
}

func TestActiveCompanyIDTrimsWhitespace(t *testing.T) {
	ctx := auth.ContextWithIdentity(context.Background(), spacedActiveCompanyIdentity{})
	if got := activeCompanyID(ctx); got != "cmp_trim" {
		t.Fatalf("activeCompanyID = %q", got)
	}
}

func TestSplitModelFullNameTrimsWhitespace(t *testing.T) {
	app, name, err := splitModelFullName(" partner . Partner ")
	if err != nil || app != "partner" || name != "Partner" {
		t.Fatalf("app=%q name=%q err=%v", app, name, err)
	}
}

func TestToRecordSpecTrimsWhitespaceFields(t *testing.T) {
	spec, err := toRecordSpec(&exportpb.ExportRunRequest{
		Model:     " base.Country ",
		Domain:    "  domain-json  ",
		CompanyId: " cmp-1 ",
		Ids:       []string{" id-1 "},
	}, false)
	if err != nil {
		t.Fatal(err)
	}
	if spec.Model != "base.Country" || spec.Domain != "domain-json" || spec.Options.CompanyID != "cmp-1" || spec.Ids[0] != " id-1 " {
		t.Fatalf("spec = %#v", spec)
	}
}

func TestToRecordSpecUnsupportedMode(t *testing.T) {
	_, err := toRecordSpec(&exportpb.ExportRunRequest{
		Model: "base.Country",
		Mode:  exportpb.ExportMode(99),
	}, false)
	if err == nil || status.Code(err) != codes.InvalidArgument {
		t.Fatalf("err = %v", err)
	}
}

func TestRunExportWithResultDirect(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	_, _, err := runExportWithResult(context.Background(), runtimeScope, exportpkg.Spec{})
	if err == nil {
		t.Fatal("expected validation error")
	}
}

func TestRunExportWithRunAndJSExecutorSetsCaller(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	_, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		JSExecutor:   stubJSExecutor{},
		Run: func(context.Context, scope.Scope, exportpkg.Spec) (importpkg.Report, error) {
			return importpkg.Report{Stats: importpkg.Stats{Ok: 1}}, nil
		},
	}), &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
}

func TestRunExportPreviewWithExplicitCompanyID(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	var captured exportpkg.Spec
	_, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		Run: func(_ context.Context, _ scope.Scope, spec exportpkg.Spec) (importpkg.Report, error) {
			captured = spec
			return importpkg.Report{Stats: importpkg.Stats{Ok: 1}}, nil
		},
	}), &exportpb.ExportRunRequest{Model: "base.Country", CompanyId: "cmp-explicit"}, true)
	if err != nil {
		t.Fatalf("Preview: %v", err)
	}
	if captured.Options.CompanyID != "cmp-explicit" || captured.Limit != previewRowLimit {
		t.Fatalf("spec = %#v", captured)
	}
}

func TestRunExportUsesActiveCompanyWhenRequestCompanyEmpty(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	var captured exportpkg.Spec
	_, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		Run: func(_ context.Context, _ scope.Scope, spec exportpkg.Spec) (importpkg.Report, error) {
			captured = spec
			return importpkg.Report{Stats: importpkg.Stats{Ok: 1}}, nil
		},
	}), &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err != nil {
		t.Fatalf("Run: %v", err)
	}
	if captured.Options.CompanyID != "cmp_test" {
		t.Fatalf("company_id = %q", captured.Options.CompanyID)
	}
}

func TestRunExportDeniedByModelAccess(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtxDenied(t)
	_, err := runExport(ctx, Deps{
		RuntimeScope: runtimeScope,
		Run: func(context.Context, scope.Scope, exportpkg.Spec) (importpkg.Report, error) {
			return importpkg.Report{}, nil
		},
	}, &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err == nil || status.Code(err) != codes.PermissionDenied {
		t.Fatalf("err = %v", err)
	}
}

func TestRunExportJSExecutorOnlyFailsWithoutReportMessages(t *testing.T) {
	runtimeScope := newHubTestScope(t)
	seedCountryModelMeta(t, runtimeScope.Session().DB)
	ctx := authCtx(t)
	prev := runExportWithResultFn
	runExportWithResultFn = func(_ context.Context, _ scope.Scope, _ exportpkg.Spec) (importpkg.Report, registry.Result, error) {
		return importpkg.Report{}, registry.Result{}, errors.New("boom")
	}
	t.Cleanup(func() { runExportWithResultFn = prev })
	_, err := runExport(ctx, withAllowACL(Deps{
		RuntimeScope: runtimeScope,
		JSExecutor:   stubJSExecutor{},
	}), &exportpb.ExportRunRequest{Model: "base.Country"}, false)
	if err == nil || status.Code(err) != codes.Internal {
		t.Fatalf("err = %v", err)
	}
}
