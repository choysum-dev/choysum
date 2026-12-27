// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package gateway

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	documentpayload "github.com/choysum-dev/choysum/internal/document/payload"
	"github.com/choysum-dev/choysum/pkg/auth"
	grpcclient "github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/oerrors"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/reflect/protoreflect"
)

func TestMapDocumentErrorCodeFromRPC(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		st   *status.Status
		info *oerrors.ErrorInfo
		want string
	}{
		{
			name: "info document prefix",
			st:   status.New(codes.Internal, "ignored"),
			info: &oerrors.ErrorInfo{Code: "document.NOT_FOUND"},
			want: "document.NOT_FOUND",
		},
		{
			name: "info domain document",
			st:   status.New(codes.Internal, "ignored"),
			info: &oerrors.ErrorInfo{Domain: "document", Code: "upload_expired"},
			want: "document.UPLOAD_EXPIRED",
		},
		{
			name: "info empty code",
			st:   status.New(codes.NotFound, "missing"),
			info: &oerrors.ErrorInfo{Domain: "document", Code: "  "},
			want: string(documentErrorNotFound),
		},
		{
			name: "info other domain",
			st:   status.New(codes.PermissionDenied, "denied"),
			info: &oerrors.ErrorInfo{Domain: "auth", Code: "FORBIDDEN"},
			want: string(documentErrorPermissionDenied),
		},
		{name: "nil status", want: string(documentErrorInternal)},
		{name: "invalid argument", st: status.New(codes.InvalidArgument, "bad"), want: string(documentErrorInvalidArgument)},
		{name: "unauthenticated", st: status.New(codes.Unauthenticated, "auth"), want: string(documentErrorUnauthenticated)},
		{name: "permission denied", st: status.New(codes.PermissionDenied, "deny"), want: string(documentErrorPermissionDenied)},
		{name: "not found", st: status.New(codes.NotFound, "gone"), want: string(documentErrorNotFound)},
		{name: "failed precondition", st: status.New(codes.FailedPrecondition, "state"), want: string(documentErrorFailedPrecondition)},
		{name: "resource exhausted", st: status.New(codes.ResourceExhausted, "big"), want: string(documentErrorUploadTooLarge)},
		{name: "unimplemented", st: status.New(codes.Unimplemented, "todo"), want: string(documentErrorSkeletonNotImplemented)},
		{name: "default internal", st: status.New(codes.Unavailable, "down"), want: string(documentErrorInternal)},
	}

	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := mapDocumentErrorCodeFromRPC(tc.st, tc.info); got != tc.want {
				t.Fatalf("mapDocumentErrorCodeFromRPC() = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestNormalizeDocumentErrorCodeFromInfo(t *testing.T) {
	t.Parallel()

	if code, ok := normalizeDocumentErrorCodeFromInfo(nil); ok || code != "" {
		t.Fatalf("nil info => (%q, %v)", code, ok)
	}
	if code, ok := normalizeDocumentErrorCodeFromInfo(&oerrors.ErrorInfo{Domain: "other", Code: "X"}); ok || code != "" {
		t.Fatalf("other domain => (%q, %v)", code, ok)
	}
	if code, ok := normalizeDocumentErrorCodeFromInfo(&oerrors.ErrorInfo{Code: "document."}); ok || code != "" {
		t.Fatalf("empty upper after prefix => (%q, %v)", code, ok)
	}
}

func TestExtractDocumentErrorInfo(t *testing.T) {
	t.Parallel()

	if extractDocumentErrorInfo(nil) != nil {
		t.Fatal("nil status should yield nil info")
	}

	st := status.New(codes.Internal, "plain")
	if extractDocumentErrorInfo(st) != nil {
		t.Fatal("status without details should yield nil info")
	}

	withDetails, err := st.WithDetails(&oerrors.ErrorInfo{Domain: "document", Code: "INTERNAL", Message: "boom"})
	if err != nil {
		t.Fatalf("WithDetails: %v", err)
	}
	info := extractDocumentErrorInfo(withDetails)
	if info == nil || info.GetCode() != "INTERNAL" {
		t.Fatalf("extractDocumentErrorInfo = %#v", info)
	}
}

func TestMapPayloadAdapterCode(t *testing.T) {
	t.Parallel()

	cases := []struct {
		in   documentpayload.Code
		want string
	}{
		{documentpayload.CodeInvalidArgument, string(documentErrorInvalidArgument)},
		{documentpayload.CodeFailedPrecondition, string(documentErrorFailedPrecondition)},
		{documentpayload.CodeNotFound, string(documentErrorNotFound)},
		{documentpayload.CodeInternal, string(documentErrorInternal)},
		{documentpayload.Code("other"), string(documentErrorInternal)},
	}
	for _, tc := range cases {
		if got := mapPayloadAdapterCode(tc.in); got != tc.want {
			t.Fatalf("mapPayloadAdapterCode(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestWritePayloadAdapterError(t *testing.T) {
	t.Parallel()

	rr := httptest.NewRecorder()
	writePayloadAdapterError(rr, errors.New("plain"), "")
	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rr.Code)
	}
	if !strings.Contains(rr.Body.String(), "document payload adapter failed") {
		t.Fatalf("body = %s", rr.Body.String())
	}

	rr = httptest.NewRecorder()
	writePayloadAdapterError(rr, documentpayload.NotFound("missing payload"), "fallback")
	if rr.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", rr.Code)
	}
	if !strings.Contains(rr.Body.String(), "missing payload") {
		t.Fatalf("body = %s", rr.Body.String())
	}

	rr = httptest.NewRecorder()
	writePayloadAdapterError(rr, documentpayload.Internal("oops"), "kept fallback")
	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rr.Code)
	}
	if !strings.Contains(rr.Body.String(), "kept fallback") {
		t.Fatalf("body = %s", rr.Body.String())
	}
}

func TestWriteDocumentRPCError(t *testing.T) {
	t.Parallel()

	runtimeScope := newGatewayTestScope(t)

	rr := httptest.NewRecorder()
	writeDocumentRPCError(context.Background(), runtimeScope, rr, errors.New("not a status"))
	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("non-status status = %d", rr.Code)
	}
	if !strings.Contains(rr.Body.String(), string(documentErrorInternal)) {
		t.Fatalf("non-status body = %s", rr.Body.String())
	}

	rr = httptest.NewRecorder()
	writeDocumentRPCError(context.Background(), runtimeScope, rr, status.Error(codes.InvalidArgument, "  "))
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("empty message status = %d", rr.Code)
	}
	if !strings.Contains(rr.Body.String(), "document service call failed") {
		t.Fatalf("body = %s", rr.Body.String())
	}

	rr = httptest.NewRecorder()
	writeDocumentRPCError(
		context.Background(),
		runtimeScope,
		rr,
		newGatewayDocumentStatusError(codes.PermissionDenied, "PERMISSION_DENIED", "nope", map[string]string{
			"stage":  "download",
			" ":      "skip-empty-key",
			"reason": "owner_record_rule_false",
			"blank":  "   ",
		}),
	)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("permission denied status = %d", rr.Code)
	}
	if !strings.Contains(rr.Body.String(), string(documentErrorPermissionDenied)) {
		t.Fatalf("permission denied body = %s", rr.Body.String())
	}

	rr = httptest.NewRecorder()
	writeDocumentRPCError(
		context.Background(),
		runtimeScope,
		rr,
		newGatewayDocumentStatusError(codes.NotFound, "document.NOT_FOUND", "wire message", map[string]string{"bindingId": "b1"}),
	)
	if rr.Code != http.StatusNotFound {
		t.Fatalf("not found status = %d", rr.Code)
	}
	if !strings.Contains(rr.Body.String(), "wire message") || !strings.Contains(rr.Body.String(), "b1") {
		t.Fatalf("body = %s", rr.Body.String())
	}
}

func TestParseOptionalInt64(t *testing.T) {
	t.Parallel()

	cases := []struct {
		in   any
		want int64
		ok   bool
	}{
		{int(7), 7, true},
		{int8(8), 8, true},
		{int16(16), 16, true},
		{int32(32), 32, true},
		{int64(64), 64, true},
		{uint(9), 9, true},
		{uint8(10), 10, true},
		{uint16(11), 11, true},
		{uint32(12), 12, true},
		{uint64(13), 13, true},
		{uint64(^uint64(0)), 0, false},
		{float32(1.9), 1, true},
		{float64(2.8), 2, true},
		{" 42 ", 42, true},
		{" 3.5 ", 3, true},
		{"", 0, false},
		{"nope", 0, false},
		{true, 0, false},
		{nil, 0, false},
	}
	for _, tc := range cases {
		got, ok := parseOptionalInt64(tc.in)
		if ok != tc.ok || got != tc.want {
			t.Fatalf("parseOptionalInt64(%T/%v) = (%d, %v), want (%d, %v)", tc.in, tc.in, got, ok, tc.want, tc.ok)
		}
	}
}

func TestMimeAndFilenameHelpers(t *testing.T) {
	t.Parallel()

	if got := mimeSuffix("image/png"); got != ".png" {
		t.Fatalf("png = %q", got)
	}
	if got := mimeSuffix("IMAGE/JPEG"); got != ".jpg" {
		t.Fatalf("jpeg = %q", got)
	}
	if got := mimeSuffix("image/webp"); got != ".webp" {
		t.Fatalf("webp = %q", got)
	}
	if got := mimeSuffix("application/pdf"); got != ".pdf" {
		t.Fatalf("pdf = %q", got)
	}
	if got := mimeSuffix("text/plain"); got != ".txt" {
		t.Fatalf("txt = %q", got)
	}
	if got := mimeSuffix("application/octet-stream"); got != "" {
		t.Fatalf("unknown = %q", got)
	}

	if got := sanitizeFilename(""); got != "" {
		t.Fatalf("empty sanitize = %q", got)
	}
	if got := sanitizeFilename("a\"b\\c;d\r\ne"); got != "abcde" {
		t.Fatalf("sanitize specials = %q", got)
	}
	if got := sanitizeFilename("纯中文"); got != "" {
		t.Fatalf("non-ascii only = %q", got)
	}
	if got := sanitizeFilename("\"\n\r"); got != "" {
		t.Fatalf("stripped to empty = %q", got)
	}

	if got := normalizeContentType(""); got != "" {
		t.Fatalf("empty content-type = %q", got)
	}
	if got := normalizeContentType("Text/Plain; charset=utf-8"); got != "text/plain" {
		t.Fatalf("media type = %q", got)
	}
	if got := normalizeContentType("not a/media type ???"); !strings.Contains(got, "not a/media type") {
		t.Fatalf("invalid media type = %q", got)
	}

	if got := buildContentDisposition("inline", ""); !strings.HasPrefix(got, "inline; filename=\"attachment\"") {
		t.Fatalf("empty filename disposition = %q", got)
	}
	if got := buildContentDisposition("weird", "report.bin"); !strings.HasPrefix(got, "attachment; filename=") {
		t.Fatalf("default mode = %q", got)
	}
}

func TestActiveCompanyIDFromIdentity(t *testing.T) {
	t.Parallel()

	if got := activeCompanyIDFromIdentity(nil); got != "" {
		t.Fatalf("nil identity = %q", got)
	}
	if got := activeCompanyIDFromIdentity(gatewayFakeIdentity{userID: "u1"}); got != "" {
		t.Fatalf("nil metadata = %q", got)
	}
	if got := activeCompanyIDFromIdentity(gatewayFakeIdentity{
		userID:   "u1",
		metadata: map[string]any{"activeCompanyId": 42},
	}); got != "" {
		t.Fatalf("non-string activeCompanyId = %q", got)
	}
	if got := activeCompanyIDFromIdentity(gatewayFakeIdentity{
		userID:   "u1",
		metadata: map[string]any{"activeCompanyId": "  c1  "},
	}); got != "c1" {
		t.Fatalf("activeCompanyId = %q", got)
	}
	if got := activeCompanyIDFromIdentity(gatewayFakeIdentity{
		userID:   "u1",
		metadata: map[string]any{"companyId": "  c2  "},
	}); got != "c2" {
		t.Fatalf("companyId = %q", got)
	}
	if got := activeCompanyIDFromIdentity(gatewayFakeIdentity{
		userID:   "u1",
		metadata: map[string]any{"companyId": true},
	}); got != "" {
		t.Fatalf("non-string companyId = %q", got)
	}
}

func TestReadRequestBody(t *testing.T) {
	t.Parallel()

	req := httptest.NewRequest(http.MethodPut, "/x", strings.NewReader("hello"))
	body, tooLarge, err := readRequestBody(req, 0)
	if err != nil || tooLarge || string(body) != "hello" {
		t.Fatalf("default max: body=%q tooLarge=%v err=%v", body, tooLarge, err)
	}

	req = httptest.NewRequest(http.MethodPut, "/x", strings.NewReader("abcdef"))
	body, tooLarge, err = readRequestBody(req, 3)
	if err != nil || !tooLarge || body != nil {
		t.Fatalf("too large: body=%v tooLarge=%v err=%v", body, tooLarge, err)
	}

	req = httptest.NewRequest(http.MethodPut, "/x", bodyErrReader{})
	_, _, err = readRequestBody(req, 10)
	if err == nil {
		t.Fatal("expected read error")
	}
}

type bodyErrReader struct{}

func (bodyErrReader) Read([]byte) (int, error) { return 0, errors.New("boom") }

func TestNormalizeOptionalTextAndAsRecord(t *testing.T) {
	t.Parallel()

	if got := normalizeOptionalText(nil); got != "" {
		t.Fatalf("nil = %q", got)
	}
	if got := normalizeOptionalText("  hi  "); got != "hi" {
		t.Fatalf("string = %q", got)
	}
	if got := normalizeOptionalText(12); got != "12" {
		t.Fatalf("int = %q", got)
	}
	var ptr *int
	if got := normalizeOptionalText(ptr); got != "" {
		t.Fatalf("<nil> text = %q", got)
	}

	if asRecord(nil) != nil {
		t.Fatal("nil record")
	}
	if asRecord("x") != nil {
		t.Fatal("non-map record")
	}
	rec := asRecord(map[string]any{"a": 1})
	if rec["a"] != 1 {
		t.Fatalf("record = %#v", rec)
	}
}

func TestOutgoingContextForAuthRPC(t *testing.T) {
	t.Parallel()

	ctx := outgoingContextForAuthRPC(context.Background())
	md, ok := metadata.FromOutgoingContext(ctx)
	if !ok || len(md.Get("x-choysum-depth")) == 0 {
		t.Fatalf("expected depth metadata, got %#v ok=%v", md, ok)
	}

	in := metadata.Pairs("authorization", "Bearer existing", "x-custom", "1")
	ctx = metadata.NewIncomingContext(context.Background(), in)
	ctx = auth.ContextWithAccessToken(ctx, "ignored-token")
	ctx = outgoingContextForAuthRPC(ctx)
	md, ok = metadata.FromOutgoingContext(ctx)
	if !ok {
		t.Fatal("missing outgoing metadata")
	}
	if got := md.Get("authorization"); len(got) != 1 || got[0] != "Bearer existing" {
		t.Fatalf("authorization = %#v", got)
	}
	if got := md.Get("x-custom"); len(got) != 1 || got[0] != "1" {
		t.Fatalf("x-custom = %#v", got)
	}

	ctx = auth.ContextWithAccessToken(context.Background(), "  tok  ")
	ctx = outgoingContextForAuthRPC(ctx)
	md, ok = metadata.FromOutgoingContext(ctx)
	authz := md.Get("authorization")
	if !ok || len(authz) != 1 || authz[0] != "Bearer tok" {
		t.Fatalf("token injection = %#v ok=%v", md, ok)
	}

	if got := cloneOutgoingMetadata(nil); got == nil {
		t.Fatal("clone nil should return empty md")
	}
}

func TestNormalizePayloadPutReceipt(t *testing.T) {
	t.Parallel()

	if _, err := normalizePayloadPutReceipt(payloadPutReceipt{}, 1, "abc", "text/plain"); err == nil {
		t.Fatal("expected missing payloadId")
	}
	if _, err := normalizePayloadPutReceipt(payloadPutReceipt{payloadID: "p1", sizeBytes: -1}, 1, "abc", "text/plain"); err == nil {
		t.Fatal("expected negative size")
	}
	if _, err := normalizePayloadPutReceipt(payloadPutReceipt{payloadID: "p1"}, 1, "", "text/plain"); err == nil {
		t.Fatal("expected missing checksum")
	}

	got, err := normalizePayloadPutReceipt(payloadPutReceipt{
		payloadID: "  p1  ",
		sizeBytes: 0,
	}, 4, "AABB", "")
	if err != nil {
		t.Fatalf("normalize: %v", err)
	}
	if got.payloadID != "p1" || got.sizeBytes != 4 || got.checksumSHA256 != "aabb" {
		t.Fatalf("receipt = %#v", got)
	}

	got, err = normalizePayloadPutReceipt(payloadPutReceipt{
		payloadID:   "p2",
		sizeBytes:   2,
		contentType: "Text/HTML; charset=utf-8",
	}, 2, "ignored", "application/octet-stream")
	if err != nil {
		t.Fatalf("normalize typed: %v", err)
	}
	if got.contentType != "text/html" {
		t.Fatalf("contentType = %q", got.contentType)
	}

	got, err = normalizePayloadPutReceipt(payloadPutReceipt{payloadID: "p3", sizeBytes: 1, checksumSHA256: "cc"}, 1, "", "image/png")
	if err != nil {
		t.Fatalf("fallback content-type: %v", err)
	}
	if got.contentType != "image/png" {
		t.Fatalf("fallback contentType = %q", got.contentType)
	}
}

func TestPathParsersAndJSONError(t *testing.T) {
	t.Parallel()

	if _, ok := parseUploadIDFromPath("/other/x"); ok {
		t.Fatal("wrong upload prefix")
	}
	if _, ok := parseUploadIDFromPath(documentUploadPrefix); ok {
		t.Fatal("empty upload id")
	}
	if _, ok := parseUploadIDFromPath(documentUploadPrefix + "a/b"); ok {
		t.Fatal("nested upload path")
	}
	if id, ok := parseUploadIDFromPath(documentUploadPrefix + "up1"); !ok || id != "up1" {
		t.Fatalf("upload id = %q ok=%v", id, ok)
	}

	if _, ok := parseBindingIDFromContentPath("/other/x"); ok {
		t.Fatal("wrong binding prefix")
	}
	if _, ok := parseBindingIDFromContentPath(documentBindingContentPrefix + "b1"); ok {
		t.Fatal("missing content suffix")
	}
	if _, ok := parseBindingIDFromContentPath(documentBindingContentPrefix + "/content"); ok {
		t.Fatal("empty binding id")
	}
	if id, ok := parseBindingIDFromContentPath(documentBindingContentPrefix + "b1/content"); !ok || id != "b1" {
		t.Fatalf("binding id = %q ok=%v", id, ok)
	}

	rr := httptest.NewRecorder()
	writeJSONError(rr, 0, string(documentErrorNotFound), "gone")
	if rr.Code != http.StatusNotFound {
		t.Fatalf("status from code = %d", rr.Code)
	}

	rr = httptest.NewRecorder()
	writeNotImplemented(rr, "demo.Method")
	if rr.Code != http.StatusNotImplemented {
		t.Fatalf("not implemented = %d", rr.Code)
	}
}

func TestRegisterSkeletonHandlersNilMux(t *testing.T) {
	t.Parallel()
	defer func() {
		if recovered := recover(); recovered != nil {
			t.Fatalf("RegisterSkeletonHandlers(nil) panicked: %v", recovered)
		}
	}()
	RegisterSkeletonHandlers(nil)
}

func TestDocumentSessionAvailable(t *testing.T) {
	t.Parallel()

	if documentSessionAvailable(nil, context.Background()) {
		t.Fatal("nil scope")
	}
	runtimeScope := newGatewayTestScope(t)
	if !documentSessionAvailable(runtimeScope, context.Background()) {
		t.Fatal("session on scope should be available")
	}
	runtimeScope.session = nil
	if documentSessionAvailable(runtimeScope, context.Background()) {
		t.Fatal("nil session should be unavailable")
	}
}

func TestNormalizeObservationLabel(t *testing.T) {
	t.Parallel()

	if got := normalizeObservationLabel(" Download Stage ", ""); got != "download_stage" {
		t.Fatalf("normalize = %q", got)
	}
	if got := normalizeObservationLabel("   ", "Owner-Model"); got != "owner_model" {
		t.Fatalf("fallback = %q", got)
	}
	if got := normalizeObservationLabel("   ", "   "); got != "unknown" {
		t.Fatalf("empty fallback = %q", got)
	}
}

func TestCallDocumentRPCMethodValidation(t *testing.T) {
	t.Parallel()

	if _, err := callDocumentRPCMethod(context.Background(), " ", "AuthorizeUploadPut", nil); err == nil {
		t.Fatal("expected empty service error")
	}
	if _, err := callDocumentRPCMethod(context.Background(), documentAttachmentContentServiceName, "  ", nil); err == nil {
		t.Fatal("expected empty method error")
	}
}

func TestDefaultPayloadBridgeErrorPaths(t *testing.T) {
	t.Parallel()

	runtimeScope := newGatewayTestScope(t)
	_, err := defaultPayloadPut(context.Background(), runtimeScope, payloadPutRequest{
		uploadID:           "upload-1",
		payloadWriteTicket: "not-a-ticket",
		body:               []byte("x"),
	})
	if err == nil || !strings.Contains(err.Error(), "ticket") {
		t.Fatalf("expected defaultPayloadPut ticket error, got %v", err)
	}

	_, err = defaultPayloadOpen(context.Background(), runtimeScope, payloadOpenRequest{
		bindingID:         "binding-1",
		payloadReadTicket: "not-a-ticket",
	})
	if err == nil || !strings.Contains(err.Error(), "ticket") {
		t.Fatalf("expected defaultPayloadOpen ticket error, got %v", err)
	}
}

func TestUploadAndDownloadHandlerEdgePaths(t *testing.T) {
	t.Parallel()

	rr := httptest.NewRecorder()
	uploadHandler(rr, httptest.NewRequest(http.MethodPut, "/_document/uploads/", nil), nil)
	if rr.Code != http.StatusNotFound {
		t.Fatalf("bad upload path = %d", rr.Code)
	}

	rr = httptest.NewRecorder()
	uploadHandler(rr, httptest.NewRequest(http.MethodGet, documentUploadPrefix+"u1", nil), nil)
	if rr.Code != http.StatusMethodNotAllowed {
		t.Fatalf("upload method = %d", rr.Code)
	}

	rr = httptest.NewRecorder()
	uploadHandler(rr, httptest.NewRequest(http.MethodPut, documentUploadPrefix+"u1", bytes.NewReader(nil)), nil)
	if rr.Code != http.StatusNotImplemented {
		t.Fatalf("nil scope upload = %d", rr.Code)
	}

	rr = httptest.NewRecorder()
	bindingContentHandler(rr, httptest.NewRequest(http.MethodGet, "/_document/bindings/", nil), nil)
	if rr.Code != http.StatusNotFound {
		t.Fatalf("bad binding path = %d", rr.Code)
	}

	rr = httptest.NewRecorder()
	bindingContentHandler(rr, httptest.NewRequest(http.MethodPost, documentBindingContentPrefix+"b1/content", nil), nil)
	if rr.Code != http.StatusMethodNotAllowed {
		t.Fatalf("download method = %d", rr.Code)
	}

	rr = httptest.NewRecorder()
	bindingContentHandler(rr, httptest.NewRequest(http.MethodGet, documentBindingContentPrefix+"b1/content", nil), nil)
	if rr.Code != http.StatusNotImplemented {
		t.Fatalf("nil scope download = %d", rr.Code)
	}

	runtimeScope := newGatewayTestScope(t)
	runtimeScope.session = nil
	rr = httptest.NewRecorder()
	bindingContentHandler(rr, httptest.NewRequest(http.MethodGet, documentBindingContentPrefix+"b1/content", nil), runtimeScope)
	if rr.Code != http.StatusNotImplemented {
		t.Fatalf("no session download = %d", rr.Code)
	}
}

func TestChecksumSHA256Hex(t *testing.T) {
	t.Parallel()
	if got := checksumSHA256Hex([]byte("abc")); len(got) != 64 {
		t.Fatalf("checksum length = %d (%q)", len(got), got)
	}
}

type nilMetadataIdentity struct{}

func (nilMetadataIdentity) GetUserID() string                   { return "u1" }
func (nilMetadataIdentity) GetTokenID() string                  { return "t1" }
func (nilMetadataIdentity) GetMetadata() map[string]interface{} { return nil }
func (nilMetadataIdentity) IsValid() bool                       { return true }

func TestActiveCompanyIDNilMetadata(t *testing.T) {
	t.Parallel()
	if got := activeCompanyIDFromIdentity(nilMetadataIdentity{}); got != "" {
		t.Fatalf("nil metadata identity = %q", got)
	}
}

func TestResolveDownloadContentParsingEdges(t *testing.T) {
	cases := []struct {
		name    string
		result  map[string]any
		setup   func(*gatewayDocumentAttachmentFixture)
		wantErr string
		check   func(t *testing.T, got resolveDownloadContentResult)
	}{
		{
			name:    "missing result payload",
			setup:   func(f *gatewayDocumentAttachmentFixture) { f.resolveOmitResultBody = true },
			wantErr: "missing result payload",
		},
		{
			name:    "missing ticket",
			result:  map[string]any{"SizeBytes": int64(1)},
			wantErr: "missing PayloadReadTicket",
		},
		{
			name: "negative sizeBytes",
			result: map[string]any{
				"PayloadReadTicket": "ticket",
				"SizeBytes":         int64(-1),
			},
			wantErr: "invalid SizeBytes",
		},
		{
			name: "defaults mime disposition filename",
			result: map[string]any{
				"PayloadReadTicket":   "ticket",
				"SizeBytes":           int64(1),
				"MimeType":            "",
				"DownloadDisposition": "weird",
				"FileName":            "  ",
			},
			check: func(t *testing.T, got resolveDownloadContentResult) {
				t.Helper()
				if got.mimeType != "application/octet-stream" {
					t.Fatalf("mimeType = %q", got.mimeType)
				}
				if got.downloadDisposition != "attachment" {
					t.Fatalf("disposition = %q", got.downloadDisposition)
				}
				if got.fileName != "attachment-bnd_defaults" {
					t.Fatalf("fileName = %q", got.fileName)
				}
			},
		},
		{
			name: "inline with mime suffix filename",
			result: map[string]any{
				"PayloadReadTicket":   "ticket",
				"SizeBytes":           int64(2),
				"MimeType":            "image/png",
				"DownloadDisposition": "inline",
			},
			check: func(t *testing.T, got resolveDownloadContentResult) {
				t.Helper()
				if got.downloadDisposition != "inline" {
					t.Fatalf("disposition = %q", got.downloadDisposition)
				}
				if got.fileName != "attachment-bnd_defaults.png" {
					t.Fatalf("fileName = %q", got.fileName)
				}
			},
		},
	}

	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			docFixture := newGatewayDocumentAttachmentFixture()
			docFixture.resolveResult = tc.result
			if tc.setup != nil {
				tc.setup(docFixture)
			}
			dialer := newGatewayDocumentDialer(t, docFixture)
			ctx := grpcclient.ContextWithServiceDialer(context.Background(), dialer)

			got, err := resolveDownloadContent(ctx, "bnd_defaults")
			if tc.wantErr != "" {
				if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
					t.Fatalf("error = %v, want containing %q", err, tc.wantErr)
				}
				return
			}
			if err != nil {
				t.Fatalf("resolveDownloadContent: %v", err)
			}
			if tc.check != nil {
				tc.check(t, got)
			}
		})
	}
}

func TestAuthorizeAndCommitUploadParsingEdges(t *testing.T) {
	t.Run("authorize missing ticket", func(t *testing.T) {
		docFixture := newGatewayDocumentAttachmentFixture()
		docFixture.authorizeResult = map[string]any{"MaxUploadBytes": int64(10)}
		dialer := newGatewayDocumentDialer(t, docFixture)
		ctx := grpcclient.ContextWithServiceDialer(context.Background(), dialer)

		_, err := authorizeUploadPut(ctx, "up1", nil)
		if err == nil || !strings.Contains(err.Error(), "missing PayloadWriteTicket") {
			t.Fatalf("error = %v", err)
		}
	})

	t.Run("authorize default max bytes", func(t *testing.T) {
		docFixture := newGatewayDocumentAttachmentFixture()
		docFixture.authorizeResult = map[string]any{
			"PayloadWriteTicket": "ticket",
			"MaxUploadBytes":     int64(0),
		}
		dialer := newGatewayDocumentDialer(t, docFixture)
		ctx := grpcclient.ContextWithServiceDialer(context.Background(), dialer)

		got, err := authorizeUploadPut(ctx, "up1", map[string]any{"ContentType": "text/plain"})
		if err != nil {
			t.Fatalf("authorizeUploadPut: %v", err)
		}
		if got.maxUploadBytes != defaultMaxUploadBytes || got.payloadWriteTicket != "ticket" {
			t.Fatalf("authorize result = %#v", got)
		}
	})

	t.Run("commit success with content type", func(t *testing.T) {
		docFixture := newGatewayDocumentAttachmentFixture()
		dialer := newGatewayDocumentDialer(t, docFixture)
		ctx := grpcclient.ContextWithServiceDialer(context.Background(), dialer)

		err := commitUploadPut(ctx, "up1", payloadPutReceipt{
			payloadID:      "p1",
			sizeBytes:      1,
			checksumSHA256: "aa",
			contentType:    "text/plain",
		})
		if err != nil {
			t.Fatalf("commitUploadPut: %v", err)
		}
	})
}

func TestBindingContentHandlerNilOpenBody(t *testing.T) {
	runtimeScope := newGatewayTestScope(t)
	docFixture := newGatewayDocumentAttachmentFixture()
	docFixture.resolveResult = map[string]any{
		"PayloadReadTicket": "ticket",
		"SizeBytes":         int64(1),
		"MimeType":          "text/plain",
		"FileName":          "a.txt",
	}
	dialer := newGatewayDocumentDialer(t, docFixture)

	prev := payloadOpenFunc
	payloadOpenFunc = func(ctx context.Context, runtimeScope scope.Scope, req payloadOpenRequest) (payloadOpenResult, error) {
		return payloadOpenResult{body: nil, sizeBytes: 0}, nil
	}
	t.Cleanup(func() { payloadOpenFunc = prev })

	req := httptest.NewRequest(http.MethodGet, documentBindingContentPrefix+"b1/content", nil)
	ctx := auth.ContextWithIdentity(req.Context(), gatewayFakeIdentity{userID: "u1"})
	ctx = grpcclient.ContextWithServiceDialer(ctx, dialer)
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	bindingContentHandler(rr, req, runtimeScope)
	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d body=%s", rr.Code, rr.Body.String())
	}
}

func TestCallDocumentRPCMethodResponseMapError(t *testing.T) {
	prev := documentRPCResponseToMap
	documentRPCResponseToMapMu.Lock()
	documentRPCResponseToMap = func(protoreflect.Message) (map[string]any, error) {
		return nil, errors.New("map failed")
	}
	documentRPCResponseToMapMu.Unlock()
	t.Cleanup(func() {
		documentRPCResponseToMapMu.Lock()
		documentRPCResponseToMap = prev
		documentRPCResponseToMapMu.Unlock()
	})

	docFixture := newGatewayDocumentAttachmentFixture()
	dialer := newGatewayDocumentDialer(t, docFixture)
	ctx := grpcclient.ContextWithServiceDialer(context.Background(), dialer)

	_, err := callDocumentAttachmentBindingMethod(ctx, documentResolveDownloadContentMethod, map[string]any{
		"req": map[string]any{"AttachmentBindingId": "b1"},
	})
	if err == nil || !strings.Contains(err.Error(), "convert document rpc response") {
		t.Fatalf("error = %v", err)
	}
}

func TestBindingContentHandlerChinesePercentEncodedPath(t *testing.T) {
	runtimeScope := newGatewayTestScope(t)
	docFixture := newGatewayDocumentAttachmentFixture()
	docFixture.resolveResult = map[string]any{
		"PayloadReadTicket": "ticket",
		"SizeBytes":         int64(3),
		"MimeType":          "image/png",
		"FileName":          "截屏2026-09-30 13.45.31 (2).png",
	}
	dialer := newGatewayDocumentDialer(t, docFixture)

	prev := payloadOpenFunc
	payloadOpenFunc = func(ctx context.Context, runtimeScope scope.Scope, req payloadOpenRequest) (payloadOpenResult, error) {
		return payloadOpenResult{body: io.NopCloser(strings.NewReader("PNG")), sizeBytes: 3}, nil
	}
	t.Cleanup(func() { payloadOpenFunc = prev })

	bindingID := "绑定-%E7%99%BE"
	req := httptest.NewRequest(http.MethodGet, documentBindingContentPrefix+bindingID+"/content", nil)
	ctx := auth.ContextWithIdentity(req.Context(), gatewayFakeIdentity{userID: "u1"})
	ctx = grpcclient.ContextWithServiceDialer(ctx, dialer)
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	bindingContentHandler(rr, req, runtimeScope)
	if rr.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rr.Code, rr.Body.String())
	}
	disposition := rr.Header().Get("Content-Disposition")
	if !strings.Contains(disposition, "filename*=") {
		t.Fatalf("expected RFC 5987 filename* for Chinese name, got %q", disposition)
	}
}

func TestUploadHandlerReadBodyError(t *testing.T) {
	runtimeScope := newGatewayTestScope(t)
	docFixture := newGatewayDocumentAttachmentFixture()
	docFixture.authorizeResult = map[string]any{
		"MaxUploadBytes":     int64(16),
		"PayloadWriteTicket": "ticket",
	}
	dialer := newGatewayDocumentDialer(t, docFixture)

	req := httptest.NewRequest(http.MethodPut, documentUploadPrefix+"u1", bodyErrReader{})
	ctx := auth.ContextWithIdentity(req.Context(), gatewayFakeIdentity{userID: "u1"})
	ctx = grpcclient.ContextWithServiceDialer(ctx, dialer)
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	uploadHandler(rr, req, runtimeScope)
	if rr.Code != http.StatusBadRequest {
		t.Fatalf("status = %d body=%s", rr.Code, rr.Body.String())
	}
}

var _ io.Reader = bodyErrReader{}
