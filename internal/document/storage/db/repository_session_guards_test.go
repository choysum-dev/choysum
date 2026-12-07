// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package db

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	pkgstorage "github.com/choysum-dev/choysum/pkg/storage"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
)

func TestNewStoredContentRepositoryRejectsNilDB(t *testing.T) {
	t.Parallel()

	if repo := NewStoredContentRepository(RepositoryDeps{}); repo != nil {
		t.Fatalf("repository = %#v, want nil", repo)
	}
}

func TestStoredContentRepositoryRequiresSession(t *testing.T) {
	t.Parallel()

	ctx := context.Background()
	input := guardStoredContentInput("sc-nil", "db", "")

	var nilRepo *storedContentRepository
	if _, err := nilRepo.dbForContext(ctx); err == nil || !strings.Contains(err.Error(), "document database session is required") {
		t.Fatalf("nil receiver dbForContext = %v", err)
	}
	if err := nilRepo.Create(ctx, input); err == nil || !strings.Contains(err.Error(), "document database session is required") {
		t.Fatalf("nil receiver Create = %v", err)
	}
	if _, err := nilRepo.GetByID(ctx, "sc-nil"); err == nil || !strings.Contains(err.Error(), "document database session is required") {
		t.Fatalf("nil receiver GetByID = %v", err)
	}
	if _, err := nilRepo.MarkDeleted(ctx, "sc-nil", time.Now()); err == nil || !strings.Contains(err.Error(), "document database session is required") {
		t.Fatalf("nil receiver MarkDeleted = %v", err)
	}
	if _, err := nilRepo.Exists(ctx, "sc-nil"); err == nil || !strings.Contains(err.Error(), "document database session is required") {
		t.Fatalf("nil receiver Exists = %v", err)
	}

	empty := &storedContentRepository{}
	if _, err := empty.dbForContext(ctx); err == nil || !strings.Contains(err.Error(), "document database session is required") {
		t.Fatalf("nil db dbForContext = %v", err)
	}
}

func TestStoredContentRepositoryUsesBaseDBWhenContextIsNil(t *testing.T) {
	t.Parallel()

	database, _ := newGuardStoredContentDB(t)
	repo := NewStoredContentRepository(RepositoryDeps{DB: database})
	input := guardStoredContentInput("sc-nil-ctx", "db", "")
	if err := repo.Create(nil, input); err != nil {
		t.Fatalf("Create(nil ctx) = %v", err)
	}

	record, err := repo.GetByID(nil, "sc-nil-ctx")
	if err != nil {
		t.Fatalf("GetByID(nil ctx) = %v", err)
	}
	if record.ID != "sc-nil-ctx" || record.Provider != "db" || record.CompanyID != "cmp-guard" {
		t.Fatalf("record = %#v", record)
	}
}

func TestStoredContentRepositoryNormalizesBlankProviderAndRejectsLocatorJSON(t *testing.T) {
	t.Parallel()

	database, _ := newGuardStoredContentDB(t)
	repo := NewStoredContentRepository(RepositoryDeps{DB: database})
	ctx := context.Background()

	if err := repo.Create(ctx, guardStoredContentInput("sc-blank-provider", "   ", "")); err != nil {
		t.Fatalf("Create(blank provider) = %v", err)
	}
	record, err := repo.GetByID(ctx, "sc-blank-provider")
	if err != nil {
		t.Fatalf("GetByID(blank provider) = %v", err)
	}
	if record.Provider != "db" {
		t.Fatalf("provider = %q, want db", record.Provider)
	}

	err = repo.Create(ctx, guardStoredContentInput("sc-bad-json", "file", "{"))
	if err == nil || !strings.Contains(err.Error(), "must be valid json") {
		t.Fatalf("Create(invalid json) = %v", err)
	}

	err = repo.Create(ctx, guardStoredContentInput("sc-s3-array", "s3", "[]"))
	if err == nil || !strings.Contains(err.Error(), "parse s3 locator json") {
		t.Fatalf("Create(s3 array) = %v", err)
	}
}

func TestStoredContentRepositoryGetByIDReportsMissingAndBadLocator(t *testing.T) {
	t.Parallel()

	database, _ := newGuardStoredContentDB(t)
	repo := NewStoredContentRepository(RepositoryDeps{DB: database})
	ctx := context.Background()

	_, err := repo.GetByID(ctx, "missing-row")
	if err == nil || !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("GetByID(missing) = %v", err)
	}

	err = database.Exec(
		`INSERT INTO document_stored_content (id, provider, locator_json, status, company_id) VALUES (?, ?, ?, ?, ?)`,
		"sc-bad-stored-locator", "s3", "[]", "active", "cmp-guard",
	).Error
	if err != nil {
		t.Fatalf("insert bad locator: %v", err)
	}
	_, err = repo.GetByID(ctx, "sc-bad-stored-locator")
	if err == nil || !strings.Contains(err.Error(), "parse s3 locator json") {
		t.Fatalf("GetByID(bad locator) = %v", err)
	}
}

func TestStoredContentRepositoryClosedDBErrors(t *testing.T) {
	t.Parallel()

	database, closeDB := newGuardStoredContentDB(t)
	repo := NewStoredContentRepository(RepositoryDeps{DB: database})
	closeDB()

	ctx := context.Background()
	now := time.Now().UTC()
	if _, err := repo.MarkDeleted(ctx, "sc-closed", now); err == nil || !strings.Contains(err.Error(), "closed") {
		t.Fatalf("MarkDeleted(closed) = %v", err)
	}
	if _, err := repo.Exists(ctx, "sc-closed"); err == nil || !strings.Contains(err.Error(), "closed") {
		t.Fatalf("Exists(closed) = %v", err)
	}
}

func newGuardStoredContentDB(t *testing.T) (*gorm.DB, func()) {
	t.Helper()

	dsn := "file:" + strings.ReplaceAll(t.Name(), "/", "_") + "?mode=memory&cache=shared"
	database, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open sqlite: %v", err)
	}
	sqlDB, err := database.DB()
	if err != nil {
		t.Fatalf("sql DB: %v", err)
	}
	var once sync.Once
	closeDB := func() {
		once.Do(func() { _ = sqlDB.Close() })
	}
	t.Cleanup(closeDB)

	err = database.Exec(`
		CREATE TABLE document_stored_content (
			id TEXT PRIMARY KEY,
			provider TEXT,
			locator_json TEXT,
			blob_data BLOB,
			status TEXT,
			company_id TEXT,
			created_at DATETIME,
			updated_at DATETIME
		)
	`).Error
	if err != nil {
		t.Fatalf("create document_stored_content: %v", err)
	}
	return database, closeDB
}

func guardStoredContentInput(id, provider, locatorJSON string) pkgstorage.CreateStoredContentInput {
	now := time.Now().UTC().Truncate(time.Second)
	return pkgstorage.CreateStoredContentInput{
		ID:          id,
		Provider:    provider,
		LocatorJSON: locatorJSON,
		Status:      "active",
		CompanyID:   "cmp-guard",
		CreatedAt:   now,
		UpdatedAt:   now,
	}
}
