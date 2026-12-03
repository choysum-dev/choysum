// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package s3

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/choysum-dev/choysum/pkg/config"
	pkgstorage "github.com/choysum-dev/choysum/pkg/storage"
	"github.com/minio/minio-go/v7"
)

func TestBuildUploadStagingKey(t *testing.T) {
	if got := buildUploadStagingKey("", ""); got != "staging/upload" {
		t.Fatalf("empty = %q", got)
	}
	if got := buildUploadStagingKey(" up-1 ", ""); got != "staging/up-1" {
		t.Fatalf("no checksum = %q", got)
	}
	if got := buildUploadStagingKey("up", "ABCDEF1234567890"); got != "staging/up/abcdef123456" {
		t.Fatalf("truncated checksum = %q", got)
	}
	if got := buildUploadStagingKey("up", "abc"); got != "staging/up/abc" {
		t.Fatalf("short checksum = %q", got)
	}
}

func TestParseLocatorJSON(t *testing.T) {
	if _, err := parseLocatorJSON(""); err == nil || !strings.Contains(err.Error(), "required") {
		t.Fatalf("empty = %v", err)
	}
	if _, err := parseLocatorJSON("{"); err == nil || !strings.Contains(err.Error(), "parse") {
		t.Fatalf("bad json = %v", err)
	}
	if _, err := parseLocatorJSON(`{"bucket":"","key":"k"}`); err == nil || !strings.Contains(err.Error(), "bucket and key") {
		t.Fatalf("empty bucket = %v", err)
	}
	loc, err := parseLocatorJSON(` {"bucket":" b ","key":" k "} `)
	if err != nil || loc.Bucket != "b" || loc.Key != "k" {
		t.Fatalf("ok = %#v %v", loc, err)
	}
}

func TestNewS3ClientValidation(t *testing.T) {
	if _, _, err := newS3Client(nil); err == nil {
		t.Fatal("nil att")
	}
	if _, _, err := newS3Client(&config.AttachmentConfig{}); err == nil {
		t.Fatal("nil s3")
	}
	base := &config.AttachmentConfig{S3: &config.AttachmentS3Config{}}
	if _, _, err := newS3Client(base); err == nil || !strings.Contains(err.Error(), "endpoint") {
		t.Fatalf("endpoint = %v", err)
	}
	base.S3.Endpoint = "localhost:9000"
	if _, _, err := newS3Client(base); err == nil || !strings.Contains(err.Error(), "bucket") {
		t.Fatalf("bucket = %v", err)
	}
	base.S3.Bucket = "bucket"
	if _, _, err := newS3Client(base); err == nil || !strings.Contains(err.Error(), "access key and secret key are required") {
		t.Fatalf("missing credentials = %v", err)
	}
	base.S3.AccessKey = "ak"
	base.S3.SecretKey = "sk"
	base.S3.Region = "us-east-1"
	client, bucket, err := newS3Client(base)
	if err != nil || client == nil || bucket != "bucket" {
		t.Fatalf("client = %v bucket=%q err=%v", client != nil, bucket, err)
	}

	_, err = NewStoredContentDriver(base)
	if err != nil {
		t.Fatalf("NewStoredContentDriver: %v", err)
	}
}

func TestStoredContentDriverNilAndEmptyPaths(t *testing.T) {
	d := &storedContentDriver{}
	if d.Provider() != "s3" {
		t.Fatalf("provider = %q", d.Provider())
	}
	if _, err := d.Put(context.Background(), pkgstorage.PutPayloadInput{}); err == nil || !strings.Contains(err.Error(), "not initialized") {
		t.Fatalf("Put nil client = %v", err)
	}
	if _, err := d.Open(context.Background(), pkgstorage.StoredContentRecord{}); err == nil || !strings.Contains(err.Error(), "not initialized") {
		t.Fatalf("Open nil client = %v", err)
	}
	if err := d.Delete(context.Background(), pkgstorage.StoredContentRecord{}); err == nil || !strings.Contains(err.Error(), "not initialized") {
		t.Fatalf("Delete nil client = %v", err)
	}

	d.client = &minio.Client{}
	d.defaultBucket = "b"
	if err := d.putObject(context.Background(), "", "k", nil, ""); err == nil || !strings.Contains(err.Error(), "bucket and key") {
		t.Fatalf("put empty = %v", err)
	}
	if _, err := d.getObject(context.Background(), "b", " "); err == nil || !strings.Contains(err.Error(), "bucket and key") {
		t.Fatalf("get empty key = %v", err)
	}
	if err := d.removeObject(context.Background(), " ", "k"); err == nil || !strings.Contains(err.Error(), "bucket and key") {
		t.Fatalf("remove empty bucket = %v", err)
	}

	if _, err := d.Open(context.Background(), pkgstorage.StoredContentRecord{LocatorJSON: ""}); err == nil {
		t.Fatal("Open empty locator")
	}
	if err := d.Delete(context.Background(), pkgstorage.StoredContentRecord{LocatorJSON: `{}`}); err == nil {
		t.Fatal("Delete bad locator")
	}
}

func TestStoredContentDriverPutRejectsUninitializedAndReachesNetworkLayer(t *testing.T) {
	base := &config.AttachmentConfig{S3: &config.AttachmentS3Config{
		Endpoint:  "127.0.0.1:1",
		Bucket:    "attachments",
		AccessKey: "ak",
		SecretKey: "sk",
		UseTLS:    false,
	}}
	driver, err := NewStoredContentDriver(base)
	if err != nil {
		t.Fatalf("NewStoredContentDriver: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, err = driver.Put(ctx, pkgstorage.PutPayloadInput{
		UploadID:       "up-content-type",
		ChecksumSHA256: "abc123",
		ContentType:    "text/plain",
		Body:           []byte("payload-bytes"),
	})
	if err == nil {
		t.Fatal("Put() error = nil, want minio failure")
	}
	if !strings.Contains(err.Error(), "put s3 object") {
		t.Fatalf("Put() error = %v, want put s3 object prefix", err)
	}
}

func TestStoredContentDriverOpenAndDeleteReachNetworkLayer(t *testing.T) {
	base := &config.AttachmentConfig{S3: &config.AttachmentS3Config{
		Endpoint:  "127.0.0.1:1",
		Bucket:    "attachments",
		AccessKey: "ak",
		SecretKey: "sk",
		UseTLS:    false,
	}}
	driver, err := NewStoredContentDriver(base)
	if err != nil {
		t.Fatalf("NewStoredContentDriver: %v", err)
	}

	locator := `{"bucket":"attachments","key":"staging/up-net/abc"}`

	openCtx, openCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer openCancel()
	_, err = driver.Open(openCtx, pkgstorage.StoredContentRecord{LocatorJSON: locator})
	// MinIO may fail on GetObject or lazily on ReadAll depending on client behavior.
	if err == nil || (!strings.Contains(err.Error(), "get s3 object") && !strings.Contains(err.Error(), "read s3 object")) {
		t.Fatalf("Open() error = %v, want get/read s3 object failure", err)
	}

	deleteCtx, deleteCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer deleteCancel()
	err = driver.Delete(deleteCtx, pkgstorage.StoredContentRecord{LocatorJSON: locator})
	if err == nil || !strings.Contains(err.Error(), "remove s3 object") {
		t.Fatalf("Delete() error = %v, want remove s3 object", err)
	}
}

func TestStoredContentDriverPutWithoutContentType(t *testing.T) {
	base := &config.AttachmentConfig{S3: &config.AttachmentS3Config{
		Endpoint:  "127.0.0.1:1",
		Bucket:    "attachments",
		AccessKey: "ak",
		SecretKey: "sk",
		UseTLS:    false,
	}}
	driver, err := NewStoredContentDriver(base)
	if err != nil {
		t.Fatalf("NewStoredContentDriver: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	_, err = driver.Put(ctx, pkgstorage.PutPayloadInput{
		UploadID:       "up-no-content-type",
		ChecksumSHA256: "abc123",
		Body:           []byte("bytes"),
	})
	if err == nil || !strings.Contains(err.Error(), "put s3 object") {
		t.Fatalf("Put() error = %v, want put s3 object failure", err)
	}
}

func TestParseLocatorJSONRejectsMissingKey(t *testing.T) {
	if _, err := parseLocatorJSON(`{"bucket":"b"}`); err == nil || !strings.Contains(err.Error(), "bucket and key") {
		t.Fatalf("missing key = %v", err)
	}
}
