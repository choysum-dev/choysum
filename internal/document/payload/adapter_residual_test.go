// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package payload

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
	pkgstorage "github.com/choysum-dev/choysum/pkg/storage"
	"gorm.io/gorm"
)

func newPayloadTestScopeEmptyDocumentConfig(t *testing.T, db *gorm.DB) *payloadTestScope {
	t.Helper()
	return &payloadTestScope{
		ctx:     context.Background(),
		session: &scope.Session{DB: db},
		cfg:     &config.Config{},
	}
}

func newPayloadTestScopeNilSession(t *testing.T) *payloadTestScope {
	t.Helper()
	return &payloadTestScope{
		ctx: context.Background(),
		cfg: &config.Config{Document: config.NewDefaultDocumentConfig()},
	}
}

func TestDeleteStoredContentPackageHelper(t *testing.T) {
	db := newPayloadTestDB(t)
	runtimeScope := newPayloadTestScope(t, "db", db)

	receipt, err := NewAdapter(runtimeScope, Options{}).Put(context.Background(), PutRequest{
		UploadID:           "up_pkg_delete_001",
		PayloadWriteTicket: `{"uploadId":"up_pkg_delete_001","companyId":"cmp-001","activeCompanyId":"cmp-001","userId":"usr-001","status":"prepared"}`,
		Body:               []byte("pkg-delete"),
	})
	if err != nil {
		t.Fatalf("Put() error = %v", err)
	}

	storedContentID := strings.TrimPrefix(receipt.PayloadID, "sc:")
	err = DeleteStoredContent(context.Background(), runtimeScope, storedContentID, Options{})
	if err != nil {
		t.Fatalf("DeleteStoredContent() error = %v", err)
	}

	var row struct {
		Status string `gorm:"column:status"`
	}
	err = db.Table(documentStoredContentTable).Select("status").Where("id = ?", storedContentID).Take(&row).Error
	if err != nil {
		t.Fatalf("query row: %v", err)
	}
	if row.Status != "deleted" {
		t.Fatalf("status = %q, want deleted", row.Status)
	}
}

func TestParsePayloadWriteTicketRejects(t *testing.T) {
	cases := []struct {
		name   string
		raw    string
		contains string
	}{
		{"empty", "", "payload write ticket is required"},
		{"bad_json", "{", "parse payload write ticket"},
		{"missing_upload_id", `{"companyId":"cmp-001"}`, "missing uploadId"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := parsePayloadWriteTicket(tc.raw)
			if err == nil || !strings.Contains(err.Error(), tc.contains) {
				t.Fatalf("error = %v, want %q", err, tc.contains)
			}
			code, ok := CodeOf(err)
			if !ok || code != CodeInvalidArgument {
				t.Fatalf("code = %q ok=%v, want invalid_argument", code, ok)
			}
		})
	}
}

func TestParsePayloadReadTicketRejects(t *testing.T) {
	cases := []struct {
		name     string
		raw      string
		contains string
	}{
		{"empty", "", "payload read ticket is required"},
		{"bad_json", "not-json", "parse payload read ticket"},
		{"missing_stored_content_id", `{"attachmentBindingId":"bnd-001"}`, "missing storedContentId"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := parsePayloadReadTicket(tc.raw)
			if err == nil || !strings.Contains(err.Error(), tc.contains) {
				t.Fatalf("error = %v, want %q", err, tc.contains)
			}
		})
	}
}

func TestAdapterPutRejectsEmptyUploadID(t *testing.T) {
	runtimeScope := newPayloadTestScope(t, "db", newPayloadTestDB(t))
	adapter := NewAdapter(runtimeScope, Options{})

	_, err := adapter.Put(context.Background(), PutRequest{
		UploadID:           "  ",
		PayloadWriteTicket: `{"uploadId":"up-001","companyId":"cmp-001"}`,
		Body:               []byte("x"),
	})
	code, ok := CodeOf(err)
	if err == nil || !ok || code != CodeInvalidArgument {
		t.Fatalf("error = %v, code=%q", err, code)
	}
}

func TestAdapterPutRejectsMissingCompany(t *testing.T) {
	runtimeScope := newPayloadTestScope(t, "db", newPayloadTestDB(t))
	adapter := NewAdapter(runtimeScope, Options{})

	_, err := adapter.Put(context.Background(), PutRequest{
		UploadID:           "up-no-company",
		PayloadWriteTicket: `{"uploadId":"up-no-company","userId":"usr-001"}`,
		Body:               []byte("x"),
	})
	code, ok := CodeOf(err)
	if err == nil || !ok || code != CodeFailedPrecondition {
		t.Fatalf("error = %v, code=%q, want failed_precondition", err, code)
	}
}

func TestAdapterOpenNotFoundAndInactive(t *testing.T) {
	db := newPayloadTestDB(t)
	runtimeScope := newPayloadTestScope(t, "db", db)
	adapter := NewAdapter(runtimeScope, Options{})

	_, err := adapter.Open(context.Background(), OpenRequest{
		BindingID:         "bnd-missing",
		PayloadReadTicket: `{"attachmentBindingId":"bnd-missing","storedContentId":"does-not-exist"}`,
	})
	code, ok := CodeOf(err)
	if err == nil || !ok || code != CodeNotFound {
		t.Fatalf("open missing err = %v, code=%q", err, code)
	}

	now := time.Now().UTC()
	inactiveID := "stored-inactive-001"
	err = db.Exec(
		`INSERT INTO document_stored_content (id, provider, blob_data, status, company_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		inactiveID, "db", []byte("inactive"), "deleted", "cmp-001", now, now,
	).Error
	if err != nil {
		t.Fatalf("insert inactive row: %v", err)
	}

	_, err = adapter.Open(context.Background(), OpenRequest{
		BindingID: "bnd-inactive",
		// Matching company isolates inactive-status NotFound from company scoping.
		PayloadReadTicket: fmt.Sprintf(`{"attachmentBindingId":"bnd-inactive","storedContentId":"%s","companyId":"cmp-001","activeCompanyId":"cmp-001"}`, inactiveID),
	})
	code, ok = CodeOf(err)
	if err == nil || !ok || code != CodeNotFound || !strings.Contains(err.Error(), "active stored content not found") {
		t.Fatalf("open inactive err = %v, code=%q", err, code)
	}
}

func TestAdapterOpenRejectsEmptyBindingID(t *testing.T) {
	runtimeScope := newPayloadTestScope(t, "db", newPayloadTestDB(t))
	adapter := NewAdapter(runtimeScope, Options{})

	_, err := adapter.Open(context.Background(), OpenRequest{
		BindingID:         " ",
		PayloadReadTicket: `{"storedContentId":"sc_001"}`,
	})
	code, ok := CodeOf(err)
	if err == nil || !ok || code != CodeInvalidArgument {
		t.Fatalf("error = %v, code=%q", err, code)
	}
}

func TestAdapterDeleteIdempotentWhenAlreadyDeleted(t *testing.T) {
	db := newPayloadTestDB(t)
	runtimeScope := newPayloadTestScope(t, "db", db)
	adapter := NewAdapter(runtimeScope, Options{})

	receipt, err := adapter.Put(context.Background(), PutRequest{
		UploadID:           "up_idempotent_delete",
		PayloadWriteTicket: `{"uploadId":"up_idempotent_delete","companyId":"cmp-001","activeCompanyId":"cmp-001","userId":"usr-001","status":"prepared"}`,
		Body:               []byte("idem"),
	})
	if err != nil {
		t.Fatalf("Put() error = %v", err)
	}

	storedContentID := strings.TrimPrefix(receipt.PayloadID, "sc:")
	ticket := fmt.Sprintf(`{"attachmentBindingId":"bnd-idem","storedContentId":"%s"}`, storedContentID)

	err = adapter.Delete(context.Background(), DeleteRequest{BindingID: "bnd-idem", PayloadReadTicket: ticket})
	if err != nil {
		t.Fatalf("first Delete() error = %v", err)
	}

	err = adapter.Delete(context.Background(), DeleteRequest{BindingID: "bnd-idem", PayloadReadTicket: ticket})
	if err != nil {
		t.Fatalf("second Delete() error = %v, want idempotent success", err)
	}
}

func TestAdapterDeleteNotFoundWhenRowRemoved(t *testing.T) {
	db := newPayloadTestDB(t)
	runtimeScope := newPayloadTestScope(t, "db", db)
	adapter := NewAdapter(runtimeScope, Options{})

	receipt, err := adapter.Put(context.Background(), PutRequest{
		UploadID:           "up_delete_gone",
		PayloadWriteTicket: `{"uploadId":"up_delete_gone","companyId":"cmp-001","activeCompanyId":"cmp-001","userId":"usr-001","status":"prepared"}`,
		Body:               []byte("gone"),
	})
	if err != nil {
		t.Fatalf("Put() error = %v", err)
	}

	storedContentID := strings.TrimPrefix(receipt.PayloadID, "sc:")
	err = db.Exec(`DELETE FROM document_stored_content WHERE id = ?`, storedContentID).Error
	if err != nil {
		t.Fatalf("hard delete row: %v", err)
	}

	err = adapter.Delete(context.Background(), DeleteRequest{
		BindingID:         "bnd-gone",
		PayloadReadTicket: fmt.Sprintf(`{"attachmentBindingId":"bnd-gone","storedContentId":"%s"}`, storedContentID),
	})
	code, ok := CodeOf(err)
	if err == nil || !ok || code != CodeNotFound {
		t.Fatalf("Delete() err = %v, code=%q, want not_found", err, code)
	}
}

func TestAdapterPromoteAdditionalRejects(t *testing.T) {
	runtimeScope := newPayloadTestScope(t, "db", newPayloadTestDB(t))
	adapter := NewAdapter(runtimeScope, Options{})

	cases := []struct {
		payloadID string
		contains  string
	}{
		{"", "payload id is required"},
		{"   ", "payload id is required"},
		{"sc:", "stored content payload id is invalid"},
		{"data:text/plain,hello", "opaque handle"},
		{"DATA:application/octet-stream;base64,AA==", "opaque handle"},
		{"ftp://example/object", "format is unsupported"},
	}

	for _, tc := range cases {
		t.Run(tc.payloadID, func(t *testing.T) {
			_, err := adapter.Promote(context.Background(), PromoteRequest{PayloadID: tc.payloadID})
			code, ok := CodeOf(err)
			if err == nil || !ok || code != CodeInvalidArgument {
				t.Fatalf("Promote(%q) err = %v, code=%q", tc.payloadID, err, code)
			}
			if tc.contains != "" && !strings.Contains(err.Error(), tc.contains) {
				t.Fatalf("Promote(%q) err = %v, want %q", tc.payloadID, err, tc.contains)
			}
		})
	}
}

func TestAdapterStubDriverFailuresReturnInternal(t *testing.T) {
	db := newPayloadTestDB(t)
	runtimeScope := newPayloadTestScope(t, "file", db)
	driverErr := errors.New("driver boom")

	factory := stubStoredContentDriverFactory{newDriverFunc: func(provider string, att *config.AttachmentConfig) (pkgstorage.StoredContentDriver, error) {
		return stubStoredContentDriver{
			providerName: "file",
			putFunc: func(ctx context.Context, input pkgstorage.PutPayloadInput) (pkgstorage.PayloadMutation, error) {
				return pkgstorage.PayloadMutation{}, driverErr
			},
			openFunc: func(ctx context.Context, record pkgstorage.StoredContentRecord) ([]byte, error) {
				return nil, driverErr
			},
			deleteFunc: func(ctx context.Context, record pkgstorage.StoredContentRecord) error {
				return driverErr
			},
		}, nil
	}}

	adapter := NewAdapter(runtimeScope, Options{DriverFactory: factory})

	_, err := adapter.Put(context.Background(), PutRequest{
		UploadID:           "up_driver_fail",
		PayloadWriteTicket: `{"uploadId":"up_driver_fail","companyId":"cmp-001","activeCompanyId":"cmp-001","userId":"usr-001","status":"prepared"}`,
		Body:               []byte("fail"),
	})
	code, ok := CodeOf(err)
	if err == nil || !ok || code != CodeInternal {
		t.Fatalf("Put driver fail err = %v, code=%q", err, code)
	}

	now := time.Now().UTC()
	activeID := "stored-driver-open-fail"
	err = db.Exec(
		`INSERT INTO document_stored_content (id, provider, locator_json, status, company_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		activeID, "file", `{"path":"x"}`, "active", "cmp-001", now, now,
	).Error
	if err != nil {
		t.Fatalf("insert active row: %v", err)
	}

	_, err = adapter.Open(context.Background(), OpenRequest{
		BindingID:         "bnd-driver-fail",
		PayloadReadTicket: fmt.Sprintf(`{"attachmentBindingId":"bnd-driver-fail","storedContentId":"%s"}`, activeID),
	})
	code, ok = CodeOf(err)
	if err == nil || !ok || code != CodeInternal {
		t.Fatalf("Open driver fail err = %v, code=%q", err, code)
	}

	err = adapter.Delete(context.Background(), DeleteRequest{
		BindingID:         "bnd-driver-fail",
		PayloadReadTicket: fmt.Sprintf(`{"attachmentBindingId":"bnd-driver-fail","storedContentId":"%s"}`, activeID),
	})
	code, ok = CodeOf(err)
	if err == nil || !ok || code != CodeInternal {
		t.Fatalf("Delete driver fail err = %v, code=%q", err, code)
	}
}

func TestAdapterPutWithoutDatabaseSession(t *testing.T) {
	adapter := NewAdapter(newPayloadTestScopeNilSession(t), Options{})

	_, err := adapter.Put(context.Background(), PutRequest{
		UploadID:           "up-no-db",
		PayloadWriteTicket: `{"uploadId":"up-no-db","companyId":"cmp-001","activeCompanyId":"cmp-001","userId":"usr-001","status":"prepared"}`,
		Body:               []byte("x"),
	})
	code, ok := CodeOf(err)
	if err == nil || !ok || code != CodeInternal || !strings.Contains(err.Error(), "document database session is required") {
		t.Fatalf("Put() err = %v, code=%q", err, code)
	}
}

func TestAdapterUsesDBBackendWhenDocumentAttachmentMissing(t *testing.T) {
	db := newPayloadTestDB(t)
	runtimeScope := newPayloadTestScopeEmptyDocumentConfig(t, db)
	adapter := NewAdapter(runtimeScope, Options{})

	receipt, err := adapter.Put(context.Background(), PutRequest{
		UploadID:           "up-no-att-opts",
		PayloadWriteTicket: `{"uploadId":"up-no-att-opts","companyId":"cmp-001","activeCompanyId":"cmp-001","userId":"usr-001","status":"prepared"}`,
		Body:               []byte("fallback-db"),
	})
	if err != nil {
		t.Fatalf("Put() error = %v", err)
	}

	storedContentID := strings.TrimPrefix(receipt.PayloadID, "sc:")
	var provider string
	err = db.Table(documentStoredContentTable).Select("provider").Where("id = ?", storedContentID).Take(&provider).Error
	if err != nil {
		t.Fatalf("query provider: %v", err)
	}
	if provider != "db" {
		t.Fatalf("provider = %q, want db", provider)
	}
}

func TestAdapterNewDriverFactoryUnavailable(t *testing.T) {
	db := newPayloadTestDB(t)
	runtimeScope := newPayloadTestScope(t, "db", db)
	// newAdapter replaces a nil Options.DriverFactory with the default factory,
	// so the unavailable branch is only reachable via an explicit nil assign.
	adapter := newAdapter(runtimeScope, Options{})
	adapter.driverFactory = nil

	now := time.Now().UTC()
	rowID := "stored-nil-factory"
	err := db.Exec(
		`INSERT INTO document_stored_content (id, provider, blob_data, status, company_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		rowID, "db", []byte("x"), "active", "cmp-001", now, now,
	).Error
	if err != nil {
		t.Fatalf("insert row: %v", err)
	}

	_, err = adapter.Open(context.Background(), OpenRequest{
		BindingID:         "bnd-nil-factory",
		PayloadReadTicket: fmt.Sprintf(`{"attachmentBindingId":"bnd-nil-factory","storedContentId":"%s"}`, rowID),
	})
	code, ok := CodeOf(err)
	if err == nil || !ok || code != CodeInternal {
		t.Fatalf("Open() err = %v, code=%q", err, code)
	}
}