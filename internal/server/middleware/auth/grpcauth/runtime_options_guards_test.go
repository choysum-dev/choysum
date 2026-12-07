// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package grpcauth

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestRuntimeOptionsFromScopeNilAndFilteredSkipMethods(t *testing.T) {
	if got := runtimeOptionsFromScope(nil); got.authEnabled || got.grpcAuthentication || got.internalKey != "" {
		t.Fatalf("nil scope = %#v", got)
	}

	runtimeScope := newGRPCAuthScope()
	runtimeScope.cfg.Auth.Enabled = true
	runtimeScope.cfg.Auth.GrpcAuthentication = true
	runtimeScope.cfg.Auth.InternalKey = "secret"
	runtimeScope.cfg.Auth.JobTokenAllowedSANs = []string{"task.internal"}
	runtimeScope.cfg.Auth.GrpcEntryPolicy = map[string]*config.EntryMethodConfig{
		"  ":                         {SkipAuthentication: true},
		"auth.User/Login":            {SkipAuthentication: true},
		"auth.User/Register":         {SkipAuthentication: false},
		"auth.User/Open":             nil,
		"svc.Open/Stream":            {SkipAuthentication: true},
	}
	runtimeScope.cfg.Server.Environment = " staging "

	got := runtimeOptionsFromScope(runtimeScope)
	if !got.authEnabled || !got.grpcAuthentication || got.internalKey != "secret" {
		t.Fatalf("auth options = %#v", got)
	}
	if got.serverEnvironment != " staging " {
		t.Fatalf("environment = %q", got.serverEnvironment)
	}
	if len(got.jobTokenAllowedSANs) != 1 || got.jobTokenAllowedSANs[0] != "task.internal" {
		t.Fatalf("SANs = %#v", got.jobTokenAllowedSANs)
	}
	wantSkip := map[string]struct{}{"auth.User/Login": {}, "svc.Open/Stream": {}}
	if len(got.entryAuthSkipMethods) != len(wantSkip) {
		t.Fatalf("skip methods = %#v", got.entryAuthSkipMethods)
	}
	for _, method := range got.entryAuthSkipMethods {
		if _, ok := wantSkip[method]; !ok {
			t.Fatalf("unexpected skip method %q in %#v", method, got.entryAuthSkipMethods)
		}
	}
	for _, method := range got.entryAuthSkipMethods {
		switch method {
		case "  ", "auth.User/Open", "auth.User/Register":
			t.Fatalf("unexpected skip method %q", method)
		}
	}
}