// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package db_test

import (
	"bytes"
	"context"
	"testing"

	documentdb "github.com/choysum-dev/choysum/internal/document/storage/db"
	"github.com/choysum-dev/choysum/pkg/config"
	pkgstorage "github.com/choysum-dev/choysum/pkg/storage"
)

func TestStoredContentDriver_RoundTrip_I16(t *testing.T) {
	t.Parallel()

	driver, err := documentdb.NewStoredContentDriver(&config.AttachmentConfig{Backend: "db"})
	if err != nil {
		t.Fatalf("NewStoredContentDriver: %v", err)
	}
	if got := driver.Provider(); got != "db" {
		t.Fatalf("Provider = %q", got)
	}

	body := []byte("hello-db-payload")
	mut, err := driver.Put(context.Background(), pkgstorage.PutPayloadInput{
		UploadID:       "up-1",
		CompanyID:      "co-1",
		ContentType:    "text/plain",
		ChecksumSHA256: "abc",
		Body:           body,
	})
	if err != nil {
		t.Fatalf("Put: %v", err)
	}
	if !bytes.Equal(mut.BlobData, body) {
		t.Fatalf("Put blob = %q", mut.BlobData)
	}
	// Mutate input after Put to ensure the driver copied the slice.
	body[0] = 'H'
	if bytes.Equal(mut.BlobData, body) {
		t.Fatal("Put should copy body bytes")
	}

	opened, err := driver.Open(context.Background(), pkgstorage.StoredContentRecord{
		ID:       "sc-1",
		Provider: "db",
		BlobData: mut.BlobData,
	})
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	if !bytes.Equal(opened, mut.BlobData) {
		t.Fatalf("Open = %q", opened)
	}
	opened[0] = 'X'
	if bytes.Equal(opened, mut.BlobData) {
		t.Fatal("Open should copy blob bytes")
	}

	if err := driver.Delete(context.Background(), pkgstorage.StoredContentRecord{ID: "sc-1"}); err != nil {
		t.Fatalf("Delete: %v", err)
	}
}
