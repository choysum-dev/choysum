// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: LGPL-3.0-or-later

package runtime

import (
	"testing"

	"github.com/choysum-dev/choysum/pkg/config"
)

func TestCloneScopeInputHelpersReturnCopies(t *testing.T) {
	t.Parallel()
	auth := &config.AuthConfig{Enabled: true}
	if got := cloneScopeInputAuthConfig(auth); got == nil || got == auth {
		t.Fatalf("auth copy = %#v", got)
	}

	server := &config.ServerConfig{Environment: "staging", Security: config.NewDefaultSecurityConfig()}
	if got := cloneScopeInputServerConfig(server); got == nil || got == server {
		t.Fatalf("server copy = %#v", got)
	}

	task := &config.TaskConfig{Retention: config.NewDefaultTaskConfig().Retention}
	if got := cloneScopeInputTaskConfig(task); got == nil || got == task {
		t.Fatalf("task copy = %#v", got)
	}

	frontend := map[string]any{"APP": "demo", "nested": map[string]any{"k": "v"}}
	clonedFrontend := cloneScopeInputFrontendEnv(frontend)
	if clonedFrontend == nil || clonedFrontend["APP"] != "demo" {
		t.Fatalf("frontend copy = %#v", clonedFrontend)
	}
	clonedFrontend["nested"].(map[string]any)["k"] = "changed"
	if frontend["nested"].(map[string]any)["k"] != "v" {
		t.Fatal("frontend env nested map should be deep-copied")
	}

	backend := map[string]any{"k": 1}
	if got := cloneScopeInputBackendEnv(backend); got == nil {
		t.Fatal("backend copy nil")
	}
}