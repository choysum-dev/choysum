// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package gateway

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth"
	grpcclient "github.com/choysum-dev/choysum/pkg/grpc/client"
	"github.com/choysum-dev/choysum/pkg/scope"
	"google.golang.org/grpc/codes"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestAuthorizeUploadPut_MissingResultPayload(t *testing.T) {
	t.Parallel()

	docFixture := newGatewayDocumentAttachmentFixture()
	docFixture.omitAuthorizeResult = true
	dialer := newGatewayDocumentDialer(t, docFixture)
	ctx := grpcclient.ContextWithServiceDialer(context.Background(), dialer)

	_, err := authorizeUploadPut(ctx, "up-missing-result", nil)
	if err == nil || !strings.Contains(err.Error(), "missing result payload") {
		t.Fatalf("error = %v, want missing result payload", err)
	}
}

func TestCommitUploadPut_MissingResultPayload(t *testing.T) {
	t.Parallel()

	docFixture := newGatewayDocumentAttachmentFixture()
	docFixture.omitCommitResult = true
	dialer := newGatewayDocumentDialer(t, docFixture)
	ctx := grpcclient.ContextWithServiceDialer(context.Background(), dialer)

	err := commitUploadPut(ctx, "up-missing-commit", payloadPutReceipt{
		payloadID:      "p1",
		sizeBytes:      1,
		checksumSHA256: "aa",
	})
	if err == nil || !strings.Contains(err.Error(), "missing result payload") {
		t.Fatalf("error = %v, want missing result payload", err)
	}
}

func TestCommitUploadPut_UnexpectedStatus(t *testing.T) {
	t.Parallel()

	docFixture := newGatewayDocumentAttachmentFixture()
	docFixture.commitResult = map[string]any{
		"AttachmentUploadSessionStatus": "finalized",
	}
	dialer := newGatewayDocumentDialer(t, docFixture)
	ctx := grpcclient.ContextWithServiceDialer(context.Background(), dialer)

	err := commitUploadPut(ctx, "up-bad-status", payloadPutReceipt{
		payloadID:      "p1",
		sizeBytes:      1,
		checksumSHA256: "aa",
	})
	if err == nil || !strings.Contains(err.Error(), "want uploaded") {
		t.Fatalf("error = %v, want unexpected commit status", err)
	}
}

func TestUploadHandler_AuthorizeRPCError(t *testing.T) {
	t.Parallel()

	runtimeScope := newGatewayTestScope(t)
	docFixture := newGatewayDocumentAttachmentFixture()
	docFixture.authorizeErr = newGatewayDocumentStatusError(
		codes.PermissionDenied,
		"PERMISSION_DENIED",
		"not allowed",
		map[string]string{"uploadId": "up-auth-deny"},
	)
	dialer := newGatewayDocumentDialer(t, docFixture)

	req := httptest.NewRequest(http.MethodPut, documentUploadPrefix+"up-auth-deny", bytes.NewReader([]byte("x")))
	ctx := auth.ContextWithIdentity(req.Context(), gatewayFakeIdentity{userID: "u1"})
	ctx = grpcclient.ContextWithServiceDialer(ctx, dialer)
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	uploadHandler(rr, req, runtimeScope)
	if rr.Code != http.StatusForbidden {
		t.Fatalf("status = %d body=%s", rr.Code, rr.Body.String())
	}
}

func TestUploadHandler_BodyTooLarge(t *testing.T) {
	t.Parallel()

	runtimeScope := newGatewayTestScope(t)
	docFixture := newGatewayDocumentAttachmentFixture()
	docFixture.authorizeResult = map[string]any{
		"MaxUploadBytes":     int64(4),
		"PayloadWriteTicket": "ticket-too-large",
	}
	dialer := newGatewayDocumentDialer(t, docFixture)

	req := httptest.NewRequest(http.MethodPut, documentUploadPrefix+"up-too-large", bytes.NewReader([]byte("12345")))
	ctx := auth.ContextWithIdentity(req.Context(), gatewayFakeIdentity{userID: "u1"})
	ctx = grpcclient.ContextWithServiceDialer(ctx, dialer)
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	uploadHandler(rr, req, runtimeScope)
	if rr.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("status = %d body=%s", rr.Code, rr.Body.String())
	}
	if !strings.Contains(rr.Body.String(), "UPLOAD_TOO_LARGE") {
		t.Fatalf("body = %s, want UPLOAD_TOO_LARGE", rr.Body.String())
	}
}

func TestUploadHandler_NormalizeReceiptFailure(t *testing.T) {

	runtimeScope := newGatewayTestScope(t)
	docFixture := newGatewayDocumentAttachmentFixture()
	docFixture.authorizeResult = map[string]any{
		"MaxUploadBytes":     int64(1024),
		"PayloadWriteTicket": "ticket-bad-receipt",
	}
	dialer := newGatewayDocumentDialer(t, docFixture)

	prev := payloadPutFunc
	payloadPutFunc = func(ctx context.Context, runtimeScope scope.Scope, req payloadPutRequest) (payloadPutReceipt, error) {
		return payloadPutReceipt{}, nil
	}
	t.Cleanup(func() { payloadPutFunc = prev })

	req := httptest.NewRequest(http.MethodPut, documentUploadPrefix+"up-bad-receipt", bytes.NewReader([]byte("body")))
	ctx := auth.ContextWithIdentity(req.Context(), gatewayFakeIdentity{userID: "u1"})
	ctx = grpcclient.ContextWithServiceDialer(ctx, dialer)
	req = req.WithContext(ctx)

	rr := httptest.NewRecorder()
	uploadHandler(rr, req, runtimeScope)
	if rr.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d body=%s", rr.Code, rr.Body.String())
	}
}

func TestCallDocumentRPCMethod_DescriptorAndDialErrors(t *testing.T) {
	t.Parallel()

	_, err := callDocumentRPCMethod(context.Background(), documentAttachmentContentServiceName, "DefinitelyMissingMethod", nil)
	if err == nil || !strings.Contains(err.Error(), "load document rpc method descriptor") {
		t.Fatalf("descriptor error = %v", err)
	}

	registerGatewayDocumentProtoForTests()
	_, err = callDocumentRPCMethod(context.Background(), documentAttachmentContentServiceName, documentAuthorizeUploadPutMethod, map[string]any{
		"req": 123,
	})
	if err == nil || !strings.Contains(err.Error(), "convert document rpc request") {
		t.Fatalf("convert error = %v", err)
	}

	_, err = callDocumentRPCMethod(context.Background(), documentAttachmentContentServiceName, documentAuthorizeUploadPutMethod, map[string]any{
		"req": map[string]any{"UploadId": "up1"},
	})
	if err == nil {
		t.Fatal("expected dial failure without service dialer")
	}
}

func TestDefaultPayloadPutAndOpen_SuccessRoundTrip(t *testing.T) {
	t.Parallel()

	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	if err := db.Exec(`
		CREATE TABLE document_stored_content (
			id TEXT PRIMARY KEY,
			provider TEXT,
			locator_json TEXT,
			blob_data BLOB,
			company_id TEXT,
			created_at DATETIME,
			updated_at DATETIME
		)
	`).Error; err != nil {
		t.Fatalf("create table: %v", err)
	}

	runtimeScope := newGatewayTestScopeWithBackend(t, "db")
	runtimeScope.session = &scope.Session{DB: db}

	body := []byte("wave-n1-payload")
	ticket := `{"uploadId":"up_n1_payload","companyId":"cmp-n1","activeCompanyId":"cmp-n1","userId":"usr-n1","status":"prepared"}`
	receipt, err := defaultPayloadPut(context.Background(), runtimeScope, payloadPutRequest{
		uploadID:           "up_n1_payload",
		payloadWriteTicket: ticket,
		contentType:        "text/plain",
		body:               body,
		checksumSHA256:     "deadbeef",
	})
	if err != nil {
		t.Fatalf("defaultPayloadPut: %v", err)
	}
	if !strings.HasPrefix(receipt.payloadID, "sc:") || receipt.sizeBytes != int64(len(body)) {
		t.Fatalf("receipt = %#v", receipt)
	}

	storedID := strings.TrimPrefix(receipt.payloadID, "sc:")
	opened, err := defaultPayloadOpen(context.Background(), runtimeScope, payloadOpenRequest{
		bindingID:         "bnd-n1",
		payloadReadTicket: fmt.Sprintf(`{"attachmentBindingId":"bnd-n1","storedContentId":"%s"}`, storedID),
	})
	if err != nil {
		t.Fatalf("defaultPayloadOpen: %v", err)
	}
	defer opened.body.Close()
	got, err := io.ReadAll(opened.body)
	if err != nil {
		t.Fatalf("read body: %v", err)
	}
	if !bytes.Equal(got, body) || opened.sizeBytes != int64(len(body)) {
		t.Fatalf("opened body=%q size=%d", got, opened.sizeBytes)
	}
}
