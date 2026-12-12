// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package s3

import (
	"context"
	"errors"
	"strings"
	"testing"

	pkgstorage "github.com/choysum-dev/choysum/pkg/storage"
)

func TestStoredContentDriverPutLocatorMarshalFailure(t *testing.T) {
	endpoint, objects, putDecodeErr := startGuardS3Server(t)
	if decErr := putDecodeErr(); decErr != nil {
		t.Fatalf("put decode err: %v", decErr)
	}
	driver, err := NewStoredContentDriver(guardS3Attachment(endpoint))
	if err != nil {
		t.Fatalf("NewStoredContentDriver: %v", err)
	}
	if len(objects()) != 0 {
		t.Fatalf("expected empty bucket, got %#v", objects())
	}

	prev := jsonMarshalLocatorJSON
	jsonMarshalLocatorJSON = func(any) ([]byte, error) { return nil, errors.New("marshal locator failed") }
	t.Cleanup(func() { jsonMarshalLocatorJSON = prev })

	_, err = driver.Put(context.Background(), pkgstorage.PutPayloadInput{
		UploadID:       "up-marshal",
		ChecksumSHA256: "abc",
		Body:           []byte("x"),
	})
	if err == nil || !strings.Contains(err.Error(), "marshal s3 locator json") {
		t.Fatalf("Put() = %v, want marshal s3 locator json error", err)
	}
}
