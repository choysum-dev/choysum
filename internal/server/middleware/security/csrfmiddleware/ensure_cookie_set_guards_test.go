// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package csrfmiddleware

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestEnsureCSRFCookieSetsCookieWhenMissing(t *testing.T) {
	h := NewCSRFHandler(newTestScope(testConfig("strict")))
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/web", nil)

	h.ensureCSRFCookie(recorder, request)
	cookies := recorder.Result().Cookies()
	if len(cookies) != 1 {
		t.Fatalf("cookies = %#v, want one Set-Cookie", cookies)
	}
	if cookies[0].Name != h.cookieName || cookies[0].Value == "" {
		t.Fatalf("cookie = %#v", cookies[0])
	}
	if !cookies[0].Secure || cookies[0].HttpOnly {
		t.Fatalf("cookie flags Secure=%v HttpOnly=%v", cookies[0].Secure, cookies[0].HttpOnly)
	}
	if len(cookies[0].Value) != 64 {
		t.Fatalf("token len = %d, want 64 hex chars", len(cookies[0].Value))
	}
}
