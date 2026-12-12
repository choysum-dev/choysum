// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package csrfmiddleware

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestEnsureCSRFCookieHandlesTokenGenerationFailure(t *testing.T) {
	orig := csrfRandRead
	t.Cleanup(func() { csrfRandRead = orig })
	csrfRandRead = func([]byte) (int, error) { return 0, errors.New("rand failed") }

	h := NewCSRFHandler(newTestScope(testConfig("strict")))
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/web", nil)

	h.ensureCSRFCookie(recorder, request)
	if len(recorder.Result().Cookies()) != 0 {
		t.Fatalf("expected no cookie when token generation fails, got %#v", recorder.Result().Cookies())
	}
}

func TestGenerateTokenPropagatesRandError(t *testing.T) {
	orig := csrfRandRead
	t.Cleanup(func() { csrfRandRead = orig })
	csrfRandRead = func([]byte) (int, error) { return 0, errors.New("rand failed") }

	h := NewCSRFHandler(newTestScope(testConfig("strict")))
	if _, err := h.generateToken(); err == nil {
		t.Fatal("expected generateToken error")
	}
}