// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtime

import (
	"testing"

	"github.com/choysum-dev/choysum/internal/config/snapshot"
	"github.com/choysum-dev/choysum/pkg/config"
)

func TestCloneScopeInputHelpersNilSnapshot(t *testing.T) {
	if got := cloneScopeInputAuthConfig(nil); got != nil {
		t.Fatalf("nil auth cfg = %#v", got)
	}
	if got := cloneScopeInputServerConfig(nil); got != nil {
		t.Fatalf("nil server cfg = %#v", got)
	}
	if got := cloneScopeInputTaskConfig(nil); got != nil {
		t.Fatalf("nil task cfg = %#v", got)
	}

	prev := scopeInputConfigSnapshot
	scopeInputConfigSnapshot = func(*config.Config) *snapshot.ConfigSnapshot { return nil }
	t.Cleanup(func() { scopeInputConfigSnapshot = prev })

	if got := cloneScopeInputAuthConfig(&config.AuthConfig{Enabled: true}); got != nil {
		t.Fatalf("auth clone = %#v", got)
	}
	if got := cloneScopeInputServerConfig(&config.ServerConfig{Environment: "test"}); got != nil {
		t.Fatalf("server clone = %#v", got)
	}
	if got := cloneScopeInputTaskConfig(&config.TaskConfig{}); got != nil {
		t.Fatalf("task clone = %#v", got)
	}
	if got := cloneScopeInputFrontendEnv(map[string]any{"k": "v"}); got != nil {
		t.Fatalf("frontend clone = %#v", got)
	}
	if got := cloneScopeInputBackendEnv(map[string]any{"k": "v"}); got != nil {
		t.Fatalf("backend clone = %#v", got)
	}
}