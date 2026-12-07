// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package s3

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
	pkgstorage "github.com/choysum-dev/choysum/pkg/storage"
)

func TestNewStoredContentDriverPropagatesClientErrors(t *testing.T) {
	t.Parallel()

	driver, err := NewStoredContentDriver(nil)
	if err == nil || driver != nil || !strings.Contains(err.Error(), "document.attachment.s3 config is required") {
		t.Fatalf("nil config driver=%v err=%v", driver, err)
	}

	_, _, err = newS3Client(&config.AttachmentConfig{S3: &config.AttachmentS3Config{
		Endpoint:  "ftp://127.0.0.1:9",
		Bucket:    "attachments",
		AccessKey: "ak",
		SecretKey: "sk",
	}})
	if err == nil || !strings.Contains(err.Error(), "create s3 client") {
		t.Fatalf("unsupported scheme = %v", err)
	}
}

func TestStoredContentDriverGetObjectRejectsInvalidBucket(t *testing.T) {
	t.Parallel()

	driver, err := NewStoredContentDriver(guardS3Attachment("127.0.0.1:1"))
	if err != nil {
		t.Fatalf("NewStoredContentDriver: %v", err)
	}
	_, err = driver.Open(context.Background(), pkgstorage.StoredContentRecord{
		LocatorJSON: `{"bucket":"ab","key":"object"}`,
	})
	if err == nil || !strings.Contains(err.Error(), "get s3 object") {
		t.Fatalf("Open(invalid bucket) = %v", err)
	}
}

func TestStoredContentDriverRoundTripAgainstFakeS3(t *testing.T) {
	t.Parallel()

	endpoint, objects := startGuardS3Server(t)
	driver, err := NewStoredContentDriver(guardS3Attachment(endpoint))
	if err != nil {
		t.Fatalf("NewStoredContentDriver: %v", err)
	}

	body := []byte("roundtrip-bytes")
	mutation, err := driver.Put(context.Background(), pkgstorage.PutPayloadInput{
		UploadID:       "up-round",
		ChecksumSHA256: "abc123def456",
		ContentType:    "text/plain",
		Body:           body,
	})
	if err != nil {
		t.Fatalf("Put() = %v", err)
	}
	if !strings.Contains(mutation.LocatorJSON, `"bucket":"attachments"`) || !strings.Contains(mutation.LocatorJSON, "staging/up-round/abc123def456") {
		t.Fatalf("locator = %s", mutation.LocatorJSON)
	}

	opened, err := driver.Open(context.Background(), pkgstorage.StoredContentRecord{LocatorJSON: mutation.LocatorJSON})
	if err != nil {
		t.Fatalf("Open() = %v", err)
	}
	if string(opened) != string(body) {
		t.Fatalf("Open() = %q, want %q", opened, body)
	}

	if err := driver.Delete(context.Background(), pkgstorage.StoredContentRecord{LocatorJSON: mutation.LocatorJSON}); err != nil {
		t.Fatalf("Delete() = %v", err)
	}
	if len(objects()) != 0 {
		t.Fatalf("objects after delete = %#v", objects())
	}
}

func guardS3Attachment(endpoint string) *config.AttachmentConfig {
	return &config.AttachmentConfig{S3: &config.AttachmentS3Config{
		Endpoint:  endpoint,
		Region:    "us-east-1",
		Bucket:    "attachments",
		AccessKey: "ak",
		SecretKey: "sk",
		UseTLS:    false,
	}}
}

func startGuardS3Server(t *testing.T) (string, func() map[string][]byte) {
	t.Helper()

	var mu sync.Mutex
	objects := map[string][]byte{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case http.MethodPut:
			payload, err := io.ReadAll(r.Body)
			if err != nil {
				http.Error(w, err.Error(), http.StatusBadRequest)
				return
			}
			if decoded, ok := decodeGuardAWSChunked(payload); ok {
				payload = decoded
			}
			mu.Lock()
			objects[r.URL.Path] = append([]byte(nil), payload...)
			mu.Unlock()
			w.Header().Set("ETag", `"guard-etag"`)
			w.WriteHeader(http.StatusOK)
		case http.MethodGet, http.MethodHead:
			mu.Lock()
			payload, ok := objects[r.URL.Path]
			mu.Unlock()
			if !ok {
				http.NotFound(w, r)
				return
			}
			w.Header().Set("ETag", `"guard-etag"`)
			w.Header().Set("Last-Modified", "Mon, 02 Jan 2006 15:04:05 GMT")
			w.Header().Set("Content-Type", "text/plain")
			w.Header().Set("Content-Length", strconv.Itoa(len(payload)))
			w.WriteHeader(http.StatusOK)
			if r.Method == http.MethodGet {
				_, _ = w.Write(payload)
			}
		case http.MethodDelete:
			mu.Lock()
			delete(objects, r.URL.Path)
			mu.Unlock()
			w.WriteHeader(http.StatusNoContent)
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	t.Cleanup(server.Close)

	snapshot := func() map[string][]byte {
		mu.Lock()
		defer mu.Unlock()
		copied := make(map[string][]byte, len(objects))
		for path, payload := range objects {
			copied[path] = append([]byte(nil), payload...)
		}
		return copied
	}
	return strings.TrimPrefix(server.URL, "http://"), snapshot
}

func decodeGuardAWSChunked(body []byte) ([]byte, bool) {
	if !bytes.Contains(body, []byte("chunk-signature=")) {
		return body, false
	}
	var decoded bytes.Buffer
	rest := body
	for len(rest) > 0 {
		lineEnd := bytes.Index(rest, []byte("\r\n"))
		if lineEnd < 0 {
			return nil, false
		}
		header := string(rest[:lineEnd])
		rest = rest[lineEnd+2:]
		sizeHex := header
		if sep := strings.Index(header, ";"); sep >= 0 {
			sizeHex = header[:sep]
		}
		size, err := strconv.ParseInt(strings.TrimSpace(sizeHex), 16, 64)
		if err != nil {
			return nil, false
		}
		if size == 0 {
			return decoded.Bytes(), true
		}
		if int64(len(rest)) < size {
			return nil, false
		}
		decoded.Write(rest[:size])
		rest = rest[size:]
		if bytes.HasPrefix(rest, []byte("\r\n")) {
			rest = rest[2:]
		}
	}
	return decoded.Bytes(), true
}
