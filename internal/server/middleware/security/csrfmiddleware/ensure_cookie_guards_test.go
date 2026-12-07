// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package csrfmiddleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEnsureCSRFCookieSkipsWhenCookieAlreadyPresent(t *testing.T) {
	h := NewCSRFHandler(newTestScope(testConfig("strict")))
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/web", nil)
	request.AddCookie(&http.Cookie{Name: h.cookieName, Value: strings.Repeat("b", 64)})

	h.ensureCSRFCookie(recorder, request)
	if len(recorder.Result().Cookies()) != 0 {
		t.Fatalf("expected no Set-Cookie when cookie exists, got %#v", recorder.Result().Cookies())
	}
}

func TestCSRFHandlerReusesExistingCookieOnSafeRequest(t *testing.T) {
	h := NewCSRFHandler(newTestScope(testConfig("strict")))
	token := strings.Repeat("c", 64)
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/page", nil)
	request.AddCookie(&http.Cookie{Name: h.cookieName, Value: token})

	h.Handler(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})).ServeHTTP(recorder, request)

	if recorder.Code != http.StatusNoContent {
		t.Fatalf("status = %d", recorder.Code)
	}
	if len(recorder.Result().Cookies()) != 0 {
		t.Fatalf("unexpected Set-Cookie on existing cookie: %#v", recorder.Result().Cookies())
	}
}