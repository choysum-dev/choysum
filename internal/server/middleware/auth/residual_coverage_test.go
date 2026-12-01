// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package middleware

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/choysum-dev/choysum/pkg/auth/autherrors"
	"github.com/choysum-dev/choysum/pkg/oerrors"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

func TestFormatHTTPErrorAuthFallbackBranches(t *testing.T) {
	t.Parallel()

	runtimeScope := &commonTestScope{}
	req := httptest.NewRequest(http.MethodGet, "/api/x", nil)

	t.Run("plain-text auth error format", func(t *testing.T) {
		rec := httptest.NewRecorder()
		FormatHTTPError(rec, req, autherrors.NewAuthError(autherrors.ErrMissingToken, "need token"), PlainTextResponseFormat, runtimeScope)
		if got := rec.Body.String(); got != autherrors.ErrMissingToken.String()+": need token" {
			t.Fatalf("plain auth error = %q", got)
		}
		if rec.Header().Get("Content-Type") != "text/plain" {
			t.Fatalf("content-type = %q", rec.Header().Get("Content-Type"))
		}
	})

	t.Run("auth domain choysum error as json", func(t *testing.T) {
		rec := httptest.NewRecorder()
		err := oerrors.New(autherrors.Domain, "CUSTOM", "domain boom")
		FormatHTTPError(rec, req, err, JSONResponseFormat, runtimeScope)
		var payload ErrorResponse
		if decodeErr := json.Unmarshal(rec.Body.Bytes(), &payload); decodeErr != nil {
			t.Fatalf("decode: %v", decodeErr)
		}
		if payload.Code != "CUSTOM" || payload.Message != "domain boom" || payload.RequestPath != "/api/x" {
			t.Fatalf("payload = %#v", payload)
		}
	})

	t.Run("non-auth error uses AUTH_FAILURE json", func(t *testing.T) {
		rec := httptest.NewRecorder()
		FormatHTTPError(rec, req, errors.New("plain"), JSONResponseFormat, runtimeScope)
		var payload ErrorResponse
		if decodeErr := json.Unmarshal(rec.Body.Bytes(), &payload); decodeErr != nil {
			t.Fatalf("decode: %v", decodeErr)
		}
		if payload.Code != "AUTH_FAILURE" || payload.Message != "authentication failed" {
			t.Fatalf("payload = %#v", payload)
		}
	})
}

func TestAuthErrorToGRPCStatusFallbackMessage(t *testing.T) {
	t.Parallel()

	mapped := AuthErrorToGRPCStatus(errors.New("plain"))
	if status.Code(mapped) != codes.Unauthenticated || status.Convert(mapped).Message() != "authentication failed" {
		t.Fatalf("mapped = %v", mapped)
	}
}
