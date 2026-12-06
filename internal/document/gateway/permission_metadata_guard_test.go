// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package gateway

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"testing"
)

func TestWritePermissionDeniedSkipsBlankMetadata(t *testing.T) {
	rec := httptest.NewRecorder()
	writePermissionDenied(context.Background(), nil, rec, "download", "denied", map[string]string{
		" ":          "drop",
		"ownerModel": "res.partner",
	})
	if rec.Code != 403 {
		t.Fatalf("status = %d", rec.Code)
	}
	var payload errorResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Metadata["ownerModel"] != "res.partner" {
		t.Fatalf("metadata = %#v", payload.Metadata)
	}
	if _, ok := payload.Metadata[""]; ok {
		t.Fatalf("trimmed blank key kept: %#v", payload.Metadata)
	}
	if _, ok := payload.Metadata[" "]; ok {
		t.Fatalf("blank key kept: %#v", payload.Metadata)
	}
}
