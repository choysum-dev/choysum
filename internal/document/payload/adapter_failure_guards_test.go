// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package payload

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	pkgstorage "github.com/choysum-dev/choysum/pkg/storage"
)

type guardStoredContentRepository struct {
	createErr error
	getRecord pkgstorage.StoredContentRecord
	getErr    error
	markRows  int64
	markErr   error
	exists    bool
	existsErr error
	created   int
}

func (r *guardStoredContentRepository) Create(context.Context, pkgstorage.CreateStoredContentInput) error {
	r.created++
	return r.createErr
}

func (r *guardStoredContentRepository) GetByID(context.Context, string) (pkgstorage.StoredContentRecord, error) {
	if r.getErr != nil {
		return pkgstorage.StoredContentRecord{}, r.getErr
	}
	return r.getRecord, nil
}

func (r *guardStoredContentRepository) MarkDeleted(context.Context, string, time.Time) (int64, error) {
	return r.markRows, r.markErr
}

func (r *guardStoredContentRepository) Exists(context.Context, string) (bool, error) {
	return r.exists, r.existsErr
}

func TestRepositoryForContextNilAdapterAndInjectedRepository(t *testing.T) {
	t.Parallel()

	var nilAdapter *adapter
	if got := nilAdapter.repositoryForContext(context.Background()); got != nil {
		t.Fatalf("nil adapter repository = %#v", got)
	}

	repo := &guardStoredContentRepository{}
	adapter := newAdapter(nil, Options{Repository: repo})
	if got := adapter.repositoryForContext(context.Background()); got != repo {
		t.Fatalf("injected repository = %#v, want the Options repository", got)
	}
}

func TestPutAndOpenRejectUnparseableTickets(t *testing.T) {
	t.Parallel()

	adapter := newAdapter(&payloadTestScope{}, Options{})
	_, err := adapter.Put(context.Background(), PutRequest{
		UploadID:           "up-bad-ticket",
		PayloadWriteTicket: "{",
		Body:               []byte("x"),
	})
	code, ok := CodeOf(err)
	if err == nil || !ok || code != CodeInvalidArgument || !strings.Contains(err.Error(), "parse payload write ticket") {
		t.Fatalf("Put() err = %v, code=%q", err, code)
	}

	_, err = adapter.Open(context.Background(), OpenRequest{
		BindingID:         "bnd-bad",
		PayloadReadTicket: "{",
	})
	code, ok = CodeOf(err)
	if err == nil || !ok || code != CodeInvalidArgument || !strings.Contains(err.Error(), "parse payload read ticket") {
		t.Fatalf("Open() err = %v, code=%q", err, code)
	}
}

func TestLoadStoredContentRequiresRepositoryAndID(t *testing.T) {
	t.Parallel()

	noSession := newAdapter(&payloadTestScope{}, Options{})
	_, err := noSession.loadStoredContentRecord(context.Background(), "sc-missing-session")
	code, ok := CodeOf(err)
	if err == nil || !ok || code != CodeInternal || !strings.Contains(err.Error(), "document database session is required") {
		t.Fatalf("missing session err = %v, code=%q", err, code)
	}

	withRepo := newAdapter(nil, Options{Repository: &guardStoredContentRepository{}})
	_, err = withRepo.loadStoredContentRecord(context.Background(), "  ")
	code, ok = CodeOf(err)
	if err == nil || !ok || code != CodeInvalidArgument || !strings.Contains(err.Error(), "stored content id is required") {
		t.Fatalf("blank id err = %v, code=%q", err, code)
	}

	queryErr := errors.New("stored content query failed")
	failing := newAdapter(nil, Options{Repository: &guardStoredContentRepository{getErr: queryErr}})
	_, err = failing.loadStoredContentRecord(context.Background(), "sc-query")
	code, ok = CodeOf(err)
	if err == nil || !ok || code != CodeInternal || !strings.Contains(err.Error(), "query stored content payload") || !errors.Is(err, queryErr) {
		t.Fatalf("query err = %v, code=%q", err, code)
	}
}

func TestDeleteStoredContentRecordGuards(t *testing.T) {
	t.Parallel()

	record := pkgstorage.StoredContentRecord{ID: "sc-guard", Provider: "file", Status: "active"}
	ctx := context.Background()

	t.Run("missing repository", func(t *testing.T) {
		err := (&adapter{}).deleteStoredContentRecord(ctx, record)
		code, ok := CodeOf(err)
		if err == nil || !ok || code != CodeInternal || !strings.Contains(err.Error(), "document database session is required") {
			t.Fatalf("err = %v, code=%q", err, code)
		}
	})

	t.Run("driver factory", func(t *testing.T) {
		driverErr := errors.New("driver factory unavailable")
		adapter := newAdapter(nil, Options{
			Repository: &guardStoredContentRepository{},
			DriverFactory: stubStoredContentDriverFactory{newDriverFunc: func(string, *config.AttachmentConfig) (pkgstorage.StoredContentDriver, error) {
				return nil, driverErr
			}},
		})
		err := adapter.deleteStoredContentRecord(ctx, record)
		code, ok := CodeOf(err)
		if err == nil || !ok || code != CodeInternal || !strings.Contains(err.Error(), "create file stored content driver") || !errors.Is(err, driverErr) {
			t.Fatalf("err = %v, code=%q", err, code)
		}
	})

	t.Run("mark deleted", func(t *testing.T) {
		markErr := errors.New("mark deleted failed")
		err := deleteGuardAdapter(&guardStoredContentRepository{markErr: markErr}).deleteStoredContentRecord(ctx, record)
		code, ok := CodeOf(err)
		if err == nil || !ok || code != CodeInternal || !strings.Contains(err.Error(), "mark stored content payload deleted") || !errors.Is(err, markErr) {
			t.Fatalf("err = %v, code=%q", err, code)
		}
	})

	t.Run("existence check", func(t *testing.T) {
		existsErr := errors.New("exists failed")
		err := deleteGuardAdapter(&guardStoredContentRepository{existsErr: existsErr}).deleteStoredContentRecord(ctx, record)
		code, ok := CodeOf(err)
		if err == nil || !ok || code != CodeInternal || !strings.Contains(err.Error(), "check stored content payload existence") || !errors.Is(err, existsErr) {
			t.Fatalf("err = %v, code=%q", err, code)
		}
	})

	t.Run("row already gone", func(t *testing.T) {
		err := deleteGuardAdapter(&guardStoredContentRepository{}).deleteStoredContentRecord(ctx, record)
		code, ok := CodeOf(err)
		if err == nil || !ok || code != CodeNotFound || !strings.Contains(err.Error(), "stored content payload not found") {
			t.Fatalf("err = %v, code=%q", err, code)
		}
	})

	t.Run("zero rows but row remains", func(t *testing.T) {
		err := deleteGuardAdapter(&guardStoredContentRepository{exists: true}).deleteStoredContentRecord(ctx, record)
		if err != nil {
			t.Fatalf("err = %v, want nil when the row still exists", err)
		}
	})

	t.Run("driver delete then one row marked", func(t *testing.T) {
		var deleted []string
		repo := &guardStoredContentRepository{markRows: 1}
		adapter := newAdapter(nil, Options{
			Repository: repo,
			DriverFactory: stubStoredContentDriverFactory{newDriverFunc: func(provider string, _ *config.AttachmentConfig) (pkgstorage.StoredContentDriver, error) {
				return stubStoredContentDriver{
					providerName: provider,
					deleteFunc: func(_ context.Context, got pkgstorage.StoredContentRecord) error {
						deleted = append(deleted, got.ID)
						return nil
					},
				}, nil
			}},
		})
		if err := adapter.deleteStoredContentRecord(ctx, record); err != nil {
			t.Fatalf("err = %v, want nil after driver delete and mark", err)
		}
		if len(deleted) != 1 || deleted[0] != record.ID {
			t.Fatalf("driver delete ids = %#v, want [%s]", deleted, record.ID)
		}
	})
}

func TestPutStoredContentDriverAndCreateErrors(t *testing.T) {
	t.Parallel()

	req := PutRequest{
		UploadID:           "up-guard",
		PayloadWriteTicket: `{"uploadId":"up-guard","companyId":"cmp-001","activeCompanyId":"cmp-001","userId":"usr-001","status":"prepared"}`,
		ContentType:        "text/plain",
		Body:               []byte("guard-body"),
	}

	driverErr := errors.New("put driver unavailable")
	driverAdapter := newAdapter(nil, Options{
		Repository: &guardStoredContentRepository{},
		DriverFactory: stubStoredContentDriverFactory{newDriverFunc: func(string, *config.AttachmentConfig) (pkgstorage.StoredContentDriver, error) {
			return nil, driverErr
		}},
	})
	_, err := driverAdapter.Put(context.Background(), req)
	code, ok := CodeOf(err)
	if err == nil || !ok || code != CodeInternal || !strings.Contains(err.Error(), "create db stored content driver") || !errors.Is(err, driverErr) {
		t.Fatalf("driver err = %v, code=%q", err, code)
	}

	createErr := errors.New("insert stored content failed")
	repo := &guardStoredContentRepository{createErr: createErr}
	createAdapter := newAdapter(nil, Options{
		Repository: repo,
		DriverFactory: stubStoredContentDriverFactory{newDriverFunc: func(string, *config.AttachmentConfig) (pkgstorage.StoredContentDriver, error) {
			return stubStoredContentDriver{providerName: "db"}, nil
		}},
	})
	_, err = createAdapter.Put(context.Background(), req)
	code, ok = CodeOf(err)
	if err == nil || !ok || code != CodeInternal || !strings.Contains(err.Error(), "create stored content payload") || !errors.Is(err, createErr) {
		t.Fatalf("create err = %v, code=%q", err, code)
	}
	if repo.created != 1 {
		t.Fatalf("create calls = %d, want 1", repo.created)
	}
}

func TestNormalizeStoredContentProviderDefaultsBlankToDB(t *testing.T) {
	t.Parallel()

	if got := normalizeStoredContentProvider("  "); got != "db" {
		t.Fatalf("blank provider = %q, want db", got)
	}
	if got := normalizeStoredContentProvider(" S3 "); got != "s3" {
		t.Fatalf("padded provider = %q, want s3", got)
	}
}

func deleteGuardAdapter(repo *guardStoredContentRepository) *adapter {
	return newAdapter(nil, Options{
		Repository: repo,
		DriverFactory: stubStoredContentDriverFactory{newDriverFunc: func(provider string, _ *config.AttachmentConfig) (pkgstorage.StoredContentDriver, error) {
			return stubStoredContentDriver{providerName: provider}, nil
		}},
	})
}
