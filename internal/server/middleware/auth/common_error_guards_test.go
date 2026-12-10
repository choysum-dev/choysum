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

func TestFormatHTTPErrorAuthClassificationFallbacks(t *testing.T) {
	runtimeScope := &commonTestScope{}
	req := httptest.NewRequest(http.MethodGet, "/api/guard", nil)

	t.Run("auth error without structured payload uses raw error", func(t *testing.T) {
		restore := setAuthErrorHooksForTest(
			func(error, ...autherrors.ErrorCode) bool { return true },
			func(error) (*oerrors.ChoysumError, bool) { return nil, false },
			nil,
			nil,
		)
		defer restore()

		rec := httptest.NewRecorder()
		FormatHTTPError(rec, req, errors.New("raw-auth-fail"), JSONResponseFormat, runtimeScope)
		var payload ErrorResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if payload.Code != "AUTH_ERROR" || payload.Message != "raw-auth-fail" {
			t.Fatalf("payload = %#v", payload)
		}
	})

	t.Run("auth domain choysum error uses structured payload", func(t *testing.T) {
		choysumErr := oerrors.New(autherrors.Domain, "DOM", "structured")
		restore := setAuthErrorHooksForTest(
			func(error, ...autherrors.ErrorCode) bool { return false },
			nil,
			func(error) bool { return true },
			func(error) *oerrors.ChoysumError { return choysumErr },
		)
		defer restore()

		rec := httptest.NewRecorder()
		FormatHTTPError(rec, req, errors.New("ignored"), JSONResponseFormat, runtimeScope)
		var payload ErrorResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
			t.Fatalf("decode: %v", err)
		}
		if payload.Code != "DOM" || payload.Message != "structured" {
			t.Fatalf("payload = %#v", payload)
		}
	})

	t.Run("auth domain without choysum error uses raw error", func(t *testing.T) {
		restore := setAuthErrorHooksForTest(
			func(error, ...autherrors.ErrorCode) bool { return false },
			nil,
			func(error) bool { return true },
			func(error) *oerrors.ChoysumError { return nil },
		)
		defer restore()

		rec := httptest.NewRecorder()
		FormatHTTPError(rec, req, errors.New("domain-raw"), PlainTextResponseFormat, runtimeScope)
		if got := rec.Body.String(); got != "AUTH_ERROR: domain-raw" {
			t.Fatalf("body = %q", got)
		}
	})
}

func TestAuthErrorToGRPCStatusClassificationFallbacks(t *testing.T) {
	restore := setAuthErrorHooksForTest(
		func(error, ...autherrors.ErrorCode) bool { return true },
		func(error) (*oerrors.ChoysumError, bool) { return nil, false },
		nil,
		nil,
	)
	defer restore()

	mapped := AuthErrorToGRPCStatus(errors.New("grpc-raw"))
	if status.Code(mapped) != codes.Unauthenticated || status.Convert(mapped).Message() != "grpc-raw" {
		t.Fatalf("mapped = %v", mapped)
	}

	choysumErr := oerrors.New(autherrors.Domain, "DOM", "structured")
	restore2 := setAuthErrorHooksForTest(
		func(error, ...autherrors.ErrorCode) bool { return false },
		nil,
		func(error) bool { return true },
		func(error) *oerrors.ChoysumError { return choysumErr },
	)
	defer restore2()

	mapped = AuthErrorToGRPCStatus(errors.New("ignored"))
	if status.Code(mapped) != codes.Unauthenticated || status.Convert(mapped).Message() != "DOM: structured" {
		t.Fatalf("mapped structured = %v", mapped)
	}

	restore3 := setAuthErrorHooksForTest(
		func(error, ...autherrors.ErrorCode) bool { return false },
		nil,
		func(error) bool { return true },
		func(error) *oerrors.ChoysumError { return nil },
	)
	defer restore3()

	mapped = AuthErrorToGRPCStatus(errors.New("domain-grpc-raw"))
	if status.Code(mapped) != codes.Unauthenticated || status.Convert(mapped).Message() != "domain-grpc-raw" {
		t.Fatalf("mapped = %v", mapped)
	}
}
