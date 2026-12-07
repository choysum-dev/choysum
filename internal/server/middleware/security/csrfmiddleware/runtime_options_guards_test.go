// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package csrfmiddleware

import (
	"net/http"
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
	"github.com/choysum-dev/choysum/pkg/scope"
)

func TestRuntimeOptionsFromScopeNilUsesDefaults(t *testing.T) {
	got := runtimeOptionsFromScope(nil)
	if got.cookieName == "" || got.headerName == "" {
		t.Fatalf("defaults = %#v", got)
	}
	if got.sameSite != http.SameSiteStrictMode {
		t.Fatalf("sameSite = %v", got.sameSite)
	}
}

func TestRuntimeOptionsFromScopeReadsServerCSRFConfig(t *testing.T) {
	csrf := config.NewDefaultCSRFConfig()
	csrf.SameSite = "lax"
	csrf.ExcludedPaths = []string{"/api/"}
	cfg := testConfig("strict")
	cfg.Server.Security.CSRF = csrf
	scopeWithConfig := newTestScope(cfg)
	if _, ok := scope.ServerRuntimeOptionsFromScope(scopeWithConfig); !ok {
		t.Fatal("expected server runtime options from test scope")
	}
	got := runtimeOptionsFromScope(scopeWithConfig)
	if got.sameSite != http.SameSiteLaxMode || len(got.excludedPaths) != 1 {
		t.Fatalf("csrf runtime options = %#v", got)
	}
}